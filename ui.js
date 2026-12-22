/*
 * ui.js
 * ---------------------------------------------------------------------------
 * Capa de presentación. Convierte el estado del motor en la mesa, las cartas,
 * los controles de apuesta, el historial, el entrenador y los modales.
 *
 * La UI no modifica el estado directamente: llama a los callbacks que main.js
 * conecta con el motor, la IA y las estadísticas.
 */
(function (root, factory) {
  'use strict';

  let AI;

  if (typeof module === 'object' && module.exports) {
    AI = require('./ai.js');
    module.exports = factory(AI);
  } else {
    root.Poker = root.Poker || {};
    AI = root.Poker.AI;
    root.Poker.UI = factory(AI);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (AI) {
  'use strict';

  const NUMBER_FORMATTER = new Intl.NumberFormat('es-ES');
  const ONE_DECIMAL = new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1
  });

  const MODE_LABELS = {
    quick: 'Mano rápida',
    training: 'Entrenamiento',
    tournament: 'Torneo'
  };

  const PHASE_LABELS = {
    idle: 'Preparando',
    preflop: 'Preflop',
    flop: 'Flop',
    turn: 'Turn',
    river: 'River',
    showdown: 'Showdown',
    complete: 'Mano terminada'
  };

  const STREET_LABELS = {
    idle: 'Preparando',
    preflop: 'Preflop',
    flop: 'Flop',
    turn: 'Turn',
    river: 'River',
    showdown: 'Showdown',
    complete: 'Resultado'
  };

  const SEAT_LAYOUTS = {
    4: [
      { x: 50, y: 84 },
      { x: 12, y: 48 },
      { x: 50, y: 12 },
      { x: 88, y: 48 }
    ],
    5: [
      { x: 50, y: 84 },
      { x: 12, y: 65 },
      { x: 22, y: 17 },
      { x: 78, y: 17 },
      { x: 88, y: 65 }
    ],
    6: [
      { x: 50, y: 84 },
      { x: 12, y: 70 },
      { x: 20, y: 24 },
      { x: 50, y: 12 },
      { x: 80, y: 24 },
      { x: 88, y: 70 }
    ]
  };

  function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatChips(value) {
    return NUMBER_FORMATTER.format(Math.round(Number(value) || 0));
  }

  function formatSigned(value) {
    const amount = Math.round(Number(value) || 0);
    if (amount > 0) return '+' + formatChips(amount);
    if (amount < 0) return '−' + formatChips(Math.abs(amount));
    return '0';
  }

  function formatPercent(value, decimals) {
    const amount = Number(value) || 0;
    return (decimals === 0 ? Math.round(amount) : ONE_DECIMAL.format(amount)) + '%';
  }

  function formatAggression(value) {
    if (value === Infinity) return '∞';
    const number = Number(value);
    return ONE_DECIMAL.format(Number.isFinite(number) ? number : 0);
  }

  function signedClass(value) {
    if (value > 0) return 'positive';
    if (value < 0) return 'negative';
    return '';
  }

  function cardHtml(card, options) {
    const opts = options || {};
    if (!card) {
      return '<span class="card-placeholder" aria-hidden="true"></span>';
    }

    const classes = ['playing-card'];
    if (card.color === 'red') classes.push('red');
    if (opts.highlight) classes.push('winning-card');
    if (opts.back) classes.push('back');
    if (opts.mini) classes.push('mini');

    if (opts.back) {
      return '<span class="' + classes.join(' ') + '" aria-label="Carta oculta"></span>';
    }

    const corner = opts.mini
      ? ''
      : '<span class="card-corner" aria-hidden="true">' + escapeHtml(card.rankLabel) +
        escapeHtml(card.suitSymbol) + '</span>' +
        '<span class="card-corner bottom" aria-hidden="true">' + escapeHtml(card.rankLabel) +
        escapeHtml(card.suitSymbol) + '</span>';

    return '<span class="' + classes.join(' ') + '" title="' +
      escapeHtml(card.text) + '" aria-label="' + escapeHtml(card.rankLabel + ' de ' +
      (card.suit === 's' ? 'picas' : card.suit === 'h' ? 'corazones' :
        card.suit === 'd' ? 'diamantes' : 'tréboles')) + '">' +
      corner +
      '<span class="card-rank" aria-hidden="true">' + escapeHtml(card.rankLabel) + '</span>' +
      '<span class="card-suit" aria-hidden="true">' + escapeHtml(card.suitSymbol) + '</span>' +
      '</span>';
  }

  class PokerUI {
    constructor(game, callbacks) {
      this.game = game;
      this.callbacks = callbacks || {};
      this.lastStats = null;
      this.recentHands = [];
      this.selectedRaiseTarget = null;
      this.raiseKey = null;
      this.currentLegal = null;
      this.replay = null;
      this.activeModalId = null;
      this.lastFocusedElement = null;
      this.coachRequestToken = 0;

      this.els = {
        modeBadge: document.getElementById('modeBadge'),
        blindLabel: document.getElementById('blindLabel'),
        levelLine: document.getElementById('levelLine'),
        tableHandLabel: document.getElementById('tableHandLabel'),
        statHands: document.getElementById('statHands'),
        statWinRate: document.getElementById('statWinRate'),
        statVpip: document.getElementById('statVpip'),
        statPfr: document.getElementById('statPfr'),
        statAggression: document.getElementById('statAggression'),
        statShowdowns: document.getElementById('statShowdowns'),
        chartNet: document.getElementById('chartNet'),
        stackChart: document.getElementById('stackChart'),
        chartEmpty: document.getElementById('chartEmpty'),
        recentHands: document.getElementById('recentHands'),
        seats: document.getElementById('seats'),
        potValue: document.getElementById('potValue'),
        board: document.getElementById('board'),
        phaseLabel: document.getElementById('phaseLabel'),
        turnLabel: document.getElementById('turnLabel'),
        actionStatus: document.getElementById('actionStatus'),
        statusMain: document.getElementById('statusMain'),
        statusDetail: document.getElementById('statusDetail'),
        actionControls: document.getElementById('actionControls'),
        foldBtn: document.getElementById('foldBtn'),
        callBtn: document.getElementById('callBtn'),
        callBtnLabel: document.getElementById('callBtnLabel'),
        raisePanel: document.getElementById('raisePanel'),
        raiseLabel: document.getElementById('raiseLabel'),
        raiseOutput: document.getElementById('raiseOutput'),
        raiseSlider: document.getElementById('raiseSlider'),
        raiseBtn: document.getElementById('raiseBtn'),
        raiseBtnLabel: document.getElementById('raiseBtnLabel'),
        allinBtn: document.getElementById('allinBtn'),
        allinBtnLabel: document.getElementById('allinBtnLabel'),
        quickBets: Array.from(document.querySelectorAll('.quick-bets button')),
        resultArea: document.getElementById('resultArea'),
        resultTag: document.getElementById('resultTag'),
        resultHeadline: document.getElementById('resultHeadline'),
        resultSummary: document.getElementById('resultSummary'),
        resultPots: document.getElementById('resultPots'),
        replayBtn: document.getElementById('replayBtn'),
        nextHandBtn: document.getElementById('nextHandBtn'),
        coachPanel: document.getElementById('coachPanel'),
        coachBody: document.getElementById('coachBody'),
        coachToggle: document.getElementById('coachToggle'),
        coachToggleWrap: document.getElementById('coachToggleWrap'),
        actionLog: document.getElementById('actionLog'),
        configBtn: document.getElementById('configBtn'),
        statsBtn: document.getElementById('statsBtn'),
        helpBtn: document.getElementById('helpBtn'),
        configModal: document.getElementById('configModal'),
        statsModal: document.getElementById('statsModal'),
        replayModal: document.getElementById('replayModal'),
        helpModal: document.getElementById('helpModal'),
        configForm: document.getElementById('configForm'),
        cfgName: document.getElementById('cfgName'),
        cfgAiCount: document.getElementById('cfgAiCount'),
        cfgStack: document.getElementById('cfgStack'),
        cfgSb: document.getElementById('cfgSb'),
        cfgBb: document.getElementById('cfgBb'),
        cfgDifficulty: document.getElementById('cfgDifficulty'),
        cfgBlindIncrease: document.getElementById('cfgBlindIncrease'),
        cfgHandsPerLevel: document.getElementById('cfgHandsPerLevel'),
        cfgHints: document.getElementById('cfgHints'),
        handsPerLevelField: document.getElementById('handsPerLevelField'),
        resetStatsBtn: document.getElementById('resetStatsBtn'),
        statsChart: document.getElementById('statsChart'),
        detailHands: document.getElementById('detailHands'),
        detailWon: document.getElementById('detailWon'),
        detailVpip: document.getElementById('detailVpip'),
        detailPfr: document.getElementById('detailPfr'),
        detailAf: document.getElementById('detailAf'),
        detailShowdowns: document.getElementById('detailShowdowns'),
        detailNet: document.getElementById('detailNet'),
        detailBiggestPot: document.getElementById('detailBiggestPot'),
        replayTitle: document.getElementById('replayTitle'),
        replayStreet: document.getElementById('replayStreet'),
        replayPot: document.getElementById('replayPot'),
        replayBoard: document.getElementById('replayBoard'),
        replayDescription: document.getElementById('replayDescription'),
        replayPlayers: document.getElementById('replayPlayers'),
        replayTimeline: document.getElementById('replayTimeline'),
        replayPrev: document.getElementById('replayPrev'),
        replayNext: document.getElementById('replayNext'),
        replayStepLabel: document.getElementById('replayStepLabel'),
        toastStack: document.getElementById('toastStack')
      };

      this.bindEvents();
      this.populateConfig(game.state.config);
      this.drawStatsCharts();
    }

    setGame(game) {
      this.game = game;
      this.selectedRaiseTarget = null;
      this.raiseKey = null;
      this.currentLegal = null;
      this.recentHands = [];
      this.renderRecentHands([]);
      this.clearCoach();
      this.populateConfig(game.state.config);
      this.hideResult();
    }

    /* ============================ RENDER GENERAL ============================ */

    render() {
      if (!this.game) return;
      this.renderSessionInfo();
      this.renderSeats();
      this.renderBoard();
      this.renderActionArea();
      this.renderLog();
      this.renderCoachToggle();
    }

    renderSessionInfo() {
      const state = this.game.state;
      const rivals = Math.max(0, state.players.length - 1);
      const mode = state.mode || 'quick';

      this.els.modeBadge.textContent = MODE_LABELS[mode] || mode;
      this.els.blindLabel.textContent = formatChips(state.smallBlind) + ' / ' + formatChips(state.bigBlind);

      let info = rivals + ' rivales';
      if (mode === 'tournament') {
        info = 'Nivel ' + state.level + ' · ' + rivals + ' rivales';
      } else if (mode === 'training') {
        info = 'Entrenamiento · ' + rivals + ' rivales';
      } else {
        info = 'Ciegas fijas · ' + rivals + ' rivales';
      }
      this.els.levelLine.textContent = info;
      this.els.tableHandLabel.textContent = 'Mano #' + state.handNumber +
        (state.tournamentOver ? ' · torneo finalizado' : '');
    }

    renderSeats() {
      const state = this.game.state;
      const layout = SEAT_LAYOUTS[state.players.length] || SEAT_LAYOUTS[4];
      this.els.seats.dataset.count = String(state.players.length);
      this.els.seats.innerHTML = state.players.map((player, index) => {
        return this.seatHtml(player, layout[index], state);
      }).join('');
    }

    seatHtml(player, position, state) {
      const isHuman = player.type === 'human';
      const isTurn = this.game.isBettingPhase() &&
        state.currentPlayerIndex === player.seatIndex;
      const complete = state.phase === 'complete';
      const out = !player.inHand;
      const classes = ['seat'];
      if (isHuman) classes.push('is-hero');
      if (isTurn) classes.push('is-turn');
      if (player.folded) classes.push('is-folded');
      if (player.isWinner) classes.push('is-winner');
      if (out) classes.push('is-out');
      if (position.y < 18) classes.push('cards-below');

      const winningCodes = complete ? (state.winningCards || []) : [];
      const reveal = isHuman ||
        (complete && player.inHand && !player.folded);

      let cards = '';
      if (player.inHand && player.holeCards && player.holeCards.length) {
        cards = player.holeCards.map(function (card) {
          return cardHtml(card, {
            back: !reveal,
            highlight: reveal && winningCodes.indexOf(card.code) !== -1
          });
        }).join('');
      }

      const blindTags = [];
      if (player.isDealer) blindTags.push('<span class="blind-tag dealer" title="Botón">D</span>');
      if (player.isSmallBlind) blindTags.push('<span class="blind-tag sb" title="Ciega pequeña">SB</span>');
      if (player.isBigBlind) blindTags.push('<span class="blind-tag bb" title="Ciega grande">BB</span>');

      const statusTags = [];
      if (out && state.mode === 'tournament') {
        statusTags.push('<span class="status-tag out">Eliminado</span>');
      } else if (player.folded) {
        statusTags.push('<span class="status-tag folded">Retirado</span>');
      } else if (player.allIn) {
        statusTags.push('<span class="status-tag allin">All-in</span>');
      }

      const personality = isHuman
        ? 'Jugador humano'
        : AI.getPersonalityLabel(player.personality);

      const actionVisible = player.lastAction && !complete;
      const streetBet = Number(player.streetBet) > 0
        ? '<span class="seat-bet">' + formatChips(player.streetBet) + '</span>'
        : '';

      const style = '--x:' + position.x + '%;--y:' + position.y + '%;';
      const aria = player.name + ', ' + formatChips(player.stack) + ' fichas' +
        (isTurn ? ', es su turno' : '') +
        (player.folded ? ', retirado' : '');

      return '<div class="' + classes.join(' ') + '" style="' + style +
        '" aria-label="' + escapeHtml(aria) + '">' +
        '<div class="seat-cards">' + cards + '</div>' +
        '<div class="seat-plate">' +
          '<div class="seat-avatar" aria-hidden="true">' + escapeHtml(player.avatar || '♠') + '</div>' +
          '<div class="seat-info">' +
            '<div class="seat-name-line">' +
              '<strong class="seat-name">' + escapeHtml(player.name) + '</strong>' +
              blindTags.join('') +
            '</div>' +
            '<span class="seat-personality">' + escapeHtml(personality) + '</span>' +
            '<div class="seat-status">' + statusTags.join('') + '</div>' +
          '</div>' +
          '<span class="seat-stack">' + formatChips(player.stack) + '</span>' +
        '</div>' +
        streetBet +
        '<span class="seat-action' + (actionVisible ? ' visible' : '') + '">' +
          escapeHtml(actionVisible ? player.lastAction : '') + '</span>' +
      '</div>';
    }

    renderBoard() {
      const state = this.game.state;
      const community = state.community || [];
      const cards = [];

      for (let index = 0; index < 5; index += 1) {
        const card = community[index];
        cards.push(cardHtml(card, {
          highlight: Boolean(card && (state.winningCards || []).indexOf(card.code) !== -1)
        }));
      }

      this.els.board.innerHTML = cards.join('');
      this.els.potValue.textContent = formatChips(state.pot || 0);
      this.els.phaseLabel.textContent = PHASE_LABELS[state.phase] || state.phase;

      const current = this.game.getCurrentPlayer();
      if (state.tournamentOver && state.phase !== 'complete') {
        this.els.turnLabel.textContent = '';
      } else if (current && this.game.isBettingPhase()) {
        this.els.turnLabel.textContent = current.type === 'human'
          ? 'Tu turno'
          : 'Turno de ' + current.name;
      } else {
        this.els.turnLabel.textContent = '';
      }
    }

    renderActionArea() {
      const state = this.game.state;
      const current = this.game.getCurrentPlayer();
      const humanTurn = Boolean(
        current &&
        current.type === 'human' &&
        this.game.isBettingPhase()
      );
      const complete = state.phase === 'complete';

      if (complete) {
        this.els.actionControls.hidden = true;
        this.els.resultArea.hidden = false;
        this.els.actionStatus.style.display = '';
        this.els.statusMain.textContent = 'Mano terminada';
        this.els.statusDetail.textContent = 'Revisa el resultado o abre el replay.';
        this.renderResult();
        return;
      }

      this.els.resultArea.hidden = true;
      this.els.actionControls.hidden = false;
      this.els.actionStatus.style.display = '';

      if (!humanTurn) {
        this.currentLegal = null;
        this.disableControls(true);
        this.els.raiseLabel.textContent = 'Subir a';
        this.els.raiseOutput.textContent = '—';
        this.els.raiseBtnLabel.textContent = 'Subir';
        this.els.callBtnLabel.textContent = 'Pasar';
        this.els.allinBtnLabel.textContent = 'All-in';

        if (current && this.game.isBettingPhase()) {
          this.els.statusMain.textContent = current.name + ' está pensando…';
          this.els.statusDetail.textContent = 'Bote ' + formatChips(state.pot) +
            ' · Ciegas ' + formatChips(state.smallBlind) + '/' + formatChips(state.bigBlind);
        } else {
          this.els.statusMain.textContent = 'Preparando la siguiente mano…';
          this.els.statusDetail.textContent = '';
        }
        return;
      }

      const legal = this.game.getLegalActions('human');
      if (!legal) return;
      this.currentLegal = legal;

      this.els.statusMain.textContent = 'Tu turno';
      let detail = 'Bote ' + formatChips(legal.pot);
      if (legal.toCall > 0) {
        detail += ' · Igualar ' + formatChips(legal.callAmount);
        detail += ' · Pot odds ' + formatPercent(legal.potOdds * 100);
      } else {
        detail += ' · No hay apuesta pendiente';
      }
      this.els.statusDetail.textContent = detail;

      this.els.foldBtn.disabled = !legal.canFold;
      this.els.callBtn.disabled = !(legal.canCheck || legal.canCall);
      this.els.callBtnLabel.textContent = legal.canCheck
        ? 'Pasar'
        : 'Igualar ' + formatChips(legal.callAmount);

      this.els.allinBtn.disabled = !legal.canAllIn;
      this.els.allinBtnLabel.textContent = legal.canAllIn
        ? 'All-in ' + formatChips(legal.allInAmount)
        : 'All-in';

      const isBet = legal.currentBet === 0;
      const canFullRaise = isBet
        ? legal.canBet
        : legal.canRaise && !legal.raiseAllInOnly;
      const canShortAllIn = !isBet && legal.canRaise && legal.raiseAllInOnly;

      if (canFullRaise) {
        this.els.raisePanel.classList.remove('is-disabled');
        this.els.raiseSlider.disabled = false;
        this.els.raiseBtn.disabled = false;
        this.els.quickBets.forEach((button) => { button.disabled = false; });

        const min = isBet ? legal.minBetTo : legal.minRaiseTo;
        const max = isBet ? legal.maxBetTo : legal.maxRaiseTo;
        const key = [
          state.handId,
          state.phase,
          legal.playerBet,
          legal.currentBet,
          max
        ].join('|');

        if (this.raiseKey !== key) {
          this.raiseKey = key;
          const potTarget = state.pot * (isBet ? 0.66 : 0.55) +
            (isBet ? 0 : legal.currentBet);
          this.selectedRaiseTarget = Math.max(min, Math.min(max, Math.round(potTarget)));
        }

        if (!Number.isFinite(this.selectedRaiseTarget) ||
            this.selectedRaiseTarget < min ||
            this.selectedRaiseTarget > max) {
          this.selectedRaiseTarget = Math.max(min, Math.min(max, Math.round((min + max) / 2)));
        }

        this.els.raiseSlider.min = String(min);
        this.els.raiseSlider.max = String(max);
        this.els.raiseSlider.step = '1';
        this.els.raiseSlider.value = String(this.selectedRaiseTarget);
        this.els.raiseLabel.textContent = isBet ? 'Apostar' : 'Subir a';
        this.updateRaiseDisplay(isBet ? 'bet' : 'raise');
      } else if (canShortAllIn) {
        this.els.raisePanel.classList.add('is-disabled');
        this.els.raiseSlider.disabled = true;
        this.els.raiseBtn.disabled = true;
        this.els.quickBets.forEach((button) => { button.disabled = true; });
        this.els.raiseLabel.textContent = 'Subida corta';
        this.els.raiseOutput.textContent = 'Solo all-in';
        this.els.raiseBtnLabel.textContent = 'All-in';
      } else {
        this.els.raisePanel.classList.add('is-disabled');
        this.els.raiseSlider.disabled = true;
        this.els.raiseBtn.disabled = true;
        this.els.quickBets.forEach((button) => { button.disabled = true; });
        this.els.raiseLabel.textContent = 'Subir a';
        this.els.raiseOutput.textContent = '—';
        this.els.raiseBtnLabel.textContent = isBet ? 'Apostar' : 'Subir';
      }
    }

    updateRaiseDisplay(actionType) {
      const target = Number(this.els.raiseSlider.value) || 0;
      this.selectedRaiseTarget = target;
      this.els.raiseOutput.textContent = formatChips(target);
      this.els.raiseBtnLabel.textContent = actionType === 'bet'
        ? 'Apostar ' + formatChips(target)
        : 'Subir a ' + formatChips(target);
    }

    disableControls(disabled) {
      [this.els.foldBtn, this.els.callBtn, this.els.raiseBtn, this.els.allinBtn]
        .forEach((button) => { button.disabled = disabled; });
      this.els.raiseSlider.disabled = disabled;
      this.els.raisePanel.classList.toggle('is-disabled', disabled);
      this.els.quickBets.forEach((button) => { button.disabled = disabled; });
    }

    hideResult() {
      this.els.resultArea.hidden = true;
      this.els.actionControls.hidden = false;
    }

    /* ============================ RESULTADO ============================ */

    renderResult() {
      const state = this.game.state;
      const result = state.handResult;

      if (!result) {
        // Puede ocurrir al recargar una mesa de torneo ya finalizada.
        if (state.tournamentOver) {
          const champion = state.champion;
          this.els.resultTag.textContent = 'Torneo finalizado';
          this.els.resultHeadline.textContent = champion
            ? champion.name + ' es el campeón'
            : 'Torneo finalizado';
          this.els.resultHeadline.classList.toggle('hero-win', Boolean(champion && champion.type === 'human'));
          this.els.resultSummary.textContent = champion
            ? 'La mesa ha terminado. Puedes empezar un torneo nuevo con la misma configuración.'
            : 'No quedan jugadores con fichas.';
          this.els.resultPots.innerHTML = '';
          this.els.nextHandBtn.textContent = 'Nuevo torneo';
          this.els.replayBtn.disabled = true;
        }
        return;
      }

      const champion = result.championId
        ? state.players.find((player) => player.id === result.championId)
        : null;
      const hero = state.players.find((player) => player.type === 'human');
      const heroEliminated = state.mode === 'tournament' &&
        hero && hero.stack <= 0 && !state.tournamentOver;

      let tag = result.showdown ? 'Showdown' : 'Mano sin showdown';
      if (state.tournamentOver) tag = 'Torneo finalizado';
      else if (heroEliminated) tag = 'Eliminado';

      this.els.resultTag.textContent = tag;
      this.els.resultHeadline.textContent = state.tournamentOver && champion
        ? (champion.type === 'human' ? '¡Ganas el torneo!' : champion.name + ' gana el torneo')
        : result.headline;
      this.els.resultHeadline.classList.toggle(
        'hero-win',
        Boolean(result.heroWon || (champion && champion.type === 'human'))
      );

      let summary = result.summary || '';
      if (heroEliminated && !/eliminado/i.test(summary)) {
        summary += ' Has quedado eliminado del torneo; puedes seguir observando hasta que haya campeón.';
      }
      this.els.resultSummary.textContent = summary;

      this.els.resultPots.innerHTML = (result.pots || []).map(function (pot) {
        const winners = (pot.winners || []).map(function (winner) {
          return '<span class="pot-winner">' + escapeHtml(winner.name) +
            ' · ' + formatChips(winner.amount) + '</span>' +
            (winner.handLabel ? ' <span>' + escapeHtml(winner.handLabel) + '</span>' : '');
        }).join(' · ');

        return '<span class="pot-pill"><strong>' + escapeHtml(pot.label) + '</strong>' +
          formatChips(pot.amount) + ' fichas · ' + winners + '</span>';
      }).join('');

      this.els.nextHandBtn.textContent = state.tournamentOver
        ? 'Nuevo torneo'
        : heroEliminated ? 'Continuar torneo' : 'Siguiente mano';
      this.els.replayBtn.disabled = !result;
    }

    /* ============================ HISTORIAL ============================ */

    renderLog() {
      const state = this.game.state;
      const events = state.events || [];

      if (!events.length) {
        this.els.actionLog.innerHTML = '<p class="empty-copy">La mano comenzará en un momento.</p>';
        return;
      }

      this.els.actionLog.innerHTML = events.map(function (event) {
        if (event.type === 'hand-start') {
          return '<div class="log-divider">Mano #' + (state.handNumber || '') +
            ' · ' + formatChips(state.smallBlind) + '/' + formatChips(state.bigBlind) +
            '</div>';
        }

        if (event.type === 'street') {
          return '<div class="log-item is-street">' +
            '<span class="log-avatar" aria-hidden="true">▰</span>' +
            '<span class="log-text">' + escapeHtml(event.description) + '</span>' +
          '</div>';
        }

        if (event.type === 'result') {
          return '<div class="log-item is-result">' +
            '<span class="log-avatar" aria-hidden="true">★</span>' +
            '<span class="log-text">' + escapeHtml(event.headline || event.description) + '</span>' +
          '</div>';
        }

        const isBlind = event.type === 'blind';
        const avatar = isBlind ? '●' : '♠';
        const classes = 'log-item' + (isBlind ? ' is-blind' : '');
        return '<div class="' + classes + '">' +
          '<span class="log-avatar" aria-hidden="true">' + avatar + '</span>' +
          '<span class="log-text">' + escapeHtml(event.description) + '</span>' +
        '</div>';
      }).join('');

      // Autoscroll al último evento.
      const log = this.els.actionLog;
      log.scrollTop = log.scrollHeight;
    }

    setRecentHands(records) {
      this.recentHands = (records || []).slice(0, 8);
      this.renderRecentHands(this.recentHands);
    }

    renderRecentHands(records) {
      this.recentHands = (records || []).slice(0, 8);
      if (!this.recentHands.length) {
        this.els.recentHands.innerHTML = '<p class="empty-copy">Aún no hay manos completadas.</p>';
        return;
      }

      this.els.recentHands.innerHTML = this.recentHands.map(function (record) {
        const netClass = signedClass(record.heroNet);
        const resultLabel = !record.heroInHand
          ? 'Observada'
          : record.heroWon
            ? 'Victoria'
            : record.heroFolded
              ? 'Retirado'
              : record.showdown ? 'Showdown perdido' : 'Derrota';

        return '<div class="recent-hand">' +
          '<div class="recent-hand-main">' +
            '<strong>Mano #' + escapeHtml(record.handNumber) + ' · ' + escapeHtml(resultLabel) + '</strong>' +
            '<small>Bote ' + formatChips(record.finalPot) + '</small>' +
          '</div>' +
          '<span class="recent-hand-net ' + netClass + '">' +
            escapeHtml(formatSigned(record.heroNet)) + '</span>' +
          '<button class="recent-replay" type="button" data-replay-hand="' +
            escapeHtml(record.id) + '" title="Ver replay" aria-label="Ver replay de la mano ' +
            escapeHtml(record.handNumber) + '">▷</button>' +
        '</div>';
      }).join('');
    }

    /* ============================ ESTADÍSTICAS ============================ */

    renderStats(derived) {
      if (!derived) return;
      this.lastStats = derived;

      this.els.statHands.textContent = formatChips(derived.handsPlayed);
      this.els.statWinRate.textContent = formatPercent(derived.winRate, 0);
      this.els.statVpip.textContent = formatPercent(derived.vpip, 0);
      this.els.statPfr.textContent = formatPercent(derived.pfr, 0);
      this.els.statAggression.textContent = formatAggression(derived.aggression);
      this.els.statShowdowns.textContent = formatChips(derived.showdowns);

      this.els.chartNet.textContent = formatSigned(derived.netProfit);
      this.els.chartNet.className = 'small ' + signedClass(derived.netProfit);

      this.els.detailHands.textContent = formatChips(derived.handsPlayed);
      this.els.detailWon.textContent = formatChips(derived.handsWon);
      this.els.detailVpip.textContent = formatPercent(derived.vpip, 1);
      this.els.detailPfr.textContent = formatPercent(derived.pfr, 1);
      this.els.detailAf.textContent = formatAggression(derived.aggression);
      this.els.detailShowdowns.textContent = formatPercent(derived.showdownWinRate, 0) +
        ' (' + formatChips(derived.showdownsWon) + '/' + formatChips(derived.showdowns) + ')';
      this.els.detailNet.textContent = formatSigned(derived.netProfit);
      this.els.detailBiggestPot.textContent = formatChips(derived.biggestPot);

      this.els.chartEmpty.hidden = derived.stackHistory.length > 0;
      this.drawStatsCharts();
    }

    drawStatsCharts() {
      const history = this.lastStats ? this.lastStats.stackHistory : [];
      this.drawChart(this.els.stackChart, history);
      if (!this.els.statsModal.hidden) {
        this.drawChart(this.els.statsChart, history);
      }
    }

    drawChart(canvas, history) {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const width = Math.floor(rect.width || canvas.clientWidth || 0);
      const height = Math.floor(rect.height || canvas.clientHeight || 0);
      if (width < 10 || height < 10) return;

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const padding = { left: 10, right: 10, top: 12, bottom: 18 };
      const plotWidth = width - padding.left - padding.right;
      const plotHeight = height - padding.top - padding.bottom;

      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 1;
      for (let line = 0; line <= 3; line += 1) {
        const y = padding.top + (plotHeight / 3) * line;
        ctx.beginPath();
        ctx.moveTo(padding.left, y);
        ctx.lineTo(width - padding.right, y);
        ctx.stroke();
      }

      if (!history || history.length === 0) {
        ctx.fillStyle = 'rgba(135,156,146,0.72)';
        ctx.font = '11px "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Sin datos todavía', width / 2, height / 2);
        return;
      }

      const values = history.map(function (entry) { return Number(entry.stack) || 0; });
      let min = Math.min.apply(null, values);
      let max = Math.max.apply(null, values);
      if (min === max) {
        min = Math.max(0, min - 100);
        max += 100;
      }
      const range = max - min;
      min -= range * 0.08;
      max += range * 0.08;
      const adjustedRange = max - min;

      const points = values.map(function (value, index) {
        const x = values.length === 1
          ? padding.left + plotWidth / 2
          : padding.left + (index / (values.length - 1)) * plotWidth;
        const y = padding.top + (1 - (value - min) / adjustedRange) * plotHeight;
        return { x: x, y: y, value: value };
      });

      const gradient = ctx.createLinearGradient(0, padding.top, 0, height - padding.bottom);
      gradient.addColorStop(0, 'rgba(103,213,166,0.24)');
      gradient.addColorStop(1, 'rgba(103,213,166,0.015)');

      ctx.beginPath();
      ctx.moveTo(points[0].x, height - padding.bottom);
      points.forEach(function (point) {
        ctx.lineTo(point.x, point.y);
      });
      ctx.lineTo(points[points.length - 1].x, height - padding.bottom);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();

      ctx.beginPath();
      points.forEach(function (point, index) {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.strokeStyle = '#d8b56a';
      ctx.lineWidth = 1.8;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();

      const last = points[points.length - 1];
      ctx.beginPath();
      ctx.arc(last.x, last.y, 3.1, 0, Math.PI * 2);
      ctx.fillStyle = '#f2dfa8';
      ctx.fill();

      ctx.fillStyle = 'rgba(135,156,146,0.78)';
      ctx.font = '9px "Segoe UI", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('inicio', padding.left, height - 4);
      ctx.textAlign = 'right';
      ctx.fillText(formatChips(last.value), width - padding.right, height - 4);
    }

    /* ============================ ENTRENADOR ============================ */

    renderCoachToggle() {
      const state = this.game.state;
      const isTraining = state.mode === 'training';
      this.els.coachToggleWrap.hidden = !isTraining;
      this.els.coachToggle.checked = Boolean(state.config.trainingHints);
      this.els.coachToggle.disabled = !isTraining;
    }

    setCoachLoading() {
      this.els.coachBody.innerHTML =
        '<div class="coach-loading"><span class="spinner" aria-hidden="true"></span>' +
        '<span>Simulando la equidad de tu mano…</span></div>';
    }

    clearCoach() {
      const state = this.game.state;
      if (state.mode !== 'training') {
        this.els.coachBody.innerHTML =
          '<p class="empty-copy">Cambia al modo Entrenamiento para ver la equidad estimada y una sugerencia de jugada en cada decisión.</p>';
        return;
      }

      if (!state.config.trainingHints) {
        this.els.coachBody.innerHTML =
          '<p class="empty-copy">Las sugerencias están desactivadas. Puedes activarlas con el interruptor del panel.</p>';
        return;
      }

      this.els.coachBody.innerHTML =
        '<p class="empty-copy">El entrenador analizará tu mano cuando sea tu turno.</p>';
    }

    renderCoach(data) {
      if (!data || !data.advice) return;
      const advice = data.advice;
      const equity = Math.max(0, Math.min(1, data.equity || 0));
      const equityPct = formatPercent(equity * 100, 1);
      const potOddsPct = formatPercent((advice.potOdds || 0) * 100, 1);
      const toCall = data.legal ? data.legal.toCall : 0;
      const pot = data.legal ? data.legal.pot : 0;

      this.els.coachBody.innerHTML =
        '<div class="equity-block">' +
          '<div class="equity-head"><span>Equidad estimada</span><strong>' + equityPct + '</strong></div>' +
          '<div class="equity-meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
            Math.round(equity * 100) + '"><span style="width:' + (equity * 100).toFixed(1) + '%"></span></div>' +
        '</div>' +
        '<div class="advice-title ' + escapeHtml(advice.tone || '') + '">' +
          escapeHtml(advice.title) + '</div>' +
        '<p class="advice-detail">' + escapeHtml(advice.detail) + '</p>' +
        '<div class="coach-facts">' +
          '<div class="coach-fact"><span>Igualar</span><strong>' +
            (toCall > 0 ? formatChips(toCall) : 'Gratis') + '</strong></div>' +
          '<div class="coach-fact"><span>Pot odds</span><strong>' +
            (toCall > 0 ? potOddsPct : '—') + '</strong></div>' +
          '<div class="coach-fact"><span>Bote</span><strong>' + formatChips(pot) + '</strong></div>' +
          '<div class="coach-fact"><span>Rivales</span><strong>' +
            escapeHtml(data.opponents) + '</strong></div>' +
        '</div>';
    }

    /* ============================ EVENTOS ============================ */

    bindEvents() {
      this.els.foldBtn.addEventListener('click', () => this.emitAction('fold'));
      this.els.callBtn.addEventListener('click', () => {
        if (!this.currentLegal) return;
        this.emitAction(this.currentLegal.toCall > 0 ? 'call' : 'check');
      });
      this.els.allinBtn.addEventListener('click', () => this.emitAction('allin'));
      this.els.raiseBtn.addEventListener('click', () => {
        if (!this.currentLegal) return;
        const type = this.currentLegal.currentBet === 0 ? 'bet' : 'raise';
        const target = Number(this.els.raiseSlider.value);
        this.emitAction(type, target);
      });

      this.els.raiseSlider.addEventListener('input', () => {
        if (!this.currentLegal) return;
        const type = this.currentLegal.currentBet === 0 ? 'bet' : 'raise';
        this.updateRaiseDisplay(type);
      });

      this.els.quickBets.forEach((button) => {
        button.addEventListener('click', () => this.applyQuickBet(Number(button.dataset.fraction)));
      });

      this.els.configBtn.addEventListener('click', () => this.openConfig());
      this.els.statsBtn.addEventListener('click', () => this.openStats());
      this.els.helpBtn.addEventListener('click', () => this.openModal('helpModal'));

      this.els.configForm.addEventListener('submit', (event) => {
        event.preventDefault();
        this.handleConfigSubmit();
      });

      document.querySelectorAll('input[name="cfgMode"]').forEach((radio) => {
        radio.addEventListener('change', () => this.updateConfigConditionals());
      });
      this.els.cfgBlindIncrease.addEventListener('change', () => this.updateConfigConditionals());

      document.querySelectorAll('[data-close-modal]').forEach((element) => {
        element.addEventListener('click', () => this.closeModal(element.dataset.closeModal));
      });

      this.els.coachToggle.addEventListener('change', () => {
        if (this.callbacks.onToggleHints) {
          this.callbacks.onToggleHints(this.els.coachToggle.checked);
        }
      });

      this.els.nextHandBtn.addEventListener('click', () => {
        if (this.callbacks.onNextHand) this.callbacks.onNextHand();
      });

      this.els.replayBtn.addEventListener('click', () => {
        if (this.game.state.handRecord) this.openReplay(this.game.state.handRecord);
      });

      this.els.recentHands.addEventListener('click', (event) => {
        const button = event.target.closest('[data-replay-hand]');
        if (!button) return;
        const record = this.recentHands.find(function (hand) {
          return hand.id === button.dataset.replayHand;
        });
        if (record) this.openReplay(record);
      });

      this.els.resetStatsBtn.addEventListener('click', () => {
        if (this.callbacks.onResetStats) this.callbacks.onResetStats();
      });

      this.els.replayPrev.addEventListener('click', () => this.moveReplay(-1));
      this.els.replayNext.addEventListener('click', () => this.moveReplay(1));

      this.els.replayTimeline.addEventListener('click', (event) => {
        const button = event.target.closest('[data-replay-step]');
        if (!button) return;
        const step = Number(button.dataset.replayStep);
        if (Number.isInteger(step)) this.renderReplayStep(step);
      });

      document.addEventListener('keydown', (event) => this.handleKeydown(event));
      window.addEventListener('resize', () => this.drawStatsCharts());
    }

    emitAction(type, amount) {
      if (this.callbacks.onAction) {
        this.callbacks.onAction(type, amount);
      }
    }

    applyQuickBet(fraction) {
      if (!this.currentLegal) return;
      const legal = this.currentLegal;
      const isBet = legal.currentBet === 0;
      if (isBet && (!legal.canBet || legal.minBetTo >= legal.maxBetTo)) return;
      if (!isBet && (!legal.canRaise || legal.raiseAllInOnly)) return;

      const min = isBet ? legal.minBetTo : legal.minRaiseTo;
      const max = isBet ? legal.maxBetTo : legal.maxRaiseTo;
      const base = isBet ? legal.pot : legal.currentBet + legal.pot;
      const target = Math.max(min, Math.min(max, Math.round(base * fraction)));
      this.els.raiseSlider.value = String(target);
      this.updateRaiseDisplay(isBet ? 'bet' : 'raise');
    }

    handleKeydown(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;

      if (event.key === 'Escape' && this.activeModalId) {
        this.closeModal(this.activeModalId);
        return;
      }

      if (this.activeModalId === 'replayModal') {
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          this.moveReplay(-1);
          return;
        }
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          this.moveReplay(1);
          return;
        }
      }

      if (this.activeModalId) return;

      const target = event.target;
      const tagName = target && target.tagName ? target.tagName.toLowerCase() : '';
      if (tagName === 'input' || tagName === 'select' || tagName === 'textarea' ||
          (target && target.isContentEditable)) {
        return;
      }

      const state = this.game.state;
      const complete = state.phase === 'complete' && !this.els.resultArea.hidden;
      const isInteractive = tagName === 'button' || tagName === 'a';

      // Si el foco está en un botón (por ejemplo, Replay), dejamos que su
      // activación nativa funcione en lugar de saltar a la siguiente mano.
      if (complete && !isInteractive && (event.key === ' ' || event.key === 'Enter')) {
        event.preventDefault();
        if (!this.els.nextHandBtn.disabled) this.els.nextHandBtn.click();
        return;
      }

      if (event.key === 'f' || event.key === 'F') {
        if (!this.els.foldBtn.disabled) this.els.foldBtn.click();
      } else if (event.key === 'c' || event.key === 'C') {
        if (!this.els.callBtn.disabled) this.els.callBtn.click();
      } else if (event.key === 'r' || event.key === 'R') {
        if (!this.els.raiseBtn.disabled) this.els.raiseBtn.click();
      } else if (event.key === 'a' || event.key === 'A') {
        if (!this.els.allinBtn.disabled) this.els.allinBtn.click();
      }
    }

    /* ============================ CONFIGURACIÓN ============================ */

    populateConfig(config) {
      if (!config) return;
      this.els.cfgName.value = config.heroName || 'Tú';
      this.els.cfgAiCount.value = String(config.aiCount || 4);
      this.els.cfgStack.value = String(config.startingStack || 1000);
      this.els.cfgSb.value = String(config.smallBlind || 5);
      this.els.cfgBb.value = String(config.bigBlind || 10);
      this.els.cfgDifficulty.value = config.difficulty || 'medium';
      this.els.cfgHints.checked = config.trainingHints !== false;

      const mode = config.mode || 'quick';
      document.querySelectorAll('input[name="cfgMode"]').forEach((radio) => {
        radio.checked = radio.value === mode;
      });

      this.els.cfgBlindIncrease.checked = config.blindIncrease !== false;
      this.els.cfgHandsPerLevel.value = String(config.handsPerLevel || 8);
      this.updateConfigConditionals();
    }

    updateConfigConditionals() {
      const mode = this.getSelectedMode();
      const isTournament = mode === 'tournament';
      const isTraining = mode === 'training';

      this.els.cfgBlindIncrease.disabled = !isTournament;
      this.els.cfgHandsPerLevel.disabled = !isTournament || !this.els.cfgBlindIncrease.checked;
      this.els.handsPerLevelField.style.opacity = this.els.cfgHandsPerLevel.disabled ? '0.4' : '1';
      this.els.cfgHints.disabled = !isTraining;
      this.els.cfgHints.parentElement.style.opacity = isTraining ? '1' : '0.45';
    }

    getSelectedMode() {
      const selected = document.querySelector('input[name="cfgMode"]:checked');
      return selected ? selected.value : 'quick';
    }

    handleConfigSubmit() {
      const mode = this.getSelectedMode();
      const stack = Number(this.els.cfgStack.value);
      const sb = Number(this.els.cfgSb.value);
      const bb = Number(this.els.cfgBb.value);
      const handsPerLevel = Number(this.els.cfgHandsPerLevel.value);

      if (!Number.isFinite(stack) || stack < 20) {
        this.toast('El stack inicial debe ser de al menos 20 fichas.', 'error');
        this.els.cfgStack.focus();
        return;
      }
      if (!Number.isFinite(sb) || sb < 1 || !Number.isFinite(bb) || bb < 2) {
        this.toast('Las ciegas deben ser números válidos.', 'error');
        this.els.cfgSb.focus();
        return;
      }
      if (bb <= sb) {
        this.toast('La ciega grande debe ser mayor que la pequeña.', 'error');
        this.els.cfgBb.focus();
        return;
      }

      if (this.game.isBettingPhase() &&
          !window.confirm('Hay una mano en curso. ¿Empezar una nueva partida de todos modos?')) {
        return;
      }

      const config = {
        heroName: (this.els.cfgName.value || 'Tú').trim() || 'Tú',
        aiCount: Number(this.els.cfgAiCount.value),
        startingStack: Math.round(stack),
        smallBlind: Math.round(sb),
        bigBlind: Math.round(bb),
        mode: mode,
        difficulty: this.els.cfgDifficulty.value,
        trainingHints: this.els.cfgHints.checked,
        blindIncrease: this.els.cfgBlindIncrease.checked,
        handsPerLevel: Number.isFinite(handsPerLevel) && handsPerLevel > 0
          ? Math.round(handsPerLevel)
          : 8
      };

      this.closeModal('configModal');
      if (this.callbacks.onNewGame) this.callbacks.onNewGame(config);
    }

    openConfig() {
      this.populateConfig(this.game.state.config);
      this.openModal('configModal');
    }

    openStats() {
      this.openModal('statsModal');
      const self = this;
      window.requestAnimationFrame(function () {
        self.drawStatsCharts();
      });
    }

    /* ============================ MODALES ============================ */

    openModal(id) {
      const modal = document.getElementById(id);
      if (!modal) return;

      if (this.activeModalId && this.activeModalId !== id) {
        this.closeModal(this.activeModalId, true);
      }

      this.lastFocusedElement = document.activeElement;
      this.activeModalId = id;
      modal.hidden = false;
      document.body.classList.add('modal-open');

      const focusTarget = modal.querySelector('input, select, button');
      if (focusTarget) {
        window.setTimeout(function () { focusTarget.focus(); }, 30);
      }
    }

    closeModal(id, keepBodyLock) {
      const modal = document.getElementById(id);
      if (!modal) return;
      modal.hidden = true;

      if (!keepBodyLock) {
        this.activeModalId = null;
        document.body.classList.remove('modal-open');
        if (this.lastFocusedElement && typeof this.lastFocusedElement.focus === 'function') {
          this.lastFocusedElement.focus();
        }
      }
    }

    /* ============================ REPLAY ============================ */

    openReplay(record) {
      if (!record || !Array.isArray(record.events) || record.events.length === 0) {
        this.toast('No hay datos de replay para esta mano.', 'error');
        return;
      }

      this.replay = {
        record: record,
        step: 0
      };

      this.els.replayTitle.textContent = 'Replay · Mano #' + record.handNumber;
      this.els.replayTimeline.innerHTML = record.events.map(function (event, index) {
        return '<button class="replay-step' +
          (event.type === 'result' ? ' is-result' : '') +
          '" type="button" data-replay-step="' + index + '">' +
          (index + 1) + '. ' + escapeHtml(event.description) +
        '</button>';
      }).join('');

      this.openModal('replayModal');
      this.renderReplayStep(0);
    }

    moveReplay(direction) {
      if (!this.replay) return;
      const next = this.replay.step + direction;
      if (next < 0 || next >= this.replay.record.events.length) return;
      this.renderReplayStep(next);
    }

    renderReplayStep(step) {
      if (!this.replay) return;
      const record = this.replay.record;
      const events = record.events;
      const clamped = Math.max(0, Math.min(events.length - 1, step));
      this.replay.step = clamped;

      const event = events[clamped];
      const board = event.board || [];
      const winningCodes = event.type === 'result'
        ? (record.winningCardCodes || [])
        : [];

      this.els.replayStreet.textContent = STREET_LABELS[event.street] || event.street || '';
      this.els.replayPot.textContent = formatChips(event.pot || 0);
      this.els.replayDescription.textContent = event.description || '';
      this.els.replayStepLabel.textContent = 'Paso ' + (clamped + 1) + ' / ' + events.length;

      const boardHtml = [];
      for (let index = 0; index < 5; index += 1) {
        const card = board[index];
        boardHtml.push(cardHtml(card, {
          highlight: Boolean(card && winningCodes.indexOf(card.code) !== -1)
        }));
      }
      this.els.replayBoard.innerHTML = boardHtml.join('');

      this.els.replayPlayers.innerHTML = record.players.map(function (player) {
        const cards = (player.holeCards || []).map(function (card) {
          return cardHtml(card, { mini: true });
        }).join('');

        return '<span class="replay-player' + (player.folded ? ' is-folded' : '') + '">' +
          '<span aria-hidden="true">' + escapeHtml(player.avatar || '♠') + '</span>' +
          '<span>' + escapeHtml(player.name) + '</span>' +
          '<span class="mini-cards">' + (cards || '<span class="muted">—</span>') + '</span>' +
        '</span>';
      }).join('');

      this.els.replayPrev.disabled = clamped === 0;
      this.els.replayNext.disabled = clamped === events.length - 1;

      const timeline = this.els.replayTimeline;
      timeline.querySelectorAll('[data-replay-step]').forEach(function (button) {
        button.classList.toggle('is-active', Number(button.dataset.replayStep) === clamped);
      });

      const active = timeline.querySelector('.replay-step.is-active');
      if (active && active.scrollIntoView) {
        active.scrollIntoView({ block: 'nearest' });
      }
    }

    /* ============================ TOASTS ============================ */

    toast(message, type, timeout) {
      if (!message) return;
      const element = document.createElement('div');
      element.className = 'toast' + (type === 'error' ? ' is-error' : type === 'success' ? ' is-success' : '');
      element.textContent = message;
      this.els.toastStack.appendChild(element);

      while (this.els.toastStack.children.length > 4) {
        this.els.toastStack.removeChild(this.els.toastStack.firstChild);
      }

      window.setTimeout(function () {
        if (element.parentNode) element.parentNode.removeChild(element);
      }, timeout || 4200);
    }
  }

  return {
    PokerUI: PokerUI,
    escapeHtml: escapeHtml,
    cardHtml: cardHtml,
    formatChips: formatChips
  };
});
