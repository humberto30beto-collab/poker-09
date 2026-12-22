'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Deck = require('../js/deck.js');
const Evaluator = require('../js/handEvaluator.js');

function cards(text) {
  return text.trim().split(/\s+/).map(Deck.parseCard);
}

function evaluate(text) {
  return Evaluator.evaluateHand(cards(text));
}

test('detecta las nueve categorías de mano', () => {
  const cases = [
    ['As Ks Qs Js Ts', 8, 'Escalera real'],
    ['9h 8h 7h 6h 5h', 8, 'Escalera de color al 9'],
    ['5h 4h 3h 2h Ah', 8, 'Escalera de color al 5'],
    ['Ah Ad Ac As Kd', 7, 'Póker de A'],
    ['Kh Kd Kc 8s 8d', 6, 'Full house de K sobre 8'],
    ['Ah Kh Qh Jh 9h', 5, 'Color de A'],
    ['9s 8d 7c 6h 5s', 4, 'Escalera al 9'],
    ['Ah Ad Ac Ks Qd', 3, 'Trío de A con kicker K'],
    ['Ah Ad Kc Ks Qd', 2, 'Doble pareja de A y K'],
    ['Ah Ad Ks Qc Jd', 1, 'Pareja de A con kicker K'],
    ['Ah Kd Qs Jc 9d', 0, 'Carta alta A']
  ];

  cases.forEach(([hand, expectedCategory, fragment]) => {
    const result = evaluate(hand);
    assert.equal(result.categoryIndex, expectedCategory, hand);
    assert.match(result.handLabel, new RegExp(fragment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.equal(result.bestFive.length, 5);
  });
});

test('la rueda A-2-3-4-5 es escalera al 5 y pierde contra escalera al 6', () => {
  const wheel = evaluate('As 2d 3c 4h 5s');
  const sixHigh = evaluate('2s 3d 4c 5h 6s');

  assert.equal(wheel.categoryId, 'straight');
  assert.deepEqual(wheel.values, [5]);
  assert.ok(Evaluator.compareResults(sixHigh, wheel) > 0);
});

test('evalúa correctamente de 5 a 7 cartas y elige la mejor combinación', () => {
  const result = evaluate('As Ks Qs Js Ts 2d 3c');
  assert.equal(result.categoryId, 'straightFlush');
  assert.equal(result.handLabel, 'Escalera real');
  assert.deepEqual(
    result.bestFive.map((card) => card.code).sort(),
    ['As', 'Js', 'Ks', 'Qs', 'Ts'].sort()
  );
});

test('un full house en el board puede mejorar con una carta privada', () => {
  // Board: K K 8 8 2. Con un K en mano hay full house de K sobre 8.
  const result = evaluate('Kh Kd Kc 8s 8d 2h 3c');
  assert.equal(result.categoryId, 'fullHouse');
  assert.deepEqual(result.values, [13, 8]);
});

test('los kickers desempatan parejas y tríos', () => {
  const pairAceKing = evaluate('Ah Ad Kc 9s 5d');
  const pairAceQueen = evaluate('As Ac Qh 9d 5c');
  assert.ok(Evaluator.compareResults(pairAceKing, pairAceQueen) > 0);

  const tripsAceKing = evaluate('Ah Ad Ac Ks 5d');
  const tripsAceQueen = evaluate('As Ac Ah Qh 5c');
  assert.ok(Evaluator.compareResults(tripsAceKing, tripsAceQueen) > 0);
});

test('empates exactos y split pots', () => {
  const boardRoyalA = evaluate('As Ks Qs Js Ts 2d 3c');
  const boardRoyalB = evaluate('Ah Kh Qh Jh Th 4d 5c');
  assert.equal(Evaluator.compareResults(boardRoyalA, boardRoyalB), 0);
  assert.equal(Evaluator.isTie(boardRoyalA, boardRoyalB), true);
});

test('un color más alto gana y un color empatado usa los cinco rangos', () => {
  const aceHighFlush = evaluate('Ah Kh 9h 6h 3h 2c 4d');
  const kingHighFlush = evaluate('Kh Qh Jh 9h 8h 2d 3c');
  assert.ok(Evaluator.compareResults(aceHighFlush, kingHighFlush) > 0);

  const flushA = evaluate('Ah Kh 9h 6h 3h 2c 4d');
  const flushB = evaluate('As Ks 9s 6s 3s 2d 4c');
  assert.equal(Evaluator.compareResults(flushA, flushB), 0);
});

test('rechaza cartas duplicadas y cantidades inválidas', () => {
  assert.throws(() => evaluate('As As Ks Qs Js'), /duplicadas/i);
  assert.throws(() => evaluate('As Ks Qs Js'), /entre 5 y 7/i);
  assert.throws(() => cards('Xx'), /inválido/i);
});

test('la baraja contiene 52 cartas únicas y el reparto las elimina', () => {
  const deck = Deck.createDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck.map((card) => card.code)).size, 52);

  const drawn = Deck.draw(deck, 5);
  assert.equal(drawn.length, 5);
  assert.equal(deck.length, 47);
  assert.equal(new Set(drawn.map((card) => card.code)).size, 5);
});

test('el barajado con RNG determinista es reproducible', () => {
  function seeded(seed) {
    return function () {
      let t = seed += 0x6D2B79F5;
      t = Math.imul(t ^ t >>> 15, t | 1);
      t ^= t + Math.imul(t ^ t >>> 7, t | 61);
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  const a = Deck.shuffle(Deck.createDeck(), seeded(42));
  const b = Deck.shuffle(Deck.createDeck(), seeded(42));
  assert.deepEqual(Deck.codes(a), Deck.codes(b));
});
