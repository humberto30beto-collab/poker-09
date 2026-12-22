'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const Engine = require('../js/gameEngine.js');
const AI = require('../js/ai.js');

/* ---------------------------------------------------------------------------
 * DOM mínimo para ejecutar la UI en Node sin dependencias externas.
 * No pretende ser un navegador completo: solo cubre las APIs que usa ui.js.
 * ------------------------------------------------------------------------- */

class FakeClassList {
  constructor(element) {
    this.element = element;
    this.values = new Set();
  }

  add(...names) {
    names.forEach((name) => this.values.add(name));
  }

  remove(...names) {
    names.forEach((name) => this.values.delete(name));
  }

  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name);
    else this.values.delete(name);
    return enabled;
  }

  contains(name) {
    return this.values.has(name);
  }
}

function makeContext() {
  return {
    setTransform() {},
    clearRect() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    fill() {},
    fillText() {},
    arc() {},
    closePath() {},
    createLinearGradient() {
      return { addColorStop() {} };
    }
  };
}

class FakeElement {
  constructor(id) {
    this.id = id || '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.classList = new FakeClassList(this);
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    this.tagName = 'DIV';
    this.isContentEditable = false;
    this.scrollTop = 0;
    this.scrollHeight = 0;
    this.width = 300;
    this.height = 150;
    this.listeners = {};
  }

  addEventListener(type, handler) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(handler);
  }

  appendChild(child) {
    child.parentNode = this;
    child.parentElement = this;
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    child.parentNode = null;
    child.parentElement = null;
    return child;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  querySelector() {
    return null;
  }

  querySelectorAll() {
    return [];
  }

  closest() {
    return null;
  }

  focus() {}

  getBoundingClientRect() {
    return { width: 300, height: 150, top: 0, left: 0, right: 300, bottom: 150 };
  }

  getContext() {
    return makeContext();
  }

  scrollIntoView() {}
}

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const ids = Array.from(html.matchAll(/\bid="([^"]+)"/g)).map((match) => match[1]);
const elements = new Map();

ids.forEach((id) => {
  const element = new FakeElement(id);
  if (id.endsWith('Modal')) element.hidden = true;
  elements.set(id, element);
});

const modeRadios = ['quick', 'training', 'tournament'].map((value) => {
  const radio = new FakeElement('');
  radio.value = value;
  radio.tagName = 'INPUT';
  radio.checked = value === 'quick';
  radio.addEventListener = FakeElement.prototype.addEventListener;
  return radio;
});

const quickBetButtons = [0.5, 0.75, 1].map((fraction) => {
  const button = new FakeElement('');
  button.dataset.fraction = String(fraction);
  button.tagName = 'BUTTON';
  return button;
});

// cfgHints está dentro de un <label> en index.html.
elements.get('cfgHints').parentElement = new FakeElement('label');

const fakeDocument = {
  body: new FakeElement('body'),
  activeElement: null,
  getElementById(id) {
    return elements.get(id) || null;
  },
  querySelectorAll(selector) {
    if (selector === 'input[name="cfgMode"]') return modeRadios;
    if (selector === '.quick-bets button') return quickBetButtons;
    return [];
  },
  querySelector(selector) {
    if (selector === 'input[name="cfgMode"]:checked') {
      return modeRadios.find((radio) => radio.checked) || null;
    }
    return null;
  },
  createElement(tagName) {
    const element = new FakeElement('');
    element.tagName = String(tagName).toUpperCase();
    return element;
  },
  addEventListener() {}
};

const fakeWindow = {
  devicePixelRatio: 1,
  addEventListener() {},
  requestAnimationFrame(callback) { callback(); },
  setTimeout,
  clearTimeout,
  confirm() { return true; }
};

let domInstalled = false;

function installDOM() {
  if (domInstalled) return;
  global.document = fakeDocument;
  global.window = fakeWindow;
  domInstalled = true;
}

const { PokerUI, escapeHtml, cardHtml } = require('../js/ui.js');

function makeGame() {
  const game = Engine.createGame({
    aiCount: 3,
    startingStack: 1000,
    smallBlind: 5,
    bigBlind: 10,
    mode: 'training',
    difficulty: 'medium',
    trainingHints: true,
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
    }
  });
  game.startHand();
  return game;
}

const derivedStats = {
  handsPlayed: 2,
  handsWon: 1,
  winRate: 50,
  vpip: 50,
  pfr: 25,
  aggression: 1.5,
  showdowns: 1,
  showdownsWon: 1,
  showdownWinRate: 100,
  netProfit: 120,
  biggestPot: 360,
  stackHistory: [
    { stack: 1000, hand: 1 },
    { stack: 1120, hand: 2 }
  ],
  aggressiveActions: 3,
  calls: 2
};

