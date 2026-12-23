(function (global) {
  'use strict';

  const SUITS = ['s', 'h', 'd', 'c'];
  const SUIT_SYMBOLS = {
    s: '♠',
    h: '♥',
    d: '♦',
    c: '♣',
  };
  const SUIT_NAMES_JA = {
    s: 'スペード',
    h: 'ハート',
    d: 'ダイヤ',
    c: 'クラブ',
  };

  const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  const RANK_LABELS = {
    2: '2',
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: '8',
    9: '9',
    10: '10',
    11: 'J',
    12: 'Q',
    13: 'K',
    14: 'A',
  };
  const RANK_SHORT = {
    2: '2',
    3: '3',
    4: '4',
    5: '5',
    6: '6',
    7: '7',
    8: '8',
    9: '9',
    10: 'T',
    11: 'J',
    12: 'Q',
    13: 'K',
    14: 'A',
  };

  function createCard(rank, suit) {
    return {
      rank: rank,
      suit: suit,
      id: RANK_SHORT[rank] + suit,
      label: RANK_LABELS[rank],
      symbol: SUIT_SYMBOLS[suit],
    };
  }

  function parseCard(code) {
    if (!code || code.length < 2) {
      throw new Error('Invalid card code: ' + code);
    }
    const suit = code.slice(-1).toLowerCase();
    const rankStr = code.slice(0, -1).toUpperCase();
    let rank = null;
    for (const r of RANKS) {
      if (RANK_SHORT[r] === rankStr || RANK_LABELS[r] === rankStr) {
        rank = r;
        break;
      }
    }
    if (!rank || !SUITS.includes(suit)) {
      throw new Error('Invalid card code: ' + code);
    }
    return createCard(rank, suit);
  }

  function createDeck() {
    const deck = [];
    for (const suit of SUITS) {
      for (const rank of RANKS) {
        deck.push(createCard(rank, suit));
      }
    }
    return deck;
  }

  function randomInt(maxExclusive) {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const array = new Uint32Array(1);
      const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
      let rand;
      do {
        crypto.getRandomValues(array);
        rand = array[0];
      } while (rand >= limit);
      return rand % maxExclusive;
    }
    return Math.floor(Math.random() * maxExclusive);
  }

  function shuffleDeck(deck) {
    const copy = deck.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function formatCardText(card) {
    if (!card) return '';
    return card.symbol + card.label;
  }

  const Cards = {
    SUITS: SUITS,
    SUIT_SYMBOLS: SUIT_SYMBOLS,
    SUIT_NAMES_JA: SUIT_NAMES_JA,
    RANKS: RANKS,
    RANK_LABELS: RANK_LABELS,
    RANK_SHORT: RANK_SHORT,
    createCard: createCard,
    parseCard: parseCard,
    createDeck: createDeck,
    shuffleDeck: shuffleDeck,
    formatCardText: formatCardText,
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.Cards = Cards;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Cards;
  }
})(typeof window !== 'undefined' ? window : globalThis);
