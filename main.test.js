'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* DOM mínimo para arrancar main.js de principio a fin sin navegador. */

class ClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach((name) => this.values.add(name)); }
  remove(...names) { names.forEach((name) => this.values.delete(name)); }
  toggle(name, force) {
    const enabled = force === undefined ? !this.values.has(name) : Boolean(force);
    if (enabled) this.values.add(name);
    else this.values.delete(name);
    return enabled;
  }
}

class Element {
  constructor(id) {
    this.id = id || '';
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.className = '';
    this.classList = new ClassList();
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    this.tagName = 'DIV';
    this.listeners = {};
    this.scrollTop = 0;
    this.scrollHeight = 0;
  }

  addEventListener(type, callback) {
    (this.listeners[type] = this.listeners[type] || []).push(callback);
  }

  appendChild(child) {
    this.children.push(child);
    child.parentNode = this;
    return child;
  }

  removeChild(child) {
    const index = this.children.indexOf(child);
    if (index >= 0) this.children.splice(index, 1);
    return child;
  }

  get firstChild() { return this.children[0] || null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  closest() { return null; }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { width: 300, height: 150 }; }
  getContext() {
    return {
      setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
      stroke() {}, fill() {}, fillText() {}, arc() {}, closePath() {},
      createLinearGradient() { return { addColorStop() {} }; }
    };
  }
}

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const elements = new Map();
Array.from(html.matchAll(/\bid="([^"]+)"/g)).forEach((match) => {
  const element = new Element(match[1]);
  if (match[1].endsWith('Modal')) element.hidden = true;
  elements.set(match[1], element);
});
elements.get('cfgHints').parentElement = new Element('label');

const modeRadios = ['quick', 'training', 'tournament'].map((value) => {
  const radio = new Element('');
  radio.value = value;
  radio.checked = value === 'quick';
  radio.tagName = 'INPUT';
  return radio;
});

const quickBets = [0.5, 0.75, 1].map((fraction) => {
  const button = new Element('');
  button.dataset.fraction = String(fraction);
  button.tagName = 'BUTTON';
  return button;
});

const documentListeners = {};
const fakeDocument = {
  body: new Element('body'),
  activeElement: null,
  getElementById(id) { return elements.get(id) || null; },
  querySelector(selector) {
    if (selector === 'input[name="cfgMode"]:checked') {
      return modeRadios.find((radio) => radio.checked) || null;
    }
    return null;
  },
  querySelectorAll(selector) {
    if (selector === 'input[name="cfgMode"]') return modeRadios;
    if (selector === '.quick-bets button') return quickBets;
    return [];
  },
  createElement(tagName) {
    const element = new Element('');
    element.tagName = tagName.toUpperCase();
    return element;
  },
  addEventListener(type, callback) {
    (documentListeners[type] = documentListeners[type] || []).push(callback);
  }
};

const storage = new Map();
const localStorageMock = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null; },
  setItem(key, value) { storage.set(key, String(value)); },
  removeItem(key) { storage.delete(key); }
};

// Cola de timers controlada manualmente: permite avanzar los turnos de la IA
// sin esperas reales ni procesos en segundo plano.
let nextTimerId = 1;
const timers = new Map();
const fakeWindow = {
  devicePixelRatio: 1,
  localStorage: localStorageMock,
  addEventListener() {},
  requestAnimationFrame(callback) { callback(); },
  setTimeout(callback) {
    const id = nextTimerId;
    nextTimerId += 1;
    timers.set(id, callback);
    return id;
  },
  clearTimeout(id) { timers.delete(id); },
  confirm() { return true; }
};

function flushOneTimer() {
  const first = timers.entries().next();
  if (first.done) return false;
  const [id, callback] = first.value;
  timers.delete(id);
  callback();
  return true;
}

function flushTimers(maxSteps) {
  let steps = 0;
  while (timers.size > 0 && steps < maxSteps) {
    flushOneTimer();
    steps += 1;
  }
  return steps;
}

