/*
 * deck.js
 * ---------------------------------------------------------------------------
 * Baraja francesa de 52 cartas y utilidades de reparto.
 *
 * Se usa el patrón UMD (módulo universal) para que el mismo archivo funcione:
 *   - En el navegador con <script>, exponiendo window.Poker.Deck.
 *   - En Node.js con require(), para poder ejecutar los tests sin servidor.
 *
 * No se usan módulos ES para que index.html funcione abriéndolo directamente
 * con file:// (los imports de ES modules están bloqueados en ese protocolo).
 */
(function (root, factory) {
  'use strict';

  const api = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Poker = root.Poker || {};
    root.Poker.Deck = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Los cuatro palos. El color se usa solo para pintar la interfaz.
  const SUITS = [
    { key: 's', symbol: '♠', color: 'black', name: 'picas' },
    { key: 'h', symbol: '♥', color: 'red', name: 'corazones' },
    { key: 'd', symbol: '♦', color: 'red', name: 'diamantes' },
    { key: 'c', symbol: '♣', color: 'black', name: 'tréboles' }
  ];

  // Valores numéricos: 11=J, 12=Q, 13=K, 14=A. El 10 se codifica como "T"
  // para que cada carta tenga un código de dos caracteres (ej: "Ah").
  const RANKS = [
    { value: 2, code: '2', label: '2' },
    { value: 3, code: '3', label: '3' },
    { value: 4, code: '4', label: '4' },
    { value: 5, code: '5', label: '5' },
    { value: 6, code: '6', label: '6' },
    { value: 7, code: '7', label: '7' },
    { value: 8, code: '8', label: '8' },
    { value: 9, code: '9', label: '9' },
    { value: 10, code: 'T', label: '10' },
    { value: 11, code: 'J', label: 'J' },
    { value: 12, code: 'Q', label: 'Q' },
    { value: 13, code: 'K', label: 'K' },
    { value: 14, code: 'A', label: 'A' }
  ];

  const SUIT_BY_KEY = {};
  SUITS.forEach(function (suit) { SUIT_BY_KEY[suit.key] = suit; });

  const SUIT_BY_SYMBOL = {
    '♠': 's',
    '♥': 'h',
    '♦': 'd',
    '♣': 'c'
  };

  const RANK_BY_CODE = {};
  RANKS.forEach(function (rank) { RANK_BY_CODE[rank.code] = rank; });

  /**
   * Construye el objeto de una carta.
   * @param {number} value 2..14
   * @param {string} suitKey s | h | d | c
   */
  function makeCard(value, suitKey) {
    const rank = RANKS.find(function (item) { return item.value === value; });
    const suit = SUIT_BY_KEY[suitKey];

    if (!rank || !suit) {
      throw new Error('Carta inválida: ' + value + '/' + suitKey);
    }

    return {
      rank: rank.value,
      rankCode: rank.code,
      rankLabel: rank.label,
      suit: suit.key,
      suitSymbol: suit.symbol,
      color: suit.color,
      code: rank.code + suit.key,
      // Etiqueta corta para logs y tooltips: "A♠", "10♥".
      text: rank.label + suit.symbol
    };
  }

  /** Devuelve una baraja nueva ordenada (sin barajar). */
  function createDeck() {
    const deck = [];

    SUITS.forEach(function (suit) {
      RANKS.forEach(function (rank) {
        deck.push(makeCard(rank.value, suit.key));
      });
    });

    return deck;
  }

  /**
   * Barajado Fisher-Yates in-place.
   * Se permite inyectar un generador aleatorio para tests reproducibles.
   */
  function shuffle(deck, rng) {
    const random = typeof rng === 'function' ? rng : Math.random;

    for (let i = deck.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const tmp = deck[i];
      deck[i] = deck[j];
      deck[j] = tmp;
    }

    return deck;
  }

  /** Extrae n cartas de la parte superior de la baraja. */
  function draw(deck, count) {
    const amount = Math.max(0, count || 1);
    const cards = [];

    for (let i = 0; i < amount; i += 1) {
      const card = deck.shift();
      if (!card) {
        throw new Error('No quedan cartas en la baraja');
      }
      cards.push(card);
    }

    return cards;
  }

  /**
   * Convierte texto a carta. Acepta "As", "10h", "T♥", etc.
   * Es útil para tests y para futuras importaciones de manos.
   */
  function parseCard(text) {
    if (typeof text !== 'string') {
      throw new Error('El código de carta debe ser texto');
    }

    const normalized = text.trim();
    const match = normalized.match(/^(10|[2-9TJQKA])([shdcSHDC♠♥♦♣])$/);

    if (!match) {
      throw new Error('Código de carta inválido: ' + text);
    }

    const rankCode = match[1].toUpperCase() === '10' ? 'T' : match[1].toUpperCase();
    const rawSuit = match[2];
    const suitKey = SUIT_BY_SYMBOL[rawSuit] || rawSuit.toLowerCase();

    if (!RANK_BY_CODE[rankCode] || !SUIT_BY_KEY[suitKey]) {
      throw new Error('Código de carta inválido: ' + text);
    }

    return makeCard(RANK_BY_CODE[rankCode].value, suitKey);
  }

  /** Convierte una lista de cartas a códigos: ["As", "Td"]. */
  function codes(cards) {
    return cards.map(function (card) { return card.code; });
  }

  /** Convierte una lista de cartas a texto bonito: ["A♠", "10♦"]. */
  function texts(cards) {
    return cards.map(function (card) { return card.text; });
  }

  /** Comprueba si una carta ya está en una colección (por código). */
  function isKnown(card, knownCodes) {
    return knownCodes.indexOf(card.code) !== -1;
  }

  return {
    SUITS: SUITS,
    RANKS: RANKS,
    makeCard: makeCard,
    createDeck: createDeck,
    shuffle: shuffle,
    draw: draw,
    parseCard: parseCard,
    codes: codes,
    texts: texts,
    isKnown: isKnown
  };
});
