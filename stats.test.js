'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

// Mock mínimo de localStorage para probar persistencia sin navegador.
const store = new Map();
const localStorageMock = {
  getItem: (key) => (store.has(key) ? store.get(key) : null),
  setItem: (key, value) => { store.set(key, String(value)); },
  removeItem: (key) => { store.delete(key); }
};
global.window = { localStorage: localStorageMock };

const Stats = require('../js/stats.js');

function hand(overrides) {
  return Object.assign({
    id: 'hand-1',
    heroInHand: true,
    heroWon: true,
    heroVPIP: true,
    heroPFR: false,
    heroAggressiveActions: 1,
    heroCalls: 2,
    heroShowdown: true,
    heroNet: 120,
    finalPot: 360,
    heroId: 'human',
    players: [
      { id: 'human', endingStack: 1120 },
      { id: 'ai-1', endingStack: 880 }
    ]
  }, overrides || {});
}

test('registra manos, porcentajes y resultado neto', () => {
  const result = Stats.recordHand(hand());
  assert.equal(result.handsPlayed, 1);
  assert.equal(result.handsWon, 1);
  assert.equal(result.vpipHands, 1);
  assert.equal(result.pfrHands, 0);
  assert.equal(result.showdowns, 1);
  assert.equal(result.showdownsWon, 1);
  assert.equal(result.netProfit, 120);
  assert.equal(result.biggestPot, 360);
  assert.equal(result.stackHistory.length, 1);
  assert.equal(result.stackHistory[0].stack, 1120);

  const derived = Stats.derive(result);
  assert.equal(derived.vpip, 100);
  assert.equal(derived.pfr, 0);
  assert.equal(derived.winRate, 100);
  assert.equal(derived.aggression, 0.5);
});

test('es idempotente por handId', () => {
  const before = Stats.loadStats();
  const after = Stats.recordHand(hand());
  assert.equal(after.handsPlayed, before.handsPlayed);
  assert.equal(after.netProfit, before.netProfit);
});

test('acumula una segunda mano distinta y persiste en localStorage', () => {
  const result = Stats.recordHand(hand({
    id: 'hand-2',
    heroWon: false,
    heroVPIP: false,
    heroPFR: false,
    heroAggressiveActions: 0,
    heroCalls: 1,
    heroShowdown: false,
    heroNet: -40,
    finalPot: 80,
    players: [{ id: 'human', endingStack: 1080 }]
  }));

  assert.equal(result.handsPlayed, 2);
  assert.equal(result.vpipHands, 1);
  assert.equal(result.netProfit, 80);
  assert.equal(result.stackHistory.length, 2);

  const reloaded = Stats.loadStats();
  assert.equal(reloaded.handsPlayed, 2);
  assert.equal(reloaded.lastHandId, 'hand-2');
});

test('no cuenta manos observadas sin el héroe', () => {
  const before = Stats.loadStats();
  Stats.recordHand(hand({ id: 'observer', heroInHand: false }));
  const after = Stats.loadStats();
  assert.equal(after.handsPlayed, before.handsPlayed);
});

test('guarda y carga configuración y snapshot de mesa', () => {
  Stats.saveConfig({ mode: 'training', aiCount: 3 });
  assert.deepEqual(Stats.loadConfig(), { mode: 'training', aiCount: 3 });

  const snapshot = {
    version: 1,
    handNumber: 4,
    buttonIndex: 2,
    players: [{ id: 'human', stack: 900 }]
  };
  Stats.saveTable(snapshot);
  assert.deepEqual(Stats.loadTable(), snapshot);

  Stats.clearTable();
  assert.equal(Stats.loadTable(), null);
});

test('el factor de agresividad es infinito cuando hay agresiones y ningún call', () => {
  Stats.resetStats();
  const result = Stats.recordHand(hand({
    id: 'aggressive-hand',
    heroCalls: 0,
    heroAggressiveActions: 3,
    heroShowdown: false
  }));
  const derived = Stats.derive(result);
  assert.equal(derived.aggression, Infinity);
});

test('resetea estadísticas sin tocar la mesa', () => {
  Stats.resetStats();
  const derived = Stats.derive(Stats.loadStats());
  assert.equal(derived.handsPlayed, 0);
  assert.equal(derived.netProfit, 0);
  assert.deepEqual(derived.stackHistory, []);
});
