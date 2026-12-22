'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Engine = require('../js/gameEngine.js');
const Deck = require('../js/deck.js');

function mulberry32(seed) {
  return function () {
    let t = seed += 0x6D2B79F5;
    t = Math.imul(t ^ t >>> 15, t | 1);
    t ^= t + Math.imul(t ^ t >>> 7, t | 61);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

/**
 * Crea una partida de torneo con stacks y botón controlados.
 * El botón empieza a la izquierda del índice guardado (rotación normal).
 */
function makeGame(stacks, options) {
  const opts = options || {};
  const buttonIndex = opts.buttonIndex === undefined ? stacks.length - 1 : opts.buttonIndex;
  const players = stacks.map((stack, index) => ({
    id: index === 0 ? 'human' : 'ai-' + index,
    stack: stack
  }));

  const game = Engine.createGame({
    aiCount: stacks.length - 1,
    startingStack: 1000,
    smallBlind: opts.smallBlind || 5,
    bigBlind: opts.bigBlind || 10,
    mode: opts.mode || 'tournament',
    difficulty: 'medium',
    blindIncrease: false,
    handsPerLevel: 100
  }, {
    savedTable: {
      players: players,
      buttonIndex: buttonIndex,
      handNumber: 0,
      level: 1
    },
    rng: opts.rng || mulberry32(1234)
  });

  return game;
}

function totalChips(game) {
  return game.state.players.reduce((total, player) => {
    return total + player.stack + (player.totalBet || 0);
  }, 0);
}

test('calculatePots reparte main pot y side pots por niveles', () => {
  const pots = Engine.calculatePots([
    { id: 'short', totalBet: 100, folded: false },
    { id: 'medium', totalBet: 300, folded: false },
    { id: 'large', totalBet: 500, folded: false }
  ]);

  assert.equal(pots.length, 3);
  assert.deepEqual(pots.map((pot) => pot.amount), [300, 400, 200]);
  assert.deepEqual(pots[0].eligibleIds, ['short', 'medium', 'large']);
  assert.deepEqual(pots[1].eligibleIds, ['medium', 'large']);
  assert.deepEqual(pots[2].eligibleIds, ['large']);
});

test('las fichas de jugadores retirados son dead money y elegibles para los vivos', () => {
  const pots = Engine.calculatePots([
    { id: 'folded', totalBet: 300, folded: true },
    { id: 'a', totalBet: 100, folded: false },
    { id: 'b', totalBet: 100, folded: false }
  ]);

  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 500);
  assert.deepEqual(pots[0].eligibleIds, ['a', 'b']);
});

test('una capa sin elegibles se fusiona con el bote anterior', () => {
  const pots = Engine.calculatePots([
    { id: 'folded', totalBet: 300, folded: true },
    { id: 'a', totalBet: 100, folded: false }
  ]);

  assert.equal(pots.length, 1);
  assert.equal(pots[0].amount, 400);
  assert.deepEqual(pots[0].eligibleIds, ['a']);
});

test('valida la subida mínima y el orden preflop', () => {
  const game = makeGame([1000, 1000, 1000, 1000]);
  const start = game.startHand();
  assert.equal(start.ok, true);

  assert.equal(game.state.players.filter((player) => player.isDealer)[0].id, 'human');
  assert.equal(game.state.players.filter((player) => player.isSmallBlind)[0].id, 'ai-1');
  assert.equal(game.state.players.filter((player) => player.isBigBlind)[0].id, 'ai-2');
  assert.equal(game.getCurrentPlayer().id, 'ai-3');

  let result = game.act('ai-3', 'raise', 15);
  assert.equal(result.ok, false);
  assert.match(result.error, /mínima/i);

  result = game.act('ai-3', 'raise', 20);
  assert.equal(result.ok, true);
  assert.equal(game.getCurrentPlayer().id, 'human');

  result = game.act('human', 'raise', 29);
  assert.equal(result.ok, false);
  assert.match(result.error, /mínima/i);

  assert.equal(game.act('human', 'call').ok, true);
  assert.equal(game.act('ai-1', 'call').ok, true);
  assert.equal(game.act('ai-2', 'call').ok, true);

  assert.equal(game.state.phase, 'flop');
  assert.equal(game.getCurrentPlayer().id, 'ai-1');
  assert.equal(game.state.community.length, 3);
  assert.equal(game.state.pot, 80);
});

test('la ciega grande tiene opción de subir si todos igualan', () => {
  const game = makeGame([1000, 1000, 1000, 1000]);
  game.startHand();

  assert.equal(game.act('ai-3', 'call').ok, true);
  assert.equal(game.act('human', 'call').ok, true);
  assert.equal(game.act('ai-1', 'call').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'ai-2');

  const legal = game.getLegalActions('ai-2');
  assert.equal(legal.toCall, 0);
  assert.equal(legal.canCheck, true);
  assert.equal(legal.canRaise, true);

  assert.equal(game.act('ai-2', 'raise', 30).ok, true);
  assert.equal(game.state.currentBet, 30);
  assert.equal(game.getCurrentPlayer().id, 'ai-3');
});

test('heads-up: el botón es SB, actúa primero preflop y también después del flop', () => {
  const game = makeGame([1000, 1000, 0, 0], { buttonIndex: 3 });
  game.startHand();

  assert.deepEqual(
    game.state.players.filter((player) => player.inHand).map((player) => player.id),
    ['human', 'ai-1']
  );
  assert.equal(game.state.players.filter((player) => player.isDealer)[0].id, 'human');
  assert.equal(game.state.players.filter((player) => player.isSmallBlind)[0].id, 'human');
  assert.equal(game.state.players.filter((player) => player.isBigBlind)[0].id, 'ai-1');
  assert.equal(game.getCurrentPlayer().id, 'human');

  assert.equal(game.act('human', 'call').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'ai-1');
  assert.equal(game.act('ai-1', 'check').ok, true);
  assert.equal(game.state.phase, 'flop');
  assert.equal(game.getCurrentPlayer().id, 'human');
});

test('una subida corta all-in no reabre la acción de quien ya actuó', () => {
  const game = makeGame([1000, 35, 1000, 1000]);
  game.startHand();

  assert.equal(game.act('ai-3', 'raise', 20).ok, true);
  assert.equal(game.act('human', 'raise', 30).ok, true);

  const shortStackLegal = game.getLegalActions('ai-1');
  assert.equal(shortStackLegal.canRaise, true);
  assert.equal(shortStackLegal.raiseAllInOnly, true);
  assert.equal(shortStackLegal.minRaiseTo, 40);
  assert.equal(shortStackLegal.maxRaiseTo, 35);
  assert.equal(game.act('ai-1', 'allin').ok, true);
  assert.equal(game.state.currentBet, 35);

  assert.equal(game.act('ai-2', 'call').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'ai-3');
  assert.equal(game.getLegalActions('ai-3').canRaise, true);
  assert.equal(game.act('ai-3', 'call').ok, true);

  assert.equal(game.getCurrentPlayer().id, 'human');
  const heroLegal = game.getLegalActions('human');
  assert.equal(heroLegal.toCall, 5);
  assert.equal(heroLegal.canRaise, false);
  assert.equal(heroLegal.canCall, true);
  assert.equal(game.act('human', 'call').ok, true);

  assert.equal(game.state.phase, 'flop');
  assert.equal(game.getCurrentPlayer().id, 'ai-2');
  assert.equal(totalChips(game), 3035);
});

test('la apuesta no igualada se devuelve antes de construir los botes', () => {
  const game = makeGame([1000, 100, 0, 0], { buttonIndex: 3 });
  game.startHand();
  assert.equal(game.getCurrentPlayer().id, 'human');

  assert.equal(game.act('human', 'allin').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'ai-1');
  assert.equal(game.act('ai-1', 'allin').ok, true);

  const result = game.getLastHandResult();
  assert.ok(result);
  assert.equal(result.showdown, true);
  assert.ok(result.uncalledRefund);
  assert.equal(result.uncalledRefund.amount, 900);
  assert.equal(result.finalPot, 200);

  const finalChips = game.state.players.reduce((total, player) => total + player.stack, 0);
  assert.equal(finalChips, 1100);
});

test('split pot controlado: board de escalera real y reparto exacto', () => {
  const game = makeGame([1000, 1000, 1000, 1000]);
  game.startHand();

  const card = Deck.parseCard;
  game.state.deck = ['6c', 'Ah', 'Kh', 'Qh', '7c', 'Jh', '8c', 'Th'].map(card);
  game.getPlayer('human').holeCards = [card('2c'), card('3c')];
  game.getPlayer('ai-1').holeCards = [card('4c'), card('5c')];
  game.getPlayer('ai-2').holeCards = [card('2d'), card('3d')];
  game.getPlayer('ai-3').holeCards = [card('2s'), card('3s')];

  assert.equal(game.act('ai-3', 'fold').ok, true);
  assert.equal(game.act('human', 'allin').ok, true);
  assert.equal(game.act('ai-1', 'allin').ok, true);
  assert.equal(game.act('ai-2', 'fold').ok, true);

  const result = game.getLastHandResult();
  assert.equal(result.showdown, true);
  assert.equal(result.finalPot, 2010);
  assert.equal(result.winners.length, 2);
  assert.deepEqual(
    result.winners.map((winner) => winner.amount).sort((a, b) => a - b),
    [1005, 1005]
  );

  const human = result.players.find((player) => player.id === 'human');
  const rival = result.players.find((player) => player.id === 'ai-1');
  assert.equal(human.endingStack, 1005);
  assert.equal(rival.endingStack, 1005);
  assert.equal(human.handLabel, 'Escalera real');
  assert.equal(game.state.community.map((entry) => entry.text).join(' '), 'A♥ K♥ Q♥ J♥ 10♥');
});

test('una mano ganada por folds no llega a showdown y paga el bote completo', () => {
  const game = makeGame([1000, 1000, 1000, 1000]);
  game.startHand();

  assert.equal(game.act('ai-3', 'fold').ok, true);
  assert.equal(game.act('human', 'fold').ok, true);
  assert.equal(game.act('ai-1', 'fold').ok, true);

  const result = game.getLastHandResult();
  assert.equal(result.showdown, false);
  assert.equal(result.finalPot, 15);
  assert.equal(result.winners[0].playerId, 'ai-2');
  assert.equal(result.heroFolded, true);
  assert.equal(result.heroNet, 0);

  const finalChips = game.state.players.reduce((total, player) => total + player.stack, 0);
  assert.equal(finalChips, 4000);
});

test('el snapshot de mesa restaura stacks, botón, nivel y número de mano', () => {
  const game = makeGame([1000, 1000, 1000, 1000], { mode: 'quick' });
  game.startHand();
  game.act('ai-3', 'fold');
  game.act('human', 'fold');
  game.act('ai-1', 'fold');

  const snapshot = game.getTableSnapshot();
  const restored = Engine.createGame(snapshot.config, { savedTable: snapshot });

  assert.deepEqual(
    restored.state.players.map((player) => player.stack),
    game.state.players.map((player) => player.stack)
  );
  assert.equal(restored.state.buttonIndex, game.state.buttonIndex);
  assert.equal(restored.state.handNumber, game.state.handNumber);
  assert.equal(restored.state.tournamentOver, game.state.tournamentOver);
});

/**
 * Juega manos completas con acciones aleatorias legales para comprobar la
 * conservación de fichas y la ausencia de bloqueos en side pots y all-ins.
 */
test('simulación aleatoria: conservación de fichas y cierre de todas las manos', () => {
  const seeds = [11, 2024, 9001];
  let totalHands = 0;
  let totalActions = 0;

  seeds.forEach((seed) => {
    const rng = mulberry32(seed);
    const game = makeGame([1000, 1000, 1000, 1000, 1000], {
      rng: rng,
      buttonIndex: 4
    });
    const initial = totalChips(game);
    let hands = 0;

    while (!game.state.tournamentOver && hands < 35) {
      const started = game.startHand();
      if (!started.ok) break;
      hands += 1;
      totalHands += 1;

      let guard = 0;
      while (game.isBettingPhase() && guard < 500) {
        const player = game.getCurrentPlayer();
        assert.ok(player, 'debe haber un jugador en turno');
        const legal = game.getLegalActions(player.id);
        assert.ok(legal && legal.isTurn, 'acciones legales disponibles');
        assert.equal(totalChips(game), initial, 'fichas conservadas durante la mano');

        const random = rng();
        let action;

        if (random < 0.07) {
          action = { type: 'fold' };
        } else if (random < 0.22 && legal.canAllIn) {
          action = { type: 'allin' };
        } else if (random < 0.38 && legal.canCall) {
          action = { type: 'call' };
        } else if (random < 0.51 && legal.canCheck) {
          action = { type: 'check' };
        } else if (legal.canRaise) {
          if (legal.raiseAllInOnly) {
            action = { type: 'allin' };
          } else {
            const target = Math.min(
              legal.maxRaiseTo,
              Math.max(legal.minRaiseTo, legal.currentBet + Math.round(legal.pot * 0.55))
            );
            action = { type: 'raise', amount: target };
          }
        } else if (legal.canBet) {
          const target = Math.min(
            legal.maxBetTo,
            Math.max(legal.minBetTo, Math.round(legal.pot * 0.6))
          );
          action = legal.minBetTo === legal.maxBetTo
            ? { type: 'allin' }
            : { type: 'bet', amount: target };
        } else if (legal.canCall) {
          action = { type: 'call' };
        } else {
          action = { type: 'check' };
        }

        const result = game.act(player.id, action.type, action.amount);
        assert.equal(result.ok, true, JSON.stringify({ action, error: result.error, legal }));
        assert.ok(game.state.players.every((candidate) =>
          candidate.stack >= 0 && candidate.totalBet >= 0
        ));
        totalActions += 1;
        guard += 1;
      }

      assert.equal(game.isBettingPhase(), false, 'la mano debe terminar');
      const handResult = game.getLastHandResult();
      assert.ok(handResult, 'debe existir resultado de mano');
      assert.ok(handResult.events.length > 0);
      assert.equal(
        handResult.pots.reduce((sum, pot) => sum + pot.amount, 0),
        handResult.finalPot,
        'los botes deben sumar el bote final'
      );

      const finalChips = game.state.players.reduce((sum, player) => sum + player.stack, 0);
      assert.equal(finalChips, initial, 'fichas conservadas al cerrar la mano');
    }

    assert.ok(hands > 0);
  });

  assert.ok(totalHands >= 10);
  assert.ok(totalActions > 20);
});
