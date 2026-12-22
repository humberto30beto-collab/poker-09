'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Engine = require('../js/gameEngine.js');
const AI = require('../js/ai.js');
const Deck = require('../js/deck.js');

function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

function makeGame() {
  return Engine.createGame({
    aiCount: 3,
    startingStack: 1000,
    smallBlind: 5,
    bigBlind: 10,
    mode: 'tournament',
    difficulty: 'easy',
    blindIncrease: false
  }, {
    savedTable: {
      players: [
        { id: 'human', stack: 1000 },
        { id: 'ai-1', stack: 1000 },
        { id: 'ai-2', stack: 1000 },
        { id: 'ai-3', stack: 1000 }
      ],
      buttonIndex: 3,
      handNumber: 0,
      level: 1
    },
    rng: mulberry32(77)
  });
}

test('las cuatro personalidades tienen etiqueta y configuración', () => {
  ['tag', 'loose-passive', 'maniac', 'rock'].forEach((id) => {
    const personality = AI.getPersonality(id);
    assert.equal(personality.id, id);
    assert.ok(personality.label.length > 2);
    assert.ok(personality.bluff >= 0);
  });

  assert.equal(AI.getPersonalityLabel('maniac'), 'Maniac');
  assert.equal(AI.getDifficulty('hard').label, 'Difícil');
});

test('la equidad Monte Carlo distingue manos premium de manos débiles', () => {
  const rng = mulberry32(123456);
  const aa = AI.estimateEquity(
    [Deck.parseCard('As'), Deck.parseCard('Ah')],
    [],
    1,
    1800,
    rng
  );
  const offsuit = AI.estimateEquity(
    [Deck.parseCard('7c'), Deck.parseCard('2d')],
    [],
    1,
    1800,
    rng
  );

  assert.ok(aa > 0.75, 'AA debe tener una equidad alta: ' + aa);
  assert.ok(offsuit < 0.45, '72o debe tener una equidad baja: ' + offsuit);
  assert.ok(aa > offsuit + 0.3);
});

test('un board de escalera real reparte la equidad entre todos los rivales', () => {
  const board = ['As', 'Ks', 'Qs', 'Js', 'Ts'].map(Deck.parseCard);
  const hero = [Deck.parseCard('2c'), Deck.parseCard('3c')];
  const equity = AI.estimateEquity(hero, board, 2, 300, mulberry32(9));
  assert.ok(Math.abs(equity - 1 / 3) < 1e-9);
});

test('la IA solo devuelve acciones legales y las partidas terminan', () => {
  const game = makeGame();
  const rng = mulberry32(2026);
  let actions = 0;
  let hands = 0;

  while (!game.state.tournamentOver && hands < 6) {
    const started = game.startHand();
    if (!started.ok) break;
    hands += 1;

    let guard = 0;
    while (game.isBettingPhase() && guard < 400) {
      const player = game.getCurrentPlayer();
      const decision = AI.decide(game, player, { difficulty: 'easy', rng: rng });
      assert.ok(decision, 'la IA debe devolver una acción');
      assert.ok(['fold', 'check', 'call', 'bet', 'raise', 'allin'].includes(decision.type));

      const result = game.act(player.id, decision.type, decision.amount);
      assert.equal(result.ok, true, JSON.stringify({
        decision: decision,
        error: result.error,
        legal: game.getLegalActions(player.id)
      }));
      actions += 1;
      guard += 1;
    }

    assert.equal(game.isBettingPhase(), false);
    assert.ok(game.getLastHandResult());
  }

  assert.ok(hands > 0);
  assert.ok(actions > 0);
});

test('buildAdvice devuelve una recomendación coherente con pot odds', () => {
  const game = makeGame();
  game.startHand();
  assert.equal(game.act('ai-3', 'fold').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'human');

  const hero = game.getPlayer('human');
  const valueAdvice = AI.buildAdvice(game, hero, 0.8);
  assert.equal(valueAdvice.title, 'Subir por valor');
  assert.ok(valueAdvice.potOdds > 0);

  const weakAdvice = AI.buildAdvice(game, hero, 0.05);
  assert.equal(weakAdvice.title, 'Retirarse');
});

test('buildAdvice reconoce valor multiway después de varios limps', () => {
  const game = makeGame();
  game.startHand();
  assert.equal(game.act('ai-3', 'call').ok, true);
  assert.equal(game.act('human', 'call').ok, true);
  assert.equal(game.act('ai-1', 'call').ok, true);

  const bigBlind = game.getPlayer('ai-2');
  assert.equal(game.getCurrentPlayer().id, 'ai-2');
  assert.equal(game.getLegalActions('ai-2').toCall, 0);

  // Con 3 rivales, una equidad del 50% es muy superior a la parte justa (25%).
  const advice = AI.buildAdvice(game, bigBlind, 0.5);
  assert.equal(advice.title, 'Apostar por valor');
});

test('la posición relativa está entre 0 y 1 para todos los jugadores', () => {
  const game = makeGame();
  game.startHand();

  game.state.players.filter((player) => player.inHand).forEach((player) => {
    const position = AI.getPositionScore(game, player);
    assert.ok(position >= 0 && position <= 1);
  });
});
