/*
 * stats.js
 * ---------------------------------------------------------------------------
 * Estadísticas del jugador y persistencia en localStorage.
 *
 * Se guardan tres cosas independientes:
 *  - Configuración de la mesa.
 *  - Estadísticas acumuladas (VPIP, PFR, agresividad, showdowns, gráfico).
 *  - Snapshot de stacks/posición para continuar la mesa tras recargar.
 *
 * Todo acceso a localStorage está protegido: si el navegador lo bloquea,
 * la aplicación sigue funcionando en memoria.
 */
(function (root, factory) {
  'use strict';

  const api = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Poker = root.Poker || {};
    root.Poker.Stats = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KEYS = {
    config: 'pokerNLHE.config.v1',
    stats: 'pokerNLHE.stats.v1',
    table: 'pokerNLHE.table.v1'
  };

  const MAX_HISTORY = 250;

  function nowIso() {
    return new Date().toISOString();
  }

  function safeGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function safeSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  function safeRemove(key) {
    try {
      window.localStorage.removeItem(key);
      return true;
    } catch (error) {
      return false;
    }
  }

  function readJSON(key) {
    const raw = safeGet(key);
    if (!raw) return null;

    try {
      return JSON.parse(raw);
    } catch (error) {
      return null;
    }
  }

  function writeJSON(key, value) {
    return safeSet(key, JSON.stringify(value));
  }

  function defaultStats() {
    return {
      version: 1,
      handsPlayed: 0,
      handsWon: 0,
      vpipHands: 0,
      pfrHands: 0,
      aggressiveActions: 0,
      calls: 0,
      showdowns: 0,
      showdownsWon: 0,
      netProfit: 0,
      biggestPot: 0,
      stackHistory: [],
      lastHandId: null,
      lastHandAt: null
    };
  }

  function safeNumber(value, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : fallback;
  }

  function normalizeStats(raw) {
    const stats = defaultStats();
    if (!raw || typeof raw !== 'object') return stats;

    stats.handsPlayed = Math.max(0, Math.floor(safeNumber(raw.handsPlayed, 0)));
    stats.handsWon = Math.max(0, Math.floor(safeNumber(raw.handsWon, 0)));
    stats.vpipHands = Math.max(0, Math.floor(safeNumber(raw.vpipHands, 0)));
    stats.pfrHands = Math.max(0, Math.floor(safeNumber(raw.pfrHands, 0)));
    stats.aggressiveActions = Math.max(0, Math.floor(safeNumber(raw.aggressiveActions, 0)));
    stats.calls = Math.max(0, Math.floor(safeNumber(raw.calls, 0)));
    stats.showdowns = Math.max(0, Math.floor(safeNumber(raw.showdowns, 0)));
    stats.showdownsWon = Math.max(0, Math.floor(safeNumber(raw.showdownsWon, 0)));
    stats.netProfit = Math.round(safeNumber(raw.netProfit, 0));
    stats.biggestPot = Math.max(0, Math.round(safeNumber(raw.biggestPot, 0)));
    stats.lastHandId = raw.lastHandId || null;
    stats.lastHandAt = raw.lastHandAt || null;

    if (Array.isArray(raw.stackHistory)) {
      stats.stackHistory = raw.stackHistory
        .filter(function (entry) {
          return entry && Number.isFinite(Number(entry.stack));
        })
        .slice(-MAX_HISTORY)
        .map(function (entry) {
          return {
            hand: Math.max(0, Math.floor(safeNumber(entry.hand, 0))),
            stack: Math.max(0, Math.round(safeNumber(entry.stack, 0))),
            at: entry.at || null
          };
        });
    }

    return stats;
  }

  function loadStats() {
    return normalizeStats(readJSON(KEYS.stats));
  }

  function saveStats(stats) {
    return writeJSON(KEYS.stats, normalizeStats(stats));
  }

  /**
   * Agrega el resultado de una mano. Es idempotente por handId para evitar
   * contar dos veces si la UI vuelve a renderizar el resultado.
   */
  function recordHand(result) {
    const stats = loadStats();

    if (!result || !result.heroInHand) {
      return stats;
    }

    if (result.id && stats.lastHandId === result.id) {
      return stats;
    }

    stats.handsPlayed += 1;
    if (result.heroWon) stats.handsWon += 1;
    if (result.heroVPIP) stats.vpipHands += 1;
    if (result.heroPFR) stats.pfrHands += 1;
    stats.aggressiveActions += Math.max(0, result.heroAggressiveActions || 0);
    stats.calls += Math.max(0, result.heroCalls || 0);
    if (result.heroShowdown) {
      stats.showdowns += 1;
      if (result.heroWon) stats.showdownsWon += 1;
    }

    stats.netProfit += Math.round(result.heroNet || 0);
    stats.biggestPot = Math.max(stats.biggestPot, Math.round(result.finalPot || 0));

    const hero = (result.players || []).find(function (player) {
      return player.id === result.heroId;
    });

    if (hero) {
      stats.stackHistory.push({
        hand: stats.handsPlayed,
        stack: Math.max(0, Math.round(hero.endingStack)),
        at: result.timestamp || nowIso()
      });
      if (stats.stackHistory.length > MAX_HISTORY) {
        stats.stackHistory = stats.stackHistory.slice(-MAX_HISTORY);
      }
    }

    stats.lastHandId = result.id || null;
    stats.lastHandAt = nowIso();
    saveStats(stats);
    return stats;
  }

  /** Derivados para la UI (porcentajes y factor de agresividad). */
  function derive(stats) {
    const source = normalizeStats(stats || loadStats());
    const hands = source.handsPlayed;
    // Si no hubo calls, el factor es infinito en la práctica. La UI lo muestra
    // como ∞; si tampoco hubo agresiones, el factor es 0.
    const aggression = source.calls > 0
      ? source.aggressiveActions / source.calls
      : source.aggressiveActions > 0 ? Infinity : 0;

    return {
      handsPlayed: hands,
      handsWon: source.handsWon,
      winRate: hands > 0 ? (source.handsWon / hands) * 100 : 0,
      vpip: hands > 0 ? (source.vpipHands / hands) * 100 : 0,
      pfr: hands > 0 ? (source.pfrHands / hands) * 100 : 0,
      aggression: aggression,
      showdowns: source.showdowns,
      showdownsWon: source.showdownsWon,
      showdownWinRate: source.showdowns > 0
        ? (source.showdownsWon / source.showdowns) * 100
        : 0,
      netProfit: source.netProfit,
      biggestPot: source.biggestPot,
      stackHistory: source.stackHistory.slice(),
      aggressiveActions: source.aggressiveActions,
      calls: source.calls
    };
  }

  function resetStats() {
    const fresh = defaultStats();
    saveStats(fresh);
    return fresh;
  }

  function loadConfig() {
    const raw = readJSON(KEYS.config);
    return raw && typeof raw === 'object' ? raw : null;
  }

  function saveConfig(config) {
    return writeJSON(KEYS.config, config);
  }

  function loadTable() {
    const raw = readJSON(KEYS.table);
    if (!raw || raw.version !== 1 || !Array.isArray(raw.players)) return null;
    return raw;
  }

  function saveTable(snapshot) {
    return writeJSON(KEYS.table, snapshot);
  }

  function clearTable() {
    return safeRemove(KEYS.table);
  }

  function clearAll() {
    safeRemove(KEYS.config);
    safeRemove(KEYS.stats);
    safeRemove(KEYS.table);
  }

  return {
    KEYS: KEYS,
    defaultStats: defaultStats,
    normalizeStats: normalizeStats,
    loadStats: loadStats,
    saveStats: saveStats,
    recordHand: recordHand,
    derive: derive,
    resetStats: resetStats,
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    loadTable: loadTable,
    saveTable: saveTable,
    clearTable: clearTable,
    clearAll: clearAll
  };
});
