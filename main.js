/*
 * main.js
 * ---------------------------------------------------------------------------
 * Punto de entrada y orquestador:
 *  - Carga configuración, estadísticas y mesa guardada.
 *  - Conecta motor, IA, UI y persistencia.
 *  - Controla el ritmo de las decisiones de la IA.
 *  - Calcula la equidad del entrenador sin bloquear la interfaz.
 */
(function () {
  'use strict';

  document.addEventListener('DOMContentLoaded', init);

  let game = null;
  let ui = null;
  let stats = null;
  let config = null;
  let aiTimer = null;
  let lastRecordedHandId = null;
  let recentHands = [];
  let coachToken = 0;
  let coachCache = new Map();
  let restoreNoticeShown = false;

  function init() {
    try {
      const savedTable = Poker.Stats.loadTable();
      const savedConfig = Poker.Stats.loadConfig();

      // La configuración guardada actualiza la del snapshot (por ejemplo,
      // si el jugador activó/desactivó las sugerencias después de la mano).
      const baseConfig = Object.assign(
        {},
        Poker.GameEngine.DEFAULT_CONFIG,
        savedTable && savedTable.config ? savedTable.config : {},
        savedConfig || {}
      );

      config = Poker.GameEngine.normalizeConfig(baseConfig);
      Poker.Stats.saveConfig(config);
      stats = Poker.Stats.loadStats();

      const engineOptions = {};
      if (savedTable && savedTable.players &&
          savedTable.players.length === config.aiCount + 1) {
        engineOptions.savedTable = savedTable;
        restoreNoticeShown = Boolean(savedTable.handNumber);
      } else if (savedTable) {
        Poker.Stats.clearTable();
      }

      game = Poker.GameEngine.createGame(config, engineOptions);

      ui = new Poker.UI.PokerUI(game, {
        onAction: handleHumanAction,
        onNextHand: handleNextHand,
        onNewGame: startNewGame,
        onToggleHints: toggleTrainingHints,
        onResetStats: resetStatistics
      });

      ui.renderStats(Poker.Stats.derive(stats));
      ui.clearCoach();
      ui.setRecentHands(recentHands);
      ui.render();

      if (game.state.tournamentOver) {
        ui.toast('El torneo guardado ya había terminado. Puedes iniciar uno nuevo.', 'info', 6000);
        return;
      }

      if (restoreNoticeShown) {
        ui.toast('Mesa restaurada: stacks, ciegas y botón continúan donde quedaron.', 'info', 5000);
      }

      beginNextHand();
    } catch (error) {
      showFatalError(error);
    }
  }

  function heroProfile() {
    const derived = Poker.Stats.derive(stats);
    return {
      handsPlayed: derived.handsPlayed,
      vpip: derived.vpip / 100,
      pfr: derived.pfr / 100,
      aggression: derived.aggression
    };
  }

  function beginNextHand() {
    clearAiTimer();
    coachToken += 1;

    const started = game.startHand();

    if (!started.ok) {
      ui.render();
      if (started.tournamentOver) {
        ui.toast('No quedan jugadores suficientes. El torneo ha terminado.', 'info', 4500);
      } else {
        ui.toast(started.error || 'No se pudo iniciar la mano.', 'error');
      }
      return;
    }

    if (started.notices && started.notices.length) {
      const message = started.notices.join(' ');
      ui.toast(message, 'info', 4200);
    }

    ui.clearCoach();
    ui.render();

    if (game.state.phase === 'complete') {
      handleHandComplete();
      return;
    }

    advanceTurn();
  }

  function clearAiTimer() {
    if (aiTimer) {
      window.clearTimeout(aiTimer);
      aiTimer = null;
    }
  }

  /**
   * Decide si toca actuar al humano, esperar a la IA o cerrar la mano.
   * Todas las transiciones pasan por aquí para evitar dobles turnos.
   */
  function advanceTurn() {
    clearAiTimer();
    coachToken += 1;

    if (!game.isBettingPhase()) {
      if (game.state.phase === 'complete') {
        handleHandComplete();
      }
      return;
    }

    const current = game.getCurrentPlayer();
    if (!current) return;

    ui.render();

    if (current.type === 'human') {
      if (game.state.mode === 'training' && game.state.config.trainingHints) {
        requestCoach();
      } else {
        ui.clearCoach();
      }
      return;
    }

    ui.clearCoach();

    // No hacemos actuar a la IA mientras el jugador está en un modal.
    if (ui.activeModalId) {
      aiTimer = window.setTimeout(advanceTurn, 500);
      return;
    }

    const delay = 480 + Math.floor(Math.random() * 620);

    aiTimer = window.setTimeout(function () {
      aiTimer = null;

      if (!game.isBettingPhase()) {
        if (game.state.phase === 'complete') handleHandComplete();
        return;
      }

      if (ui.activeModalId) {
        aiTimer = window.setTimeout(advanceTurn, 450);
        return;
      }

      const actor = game.getCurrentPlayer();
      if (!actor || actor.type !== 'ai') {
        advanceTurn();
        return;
      }

      let decision = null;

      try {
        decision = Poker.AI.decide(game, actor, {
          difficulty: game.state.config.difficulty,
          heroStats: heroProfile()
        });
      } catch (error) {
        decision = null;
      }

      if (!decision) {
        decision = safeFallbackDecision(actor);
      }

      let result = game.act(actor.id, decision.type, decision.amount);

      // Red de seguridad: si una decisión de la IA fuese inválida, se usa una
      // acción legal simple en lugar de romper la partida.
      if (!result.ok) {
        const fallback = safeFallbackDecision(actor);
        result = game.act(actor.id, fallback.type, fallback.amount);
      }

      if (!result.ok) {
        ui.toast('La IA no pudo completar su acción. Se reinicia el turno.', 'error');
        ui.render();
        return;
      }

      coachToken += 1;
      ui.clearCoach();
      ui.render();

      if (game.state.phase === 'complete') {
        handleHandComplete();
      } else {
        advanceTurn();
      }
    }, delay);
  }

  function safeFallbackDecision(player) {
    const legal = game.getLegalActions(player.id);
    if (!legal) return { type: 'fold' };
    if (legal.canCheck) return { type: 'check' };
    if (legal.canCall) return { type: 'call' };
    return { type: 'fold' };
  }

  function handleHumanAction(type, amount) {
    if (!game.isBettingPhase()) return;

    const current = game.getCurrentPlayer();
    if (!current || current.type !== 'human') return;

    clearAiTimer();
    coachToken += 1;

    const result = game.act(current.id, type, amount);
    if (!result.ok) {
      ui.toast(result.error || 'Acción no válida.', 'error');
      ui.render();
      return;
    }

    ui.clearCoach();
    ui.render();

    if (game.state.phase === 'complete') {
      handleHandComplete();
    } else {
      advanceTurn();
    }
  }

  /**
   * Se ejecuta una sola vez por mano: registra estadísticas, guarda el stack y
   * actualiza el historial y el panel de resultados.
   */
  function handleHandComplete() {
    clearAiTimer();
    coachToken += 1;

    const result = game.state.handResult;

    if (!result) {
      ui.render();
      return;
    }

    if (lastRecordedHandId !== result.id) {
      lastRecordedHandId = result.id;

      if (result.heroInHand) {
        stats = Poker.Stats.recordHand(result);
        ui.renderStats(Poker.Stats.derive(stats));
      }

      if (!recentHands.some(function (hand) { return hand.id === result.id; })) {
        recentHands.unshift(result);
        recentHands = recentHands.slice(0, 8);
      }

      ui.setRecentHands(recentHands);
      Poker.Stats.saveConfig(game.state.config);
      Poker.Stats.saveTable(game.getTableSnapshot());
    }

    ui.clearCoach();
    ui.render();

    if (result.tournamentOver) {
      const champion = game.state.champion;
      if (champion) {
        ui.toast(champion.name + ' es el campeón del torneo.', 'success', 5000);
      }
    }
  }

  function handleNextHand() {
    clearAiTimer();

    if (game.state.tournamentOver) {
      startNewGame(game.state.config);
      return;
    }

    beginNextHand();
  }

  function startNewGame(newConfig) {
    clearAiTimer();
    coachToken += 1;
    coachCache = new Map();
    lastRecordedHandId = null;
    recentHands = [];

    config = Poker.GameEngine.normalizeConfig(newConfig || game.state.config);
    Poker.Stats.saveConfig(config);
    Poker.Stats.clearTable();

    game = Poker.GameEngine.createGame(config);
    ui.setGame(game);
    ui.setRecentHands([]);
    ui.renderStats(Poker.Stats.derive(stats));
    ui.clearCoach();
    ui.render();

    ui.toast('Nueva partida: ' + Poker.GameEngine.formatChips(config.startingStack) +
      ' fichas por jugador.', 'success', 3600);

    beginNextHand();
  }

  function toggleTrainingHints(enabled) {
    game.state.config.trainingHints = Boolean(enabled);
    config = game.state.config;
    Poker.Stats.saveConfig(config);
    ui.renderCoachToggle();

    if (game.state.mode !== 'training') {
      ui.clearCoach();
      return;
    }

    if (enabled && game.isBettingPhase()) {
      const current = game.getCurrentPlayer();
      if (current && current.type === 'human') {
        coachToken += 1;
        requestCoach(true);
        return;
      }
    }

    coachToken += 1;
    ui.clearCoach();
  }

  function requestCoach(force) {
    if (game.state.mode !== 'training' || !game.state.config.trainingHints) {
      ui.clearCoach();
      return;
    }

    if (!game.isBettingPhase()) return;

    const hero = game.getPlayer('human');
    const current = game.getCurrentPlayer();

    if (!hero || !current || current.type !== 'human' || !hero.inHand || hero.folded) {
      ui.clearCoach();
      return;
    }

    const legal = game.getLegalActions(hero.id);
    if (!legal) return;

    const opponents = game.getOpponentsInHand(hero.id).length;
    const key = [
      game.state.handId,
      hero.holeCards.map(function (card) { return card.code; }).join(''),
      game.state.community.map(function (card) { return card.code; }).join(''),
      opponents
    ].join('|');

    const token = coachToken;
    ui.setCoachLoading();

    window.setTimeout(function () {
      if (token !== coachToken) return;
      if (!game.isBettingPhase()) return;
      if (game.state.mode !== 'training' || !game.state.config.trainingHints) return;

      const currentNow = game.getCurrentPlayer();
      if (!currentNow || currentNow.type !== 'human') return;

      const legalNow = game.getLegalActions(hero.id);
      if (!legalNow) return;

      let equity = coachCache.get(key);

      if (equity === undefined || force) {
        try {
          equity = Poker.AI.estimateEquity(
            hero.holeCards,
            game.state.community,
            opponents,
            280,
            Math.random
          );
          if (!force) {
            coachCache.set(key, equity);
            if (coachCache.size > 40) {
              const firstKey = coachCache.keys().next().value;
              coachCache.delete(firstKey);
            }
          }
        } catch (error) {
          ui.clearCoach();
          return;
        }
      }

      if (token !== coachToken) return;

      const advice = Poker.AI.buildAdvice(game, hero, equity);
      ui.renderCoach({
        equity: equity,
        advice: advice,
        legal: legalNow,
        opponents: opponents
      });
    }, 35);
  }

  function resetStatistics() {
    if (!window.confirm('¿Borrar todas las estadísticas acumuladas? Esta acción no reinicia la mesa.')) {
      return;
    }

    Poker.Stats.resetStats();
    stats = Poker.Stats.loadStats();
    ui.renderStats(Poker.Stats.derive(stats));
    ui.toast('Estadísticas borradas.', 'success', 3000);
  }

  function showFatalError(error) {
    const container = document.createElement('div');
    container.style.cssText = 'position:fixed;inset:0;z-index:999;display:grid;place-items:center;' +
      'padding:24px;background:#050a08;color:#f3efe4;font-family:Segoe UI,Arial,sans-serif;';
    const message = error && error.message ? error.message : 'Error desconocido.';
    container.innerHTML = '<div style="max-width:520px;border:1px solid rgba(216,181,106,.3);' +
      'border-radius:16px;padding:24px;background:#0c1913;">' +
      '<h1 style="margin:0 0 8px;font-family:Georgia,serif;color:#f2dfa8;">No se pudo iniciar la mesa</h1>' +
      '<p style="color:#c8d1cb;font-size:14px;line-height:1.6;">' + message.replace(/[<>&]/g, '') + '</p>' +
      '<p style="color:#879c92;font-size:12px;">Recarga la página. Si persiste, borra los datos del sitio en tu navegador.</p>' +
      '</div>';
    document.body.appendChild(container);
  }
})();