global.document = fakeDocument;
global.window = fakeWindow;
global.Poker = {
  Deck: require('../js/deck.js'),
  HandEvaluator: require('../js/handEvaluator.js'),
  GameEngine: require('../js/gameEngine.js'),
  AI: require('../js/ai.js'),
  Stats: require('../js/stats.js'),
  UI: require('../js/ui.js')
};

require('../js/main.js');

test('main.js arranca, ejecuta turnos IA, permite actuar y cierra la mano', () => {
  // Otros tests de UI pueden haber reemplazado los globals; main.js resuelve
  // document/window en tiempo de ejecución, así que restauramos su harness.
  global.document = fakeDocument;
  global.window = fakeWindow;

  // Dificultad fácil para que el test de integración sea rápido.
  localStorageMock.setItem('pokerNLHE.config.v1', JSON.stringify({
    difficulty: 'easy',
    mode: 'training',
    trainingHints: true
  }));

  const callbacks = documentListeners.DOMContentLoaded || [];
  assert.ok(callbacks.length > 0, 'main debe registrar DOMContentLoaded');

  callbacks.forEach((callback) => callback());

  assert.match(elements.get('seats').innerHTML, /seat-plate/);
  assert.equal((elements.get('seats').innerHTML.match(/seat-plate/g) || []).length, 5);
  assert.equal(elements.get('potValue').textContent, '15');
  assert.equal(elements.get('phaseLabel').textContent, 'Preflop');
  assert.match(elements.get('statusMain').textContent, /está pensando/);
  assert.match(elements.get('actionLog').innerHTML, /ciega pequeña/);
  assert.equal(elements.get('modeBadge').textContent, 'Entrenamiento');
  assert.equal(elements.get('configModal').hidden, true);
  assert.match(elements.get('coachBody').innerHTML, /analizará/);

  // Las primeras acciones son de las IA. Al ejecutar sus timers debe llegar
  // el turno al humano.
  let turns = 0;
  while (elements.get('statusMain').textContent !== 'Tu turno' && turns < 6) {
    assert.equal(flushOneTimer(), true);
    turns += 1;
  }
  assert.equal(elements.get('statusMain').textContent, 'Tu turno');
  assert.equal(elements.get('callBtn').disabled, false);
  assert.equal(elements.get('actionControls').hidden, false);

  // El modo Entrenamiento programa el cálculo de equidad; al ejecutar su
  // timer debe renderizarse la recomendación.
  assert.equal(flushOneTimer(), true);
  assert.match(elements.get('coachBody').innerHTML, /Equidad estimada/);
  assert.match(elements.get('coachBody').innerHTML, /Pot odds/);

  // El humano se retira; las IA restantes deben terminar la mano solas.
  const foldHandlers = elements.get('foldBtn').listeners.click || [];
  assert.ok(foldHandlers.length > 0);
  foldHandlers.forEach((handler) => handler());

  flushTimers(80);

  assert.equal(elements.get('resultArea').hidden, false);
  assert.equal(elements.get('actionControls').hidden, true);
  assert.ok(elements.get('resultHeadline').textContent.length > 0);
  assert.ok(elements.get('recentHands').innerHTML.includes('Mano #1'));

  const savedStats = Poker.Stats.loadStats();
  assert.equal(savedStats.handsPlayed, 1);
  assert.ok(Poker.Stats.loadTable(), 'la mesa debe guardarse al terminar la mano');

  const savedConfig = Poker.Stats.loadConfig();
  assert.equal(savedConfig.aiCount, 4);
  assert.equal(savedConfig.startingStack, 1000);
  assert.equal(savedConfig.smallBlind, 5);
  assert.equal(savedConfig.bigBlind, 10);
  assert.equal(savedConfig.difficulty, 'easy');
  assert.equal(savedConfig.mode, 'training');
});
