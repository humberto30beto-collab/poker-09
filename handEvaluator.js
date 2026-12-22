/*
 * handEvaluator.js
 * ---------------------------------------------------------------------------
 * Evaluador completo de manos de Texas Hold'em.
 *
 * Estrategia: de 5 a 7 cartas se generan todas las combinaciones posibles de
 * 5 cartas (como máximo 21 para 7 cartas), se puntúa cada una y se conserva la
 * mejor. Es una implementación directa, fácil de auditar y suficientemente
 * rápida para el simulador y para Monte Carlo.
 *
 * El puntaje es un array lexicográfico:
 *   [categoría, desempate1, desempate2, ...]
 * donde categoría va de 0 (carta alta) a 8 (escalera de color).
 */
(function (root, factory) {
  'use strict';

  const api = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.Poker = root.Poker || {};
    root.Poker.HandEvaluator = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const CATEGORIES = [
    { id: 'highCard', name: 'Carta alta' },
    { id: 'pair', name: 'Pareja' },
    { id: 'twoPair', name: 'Doble pareja' },
    { id: 'threeOfAKind', name: 'Trío' },
    { id: 'straight', name: 'Escalera' },
    { id: 'flush', name: 'Color' },
    { id: 'fullHouse', name: 'Full house' },
    { id: 'fourOfAKind', name: 'Póker' },
    { id: 'straightFlush', name: 'Escalera de color' }
  ];

  const RANK_LABELS = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8',
    9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A'
  };

  function rankLabel(rank) {
    return RANK_LABELS[rank] || String(rank);
  }

  /**
   * Devuelve la carta alta de una escalera de cinco cartas.
   * La rueda A-2-3-4-5 vale como escalera al 5 (no al As).
   */
  function getStraightHigh(uniqueRanks) {
    if (uniqueRanks.length !== 5) {
      return 0;
    }

    // Rueda: As, 5, 4, 3, 2.
    if (
      uniqueRanks[0] === 14 &&
      uniqueRanks[1] === 5 &&
      uniqueRanks[2] === 4 &&
      uniqueRanks[3] === 3 &&
      uniqueRanks[4] === 2
    ) {
      return 5;
    }

    for (let i = 0; i < uniqueRanks.length - 1; i += 1) {
      if (uniqueRanks[i] - uniqueRanks[i + 1] !== 1) {
        return 0;
      }
    }

    return uniqueRanks[0];
  }

  /**
   * Puntúa exactamente cinco cartas.
   * @returns {{categoryIndex:number, categoryId:string, categoryName:string,
   *            values:number[], bestFive:Array, handLabel:string, detail:string}}
   */
  function evaluateFive(cards) {
    if (!Array.isArray(cards) || cards.length !== 5) {
      throw new Error('evaluateFive requiere exactamente 5 cartas');
    }

    const ranks = cards.map(function (card) { return card.rank; }).sort(function (a, b) {
      return b - a;
    });

    const suit = cards[0].suit;
    const isFlush = cards.every(function (card) { return card.suit === suit; });

    const counts = new Map();
    ranks.forEach(function (rank) {
      counts.set(rank, (counts.get(rank) || 0) + 1);
    });

    // Grupos ordenados por cantidad y luego por valor (trío antes que pareja).
    const groups = Array.from(counts.entries())
      .map(function (entry) { return { rank: entry[0], count: entry[1] }; })
      .sort(function (a, b) {
        if (b.count !== a.count) return b.count - a.count;
        return b.rank - a.rank;
      });

    const uniqueRanks = Array.from(new Set(ranks)).sort(function (a, b) { return b - a; });
    const straightHigh = getStraightHigh(uniqueRanks);

    let categoryIndex = 0;
    let values = ranks.slice();

    if (isFlush && straightHigh) {
      categoryIndex = 8;
      values = [straightHigh];
    } else if (groups[0].count === 4) {
      categoryIndex = 7;
      values = [groups[0].rank, groups[1].rank];
    } else if (groups[0].count === 3 && groups[1].count === 2) {
      categoryIndex = 6;
      values = [groups[0].rank, groups[1].rank];
    } else if (isFlush) {
      categoryIndex = 5;
      values = ranks.slice();
    } else if (straightHigh) {
      categoryIndex = 4;
      values = [straightHigh];
    } else if (groups[0].count === 3) {
      categoryIndex = 3;
      values = [groups[0].rank]
        .concat(groups.slice(1).map(function (group) { return group.rank; }))
        .slice(0, 3);
    } else if (groups[0].count === 2 && groups[1] && groups[1].count === 2) {
      categoryIndex = 2;
      values = [groups[0].rank, groups[1].rank, groups[2].rank];
    } else if (groups[0].count === 2) {
      categoryIndex = 1;
      values = [groups[0].rank]
        .concat(groups.slice(1).map(function (group) { return group.rank; }))
        .slice(0, 4);
    }

    // Orden visual: la rueda se muestra 5-4-3-2-A; el resto, de mayor a menor.
    const arrangedCards = cards.slice().sort(function (a, b) {
      if (categoryIndex === 4 || categoryIndex === 8) {
        const high = values[0];
        if (high === 5) {
          if (a.rank === 14) return 1;
          if (b.rank === 14) return -1;
        }
      }
      if (b.rank !== a.rank) return b.rank - a.rank;
      return a.suit.localeCompare(b.suit);
    });

    const category = CATEGORIES[categoryIndex];
    const handLabel = buildHandLabel(categoryIndex, values);
    const detail = handLabel + '. Mejor cinco: ' + arrangedCards.map(function (card) {
      return card.text || (rankLabel(card.rank) + (card.suitSymbol || ''));
    }).join(' ');

    return {
      categoryIndex: categoryIndex,
      categoryId: category.id,
      categoryName: category.name,
      values: values,
      score: [categoryIndex].concat(values),
      bestFive: arrangedCards,
      handLabel: handLabel,
      detail: detail
    };
  }

  /** Construye el nombre en español de la mano (incluye desempates). */
  function buildHandLabel(categoryIndex, values) {
    switch (categoryIndex) {
      case 8:
        return values[0] === 14
          ? 'Escalera real'
          : 'Escalera de color al ' + rankLabel(values[0]);
      case 7:
        return 'Póker de ' + rankLabel(values[0]);
      case 6:
        return 'Full house de ' + rankLabel(values[0]) + ' sobre ' + rankLabel(values[1]);
      case 5:
        return 'Color de ' + rankLabel(values[0]);
      case 4:
        return values[0] === 5
          ? 'Escalera al 5 (rueda)'
          : 'Escalera al ' + rankLabel(values[0]);
      case 3:
        return 'Trío de ' + rankLabel(values[0]) +
          (values[1] ? ' con kicker ' + rankLabel(values[1]) : '');
      case 2:
        return 'Doble pareja de ' + rankLabel(values[0]) + ' y ' + rankLabel(values[1]);
      case 1:
        return 'Pareja de ' + rankLabel(values[0]) +
          (values[1] ? ' con kicker ' + rankLabel(values[1]) : '');
      default:
        return 'Carta alta ' + rankLabel(values[0]);
    }
  }

  /** Compara dos puntajes lexicográficos. >0 si a es mejor, <0 si b es mejor. */
  function compareScores(a, b) {
    const length = Math.max(a.length, b.length);

    for (let i = 0; i < length; i += 1) {
      const left = a[i] || 0;
      const right = b[i] || 0;
      if (left !== right) {
        return left - right;
      }
    }

    return 0;
  }

  /** Compara dos resultados de evaluateHand. */
  function compareResults(a, b) {
    return compareScores(a.score, b.score);
  }

  /** Genera combinaciones de k elementos a partir de un array. */
  function combinations(items, k) {
    const result = [];
    const combo = [];

    function walk(start) {
      if (combo.length === k) {
        result.push(combo.slice());
        return;
      }

      const remaining = k - combo.length;
      for (let i = start; i <= items.length - remaining; i += 1) {
        combo.push(items[i]);
        walk(i + 1);
        combo.pop();
      }
    }

    walk(0);
    return result;
  }

  /**
   * Evalúa de 5 a 7 cartas y devuelve la mejor mano de cinco.
   * Lanza un error con cartas insuficientes, duplicadas o demasiadas.
   */
  function evaluateHand(cards) {
    if (!Array.isArray(cards) || cards.length < 5 || cards.length > 7) {
      throw new Error('evaluateHand requiere entre 5 y 7 cartas');
    }

    const codes = cards.map(function (card) { return card.code; });
    if (new Set(codes).size !== codes.length) {
      throw new Error('No se pueden evaluar cartas duplicadas');
    }

    if (cards.length === 5) {
      return evaluateFive(cards);
    }

    const allCombos = combinations(cards, 5);
    let best = null;

    for (let i = 0; i < allCombos.length; i += 1) {
      const candidate = evaluateFive(allCombos[i]);
      if (!best || compareResults(candidate, best) > 0) {
        best = candidate;
      }
    }

    return best;
  }

  /**
   * Variante para motores de equidad: acepta 5, 6 o 7 cartas.
   * Se mantiene como alias explícito para que el código de IA sea legible.
   */
  function evaluateSeven(cards) {
    return evaluateHand(cards);
  }

  /** Devuelve true si dos resultados empatan exactamente. */
  function isTie(a, b) {
    return compareResults(a, b) === 0;
  }

  return {
    CATEGORIES: CATEGORIES,
    evaluateFive: evaluateFive,
    evaluateHand: evaluateHand,
    evaluateSeven: evaluateSeven,
    compareResults: compareResults,
    compareScores: compareScores,
    isTie: isTie,
    rankLabel: rankLabel
  };
});
