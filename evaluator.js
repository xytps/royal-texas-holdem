(function (global) {
  'use strict';

  const Cards = (global.TexasHoldem && global.TexasHoldem.Cards) ||
    (typeof require !== 'undefined' ? require('./cards.js') : null);

  const RANK_LABELS = Cards ? Cards.RANK_LABELS : {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8',
    9: '9', 10: '10', 11: 'J', 12: 'Q', 13: 'K', 14: 'A',
  };

  const HAND_CATEGORIES = [
    { id: 0, nameJa: 'ハイカード', nameEn: 'High Card', descJa: '役なし（最も高いカードで勝負）' },
    { id: 1, nameJa: 'ワンペア', nameEn: 'One Pair', descJa: '同じ数字のカードが2枚' },
    { id: 2, nameJa: 'ツーペア', nameEn: 'Two Pair', descJa: '同じ数字のペアが2組' },
    { id: 3, nameJa: 'スリーカード', nameEn: 'Three of a Kind', descJa: '同じ数字のカードが3枚' },
    { id: 4, nameJa: 'ストレート', nameEn: 'Straight', descJa: '数字が5枚連続（スート不問）' },
    { id: 5, nameJa: 'フラッシュ', nameEn: 'Flush', descJa: '同じスート（絵柄）が5枚' },
    { id: 6, nameJa: 'フルハウス', nameEn: 'Full House', descJa: 'スリーカード ＋ ワンペア' },
    { id: 7, nameJa: 'フォーカード', nameEn: 'Four of a Kind', descJa: '同じ数字のカードが4枚' },
    { id: 8, nameJa: 'ストレートフラッシュ', nameEn: 'Straight Flush', descJa: '同じスートで数字が5枚連続' },
    { id: 9, nameJa: 'ロイヤルストレートフラッシュ', nameEn: 'Royal Flush', descJa: '同じスートの 10-J-Q-K-A' },
  ];

  function encodeTuple(tuple) {
    let score = 0;
    for (let i = 0; i < 6; i++) {
      score = score * 15 + (tuple[i] || 0);
    }
    return score;
  }

  function rankLabel(r) {
    return RANK_LABELS[r] || String(r);
  }

  function getStraightHigh(sortedRanksDesc) {
    const r0 = sortedRanksDesc[0];
    const r1 = sortedRanksDesc[1];
    const r2 = sortedRanksDesc[2];
    const r3 = sortedRanksDesc[3];
    const r4 = sortedRanksDesc[4];

    if (r0 - r1 === 1 && r1 - r2 === 1 && r2 - r3 === 1 && r3 - r4 === 1) {
      return r0;
    }
    if (r0 === 14 && r1 === 5 && r2 === 4 && r3 === 3 && r4 === 2) {
      return 5;
    }
    return 0;
  }

  function evaluateFive(cards) {
    if (!cards || cards.length !== 5) {
      throw new Error('evaluateFive requires exactly 5 cards');
    }

    const sorted = cards.slice().sort(function (a, b) {
      return b.rank - a.rank;
    });
    const ranks = sorted.map(function (c) { return c.rank; });
    const isFlush = sorted.every(function (c) { return c.suit === sorted[0].suit; });

    const countMap = new Map();
    for (let i = 0; i < ranks.length; i++) {
      const r = ranks[i];
      countMap.set(r, (countMap.get(r) || 0) + 1);
    }

    const groups = Array.from(countMap.entries()).map(function (entry) {
      return { rank: entry[0], count: entry[1] };
    });
    groups.sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return b.rank - a.rank;
    });

    const isAllUnique = groups.length === 5;
    const straightHigh = isAllUnique ? getStraightHigh(ranks) : 0;

    let category = 0;
    let tuple = [];
    let detailJa = '';

    if (isFlush && straightHigh > 0) {
      if (straightHigh === 14) {
        category = 9;
        tuple = [9, 14, 0, 0, 0, 0];
        detailJa = 'ロイヤルストレートフラッシュ';
      } else {
        category = 8;
        tuple = [8, straightHigh, 0, 0, 0, 0];
        detailJa = 'ストレートフラッシュ（' + rankLabel(straightHigh) + 'ハイ）';
      }
    } else if (groups[0].count === 4) {
      category = 7;
      tuple = [7, groups[0].rank, groups[1].rank, 0, 0, 0];
      detailJa = 'フォーカード（' + rankLabel(groups[0].rank) + '）';
    } else if (groups[0].count === 3 && groups[1].count === 2) {
      category = 6;
      tuple = [6, groups[0].rank, groups[1].rank, 0, 0, 0];
      detailJa = 'フルハウス（' + rankLabel(groups[0].rank) + ' と ' + rankLabel(groups[1].rank) + '）';
    } else if (isFlush) {
      category = 5;
      tuple = [5, ranks[0], ranks[1], ranks[2], ranks[3], ranks[4]];
      detailJa = 'フラッシュ（' + rankLabel(ranks[0]) + 'ハイ）';
    } else if (straightHigh > 0) {
      category = 4;
      tuple = [4, straightHigh, 0, 0, 0, 0];
      detailJa = 'ストレート（' + rankLabel(straightHigh) + 'ハイ）';
    } else if (groups[0].count === 3) {
      category = 3;
      tuple = [3, groups[0].rank, groups[1].rank, groups[2].rank, 0, 0];
      detailJa = 'スリーカード（' + rankLabel(groups[0].rank) + '）';
    } else if (groups[0].count === 2 && groups[1].count === 2) {
      category = 2;
      tuple = [2, groups[0].rank, groups[1].rank, groups[2].rank, 0, 0];
      detailJa = 'ツーペア（' + rankLabel(groups[0].rank) + ' & ' + rankLabel(groups[1].rank) + '）';
    } else if (groups[0].count === 2) {
      category = 1;
      tuple = [1, groups[0].rank, groups[1].rank, groups[2].rank, groups[3].rank, 0];
      detailJa = 'ワンペア（' + rankLabel(groups[0].rank) + '）';
    } else {
      category = 0;
      tuple = [0, ranks[0], ranks[1], ranks[2], ranks[3], ranks[4]];
      detailJa = 'ハイカード（' + rankLabel(ranks[0]) + '）';
    }

    const catInfo = HAND_CATEGORIES[category];
    return {
      category: category,
      categoryNameJa: catInfo.nameJa,
      categoryNameEn: catInfo.nameEn,
      detailJa: detailJa,
      tuple: tuple,
      score: encodeTuple(tuple),
      bestFive: sorted,
    };
  }

  function evaluateBest(cards) {
    if (!cards || cards.length < 5) {
      return null;
    }
    if (cards.length === 5) {
      return evaluateFive(cards);
    }

    let best = null;
    const n = cards.length;
    for (let a = 0; a < n - 4; a++) {
      for (let b = a + 1; b < n - 3; b++) {
        for (let c = b + 1; c < n - 2; c++) {
          for (let d = c + 1; d < n - 1; d++) {
            for (let e = d + 1; e < n; e++) {
              const res = evaluateFive([cards[a], cards[b], cards[c], cards[d], cards[e]]);
              if (!best || res.score > best.score) {
                best = res;
              }
            }
          }
        }
      }
    }
    return best;
  }

  function compareHands(evalA, evalB) {
    return evalA.score - evalB.score;
  }

  // Chen formula inspired preflop strength (returns 0..100 + tier description)
  function evaluatePreflop(holeCards) {
    if (!holeCards || holeCards.length < 2) {
      return { score: 0, strengthPercent: 0, labelJa: '待機中', tier: 'none' };
    }
    const c1 = holeCards[0];
    const c2 = holeCards[1];
    const high = Math.max(c1.rank, c2.rank);
    const low = Math.min(c1.rank, c2.rank);
    const suited = c1.suit === c2.suit;
    const pair = high === low;
    const gap = high - low - 1;

    const baseMap = {
      14: 10, 13: 8, 12: 7, 11: 6, 10: 5, 9: 4.5, 8: 4, 7: 3.5, 6: 3, 5: 2.5, 4: 2, 3: 1.5, 2: 1,
    };
    let chen = baseMap[high] || 1;
    if (pair) {
      chen = Math.max(5, chen * 2);
      if (high === 5) chen = 6;
    } else {
      if (suited) chen += 2;
      if (gap === 0) {
        // connected
      } else if (gap === 1) {
        chen -= 1;
      } else if (gap === 2) {
        chen -= 2;
      } else if (gap === 3) {
        chen -= 4;
      } else {
        chen -= 5;
      }
      if (gap <= 1 && high < 12) chen += 1;
    }

    const strengthPercent = Math.max(8, Math.min(99, Math.round((chen + 2) / 22 * 100)));
    let labelJa = '様子見ハンド';
    let tier = 'marginal';

    if (pair && high >= 12 || (high === 14 && low === 13)) {
      labelJa = 'プレミアムハンド';
      tier = 'premium';
    } else if (chen >= 10) {
      labelJa = '非常に強いハンド';
      tier = 'strong';
    } else if (chen >= 7.5) {
      labelJa = 'プレイ可能な良手';
      tier = 'playable';
    } else if (suited || (gap <= 1 && low >= 5) || pair) {
      labelJa = '投機的（ドロー狙い）';
      tier = 'speculative';
    } else {
      labelJa = '弱めのハンド';
      tier = 'weak';
    }

    const handCode = rankLabel(high) + rankLabel(low) + (pair ? '' : suited ? 's' : 'o');
    return {
      chenScore: Math.round(chen * 10) / 10,
      strengthPercent: strengthPercent,
      labelJa: labelJa,
      tier: tier,
      handCode: handCode,
      isPair: pair,
      isSuited: suited,
    };
  }

  function detectDraws(holeCards, boardCards, madeCategory) {
    const draws = [];
    if (!holeCards || holeCards.length < 2 || !boardCards || boardCards.length < 3 || boardCards.length >= 5) {
      return draws;
    }
    const all = holeCards.concat(boardCards);
    const category = typeof madeCategory === 'number' ? madeCategory : 0;

    // Flush draw check (skip if already flush or better)
    if (category < 5) {
      const suitCounts = { s: 0, h: 0, d: 0, c: 0 };
      for (let i = 0; i < all.length; i++) {
        suitCounts[all[i].suit]++;
      }
      for (const s in suitCounts) {
        if (suitCounts[s] === 4 && (holeCards[0].suit === s || holeCards[1].suit === s)) {
          draws.push('フラッシュドロー（あと1枚）');
          break;
        }
      }
    }

    // Straight draw check (skip if already straight or better)
    if (category < 4) {
      const uniqueRanks = Array.from(new Set(all.map(function (c) { return c.rank; })));
      if (uniqueRanks.indexOf(14) !== -1) {
        uniqueRanks.push(1);
      }
      uniqueRanks.sort(function (a, b) { return a - b; });

      let hasOesd = false;
      let hasGutshot = false;
      for (let start = 1; start <= 10; start++) {
        let count = 0;
        let missingPos = -1;
        for (let offset = 0; offset < 5; offset++) {
          if (uniqueRanks.indexOf(start + offset) !== -1) {
            count++;
          } else {
            missingPos = offset;
          }
        }
        if (count === 4) {
          if (missingPos === 0 || missingPos === 4) {
            if ((missingPos === 4 && start > 1) || (missingPos === 0 && start + 4 < 14)) {
              hasOesd = true;
            } else {
              hasGutshot = true;
            }
          } else {
            hasGutshot = true;
          }
        }
      }
      if (hasOesd) {
        draws.push('両面ストレートドロー（8アウツ）');
      } else if (hasGutshot) {
        draws.push('ガットショット（4アウツ）');
      }
    }

    return draws;
  }

  function analyzePlayerHand(holeCards, boardCards) {
    if (!holeCards || holeCards.length < 2) {
      return null;
    }
    if (!boardCards || boardCards.length < 3) {
      const pre = evaluatePreflop(holeCards);
      return {
        stage: 'preflop',
        category: pre.isPair ? 1 : 0,
        titleJa: pre.isPair ? 'ポケットペア（' + rankLabel(holeCards[0].rank) + '）' : pre.handCode + ' — ' + pre.labelJa,
        subJa: pre.isSuited ? '同スート（フラッシュ狙い可）' : pre.isPair ? 'セットやワンペア以上の強み' : 'ハイカード勝負／ボード次第',
        strengthPercent: pre.strengthPercent,
        draws: [],
        bestFive: [],
        preflop: pre,
      };
    }

    const all = holeCards.concat(boardCards);
    const best = evaluateBest(all);
    const draws = detectDraws(holeCards, boardCards, best.category);

    // Heuristic strength 0..100 for UI meter & AI
    const catBase = [12, 34, 54, 67, 75, 82, 90, 96, 99, 100][best.category];
    const topKickerBoost = Math.round((best.tuple[1] || 2) / 14 * 12);
    let strengthPercent = Math.min(100, catBase + (best.category <= 2 ? topKickerBoost : Math.round(topKickerBoost / 3)));
    if (draws.length > 0 && best.category <= 1) {
      strengthPercent = Math.min(72, strengthPercent + 14);
    }

    return {
      stage: 'postflop',
      category: best.category,
      titleJa: best.detailJa,
      subJa: draws.length > 0 ? draws.join(' / ') : HAND_CATEGORIES[best.category].descJa,
      strengthPercent: strengthPercent,
      draws: draws,
      bestFive: best.bestFive,
      evaluation: best,
    };
  }

  const Evaluator = {
    HAND_CATEGORIES: HAND_CATEGORIES,
    evaluateFive: evaluateFive,
    evaluateBest: evaluateBest,
    compareHands: compareHands,
    evaluatePreflop: evaluatePreflop,
    detectDraws: detectDraws,
    analyzePlayerHand: analyzePlayerHand,
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.Evaluator = Evaluator;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Evaluator;
  }
})(typeof window !== 'undefined' ? window : globalThis);
