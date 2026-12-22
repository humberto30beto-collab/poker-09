/*
 * gameEngine.js
 * ---------------------------------------------------------------------------
 * Motor de Texas Hold'em No Limit.
 *
 * Responsabilidades:
 *  - Rotación de botón/ciegas y reparto.
 *  - Calles: preflop -> flop -> turn -> river -> showdown.
 *  - Validación de acciones y de subidas mínimas.
 *  - All-ins, apuestas no igualadas y side pots.
 *  - Evaluación de ganadores y reparto (incluidos empates y odd chips).
 *  - Construcción de un registro completo de la mano para el replay.
 *
 * El motor es síncrono y no conoce la IA ni el DOM: la capa main.js decide
 * cuándo actúa cada jugador. Esto facilita los tests y mantiene el módulo
 * independiente de la interfaz.
 */
(function (root, factory) {
  'use strict';

  let Deck;
  let HandEvaluator;

  if (typeof module === 'object' && module.exports) {
    Deck = require('./deck.js');
    HandEvaluator = require('./handEvaluator.js');
    module.exports = factory(Deck, HandEvaluator);
  } else {
    root.Poker = root.Poker || {};
    Deck = root.Poker.Deck;
    HandEvaluator = root.Poker.HandEvaluator;
    root.Poker.GameEngine = factory(Deck, HandEvaluator);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Deck, HandEvaluator) {
  'use strict';

  if (!Deck || !HandEvaluator) {
    throw new Error('gameEngine.js requiere deck.js y handEvaluator.js');
  }

  const PHASES = Object.freeze({
    IDLE: 'idle',
    PREFLOP: 'preflop',
    FLOP: 'flop',
    TURN: 'turn',
    RIVER: 'river',
    SHOWDOWN: 'showdown',
    COMPLETE: 'complete'
  });

  const BETTING_PHASES = [
    PHASES.PREFLOP,
    PHASES.FLOP,
    PHASES.TURN,
    PHASES.RIVER
  ];

  const MODES = Object.freeze({
    QUICK: 'quick',
    TOURNAMENT: 'tournament',
    TRAINING: 'training'
  });

  const DIFFICULTIES = ['easy', 'medium', 'hard'];

  const AI_ROSTER = Object.freeze([
    { id: 'ai-1', name: 'Lucía', avatar: '🦊', personality: 'tag' },
    { id: 'ai-2', name: 'Bruno', avatar: '🐻', personality: 'loose-passive' },
    { id: 'ai-3', name: 'Vera', avatar: '🦉', personality: 'rock' },
    { id: 'ai-4', name: 'Marco', avatar: '🐺', personality: 'maniac' },
    { id: 'ai-5', name: 'Nina', avatar: '🐯', personality: 'tag' }
  ]);

  const DEFAULT_CONFIG = Object.freeze({
    heroName: 'Tú',
    aiCount: 4,
    startingStack: 1000,
    smallBlind: 5,
    bigBlind: 10,
    mode: MODES.QUICK,
    difficulty: 'medium',
    trainingHints: true,
    blindIncrease: true,
    handsPerLevel: 8,
    levelMultiplier: 1.5
  });

  const NUMBER_FORMATTER = new Intl.NumberFormat('es-ES');

  function formatChips(amount) {
    return NUMBER_FORMATTER.format(Math.round(amount || 0));
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function toInt(value, fallback) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.round(parsed);
  }

  /** Normaliza y valida la configuración que llega de la UI o de localStorage. */
  function normalizeConfig(raw) {
    const input = raw || {};
    const aiCount = clamp(toInt(input.aiCount, DEFAULT_CONFIG.aiCount), 3, 5);

    let smallBlind = Math.max(1, toInt(input.smallBlind, DEFAULT_CONFIG.smallBlind));
    let bigBlind = Math.max(1, toInt(input.bigBlind, DEFAULT_CONFIG.bigBlind));

    if (bigBlind <= smallBlind) {
      bigBlind = smallBlind + 1;
    }

    const startingStack = Math.max(20, toInt(input.startingStack, DEFAULT_CONFIG.startingStack));
    const mode = Object.values(MODES).indexOf(input.mode) !== -1
      ? input.mode
      : DEFAULT_CONFIG.mode;

    return {
      heroName: String(input.heroName || DEFAULT_CONFIG.heroName).trim().slice(0, 18) || 'Tú',
      aiCount: aiCount,
      startingStack: startingStack,
      smallBlind: smallBlind,
      bigBlind: bigBlind,
      mode: mode,
      difficulty: DIFFICULTIES.indexOf(input.difficulty) !== -1
        ? input.difficulty
        : DEFAULT_CONFIG.difficulty,
      trainingHints: input.trainingHints !== false,
      blindIncrease: input.blindIncrease !== false,
      handsPerLevel: clamp(toInt(input.handsPerLevel, DEFAULT_CONFIG.handsPerLevel), 1, 100),
      levelMultiplier: clamp(Number(input.levelMultiplier) || DEFAULT_CONFIG.levelMultiplier, 1.1, 3)
    };
  }

  function createPlayers(config) {
    const players = [{
      id: 'human',
      seatIndex: 0,
      name: config.heroName,
      avatar: '★',
      type: 'human',
      personality: null,
      stack: config.startingStack
    }];

    for (let i = 0; i < config.aiCount; i += 1) {
      const profile = AI_ROSTER[i];
      players.push({
        id: profile.id,
        seatIndex: i + 1,
        name: profile.name,
        avatar: profile.avatar,
        type: 'ai',
        personality: profile.personality,
        stack: config.startingStack
      });
    }

    return players;
  }

  /**
   * Construye los botes (principal + side pots) a partir de las contribuciones
   * totales de la mano.
   *
   * Cada nivel de contribución crea una capa. Las fichas de jugadores retirados
   * siguen en el bote (dead money), pero solo los jugadores no retirados con
   * contribución suficiente son elegibles para ganar esa capa.
   *
   * @param {Array<{id:string,totalBet?:number,contribution?:number,folded:boolean}>} entries
   * @returns {Array<{amount:number, cap:number, eligibleIds:string[]}>}
   */
  function calculatePots(entries) {
    const normalized = (entries || [])
      .map(function (entry) {
        const contribution = entry.totalBet !== undefined
          ? entry.totalBet
          : entry.contribution;
        return {
          id: entry.id,
          contribution: Math.max(0, toInt(contribution, 0)),
          folded: Boolean(entry.folded)
        };
      })
      .filter(function (entry) { return entry.contribution > 0; });

    if (normalized.length === 0) return [];

    const levels = Array.from(new Set(normalized.map(function (entry) {
      return entry.contribution;
    }))).sort(function (a, b) { return a - b; });

    const pots = [];
    let previousLevel = 0;

    levels.forEach(function (level) {
      const contributors = normalized.filter(function (entry) {
        return entry.contribution >= level;
      });

      const amount = (level - previousLevel) * contributors.length;
      if (amount > 0) {
        pots.push({
          amount: amount,
          cap: level,
          eligibleIds: contributors
            .filter(function (entry) { return !entry.folded; })
            .map(function (entry) { return entry.id; })
        });
      }

      previousLevel = level;
    });

    /*
     * Caso defensivo: una capa puede quedar sin elegibles si todas las fichas
     * de ese nivel pertenecen a jugadores retirados. Esas fichas son dinero
     * muerto y deben pasar al bote anterior. El refund de apuesta no igualada
     * evita la mayoría de estos casos, pero mantenerlo aquí hace el cálculo
     * robusto ante configuraciones extremas.
     */
    const merged = [];
    pots.forEach(function (pot) {
      if (pot.eligibleIds.length === 0 && merged.length > 0) {
        merged[merged.length - 1].amount += pot.amount;
      } else {
        merged.push(pot);
      }
    });

    return merged;
  }

  /**
   * Crea una partida.
   * @param {object} rawConfig
   * @param {{rng?:Function,savedTable?:object}} options
   */
  function createGame(rawConfig, options) {
    const config = normalizeConfig(rawConfig);
    const opts = options || {};
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;
    const players = createPlayers(config);

    const state = {
      config: config,
      mode: config.mode,
      players: players,
      buttonIndex: -1,
      sbIndex: -1,
      bbIndex: -1,
      handNumber: 0,
      level: 1,
      smallBlind: config.smallBlind,
      bigBlind: config.bigBlind,
      phase: PHASES.IDLE,
      deck: [],
      community: [],
      pot: 0,
      finalPot: 0,
      currentBet: 0,
      lastRaiseSize: config.bigBlind,
      currentPlayerIndex: -1,
      lastAggressorIndex: -1,
      handId: null,
      handPlayerCount: 0,
      handStartedAt: null,
      events: [],
      pots: [],
      winningCards: [],
      handResult: null,
      handRecord: null,
      showdownReached: false,
      tournamentOver: false,
      champion: null,
      notices: [],
      started: false,
      savedRestored: false,
      heroStats: {
        inHand: false,
        vpip: false,
        pfr: false,
        aggressiveActions: 0,
        calls: 0,
        showdown: false,
        won: false
      }
    };

    function restoreTable(saved) {
      if (!saved || !Array.isArray(saved.players)) return;

      const byId = {};
      players.forEach(function (player) { byId[player.id] = player; });

      saved.players.forEach(function (savedPlayer) {
        const target = byId[savedPlayer.id];
        if (!target) return;

        const stack = toInt(savedPlayer.stack, target.stack);
        if (stack >= 0) {
          target.stack = stack;
        }
      });

      if (Number.isInteger(saved.buttonIndex) && saved.buttonIndex >= 0 && saved.buttonIndex < players.length) {
        state.buttonIndex = saved.buttonIndex;
      }

      state.handNumber = Math.max(0, toInt(saved.handNumber, 0));
      state.level = Math.max(1, toInt(saved.level, 1));
      state.savedRestored = true;

      if (state.mode === MODES.TOURNAMENT) {
        const active = players.filter(function (player) { return player.stack > 0; });

        if (saved.tournamentOver || active.length < 2) {
          state.tournamentOver = true;
          const championId = saved.championId || (active[0] ? active[0].id : null);
          state.champion = championId ? getPlayer(championId) : (active[0] || null);
          state.phase = PHASES.COMPLETE;
        }
      }
    }

    if (opts.savedTable) {
      restoreTable(opts.savedTable);
    }

    function getPlayer(playerId) {
      return players.find(function (player) { return player.id === playerId; }) || null;
    }

    function getCurrentPlayer() {
      if (state.currentPlayerIndex < 0) return null;
      return players[state.currentPlayerIndex] || null;
    }

    function getOpponentsInHand(playerId) {
      return players.filter(function (player) {
        return player.id !== playerId && player.inHand && !player.folded;
      });
    }

    function currentPot() {
      return players.reduce(function (total, player) {
        return total + player.totalBet;
      }, 0);
    }

    function isBettingPhase() {
      return BETTING_PHASES.indexOf(state.phase) !== -1;
    }

    function nextSeatFrom(fromIndex, predicate) {
      const count = players.length;
      for (let offset = 0; offset < count; offset += 1) {
        const index = ((fromIndex + offset) % count + count) % count;
        if (predicate(players[index])) {
          return index;
        }
      }
      return -1;
    }

    function pushEvent(type, payload) {
      const event = Object.assign({
        index: state.events.length,
        type: type,
        street: state.phase,
        board: state.community.slice(),
        pot: currentPot(),
        timestamp: Date.now()
      }, payload || {});

      state.events.push(event);
      return event;
    }

    /**
     * Las ciegas se cobran como compromiso de calle; si el stack no alcanza,
     * el jugador queda automáticamente all-in.
     */
    function postBlind(player, amount, label) {
      const paid = Math.min(amount, player.stack);
      player.stack -= paid;
      player.streetBet += paid;
      player.totalBet += paid;

      if (player.stack === 0) {
        player.allIn = true;
      }

      player.lastAction = label;
      state.currentBet = Math.max(state.currentBet, player.streetBet);

      pushEvent('blind', {
        playerId: player.id,
        playerName: player.name,
        action: 'blind',
        amount: paid,
        description: player.name + ' pone la ' + (label === 'SB' ? 'ciega pequeña' : 'ciega grande') + ' (' + formatChips(paid) + ').'
      });

      return paid;
    }

    function dealHoleCards(dealerIndex) {
      const order = [];
      for (let offset = 1; offset <= players.length; offset += 1) {
        const index = (dealerIndex + offset) % players.length;
        if (players[index].inHand) {
          order.push(players[index]);
        }
      }

      // Dos rondas de reparto, empezando a la izquierda del botón.
      for (let round = 0; round < 2; round += 1) {
        order.forEach(function (player) {
          const card = state.deck.shift();
          if (!card) throw new Error('Baraja agotada al repartir');
          player.holeCards.push(card);
        });
      }
    }

    function computeBlinds(handNumber) {
      if (state.mode !== MODES.TOURNAMENT || !config.blindIncrease) {
        return {
          level: 1,
          smallBlind: config.smallBlind,
          bigBlind: config.bigBlind
        };
      }

      const level = 1 + Math.floor((Math.max(1, handNumber) - 1) / config.handsPerLevel);
      const factor = Math.pow(config.levelMultiplier, level - 1);
      const smallBlind = Math.max(1, Math.round(config.smallBlind * factor));
      const bigBlind = Math.max(smallBlind + 1, Math.round(config.bigBlind * factor));

      return { level: level, smallBlind: smallBlind, bigBlind: bigBlind };
    }

    /**
     * Inicia una mano nueva. Devuelve { ok, error?, notices? }.
     * En modos cash (rápida/entrenamiento) los stacks a cero se recargan.
     */
    function startHand() {
      if (isBettingPhase()) {
        return { ok: false, error: 'Ya hay una mano en curso.' };
      }

      if (state.tournamentOver) {
        return { ok: false, error: 'El torneo ya ha terminado.', tournamentOver: true };
      }

      state.notices = [];

      if (state.mode !== MODES.TOURNAMENT) {
        players.forEach(function (player) {
          if (player.stack <= 0) {
            player.stack = config.startingStack;
            state.notices.push(player.name + ' recarga ' + formatChips(config.startingStack) + ' fichas.');
          }
        });
      }

      if (state.mode === MODES.TOURNAMENT) {
        players.forEach(function (player) {
          if (player.stack <= 0) player.eliminated = true;
        });

        const active = players.filter(function (player) { return player.stack > 0; });
        if (active.length < 2) {
          state.tournamentOver = true;
          state.champion = active[0] || null;
          state.phase = PHASES.COMPLETE;
          return {
            ok: false,
            error: 'El torneo ha terminado.',
            tournamentOver: true,
            champion: state.champion
          };
        }
      }

      state.handNumber += 1;
      state.started = true;
      state.phase = PHASES.IDLE;
      state.events = [];
      state.community = [];
      state.pot = 0;
      state.finalPot = 0;
      state.currentBet = 0;
      state.currentPlayerIndex = -1;
      state.lastAggressorIndex = -1;
      state.pots = [];
      state.winningCards = [];
      state.handResult = null;
      state.handRecord = null;
      state.showdownReached = false;
      state.heroStats = {
        inHand: false,
        vpip: false,
        pfr: false,
        aggressiveActions: 0,
        calls: 0,
        showdown: false,
        won: false
      };

      const levelInfo = computeBlinds(state.handNumber);
      state.level = levelInfo.level;
      state.smallBlind = levelInfo.smallBlind;
      state.bigBlind = levelInfo.bigBlind;
      state.lastRaiseSize = levelInfo.bigBlind;

      // Reinicio de estado por jugador para la nueva mano.
      players.forEach(function (player) {
        player.inHand = player.stack > 0;
        player.eliminated = state.mode === MODES.TOURNAMENT && player.stack <= 0;
        player.holeCards = [];
        player.folded = !player.inHand;
        player.allIn = false;
        player.streetBet = 0;
        player.totalBet = 0;
        player.hasActed = false;
        player.canRaise = true;
        player.isDealer = false;
        player.isSmallBlind = false;
        player.isBigBlind = false;
        player.lastAction = null;
        player.isWinner = false;
        player.showdownHand = null;
        player.stackAtHandStart = player.stack;
      });

      const activeInHand = players.filter(function (player) { return player.inHand; });
      if (activeInHand.length < 2) {
        state.phase = PHASES.COMPLETE;
        return { ok: false, error: 'No hay suficientes jugadores con fichas.' };
      }

      state.handPlayerCount = activeInHand.length;
      state.handId = 'h' + Date.now().toString(36) + '-' + state.handNumber;
      state.handStartedAt = Date.now();

      // Rotación del botón entre los jugadores que tienen fichas.
      const buttonStart = state.buttonIndex < 0
        ? 0
        : (state.buttonIndex + 1) % players.length;
      const buttonIndex = nextSeatFrom(buttonStart, function (player) {
        return player.inHand;
      });

      if (buttonIndex < 0) {
        state.phase = PHASES.COMPLETE;
        return { ok: false, error: 'No se encontró un botón válido.' };
      }

      state.buttonIndex = buttonIndex;
      players[buttonIndex].isDealer = true;

      // Reglas de ciegas. En heads-up el botón es también la ciega pequeña.
      let sbIndex;
      let bbIndex;

      if (activeInHand.length === 2) {
        sbIndex = buttonIndex;
        bbIndex = nextSeatFrom((buttonIndex + 1) % players.length, function (player) {
          return player.inHand;
        });
      } else {
        sbIndex = nextSeatFrom((buttonIndex + 1) % players.length, function (player) {
          return player.inHand;
        });
        bbIndex = nextSeatFrom((sbIndex + 1) % players.length, function (player) {
          return player.inHand;
        });
      }

      state.sbIndex = sbIndex;
      state.bbIndex = bbIndex;
      players[sbIndex].isSmallBlind = true;
      players[bbIndex].isBigBlind = true;

      state.phase = PHASES.PREFLOP;
      state.deck = Deck.shuffle(Deck.createDeck(), rng);

      pushEvent('hand-start', {
        description: 'Mano #' + state.handNumber + ' · Ciegas ' +
          formatChips(state.smallBlind) + '/' + formatChips(state.bigBlind) +
          (state.mode === MODES.TOURNAMENT ? ' · Nivel ' + state.level : ''),
        buttonPlayerId: players[buttonIndex].id,
        buttonPlayerName: players[buttonIndex].name,
        blinds: { small: state.smallBlind, big: state.bigBlind },
        level: state.level
      });

      postBlind(players[sbIndex], state.smallBlind, 'SB');
      postBlind(players[bbIndex], state.bigBlind, 'BB');
      dealHoleCards(buttonIndex);
      state.pot = currentPot();

      const hero = getPlayer('human');
      state.heroStats.inHand = Boolean(hero && hero.inHand);

      // Primera acción preflop: a la izquierda de la ciega grande.
      const firstIndex = findNextActor((bbIndex + 1) % players.length);

      if (firstIndex < 0) {
        // Todos están all-in con las ciegas: se reparte el board completo.
        runoutToShowdown();
      } else {
        state.currentPlayerIndex = firstIndex;
      }

      return {
        ok: true,
        notices: state.notices.slice(),
        handNumber: state.handNumber,
        complete: state.phase === PHASES.COMPLETE
      };
    }

    /** ¿Este jugador todavía tiene una decisión pendiente en la calle actual? */
    function needsAction(player) {
      if (!player.inHand || player.folded || player.allIn || player.stack <= 0) {
        return false;
      }
      return !player.hasActed || player.streetBet < state.currentBet;
    }

    function findNextActor(fromIndex) {
      return nextSeatFrom(fromIndex, needsAction);
    }

    /** Verdadero cuando todos los jugadores activos han igualado y actuado. */
    function bettingRoundComplete() {
      const alive = players.filter(function (player) {
        return player.inHand && !player.folded;
      });

      if (alive.length <= 1) return true;

      const contenders = alive.filter(function (player) {
        return !player.allIn && player.stack > 0;
      });

      if (contenders.length === 0) return true;

      return contenders.every(function (player) {
        return player.hasActed && player.streetBet === state.currentBet;
      });
    }

    /** Calcula las acciones legales de un jugador en su turno. */
    function getLegalActions(playerId) {
      const player = getPlayer(playerId);
      if (!player || !player.inHand) return null;

      const canAct = isBettingPhase() &&
        state.currentPlayerIndex === player.seatIndex &&
        !player.folded &&
        !player.allIn &&
        player.stack > 0;

      const toCall = Math.max(0, state.currentBet - player.streetBet);
      const maxTarget = player.streetBet + player.stack;
      const pot = currentPot();
      const canCheck = canAct && toCall === 0;
      const canCall = canAct && toCall > 0;
      const canBet = canAct && state.currentBet === 0 && maxTarget > 0;

      let minBetTo = 0;
      if (canBet) {
        // Una apuesta menor que la ciega grande solo es legal si es all-in.
        minBetTo = maxTarget < state.bigBlind ? maxTarget : state.bigBlind;
      }

      const minRaiseTo = state.currentBet + state.lastRaiseSize;
      const canRaise = Boolean(
        canAct &&
        state.currentBet > 0 &&
        player.canRaise &&
        maxTarget > state.currentBet
      );
      const raiseAllInOnly = canRaise && maxTarget < minRaiseTo;

      const allInAsRaise = maxTarget > state.currentBet && player.canRaise;
      const canAllIn = canAct && player.stack > 0 &&
        (state.currentBet === 0 || maxTarget <= state.currentBet || allInAsRaise);

      return {
        isTurn: canAct,
        playerId: player.id,
        phase: state.phase,
        toCall: toCall,
        callAmount: Math.min(toCall, player.stack),
        canCheck: canCheck,
        canCall: canCall,
        canFold: canAct,
        canBet: canBet,
        canRaise: canRaise,
        canAllIn: canAllIn,
        minBetTo: minBetTo,
        maxBetTo: canBet ? maxTarget : 0,
        minRaiseTo: minRaiseTo,
        maxRaiseTo: canRaise ? maxTarget : 0,
        raiseAllInOnly: raiseAllInOnly,
        allInAmount: player.stack,
        maxTarget: maxTarget,
        playerBet: player.streetBet,
        currentBet: state.currentBet,
        lastRaiseSize: state.lastRaiseSize,
        pot: pot,
        potOdds: toCall > 0 ? toCall / (pot + toCall) : 0,
        bigBlind: state.bigBlind
      };
    }

    function commitChips(player, amount) {
      const paid = Math.min(Math.max(0, Math.round(amount)), player.stack);
      player.stack -= paid;
      player.streetBet += paid;
      player.totalBet += paid;

      if (player.stack === 0) {
        player.allIn = true;
      }

      return paid;
    }

    function setLastAction(player, kind, amount, allIn) {
      let text;
      switch (kind) {
        case 'fold': text = 'Fold'; break;
        case 'check': text = 'Pasa'; break;
        case 'call': text = allIn ? 'All-in' : 'Iguala ' + formatChips(amount); break;
        case 'bet': text = allIn ? 'All-in' : 'Apuesta ' + formatChips(amount); break;
        case 'raise': text = allIn ? 'All-in' : 'Sube a ' + formatChips(amount); break;
        default: text = ''; break;
      }
      player.lastAction = text;
    }

    function describeAction(player, kind, amount, paid, allIn) {
      const name = player.name;

      switch (kind) {
        case 'fold':
          return name + ' se retira.';
        case 'check':
          return name + ' pasa.';
        case 'call':
          if (allIn) {
            return name + ' va all-in para igualar ' + formatChips(paid) + '.';
          }
          return name + ' iguala ' + formatChips(paid) + '.';
        case 'bet':
          if (allIn) {
            return name + ' va all-in apostando ' + formatChips(amount) + '.';
          }
          return name + ' apuesta ' + formatChips(amount) + '.';
        case 'raise':
          if (allIn) {
            return name + ' va all-in subiendo a ' + formatChips(amount) + '.';
          }
          return name + ' sube a ' + formatChips(amount) + '.';
        default:
          return name + ' actúa.';
      }
    }

    /**
     * Aplica una agresión (apuesta o subida) y actualiza la reapertura de la
     * ronda. Una subida all-in inferior al mínimo no reabre la acción para
     * quien ya había actuado.
     */
    function applyAggression(player, kind, target, previousCurrentBet) {
      const isFullBet = kind === 'bet' && target >= state.bigBlind;
      const increment = kind === 'bet' ? target : target - previousCurrentBet;
      const isFullRaise = kind === 'raise' && increment >= state.lastRaiseSize;

      state.currentBet = target;
      state.lastAggressorIndex = player.seatIndex;

      if (isFullBet || isFullRaise) {
        state.lastRaiseSize = increment;
        players.forEach(function (other) {
          if (other.id === player.id) return;
          if (other.inHand && !other.folded && !other.allIn) {
            other.hasActed = false;
            other.canRaise = true;
          }
        });
      } else {
        // Apuesta/subida corta all-in: se puede pagar, pero no re-abrir.
        players.forEach(function (other) {
          if (other.id === player.id) return;
          if (other.inHand && !other.folded && !other.allIn && other.hasActed) {
            other.canRaise = false;
          }
        });
      }

      player.hasActed = true;
    }

    function trackHeroAction(player, kind, paid) {
      if (player.type !== 'human') return;

      const stats = state.heroStats;
      const isAggressive = kind === 'bet' || kind === 'raise';
      const street = state.phase;

      if (street === PHASES.PREFLOP && paid > 0) {
        stats.vpip = true;
      }
      if (street === PHASES.PREFLOP && isAggressive) {
        stats.pfr = true;
      }
      if (isAggressive) {
        stats.aggressiveActions += 1;
      }
      if (kind === 'call') {
        stats.calls += 1;
      }
    }

    /**
     * Ejecuta una acción. Las cantidades de bet/raise son el TOTAL al que
     * queda la apuesta de calle del jugador (no el incremento).
     */
    function act(playerId, actionType, amount) {
      if (!isBettingPhase()) {
        return { ok: false, error: 'No hay una ronda de apuestas activa.' };
      }

      const player = getPlayer(playerId);
      if (!player) return { ok: false, error: 'Jugador desconocido.' };

      if (state.currentPlayerIndex !== player.seatIndex) {
        return { ok: false, error: 'No es el turno de ' + player.name + '.' };
      }

      const legal = getLegalActions(playerId);
      if (!legal || !legal.isTurn) {
        return { ok: false, error: 'El jugador no puede actuar ahora.' };
      }

      const rawType = String(actionType || '').toLowerCase();
      const type = rawType === 'all-in' ? 'allin' : rawType;
      const previousCurrentBet = state.currentBet;
      const phaseAtAction = state.phase;

      let kind = type;
      let target = 0;
      let paid = 0;
      let allIn = false;

      if (type === 'fold') {
        player.folded = true;
        player.hasActed = true;
        setLastAction(player, 'fold', 0, false);
        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: 'fold',
          amount: 0,
          description: describeAction(player, 'fold', 0, 0, false)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      if (type === 'check') {
        if (!legal.canCheck) {
          return { ok: false, error: 'No puedes pasar: hay una apuesta pendiente.' };
        }
        player.hasActed = true;
        setLastAction(player, 'check', 0, false);
        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: 'check',
          amount: 0,
          description: describeAction(player, 'check', 0, 0, false)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      if (type === 'call') {
        if (!legal.canCall) {
          return { ok: false, error: 'No hay apuesta que igualar.' };
        }

        paid = commitChips(player, legal.callAmount);
        allIn = player.allIn;
        kind = 'call';
        target = player.streetBet;
        player.hasActed = true;
        trackHeroAction(player, kind, paid);
        setLastAction(player, kind, paid, allIn);
        state.pot = currentPot();

        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: 'call',
          amount: paid,
          allIn: allIn,
          toCall: legal.toCall,
          description: describeAction(player, 'call', target, paid, allIn)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      if (type === 'bet') {
        if (!legal.canBet) {
          return { ok: false, error: 'No puedes apostar en esta situación.' };
        }

        const requested = toInt(amount, 0);
        if (requested <= 0) {
          return { ok: false, error: 'La apuesta debe ser mayor que cero.' };
        }
        if (requested > legal.maxBetTo) {
          return { ok: false, error: 'La apuesta supera tu stack.' };
        }

        target = requested;
        allIn = target === legal.maxBetTo;

        if (target < legal.maxBetTo && target < state.bigBlind) {
          return { ok: false, error: 'La apuesta mínima es la ciega grande (' + state.bigBlind + ').' };
        }

        paid = commitChips(player, target - player.streetBet);
        allIn = player.allIn;
        kind = 'bet';
        trackHeroAction(player, kind, paid);
        applyAggression(player, kind, target, previousCurrentBet);
        state.pot = currentPot();
        setLastAction(player, kind, target, allIn);

        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: 'bet',
          amount: target,
          paid: paid,
          allIn: allIn,
          description: describeAction(player, 'bet', target, paid, allIn)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      if (type === 'raise') {
        if (!legal.canRaise) {
          return { ok: false, error: 'No puedes subir ahora.' };
        }

        const requested = toInt(amount, 0);
        if (requested <= state.currentBet) {
          return { ok: false, error: 'La subida debe superar la apuesta actual.' };
        }
        if (requested > legal.maxRaiseTo) {
          return { ok: false, error: 'La subida supera tu stack.' };
        }

        target = requested;
        allIn = target === legal.maxRaiseTo;
        const minimumFullRaise = state.currentBet + state.lastRaiseSize;

        // Una subida corta solo se permite si es all-in.
        if (target < minimumFullRaise && !allIn) {
          return {
            ok: false,
            error: 'La subida mínima es a ' + minimumFullRaise + ' fichas.'
          };
        }

        paid = commitChips(player, target - player.streetBet);
        allIn = player.allIn;
        kind = 'raise';
        trackHeroAction(player, kind, paid);
        applyAggression(player, kind, target, previousCurrentBet);
        state.pot = currentPot();
        setLastAction(player, kind, target, allIn);

        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: 'raise',
          amount: target,
          paid: paid,
          allIn: allIn,
          description: describeAction(player, 'raise', target, paid, allIn)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      if (type === 'allin') {
        if (!legal.canAllIn || player.stack <= 0) {
          return { ok: false, error: 'No puedes ir all-in en esta situación.' };
        }

        target = player.streetBet + player.stack;
        allIn = true;

        if (target <= state.currentBet) {
          // All-in por menos de lo que hay que igualar: es un call.
          paid = commitChips(player, player.stack);
          kind = 'call';
          player.hasActed = true;
          trackHeroAction(player, kind, paid);
          setLastAction(player, kind, paid, true);
          state.pot = currentPot();

          pushEvent('action', {
            playerId: player.id,
            playerName: player.name,
            action: 'call',
            allIn: true,
            amount: paid,
            toCall: legal.toCall,
            description: describeAction(player, 'call', target, paid, true)
          });

          progressAfterAction();
          return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
        }

        if (state.currentBet === 0) {
          kind = 'bet';
          if (!legal.canBet) {
            return { ok: false, error: 'No puedes apostar all-in.' };
          }
        } else {
          kind = 'raise';
          if (!legal.canRaise) {
            return { ok: false, error: 'Una subida corta previa no te permite volver a subir.' };
          }
        }

        paid = commitChips(player, target - player.streetBet);
        trackHeroAction(player, kind, paid);
        applyAggression(player, kind, target, previousCurrentBet);
        state.pot = currentPot();
        setLastAction(player, kind, target, true);

        pushEvent('action', {
          playerId: player.id,
          playerName: player.name,
          action: kind,
          amount: target,
          paid: paid,
          allIn: true,
          description: describeAction(player, kind, target, paid, true)
        });

        progressAfterAction();
        return { ok: true, handEnded: state.phase === PHASES.COMPLETE };
      }

      return { ok: false, error: 'Acción desconocida: ' + actionType + '.' };
    }

    function resetBettingForStreet() {
      state.currentBet = 0;
      state.lastRaiseSize = state.bigBlind;
      state.lastAggressorIndex = -1;
      state.currentPlayerIndex = -1;

      players.forEach(function (player) {
        player.streetBet = 0;
        player.hasActed = false;
        player.canRaise = true;
      });
    }

    function dealStreet(nextPhase) {
      // Se quema una carta antes del flop, turn y river (regla habitual).
      state.deck.shift();

      let cards;
      if (nextPhase === PHASES.FLOP) {
        cards = state.deck.splice(0, 3);
      } else {
        cards = state.deck.splice(0, 1);
      }

      if (cards.length !== (nextPhase === PHASES.FLOP ? 3 : 1)) {
        throw new Error('Baraja insuficiente para completar el board');
      }

      state.phase = nextPhase;
      state.community = state.community.concat(cards);
      resetBettingForStreet();

      const label = nextPhase === PHASES.FLOP
        ? 'Flop'
        : nextPhase === PHASES.TURN ? 'Turn' : 'River';

      pushEvent('street', {
        description: label + ': ' + cards.map(function (card) { return card.text; }).join(' '),
        streetLabel: label,
        cards: cards.slice()
      });
    }

    function nextStreet(currentPhase) {
      switch (currentPhase) {
        case PHASES.PREFLOP: return PHASES.FLOP;
        case PHASES.FLOP: return PHASES.TURN;
        case PHASES.TURN: return PHASES.RIVER;
        default: return null;
      }
    }

    function findFirstPostflopActor() {
      const alive = players.filter(function (player) {
        return player.inHand && !player.folded && !player.allIn && player.stack > 0;
      });

      if (alive.length === 0) return -1;

      // En heads-up el botón (SB) actúa primero después del flop.
      if (state.handPlayerCount === 2) {
        const button = players[state.buttonIndex];
        if (button && alive.some(function (player) { return player.id === button.id; })) {
          return button.seatIndex;
        }
        return alive[0].seatIndex;
      }

      const index = nextSeatFrom((state.buttonIndex + 1) % players.length, function (player) {
        return player.inHand && !player.folded && !player.allIn && player.stack > 0;
      });

      return index;
    }

    /**
     * Reparte las calles restantes sin más apuestas (todos all-in o solo un
     * jugador con fichas). Después va al showdown.
     */
    function runoutToShowdown() {
      let guard = 0;

      while (state.community.length < 5) {
        const next = nextStreet(state.phase);
        if (!next) break;
        dealStreet(next);

        guard += 1;
        if (guard > 4) throw new Error('Bucle inesperado repartiendo el board');
      }

      state.currentPlayerIndex = -1;
      showdown();
    }

    function advanceStreet() {
      const next = nextStreet(state.phase);
      if (!next) {
        showdown();
        return;
      }

      dealStreet(next);

      const alive = players.filter(function (player) {
        return player.inHand && !player.folded;
      });
      const ableToAct = alive.filter(function (player) {
        return !player.allIn && player.stack > 0;
      });

      if (ableToAct.length < 2) {
        runoutToShowdown();
        return;
      }

      const first = findFirstPostflopActor();
      if (first < 0) {
        runoutToShowdown();
        return;
      }

      state.currentPlayerIndex = first;
    }

    function progressAfterAction() {
      const alive = players.filter(function (player) {
        return player.inHand && !player.folded;
      });

      if (alive.length <= 1) {
        endByFold(alive[0] || null);
        return;
      }

      if (bettingRoundComplete()) {
        if (state.phase === PHASES.RIVER) {
          showdown();
        } else {
          advanceStreet();
        }
        return;
      }

      const next = findNextActor((state.currentPlayerIndex + 1) % players.length);
      if (next < 0) {
        // Medida de seguridad para no bloquear la partida. En condiciones
        // normales findNextActor siempre encuentra al jugador que debe actuar.
        const able = alive.filter(function (player) {
          return !player.allIn && player.stack > 0;
        });
        if (able.length < 2) {
          runoutToShowdown();
        } else {
          runoutToShowdown();
        }
        return;
      }

      state.currentPlayerIndex = next;
    }

    /**
     * Devuelve la parte de la apuesta más alta que nadie igualó. Sin este
     * ajuste, una apuesta all-in no igualada acabaría como side pot huérfano.
     */
    function refundUncalledBet() {
      const contributions = players
        .filter(function (player) { return player.totalBet > 0; })
        .map(function (player) { return player.totalBet; })
        .sort(function (a, b) { return b - a; });

      if (contributions.length < 2) return null;

      const top = contributions[0];
      const second = contributions[1];
      if (top <= second) return null;

      const topPlayers = players.filter(function (player) { return player.totalBet === top; });
      if (topPlayers.length !== 1) return null;

      const player = topPlayers[0];
      const excess = top - second;
      if (excess <= 0) return null;

      player.totalBet -= excess;
      player.stack += excess;

      return {
        playerId: player.id,
        playerName: player.name,
        amount: excess
      };
    }

    /** Reparte un bote entre los ganadores, con odd chips al primero a la izquierda del botón. */
    function splitPotAmount(amount, winners) {
      if (winners.length === 0) return [];

      const ordered = [];
      for (let offset = 1; offset <= players.length; offset += 1) {
        const index = (state.buttonIndex + offset) % players.length;
        const winner = winners.find(function (candidate) {
          return candidate.seatIndex === index;
        });
        if (winner) ordered.push(winner);
      }

      // Completa por si algún ganador no se encontró (no debería ocurrir).
      winners.forEach(function (winner) {
        if (ordered.indexOf(winner) === -1) ordered.push(winner);
      });

      const base = Math.floor(amount / ordered.length);
      const remainder = amount % ordered.length;

      return ordered.map(function (winner, index) {
        return {
          player: winner,
          amount: base + (index < remainder ? 1 : 0)
        };
      });
    }

    function comparePlayerHands(a, b) {
      return HandEvaluator.compareResults(a.showdownHand, b.showdownHand);
    }

    function buildHeadline(payouts, winnerTotals) {
      const hero = getPlayer('human');
      const heroPayout = hero ? (payouts[hero.id] || 0) : 0;

      const sorted = Object.keys(winnerTotals)
        .map(function (id) {
          return { player: getPlayer(id), amount: winnerTotals[id] };
        })
        .filter(function (entry) { return entry.player && entry.amount > 0; })
        .sort(function (a, b) { return b.amount - a.amount; });

      if (sorted.length === 0) return 'Mano terminada.';

      const top = sorted[0];
      const tiedAtTop = sorted.filter(function (entry) {
        return entry.amount === top.amount;
      });

      if (tiedAtTop.length > 1) {
        const names = tiedAtTop.map(function (entry) { return entry.player.name; });
        const joined = names.length === 2
          ? names[0] + ' y ' + names[1]
          : names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1];
        return 'Empate: ' + joined + ' ganan ' + formatChips(top.amount) +
          ' fichas cada uno.';
      }

      if (heroPayout > 0 && top.player.id === hero.id) {
        return 'Ganas ' + formatChips(heroPayout) + ' fichas.';
      }
      if (heroPayout > 0) {
        return top.player.name + ' gana ' + formatChips(top.amount) +
          ' fichas; tú ganas ' + formatChips(heroPayout) + '.';
      }
      return top.player.name + ' gana ' + formatChips(top.amount) + ' fichas.';
    }

    function buildSummary(potResults, refund, champion) {
      const phrases = potResults.map(function (pot, index) {
        const label = index === 0 ? 'Bote principal' : pot.label;
        const handLabel = pot.winners[0] ? pot.winners[0].handLabel : null;

        if (pot.winners.length === 1) {
          return label + ': ' + pot.winners[0].name + ' gana ' +
            formatChips(pot.amount) + ' con ' + handLabel + '.';
        }

        if (pot.winners.length > 1) {
          const names = pot.winners.map(function (winner) { return winner.name; });
          const joined = names.length === 2
            ? names[0] + ' y ' + names[1]
            : names.slice(0, -1).join(', ') + ' y ' + names[names.length - 1];
          return label + ': ' + joined + ' empatan ' + formatChips(pot.amount) +
            ' con ' + handLabel + '.';
        }

        return label + ': bote sin ganador.';
      });

      if (refund && refund.amount > 0) {
        phrases.push('Se devolvieron ' + formatChips(refund.amount) +
          ' fichas a ' + refund.playerName + ' por una apuesta no igualada.');
      }

      if (champion) {
        phrases.push(champion.name + ' es el campeón del torneo.');
      }

      return phrases.join(' ');
    }

    /**
     * Reparte el bote en showdown. Maneja side pots, empates y odd chips.
     */
    function showdown() {
      state.showdownReached = true;
      state.phase = PHASES.SHOWDOWN;
      state.currentPlayerIndex = -1;
      state.currentBet = 0;

      const alive = players.filter(function (player) {
        return player.inHand && !player.folded;
      });

      if (alive.length === 0) {
        // Situación imposible en una partida válida.
        state.phase = PHASES.COMPLETE;
        return;
      }

      if (state.community.length !== 5) {
        throw new Error('Showdown sin cinco cartas comunitarias');
      }

      alive.forEach(function (player) {
        player.showdownHand = HandEvaluator.evaluateHand(
          player.holeCards.concat(state.community)
        );
      });

      const refund = refundUncalledBet();
      const rawPots = calculatePots(players);
      const payouts = {};
      const winnerTotals = {};
      const potResults = [];
      const winningCodes = [];

      rawPots.forEach(function (pot, index) {
        const eligible = pot.eligibleIds
          .map(function (id) { return getPlayer(id); })
          .filter(function (player) {
            return player && player.inHand && !player.folded;
          });

        if (eligible.length === 0) return;

        let best = eligible[0];
        for (let i = 1; i < eligible.length; i += 1) {
          if (comparePlayerHands(eligible[i], best) > 0) {
            best = eligible[i];
          }
        }

        const winners = eligible.filter(function (player) {
          return HandEvaluator.compareResults(player.showdownHand, best.showdownHand) === 0;
        });

        const shares = splitPotAmount(pot.amount, winners);
        const label = index === 0 ? 'Bote principal' : 'Side pot ' + index;

        const winnerData = shares.map(function (share) {
          const winner = share.player;
          winner.stack += share.amount;
          winner.isWinner = true;
          payouts[winner.id] = (payouts[winner.id] || 0) + share.amount;
          winnerTotals[winner.id] = (winnerTotals[winner.id] || 0) + share.amount;

          winner.showdownHand.bestFive.forEach(function (card) {
            if (winningCodes.indexOf(card.code) === -1) winningCodes.push(card.code);
          });

          return {
            playerId: winner.id,
            name: winner.name,
            amount: share.amount,
            handLabel: winner.showdownHand.handLabel
          };
        });

        potResults.push({
          label: label,
          amount: pot.amount,
          eligibleIds: pot.eligibleIds.slice(),
          winnerIds: winners.map(function (winner) { return winner.id; }),
          winners: winnerData
        });
      });

      state.pots = potResults;
      state.winningCards = winningCodes;
      state.finalPot = potResults.reduce(function (total, pot) {
        return total + pot.amount;
      }, 0);
      state.pot = state.finalPot;

      const summary = buildSummary(potResults, refund, null);
      const headline = buildHeadline(payouts, winnerTotals);

      finishHand({
        summary: summary,
        headline: headline,
        payouts: payouts,
        potResults: potResults,
        showdown: true,
        refund: refund
      });
    }

    /** La mano termina porque todos menos uno se retiraron. */
    function endByFold(winner) {
      if (!winner) {
        state.phase = PHASES.COMPLETE;
        return;
      }

      const pot = currentPot();
      winner.stack += pot;
      winner.isWinner = true;
      state.finalPot = pot;
      state.pot = pot;
      state.showdownReached = false;
      state.winningCards = [];

      const payouts = {};
      payouts[winner.id] = pot;

      const potResults = [{
        label: 'Bote principal',
        amount: pot,
        eligibleIds: [winner.id],
        winnerIds: [winner.id],
        winners: [{
          playerId: winner.id,
          name: winner.name,
          amount: pot,
          handLabel: null
        }]
      }];

      const summary = winner.name + ' gana ' + formatChips(pot) +
        ' fichas; el resto se retiró.';
      const headline = buildHeadline(payouts, payouts);

      finishHand({
        summary: summary,
        headline: headline,
        payouts: payouts,
        potResults: potResults,
        showdown: false,
        refund: null
      });
    }

    /** Cierra la mano, actualiza el torneo y crea el registro para la UI. */
    function finishHand(params) {
      state.phase = PHASES.COMPLETE;
      state.currentPlayerIndex = -1;
      state.currentBet = 0;

      const hero = getPlayer('human');
      state.heroStats.showdown = Boolean(
        params.showdown && hero && hero.inHand && !hero.folded
      );
      state.heroStats.won = Boolean(hero && params.payouts[hero.id] > 0);

      let champion = null;
      let summary = params.summary;

      if (state.mode === MODES.TOURNAMENT) {
        players.forEach(function (player) {
          if (player.stack <= 0) player.eliminated = true;
        });

        const remaining = players.filter(function (player) { return player.stack > 0; });
        if (remaining.length === 1) {
          state.tournamentOver = true;
          state.champion = remaining[0];
          champion = remaining[0];
          summary += ' ' + champion.name + ' es el campeón del torneo.';
        }
      }

      state.pot = state.finalPot;

      pushEvent('result', {
        description: summary,
        headline: params.headline,
        showdown: params.showdown,
        pots: params.potResults,
        championId: champion ? champion.id : null
      });

      const result = buildHandResult({
        summary: summary,
        headline: params.headline,
        payouts: params.payouts,
        potResults: params.potResults,
        showdown: params.showdown,
        refund: params.refund,
        champion: champion
      });

      state.handResult = result;
      state.handRecord = result;

      // Las contribuciones ya se repartieron. Se limpian para que la suma de
      // stacks sea siempre la fuente de verdad entre manos.
      players.forEach(function (player) {
        player.streetBet = 0;
        player.totalBet = 0;
      });

      return result;
    }

    function buildHandResult(params) {
      const hero = getPlayer('human');
      const startingStacks = {};
      const endingStacks = {};

      const playerRecords = players.map(function (player) {
        startingStacks[player.id] = player.stackAtHandStart;
        endingStacks[player.id] = player.stack;

        return {
          id: player.id,
          name: player.name,
          avatar: player.avatar,
          type: player.type,
          personality: player.personality,
          seatIndex: player.seatIndex,
          startingStack: player.stackAtHandStart,
          endingStack: player.stack,
          net: player.stack - player.stackAtHandStart,
          stack: player.stack,
          inHand: player.inHand,
          folded: player.folded,
          allIn: player.allIn,
          eliminated: Boolean(player.eliminated),
          isWinner: Boolean(player.isWinner),
          payout: params.payouts[player.id] || 0,
          holeCards: player.holeCards.slice(),
          bestFive: player.showdownHand ? player.showdownHand.bestFive.slice() : [],
          handLabel: player.showdownHand ? player.showdownHand.handLabel : null,
          categoryName: player.showdownHand ? player.showdownHand.categoryName : null
        };
      });

      const winnerTotals = {};
      params.potResults.forEach(function (pot) {
        pot.winners.forEach(function (winner) {
          winnerTotals[winner.playerId] = (winnerTotals[winner.playerId] || 0) + winner.amount;
        });
      });

      const winners = Object.keys(winnerTotals).map(function (id) {
        const player = getPlayer(id);
        return {
          playerId: id,
          name: player ? player.name : id,
          amount: winnerTotals[id],
          handLabel: player && player.showdownHand ? player.showdownHand.handLabel : null
        };
      }).sort(function (a, b) { return b.amount - a.amount; });

      return {
        id: state.handId,
        handNumber: state.handNumber,
        mode: state.mode,
        level: state.level,
        blinds: { small: state.smallBlind, big: state.bigBlind },
        buttonPlayerId: players[state.buttonIndex] ? players[state.buttonIndex].id : null,
        board: state.community.slice(),
        players: playerRecords,
        events: state.events.slice(),
        pots: params.potResults.map(function (pot) { return Object.assign({}, pot); }),
        winners: winners,
        winningCardCodes: state.winningCards.slice(),
        finalPot: state.finalPot,
        showdown: params.showdown,
        summary: params.summary,
        headline: params.headline,
        uncalledRefund: params.refund,
        championId: params.champion ? params.champion.id : (state.champion ? state.champion.id : null),
        tournamentOver: state.tournamentOver,
        heroId: hero ? hero.id : null,
        heroInHand: Boolean(hero && hero.inHand),
        heroFolded: Boolean(hero && hero.folded),
        heroWon: Boolean(hero && params.payouts[hero.id] > 0),
        heroPayout: hero ? (params.payouts[hero.id] || 0) : 0,
        heroNet: hero ? hero.stack - hero.stackAtHandStart : 0,
        heroShowdown: state.heroStats.showdown,
        heroVPIP: state.heroStats.vpip,
        heroPFR: state.heroStats.pfr,
        heroAggressiveActions: state.heroStats.aggressiveActions,
        heroCalls: state.heroStats.calls,
        startingStacks: startingStacks,
        endingStacks: endingStacks
      };
    }

    /** Snapshot ligero para localStorage (nunca incluye cartas ni la baraja). */
    function getTableSnapshot() {
      return {
        version: 1,
        timestamp: Date.now(),
        config: Object.assign({}, config),
        mode: state.mode,
        buttonIndex: state.buttonIndex,
        handNumber: state.handNumber,
        level: state.level,
        tournamentOver: state.tournamentOver,
        championId: state.champion ? state.champion.id : null,
        players: players.map(function (player) {
          return {
            id: player.id,
            name: player.name,
            avatar: player.avatar,
            stack: player.stack,
            personality: player.personality
          };
        })
      };
    }

    return {
      state: state,
      startHand: startHand,
      act: act,
      getLegalActions: getLegalActions,
      getCurrentPlayer: getCurrentPlayer,
      getPlayer: getPlayer,
      getOpponentsInHand: getOpponentsInHand,
      getPot: function () {
        return state.phase === PHASES.COMPLETE ? state.pot : currentPot();
      },
      isBettingPhase: isBettingPhase,
      getTableSnapshot: getTableSnapshot,
      getLastHandResult: function () { return state.handRecord; },
      getBlinds: function () {
        return {
          small: state.smallBlind,
          big: state.bigBlind,
          level: state.level
        };
      }
    };
  }

  return {
    PHASES: PHASES,
    MODES: MODES,
    DEFAULT_CONFIG: DEFAULT_CONFIG,
    AI_ROSTER: AI_ROSTER,
    createGame: createGame,
    calculatePots: calculatePots,
    normalizeConfig: normalizeConfig,
    formatChips: formatChips
  };
});
