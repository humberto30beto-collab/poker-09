/*
 * ai.js
 * ---------------------------------------------------------------------------
 * Oponentes controlados por IA y cálculo de equidad.
 *
 * La equidad se estima por Monte Carlo: se reparten manos aleatorias a los
 * rivales y se completa el board muchas veces. La IA nunca ve las cartas
 * reales de los demás; solo conoce sus propias cartas y las comunitarias.
 *
 * Cada personalidad combina:
 *  - Umbral de valor (qué tan fuerte debe ser una mano para apostar).
 *  - Agresividad (frecuencia de subida).
 *  - Tolerancia para pagar (pot odds ajustadas).
 *  - Frecuencia de farol.
 *  - Tamaño de apuesta preferido.
 *
 * La posición y el historial del jugador humano se incorporan como ajustes.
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
    root.Poker.AI = factory(Deck, HandEvaluator);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Deck, HandEvaluator) {
  'use strict';

  if (!Deck || !HandEvaluator) {
    throw new Error('ai.js requiere deck.js y handEvaluator.js');
  }

  /**
   * Ajustes por personalidad:
   *  valueEdge  -> ventaja mínima sobre la equidad "justa" para apostar.
   *  raiseEdge  -> ventaja mínima para subir frente a una apuesta.
   *  callMargin -> margen que suma/resta a las pot odds para pagar.
   *  bluff      -> frecuencia base de farol.
   *  sizing     -> fracción del bote preferida.
   */
  const PERSONALITIES = {
    tag: {
      id: 'tag',
      label: 'TAG · Tight-aggressive',
      shortLabel: 'TAG',
      description: 'Juega pocas manos, pero las juega con agresividad.',
      aggression: 0.78,
      valueEdge: 0.14,
      raiseEdge: 0.17,
      callMargin: 0.015,
      bluff: 0.10,
      sizing: 0.66
    },
    'loose-passive': {
      id: 'loose-passive',
      label: 'Loose-passive',
      shortLabel: 'Loose-passive',
      description: 'Entra en muchas manos y paga más de lo que sube.',
      aggression: 0.28,
      valueEdge: 0.19,
      raiseEdge: 0.24,
      callMargin: -0.045,
      bluff: 0.035,
      sizing: 0.52
    },
    maniac: {
      id: 'maniac',
      label: 'Maniac',
      shortLabel: 'Maniac',
      description: 'Muy agresivo, con faroles frecuentes y apuestas grandes.',
      aggression: 0.94,
      valueEdge: 0.06,
      raiseEdge: 0.09,
      callMargin: -0.075,
      bluff: 0.30,
      sizing: 0.86
    },
    rock: {
      id: 'rock',
      label: 'Roca',
      shortLabel: 'Roca',
      description: 'Muy selectivo; solo sigue con manos fuertes.',
      aggression: 0.56,
      valueEdge: 0.22,
      raiseEdge: 0.27,
      callMargin: 0.075,
      bluff: 0.012,
      sizing: 0.72
    }
  };

  const DIFFICULTY = {
    easy: {
      label: 'Fácil',
      noise: 0.11,
      mistake: 0.12,
      positionSkill: 0.15,
      bluffFactor: 0.60,
      iterations: 70,
      callDiscipline: -0.035
    },
    medium: {
      label: 'Medio',
      noise: 0.055,
      mistake: 0.035,
      positionSkill: 0.65,
      bluffFactor: 1,
      iterations: 130,
      callDiscipline: 0.005
    },
    hard: {
      label: 'Difícil',
      noise: 0.022,
      mistake: 0.008,
      positionSkill: 1,
      bluffFactor: 1.18,
      iterations: 200,
      callDiscipline: 0.02
    }
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function getPersonality(id) {
    return PERSONALITIES[id] || PERSONALITIES.tag;
  }

  function getPersonalityLabel(id) {
    return getPersonality(id).label;
  }

  function getDifficulty(id) {
    return DIFFICULTY[id] || DIFFICULTY.medium;
  }

  /**
   * Equity aproximada contra N rivales con manos aleatorias.
   * Devuelve un valor 0..1 (incluye la parte proporcional de los empates).
   *
   * @param {Array} holeCards 2 cartas propias
   * @param {Array} board 0..5 cartas comunitarias
   * @param {number} opponentCount rivales activos
   * @param {number} iterations número de simulaciones
   * @param {Function} rng generador aleatorio inyectable
   */
  function estimateEquity(holeCards, board, opponentCount, iterations, rng) {
    if (!Array.isArray(holeCards) || holeCards.length !== 2) return 0;

    const opponents = Math.max(0, Math.floor(opponentCount || 0));
    if (opponents === 0) return 1;

    const boardCards = Array.isArray(board) ? board : [];
    const missingBoard = 5 - boardCards.length;
    if (missingBoard < 0) throw new Error('El board no puede tener más de 5 cartas');

    const random = typeof rng === 'function' ? rng : Math.random;
    const samples = clamp(Math.floor(iterations || 150), 20, 2000);

    const knownCodes = {};
    holeCards.concat(boardCards).forEach(function (card) {
      knownCodes[card.code] = true;
    });

    const basePool = Deck.createDeck().filter(function (card) {
      return !knownCodes[card.code];
    });

    const needed = opponents * 2 + missingBoard;
    if (basePool.length < needed) {
      throw new Error('No hay cartas suficientes para simular la equidad');
    }

    let share = 0;

    for (let sample = 0; sample < samples; sample += 1) {
      const pool = basePool.slice();

      // Barajado parcial: solo extraemos las cartas que hacen falta.
      for (let i = 0; i < needed; i += 1) {
        const j = i + Math.floor(random() * (pool.length - i));
        const tmp = pool[i];
        pool[i] = pool[j];
        pool[j] = tmp;
      }

      const opponentHands = [];
      let cursor = 0;
      for (let opponent = 0; opponent < opponents; opponent += 1) {
        opponentHands.push([pool[cursor], pool[cursor + 1]]);
        cursor += 2;
      }

      const completedBoard = boardCards.concat(pool.slice(cursor, cursor + missingBoard));
      const heroHand = HandEvaluator.evaluateHand(holeCards.concat(completedBoard));

      let bestScore = heroHand;
      let tied = 1;
      let heroLost = false;

      for (let opponent = 0; opponent < opponentHands.length; opponent += 1) {
        const rival = HandEvaluator.evaluateHand(
          opponentHands[opponent].concat(completedBoard)
        );
        const comparison = HandEvaluator.compareResults(rival, bestScore);

        if (comparison > 0) {
          heroLost = true;
          break;
        }
        if (comparison === 0) {
          tied += 1;
        }
      }

      if (!heroLost) {
        share += 1 / tied;
      }
    }

    return share / samples;
  }

  /**
   * Posición relativa entre los jugadores que siguen en la mano.
   * 0 = primera posición, 1 = última posición (botón).
   */
  function getPositionScore(game, player) {
    const state = game.state;
    const alive = state.players.filter(function (candidate) {
      return candidate.inHand && !candidate.folded;
    });

    if (alive.length <= 1) return 0.5;

    const ordered = [];
    for (let offset = 1; offset <= state.players.length; offset += 1) {
      const index = (state.buttonIndex + offset) % state.players.length;
      const candidate = state.players[index];
      if (candidate.inHand && !candidate.folded) {
        ordered.push(candidate);
      }
    }

    const index = ordered.findIndex(function (candidate) {
      return candidate.id === player.id;
    });

    if (index < 0) return 0.5;
    return index / (ordered.length - 1);
  }

  /**
   * Ajuste basado en el historial del humano. Si el jugador se retira mucho,
   * la IA farolea más; si es muy agresiva, se vuelve más prudente.
   */
  function getHeroAdjustment(options) {
    const profile = options && options.heroStats;
    const adjustment = {
      bluffFactor: 1,
      trapChance: 0.07
    };

    if (!profile || !profile.handsPlayed || profile.handsPlayed < 5) {
      return adjustment;
    }

    if (profile.vpip < 0.22) {
      adjustment.bluffFactor *= 1.28;
      adjustment.trapChance += 0.03;
    }
    if (profile.vpip > 0.55) {
      adjustment.bluffFactor *= 0.72;
    }
    if (profile.aggression > 1.8) {
      adjustment.bluffFactor *= 0.78;
      adjustment.trapChance += 0.05;
    }
    if (profile.pfr > 0.45) {
      adjustment.bluffFactor *= 0.88;
    }

    return adjustment;
  }

  function roundChips(value) {
    return Math.max(1, Math.round(value));
  }

  /**
   * Construye una apuesta/subida legal con un tamaño coherente.
   * Si el stack queda muy comprometido, prefiere all-in.
   */
  function buildAggressiveAction(game, legal, style, equity, rng, state) {
    const isOpeningBet = legal.currentBet === 0;
    const phase = state.phase;

    if (isOpeningBet) {
      if (!legal.canBet) return null;
      if (legal.minBetTo >= legal.maxBetTo) {
        return { type: 'allin' };
      }

      let target = legal.pot * style.sizing;
      if (equity > 0.78) target *= 1.18;
      if (phase === 'flop') target *= 0.95;
      target = roundChips(target);
      target = Math.max(legal.minBetTo, Math.min(legal.maxBetTo, target));

      if (target >= legal.maxBetTo * 0.88) {
        return { type: 'allin' };
      }
      return { type: 'bet', amount: target };
    }

    if (!legal.canRaise) return null;
    if (legal.raiseAllInOnly) {
      return { type: 'allin' };
    }

    let target;
    if (phase === 'preflop') {
      // Apertura estándar: 2.6x - 3.4x la apuesta actual.
      target = legal.currentBet * (2.6 + rng() * 0.8);
    } else {
      target = legal.currentBet + legal.pot * (0.55 + style.sizing * 0.45);
    }

    target = roundChips(target);
    target = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, target));

    if (target >= legal.maxRaiseTo * 0.9) {
      return { type: 'allin' };
    }
    return { type: 'raise', amount: target };
  }

  /** Decisión deliberadamente imperfecta para el nivel fácil. */
  function chooseMistake(legal, rng) {
    if (legal.canCheck && legal.canBet && legal.minBetTo < legal.maxBetTo) {
      const target = Math.min(
        legal.maxBetTo,
        Math.max(legal.minBetTo, roundChips(legal.pot * (0.25 + rng() * 0.6)))
      );
      return rng() < 0.5
        ? { type: 'check' }
        : { type: 'bet', amount: target };
    }

    if (legal.canCheck) return { type: 'check' };

    if (legal.canCall) {
      if (legal.toCall > legal.pot * 0.8 && rng() < 0.55) {
        return { type: 'fold' };
      }
      return { type: 'call' };
    }

    return { type: 'fold' };
  }

  /**
   * Decide la acción de un jugador IA.
   * @returns {{type:string, amount?:number}|null}
   */
  function decide(game, player, options) {
    const opts = options || {};
    const legal = game.getLegalActions(player.id);
    if (!legal || !legal.isTurn) return null;

    const state = game.state;
    const difficulty = getDifficulty(opts.difficulty || state.config.difficulty);
    const style = getPersonality(player.personality);
    const rng = typeof opts.rng === 'function' ? opts.rng : Math.random;

    const opponents = game.getOpponentsInHand(player.id).length;
    const rawEquity = estimateEquity(
      player.holeCards,
      state.community,
      opponents,
      difficulty.iterations,
      rng
    );

    const position = getPositionScore(game, player);
    const positionBoost = (position - 0.5) * 0.045 * difficulty.positionSkill;
    const noise = (rng() - 0.5) * difficulty.noise;
    const equity = clamp(rawEquity + positionBoost + noise, 0.01, 0.99);
    const fairShare = 1 / (opponents + 1);
    const heroAdjustment = getHeroAdjustment(opts);

    // En fácil hay un pequeño porcentaje de decisiones voluntariamente malas.
    if (opts.difficulty === 'easy' && rng() < difficulty.mistake) {
      return chooseMistake(legal, rng);
    }

    // Sin apuesta pendiente: check/bet o, si ya igualó (opción de la BB), subir.
    if (legal.toCall === 0) {
      const canAggress = legal.canBet || legal.canRaise;

      if (!canAggress) {
        return { type: 'check' };
      }

      const positionValueBonus = Math.max(0, positionBoost) * 0.8;
      const requiredEdge = Math.max(
        0.055,
        style.valueEdge - positionValueBonus - (opts.difficulty === 'hard' ? 0.01 : 0)
      );
      const edge = equity - fairShare;
      const wantsValue = equity > 0.32 && edge >= requiredEdge;

      // Slowplay ocasional con manos monstruo, sobre todo en difícil.
      const trap = wantsValue && equity > 0.82 &&
        rng() < heroAdjustment.trapChance * (opts.difficulty === 'hard' ? 1.5 : 1);

      const bluffFrequency = style.bluff *
        difficulty.bluffFactor *
        heroAdjustment.bluffFactor *
        (position > 0.55 ? 1.2 : 0.9) *
        (opponents > 2 ? 0.6 : 1);

      const wantsBluff = !wantsValue &&
        equity > 0.18 &&
        rng() < bluffFrequency;

      if (!trap && (wantsValue || wantsBluff)) {
        const aggressive = buildAggressiveAction(
          game,
          legal,
          style,
          equity,
          rng,
          state
        );
        if (aggressive) return aggressive;
      }

      return { type: 'check' };
    }

    // Frente a una apuesta: comparar equidad con pot odds y personalidad.
    const potOdds = legal.potOdds;
    const commitment = legal.toCall / Math.max(1, player.stack);
    const requiredEquity = clamp(
      potOdds +
        style.callMargin +
        difficulty.callDiscipline +
        commitment * 0.055 -
        positionBoost * 0.45,
      0.03,
      0.92
    );

    const raiseThreshold = Math.max(
      0.33,
      fairShare + style.raiseEdge - positionBoost -
        (opts.difficulty === 'hard' ? 0.02 : 0)
    );
    const wantsRaise = legal.canRaise && equity >= raiseThreshold && equity > potOdds + 0.10;

    const bluffRaise = legal.canRaise &&
      !wantsRaise &&
      legal.toCall < legal.pot * 0.35 &&
      rng() < style.bluff * difficulty.bluffFactor * heroAdjustment.bluffFactor * 0.22;

    if ((wantsRaise || bluffRaise) && !(equity > 0.9 && rng() < 0.12)) {
      const aggressive = buildAggressiveAction(
        game,
        legal,
        style,
        equity,
        rng,
        state
      );
      if (aggressive) return aggressive;
    }

    if (equity >= requiredEquity) {
      return { type: 'call' };
    }

    return { type: 'fold' };
  }

  /**
   * Sugerencia didáctica para el modo entrenamiento. No usa la personalidad
   * de la IA: busca una línea estándar basada en equity y pot odds.
   */
  function buildAdvice(game, player, equity) {
    const legal = game.getLegalActions(player.id);
    if (!legal) {
      return {
        title: 'Sin acción disponible',
        detail: 'La mano no está en tu turno.',
        equity: equity,
        potOdds: 0
      };
    }

    const potOdds = legal.potOdds;
    const equityPct = Math.round(equity * 1000) / 10;
    const potOddsPct = Math.round(potOdds * 1000) / 10;
    const opponents = game.getOpponentsInHand(player.id).length;
    const fairShare = 1 / (opponents + 1);

    // En multiway una equidad del 40% puede ser excelente (la parte "justa"
    // sería 20%). Por eso los umbrales se calculan respecto a fairShare.
    if (legal.toCall === 0) {
      const valueThreshold = Math.max(0.42, fairShare + 0.18);
      const controlThreshold = fairShare + 0.06;

      if (equity >= valueThreshold) {
        return {
          title: 'Apostar por valor',
          detail: 'Tu equidad estimada es alta (' + equityPct +
            '%) frente a ' + opponents + ' rivales. Una apuesta de 1/2 a 2/3 del bote construye valor.',
          equity: equity,
          potOdds: potOdds,
          tone: 'aggressive'
        };
      }

      if (equity >= controlThreshold) {
        return {
          title: 'Controlar el bote',
          detail: 'Con ' + equityPct +
            '% de equidad, pasar es razonable si no quieres inflar el bote sin una mano hecha.',
          equity: equity,
          potOdds: potOdds,
          tone: 'neutral'
        };
      }

      return {
        title: 'Pasar',
        detail: 'Con ' + equityPct +
          '% de equidad, no hay motivo para apostar. Pasa y ve una carta gratis.',
        equity: equity,
        potOdds: potOdds,
        tone: 'passive'
      };
    }

    if (equity >= Math.max(0.58, fairShare + 0.22)) {
      return {
        title: 'Subir por valor',
        detail: 'Ganas aproximadamente el ' + equityPct +
          '% frente a los rivales. Subir extrae valor de manos peores.',
        equity: equity,
        potOdds: potOdds,
        tone: 'aggressive'
      };
    }

    if (equity >= potOdds + 0.035) {
      return {
        title: 'Igualar',
        detail: 'Necesitas ' + potOddsPct + '% de equidad por pot odds y tienes ' +
          equityPct + '%. La llamada es rentable a largo plazo.',
        equity: equity,
        potOdds: potOdds,
        tone: 'neutral'
      };
    }

    return {
      title: 'Retirarse',
      detail: 'Necesitas ' + potOddsPct + '% para igualar y tu equidad estimada es ' +
        equityPct + '%. Pagar sería una fuga de fichas.',
      equity: equity,
      potOdds: potOdds,
      tone: 'passive'
    };
  }

  return {
    PERSONALITIES: PERSONALITIES,
    DIFFICULTY: DIFFICULTY,
    getPersonality: getPersonality,
    getPersonalityLabel: getPersonalityLabel,
    getDifficulty: getDifficulty,
    estimateEquity: estimateEquity,
    getPositionScore: getPositionScore,
    decide: decide,
    buildAdvice: buildAdvice
  };
});