test('helpers de UI escapan HTML y pintan cartas', () => {
  installDOM();
  assert.equal(escapeHtml('<b>"x"</b>'), '&lt;b&gt;&quot;x&quot;&lt;/b&gt;');
  assert.match(cardHtml(null), /card-placeholder/);

  const Deck = require('../js/deck.js');
  const aceSpades = cardHtml(Deck.parseCard('As'));
  assert.match(aceSpades, /playing-card/);
  assert.match(aceSpades, /A/);
  assert.match(aceSpades, /♠/);
});

test('la UI renderiza mesa, turno humano, entrenador, resultado y replay', () => {
  installDOM();
  const game = makeGame();
  const ui = new PokerUI(game, {
    onAction() {},
    onNextHand() {},
    onNewGame() {},
    onToggleHints() {},
    onResetStats() {}
  });

  ui.renderStats(derivedStats);
  ui.render();
  assert.match(elements.get('seats').innerHTML, /seat-plate/);
  assert.equal(elements.get('potValue').textContent, '15');
  assert.equal(elements.get('board').innerHTML.split('card-placeholder').length - 1, 5);

  // Primer turno: IA. Después de su fold, el turno pasa al humano.
  assert.equal(game.act('ai-3', 'fold').ok, true);
  assert.equal(game.getCurrentPlayer().id, 'human');
  ui.render();

  assert.equal(elements.get('statusMain').textContent, 'Tu turno');
  assert.equal(elements.get('callBtn').disabled, false);
  assert.ok(Number(elements.get('raiseSlider').max) > Number(elements.get('raiseSlider').min));
  assert.match(elements.get('actionLog').innerHTML, /se retira/);
  assert.equal(elements.get('actionControls').hidden, false);

  const legal = game.getLegalActions('human');
  const advice = AI.buildAdvice(game, game.getPlayer('human'), 0.67);
  ui.renderCoach({
    equity: 0.67,
    advice: advice,
    legal: legal,
    opponents: 3
  });
  assert.match(elements.get('coachBody').innerHTML, /Equidad estimada/);
  assert.match(elements.get('coachBody').innerHTML, /67/);

  // Se completa la mano por folds.
  assert.equal(game.act('human', 'fold').ok, true);
  assert.equal(game.act('ai-1', 'fold').ok, true);
  ui.render();

  assert.equal(elements.get('resultArea').hidden, false);
  assert.equal(elements.get('actionControls').hidden, true);
  assert.match(elements.get('resultHeadline').textContent, /gana/i);
  assert.ok(elements.get('resultPots').innerHTML.length > 0);

  ui.openReplay(game.state.handRecord);
  assert.equal(elements.get('replayModal').hidden, false);
  assert.match(elements.get('replayTitle').textContent, /Replay/);
  assert.match(elements.get('replayStepLabel').textContent, /Paso/);
  assert.match(elements.get('replayTimeline').innerHTML, /replay-step/);
  ui.closeModal('replayModal');

  ui.openConfig();
  assert.equal(elements.get('configModal').hidden, false);
  assert.equal(elements.get('cfgStack').value, '1000');
  ui.closeModal('configModal');

  ui.openStats();
  assert.equal(elements.get('statsModal').hidden, false);
  assert.equal(elements.get('detailHands').textContent, '2');
  assert.equal(elements.get('detailVpip').textContent, '50,0%');
});

test('el resultado de split pot se muestra sin romper el HTML', () => {
  installDOM();
  const game = Engine.createGame({
    aiCount: 3,
    startingStack: 1000,
    smallBlind: 5,
    bigBlind: 10,
    mode: 'tournament',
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
    }
  });
  game.startHand();

  const Deck = require('../js/deck.js');
  game.state.deck = ['6c', 'Ah', 'Kh', 'Qh', '7c', 'Jh', '8c', 'Th'].map(Deck.parseCard);
  game.getPlayer('human').holeCards = [Deck.parseCard('2c'), Deck.parseCard('3c')];
  game.getPlayer('ai-1').holeCards = [Deck.parseCard('4c'), Deck.parseCard('5c')];
  game.getPlayer('ai-2').holeCards = [Deck.parseCard('2d'), Deck.parseCard('3d')];
  game.getPlayer('ai-3').holeCards = [Deck.parseCard('2s'), Deck.parseCard('3s')];

  game.act('ai-3', 'fold');
  game.act('human', 'allin');
  game.act('ai-1', 'allin');
  game.act('ai-2', 'fold');

  const ui = new PokerUI(game, {});
  ui.render();
  assert.match(elements.get('resultHeadline').textContent, /Empate/);
  assert.match(elements.get('resultSummary').textContent, /empatan/);
  assert.equal(elements.get('resultArea').hidden, false);
});
