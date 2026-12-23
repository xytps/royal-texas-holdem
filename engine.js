(function (global) {
  'use strict';

  const Cards = (global.TexasHoldem && global.TexasHoldem.Cards) ||
    (typeof require !== 'undefined' ? require('./cards.js') : null);
  const Evaluator = (global.TexasHoldem && global.TexasHoldem.Evaluator) ||
    (typeof require !== 'undefined' ? require('./evaluator.js') : null);

  const STREETS = {
    IDLE: 'IDLE',
    PREFLOP: 'PREFLOP',
    FLOP: 'FLOP',
    TURN: 'TURN',
    RIVER: 'RIVER',
    SHOWDOWN: 'SHOWDOWN',
    HAND_OVER: 'HAND_OVER',
  };

  const STREET_NAMES_JA = {
    IDLE: '待機中',
    PREFLOP: 'プリフロップ',
    FLOP: 'フロップ',
    TURN: 'ターン',
    RIVER: 'リバー',
    SHOWDOWN: 'ショーダウン',
    HAND_OVER: 'ハンド終了',
  };

  function PokerEngine(config) {
    this.config = Object.assign({
      smallBlind: 10,
      bigBlind: 20,
      startingStack: 2000,
    }, config || {});

    this.players = [];
    this.dealerIndex = 0;
    this.sbIndex = -1;
    this.bbIndex = -1;
    this.street = STREETS.IDLE;
    this.handNumber = 0;
    this.deck = [];
    this.board = [];
    this.pots = [];
    this.currentBet = 0;
    this.minRaise = this.config.bigBlind;
    this.turnIndex = -1;
    this.lastHandResult = null;
    this.listeners = [];
    this.history = [];
  }

  PokerEngine.prototype.onEvent = function (fn) {
    this.listeners.push(fn);
    return function () {
      this.listeners = this.listeners.filter(function (l) { return l !== fn; });
    }.bind(this);
  };

  PokerEngine.prototype._emit = function (type, payload) {
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i]({ type: type, payload: payload || {}, state: this });
    }
  };

  PokerEngine.prototype.setupPlayers = function (playerConfigs) {
    const self = this;
    this.players = playerConfigs.map(function (cfg, idx) {
      return {
        id: cfg.id || ('p' + idx),
        name: cfg.name,
        seatIndex: idx,
        isHuman: Boolean(cfg.isHuman),
        personality: cfg.personality || 'tag',
        avatar: cfg.avatar || '♠',
        stack: typeof cfg.stack === 'number' ? cfg.stack : self.config.startingStack,
        holeCards: [],
        bet: 0,
        totalCommitted: 0,
        folded: false,
        allIn: false,
        sittingOut: false,
        hasActed: false,
        canRaise: true,
        lastAction: null,
        lastActionText: '',
        busted: false,
      };
    });
    this.dealerIndex = 0;
    this.handNumber = 0;
    this.street = STREETS.IDLE;
    this.board = [];
    this.pots = [];
    this.turnIndex = -1;
    this.lastHandResult = null;
    this.history = [];
  };

  PokerEngine.prototype.updateConfig = function (partial) {
    Object.assign(this.config, partial || {});
  };

  PokerEngine.prototype.getActivePlayers = function () {
    return this.players.filter(function (p) { return !p.sittingOut && p.stack > 0; });
  };

  PokerEngine.prototype._nextIndexMatching = function (fromIdx, predicate) {
    const len = this.players.length;
    if (len === 0) return -1;
    for (let offset = 1; offset <= len; offset++) {
      const idx = (fromIdx + offset) % len;
      if (predicate(this.players[idx], idx)) {
        return idx;
      }
    }
    return -1;
  };

  PokerEngine.prototype._postBlind = function (playerIndex, amount, label) {
    const p = this.players[playerIndex];
    const paid = Math.min(p.stack, amount);
    p.stack -= paid;
    p.bet += paid;
    p.totalCommitted += paid;
    if (p.stack === 0) {
      p.allIn = true;
    }
    p.lastAction = label;
    p.lastActionText = label + ' ' + paid;
    this._log(p.name + ': ' + label + ' ' + paid);
  };

  PokerEngine.prototype._log = function (text) {
    this.history.push({
      handNumber: this.handNumber,
      street: this.street,
      text: text,
      timestamp: Date.now(),
    });
  };

  PokerEngine.prototype.getTotalPot = function () {
    let total = 0;
    for (let i = 0; i < this.players.length; i++) {
      total += this.players[i].totalCommitted;
    }
    return total;
  };

  PokerEngine.prototype.calculatePots = function () {
    const committedPlayers = this.players.filter(function (p) {
      return p.totalCommitted > 0;
    });
    if (committedPlayers.length === 0) return [];

    const levelSet = new Set();
    for (let i = 0; i < committedPlayers.length; i++) {
      levelSet.add(committedPlayers[i].totalCommitted);
    }
    const levels = Array.from(levelSet).sort(function (a, b) { return a - b; });

    const rawPots = [];
    let prev = 0;
    for (let i = 0; i < levels.length; i++) {
      const lvl = levels[i];
      let amount = 0;
      for (let j = 0; j < this.players.length; j++) {
        const c = this.players[j].totalCommitted;
        if (c > prev) {
          amount += Math.min(c, lvl) - prev;
        }
      }
      const eligibleIds = this.players
        .filter(function (p) { return !p.folded && !p.sittingOut && p.totalCommitted >= lvl; })
        .map(function (p) { return p.id; });

      if (amount > 0 && eligibleIds.length > 0) {
        const key = eligibleIds.join(',');
        const last = rawPots[rawPots.length - 1];
        if (last && last.eligibleKey === key) {
          last.amount += amount;
        } else {
          rawPots.push({
            amount: amount,
            eligibleIds: eligibleIds,
            eligibleKey: key,
          });
        }
      } else if (amount > 0 && eligibleIds.length === 0 && rawPots.length > 0) {
        // Dead money from folded players above highest non-folded level (edge case)
        rawPots[rawPots.length - 1].amount += amount;
      }
      prev = lvl;
    }

    return rawPots.map(function (p, idx) {
      return {
        name: idx === 0 ? 'メインポット' : 'サイドポット ' + idx,
        amount: p.amount,
        eligibleIds: p.eligibleIds,
      };
    });
  };

  PokerEngine.prototype.startHand = function () {
    // Mark busted players as sittingOut
    for (let i = 0; i < this.players.length; i++) {
      if (this.players[i].stack <= 0) {
        this.players[i].sittingOut = true;
        this.players[i].busted = true;
      } else {
        this.players[i].sittingOut = false;
        this.players[i].busted = false;
      }
    }

    const active = this.getActivePlayers();
    if (active.length < 2) {
      this.street = STREETS.IDLE;
      this.turnIndex = -1;
      this._emit('TOURNAMENT_OVER', { winner: active[0] || null });
      return false;
    }

    this.handNumber += 1;
    this.lastHandResult = null;
    this.board = [];
    this.deck = Cards.shuffleDeck(Cards.createDeck());

    // Reset per-hand player states
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      p.holeCards = [];
      p.bet = 0;
      p.totalCommitted = 0;
      p.folded = p.sittingOut;
      p.allIn = false;
      p.hasActed = false;
      p.canRaise = true;
      p.lastAction = null;
      p.lastActionText = '';
    }

    // Rotate dealer button to next active player
    if (this.handNumber === 1) {
      if (this.players[this.dealerIndex].sittingOut) {
        this.dealerIndex = this._nextIndexMatching(this.dealerIndex, function (p) { return !p.sittingOut; });
      }
    } else {
      this.dealerIndex = this._nextIndexMatching(this.dealerIndex, function (p) { return !p.sittingOut; });
    }

    // Heads-up vs 3+ players blind assignment
    if (active.length === 2) {
      this.sbIndex = this.dealerIndex;
      this.bbIndex = this._nextIndexMatching(this.dealerIndex, function (p) { return !p.sittingOut; });
    } else {
      this.sbIndex = this._nextIndexMatching(this.dealerIndex, function (p) { return !p.sittingOut; });
      this.bbIndex = this._nextIndexMatching(this.sbIndex, function (p) { return !p.sittingOut; });
    }

    this.street = STREETS.PREFLOP;
    this._log('--- Hand #' + this.handNumber + ' (Blinds ' + this.config.smallBlind + '/' + this.config.bigBlind + ') ---');

    // Deal 2 hole cards starting left of dealer
    let dealStart = this._nextIndexMatching(this.dealerIndex, function (p) { return !p.sittingOut; });
    for (let round = 0; round < 2; round++) {
      let idx = dealStart;
      for (let count = 0; count < active.length; count++) {
        this.players[idx].holeCards.push(this.deck.pop());
        idx = this._nextIndexMatching(idx, function (p) { return !p.sittingOut; });
      }
    }

    this._postBlind(this.sbIndex, this.config.smallBlind, 'SB');
    this._postBlind(this.bbIndex, this.config.bigBlind, 'BB');

    this.currentBet = Math.max(this.players[this.sbIndex].bet, this.players[this.bbIndex].bet);
    this.minRaise = this.config.bigBlind;
    this.pots = this.calculatePots();

    // First actor preflop: in heads-up, SB/BTN acts first; in 3+, left of BB acts first
    const firstActor = active.length === 2
      ? this.sbIndex
      : this._nextIndexMatching(this.bbIndex, function (p) { return !p.sittingOut && !p.allIn; });

    this.turnIndex = firstActor;
    this._emit('HAND_STARTED', { handNumber: this.handNumber });

    // If everyone (or all but 1) is already all-in from blinds, run out board
    if (this._countCanAct() <= 1 && this._allMatchedOrAllIn()) {
      this._advanceStreetOrShowdown();
    } else if (this.turnIndex !== -1) {
      this._emit('TURN_CHANGED', { playerIndex: this.turnIndex });
    }

    return true;
  };

  PokerEngine.prototype._countNotFolded = function () {
    let c = 0;
    for (let i = 0; i < this.players.length; i++) {
      if (!this.players[i].folded && !this.players[i].sittingOut) c++;
    }
    return c;
  };

  PokerEngine.prototype._countCanAct = function () {
    let c = 0;
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (!p.folded && !p.sittingOut && !p.allIn) c++;
    }
    return c;
  };

  PokerEngine.prototype._allMatchedOrAllIn = function () {
    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (!p.folded && !p.sittingOut && !p.allIn && p.bet < this.currentBet) {
        return false;
      }
    }
    return true;
  };

  PokerEngine.prototype._playerNeedsToAct = function (p) {
    if (p.folded || p.sittingOut || p.allIn) return false;
    if (!p.hasActed) return true;
    if (p.bet < this.currentBet) return true;
    return false;
  };

  PokerEngine.prototype.getLegalActions = function (playerId) {
    if (this.turnIndex < 0 || this.street === STREETS.SHOWDOWN || this.street === STREETS.HAND_OVER || this.street === STREETS.IDLE) {
      return null;
    }
    const p = this.players[this.turnIndex];
    if (!p || (playerId && p.id !== playerId)) {
      return null;
    }

    const toCall = Math.max(0, this.currentBet - p.bet);
    const maxTotalBet = p.bet + p.stack;
    const canCheck = toCall === 0;
    const canCall = toCall > 0 && p.stack > 0;
    const callAmount = Math.min(p.stack, toCall);

    // Can bet (if currentBet === 0) or raise (if currentBet > 0 and p.canRaise)
    const canRaise = p.stack > toCall && (this.currentBet === 0 || p.canRaise);
    let minRaiseTo = this.currentBet + this.minRaise;
    if (this.currentBet === 0) {
      minRaiseTo = Math.min(maxTotalBet, this.config.bigBlind);
    } else {
      minRaiseTo = Math.min(maxTotalBet, minRaiseTo);
    }

    return {
      playerId: p.id,
      canFold: true,
      canCheck: canCheck,
      canCall: canCall,
      callAmount: callAmount,
      toCall: toCall,
      canBetOrRaise: canRaise,
      isBet: this.currentBet === 0,
      minRaiseTo: minRaiseTo,
      maxRaiseTo: maxTotalBet,
      currentBet: this.currentBet,
      playerBet: p.bet,
      playerStack: p.stack,
      totalPot: this.getTotalPot(),
    };
  };

  PokerEngine.prototype.applyAction = function (playerId, actionType, targetAmount) {
    const legal = this.getLegalActions(playerId);
    if (!legal) {
      throw new Error('Illegal turn or action for player: ' + playerId);
    }

    const p = this.players[this.turnIndex];
    let actionLabel = '';

    if (actionType === 'fold') {
      p.folded = true;
      p.hasActed = true;
      p.lastAction = 'fold';
      p.lastActionText = 'フォールド';
      actionLabel = 'フォールド';
    } else if (actionType === 'check') {
      if (!legal.canCheck) {
        throw new Error('Cannot check when facing a bet');
      }
      p.hasActed = true;
      p.lastAction = 'check';
      p.lastActionText = 'チェック';
      actionLabel = 'チェック';
    } else if (actionType === 'call') {
      if (!legal.canCall) {
        throw new Error('Nothing to call');
      }
      const paid = legal.callAmount;
      p.stack -= paid;
      p.bet += paid;
      p.totalCommitted += paid;
      p.hasActed = true;
      if (p.stack === 0) {
        p.allIn = true;
        p.lastAction = 'allin';
        p.lastActionText = 'オールイン (' + p.bet + ')';
        actionLabel = 'コール & オールイン ' + paid;
      } else {
        p.lastAction = 'call';
        p.lastActionText = 'コール ' + paid;
        actionLabel = 'コール ' + paid;
      }
    } else if (actionType === 'bet' || actionType === 'raise' || actionType === 'allin') {
      let desiredTotalBet = actionType === 'allin' ? legal.maxRaiseTo : Math.round(Number(targetAmount) || 0);
      if (desiredTotalBet <= p.bet) {
        throw new Error('Bet/raise amount must exceed current player bet');
      }
      if (desiredTotalBet > legal.maxRaiseTo) {
        desiredTotalBet = legal.maxRaiseTo;
      }
      // Enforce minimum bet/raise unless going all-in
      if (desiredTotalBet < legal.maxRaiseTo && desiredTotalBet < legal.minRaiseTo) {
        desiredTotalBet = legal.minRaiseTo;
      }
      if (!legal.canBetOrRaise && desiredTotalBet > this.currentBet) {
        throw new Error('Cannot raise on this action');
      }

      const added = desiredTotalBet - p.bet;
      const prevCurrentBet = this.currentBet;
      p.stack -= added;
      p.bet = desiredTotalBet;
      p.totalCommitted += added;
      p.hasActed = true;

      if (p.stack === 0) {
        p.allIn = true;
      }

      if (desiredTotalBet > prevCurrentBet) {
        const raiseDelta = desiredTotalBet - prevCurrentBet;
        const isFullRaise = prevCurrentBet === 0
          ? desiredTotalBet >= this.config.bigBlind
          : raiseDelta >= this.minRaise;

        this.currentBet = desiredTotalBet;

        if (isFullRaise) {
          this.minRaise = Math.max(this.minRaise, raiseDelta);
          for (let i = 0; i < this.players.length; i++) {
            const other = this.players[i];
            if (other.id !== p.id && !other.folded && !other.allIn && !other.sittingOut) {
              other.hasActed = false;
              other.canRaise = true;
            }
          }
        } else {
          // Short all-in: players who already acted can call/fold, but not re-raise
          for (let i = 0; i < this.players.length; i++) {
            const other = this.players[i];
            if (other.id !== p.id && other.hasActed) {
              other.canRaise = false;
            }
          }
        }
      }

      if (p.allIn) {
        p.lastAction = 'allin';
        p.lastActionText = 'オールイン ' + desiredTotalBet;
        actionLabel = 'オールイン ' + desiredTotalBet;
      } else if (prevCurrentBet === 0) {
        p.lastAction = 'bet';
        p.lastActionText = 'ベット ' + desiredTotalBet;
        actionLabel = 'ベット ' + desiredTotalBet;
      } else {
        p.lastAction = 'raise';
        p.lastActionText = 'レイズ ' + desiredTotalBet;
        actionLabel = 'レイズ ' + desiredTotalBet;
      }
    } else {
      throw new Error('Unknown action: ' + actionType);
    }

    this.pots = this.calculatePots();
    this._log(p.name + ': ' + actionLabel);
    this._emit('PLAYER_ACTED', { player: p, actionType: actionType, actionLabel: actionLabel });

    // Check if everyone else folded
    if (this._countNotFolded() === 1) {
      this._awardFoldWin();
      return;
    }

    // Find next player who needs to act
    const nextIdx = this._nextIndexMatching(this.turnIndex, this._playerNeedsToAct.bind(this));
    if (nextIdx !== -1) {
      this.turnIndex = nextIdx;
      this._emit('TURN_CHANGED', { playerIndex: this.turnIndex });
    } else {
      this._advanceStreetOrShowdown();
    }
  };

  PokerEngine.prototype._awardFoldWin = function () {
    const winner = this.players.find(function (p) { return !p.folded && !p.sittingOut; });
    const totalPot = this.getTotalPot();
    winner.stack += totalPot;
    this.street = STREETS.HAND_OVER;
    this.turnIndex = -1;
    this.lastHandResult = {
      type: 'fold',
      totalPot: totalPot,
      winners: [{
        playerId: winner.id,
        name: winner.name,
        amount: totalPot,
        handNameJa: '全員フォールドにより獲得',
        bestFiveIds: [],
      }],
      potBreakdown: [{ name: 'メインポット', amount: totalPot, winnerNames: [winner.name] }],
      evaluations: {},
    };
    this._log('🏆 ' + winner.name + ' が ' + totalPot + ' チップを獲得（全員フォールド）');
    this._emit('HAND_ENDED', this.lastHandResult);
  };

  PokerEngine.prototype._advanceStreetOrShowdown = function () {
    // Reset street bets and action flags
    for (let i = 0; i < this.players.length; i++) {
      this.players[i].bet = 0;
      this.players[i].hasActed = false;
      this.players[i].canRaise = true;
      if (!this.players[i].folded && !this.players[i].allIn) {
        this.players[i].lastAction = null;
        this.players[i].lastActionText = '';
      }
    }
    this.currentBet = 0;
    this.minRaise = this.config.bigBlind;

    if (this.street === STREETS.PREFLOP) {
      this.street = STREETS.FLOP;
      this.deck.pop(); // burn
      this.board.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
      this._log('フロップ: ' + this.board.map(Cards.formatCardText).join(' '));
    } else if (this.street === STREETS.FLOP) {
      this.street = STREETS.TURN;
      this.deck.pop(); // burn
      this.board.push(this.deck.pop());
      this._log('ターン: ' + Cards.formatCardText(this.board[3]));
    } else if (this.street === STREETS.TURN) {
      this.street = STREETS.RIVER;
      this.deck.pop(); // burn
      this.board.push(this.deck.pop());
      this._log('リバー: ' + Cards.formatCardText(this.board[4]));
    } else if (this.street === STREETS.RIVER) {
      this._resolveShowdown();
      return;
    }

    this._emit('STREET_CHANGED', { street: this.street, board: this.board.slice() });

    // If fewer than 2 players can still make decisions, run out remaining streets
    if (this._countCanAct() < 2) {
      this.turnIndex = -1;
      if (this.street === STREETS.RIVER) {
        this._resolveShowdown();
      } else {
        this._emit('ALLIN_RUNOUT_STEP', { street: this.street });
      }
      return;
    }

    // First to act postflop is first active player left of dealer
    const firstPostflop = this._nextIndexMatching(this.dealerIndex, function (p) {
      return !p.folded && !p.sittingOut && !p.allIn;
    });
    this.turnIndex = firstPostflop;
    this._emit('TURN_CHANGED', { playerIndex: this.turnIndex });
  };

  PokerEngine.prototype.stepAllInRunout = function () {
    if (this._countCanAct() < 2 && this.street !== STREETS.SHOWDOWN && this.street !== STREETS.HAND_OVER) {
      this._advanceStreetOrShowdown();
    }
  };

  PokerEngine.prototype._resolveShowdown = function () {
    this.street = STREETS.SHOWDOWN;
    this.turnIndex = -1;
    const pots = this.calculatePots();
    const evaluations = {};

    for (let i = 0; i < this.players.length; i++) {
      const p = this.players[i];
      if (!p.folded && !p.sittingOut) {
        evaluations[p.id] = Evaluator.evaluateBest(p.holeCards.concat(this.board));
      }
    }

    const totalWonByPlayer = {};
    const uncalledReturns = [];
    const potBreakdown = [];
    const bestFiveSet = new Set();
    let contestedPotTotal = 0;

    // Order players clockwise from left of dealer for odd chip rule
    const clockwiseIds = [];
    let idx = this._nextIndexMatching(this.dealerIndex, function () { return true; });
    for (let c = 0; c < this.players.length; c++) {
      if (idx !== -1) {
        clockwiseIds.push(this.players[idx].id);
        idx = (idx + 1) % this.players.length;
      }
    }

    for (let i = 0; i < pots.length; i++) {
      const pot = pots[i];

      // Return uncalled excess chips without counting as a showdown win
      if (pot.eligibleIds.length === 1) {
        const onlyId = pot.eligibleIds[0];
        const owner = this.players.find(function (p) { return p.id === onlyId; });
        if (owner) {
          owner.stack += pot.amount;
          uncalledReturns.push({
            playerId: onlyId,
            name: owner.name,
            amount: pot.amount,
          });
          this._log('↩️ ' + owner.name + ' に未コール分の ' + pot.amount + ' チップを返却');
        }
        continue;
      }

      contestedPotTotal += pot.amount;
      let bestScore = -1;
      let potWinners = [];

      for (let j = 0; j < pot.eligibleIds.length; j++) {
        const pid = pot.eligibleIds[j];
        const ev = evaluations[pid];
        if (!ev) continue;
        if (ev.score > bestScore) {
          bestScore = ev.score;
          potWinners = [pid];
        } else if (ev.score === bestScore) {
          potWinners.push(pid);
        }
      }

      // Sort potWinners clockwise from left of dealer for odd chip distribution
      potWinners.sort(function (a, b) {
        return clockwiseIds.indexOf(a) - clockwiseIds.indexOf(b);
      });

      const share = Math.floor(pot.amount / potWinners.length);
      let remainder = pot.amount % potWinners.length;
      const winnerNames = [];

      for (let k = 0; k < potWinners.length; k++) {
        const wid = potWinners[k];
        const extra = remainder > 0 ? 1 : 0;
        if (remainder > 0) remainder--;
        const won = share + extra;
        totalWonByPlayer[wid] = (totalWonByPlayer[wid] || 0) + won;

        const wp = this.players.find(function (p) { return p.id === wid; });
        if (wp) {
          wp.stack += won;
          winnerNames.push(wp.name);
        }
        const ev = evaluations[wid];
        if (ev) {
          ev.bestFive.forEach(function (card) { bestFiveSet.add(card.id); });
        }
      }

      potBreakdown.push({
        name: pot.name,
        amount: pot.amount,
        winnerIds: potWinners,
        winnerNames: winnerNames,
      });
    }

    const winners = Object.keys(totalWonByPlayer).map(function (pid) {
      const wp = this.players.find(function (p) { return p.id === pid; });
      const ev = evaluations[pid];
      return {
        playerId: pid,
        name: wp ? wp.name : pid,
        amount: totalWonByPlayer[pid],
        handNameJa: ev ? ev.detailJa : '',
        bestFiveIds: ev ? ev.bestFive.map(function (c) { return c.id; }) : [],
      };
    }.bind(this));

    this.pots = pots.filter(function (pot) { return pot.eligibleIds.length > 1; });
    this.street = STREETS.HAND_OVER;
    this.lastHandResult = {
      type: 'showdown',
      totalPot: contestedPotTotal,
      uncalledReturns: uncalledReturns,
      winners: winners,
      potBreakdown: potBreakdown,
      evaluations: evaluations,
      highlightCardIds: Array.from(bestFiveSet),
    };

    for (let i = 0; i < winners.length; i++) {
      this._log('🏆 ' + winners[i].name + ' が ' + winners[i].amount + ' を獲得 [' + winners[i].handNameJa + ']');
    }

    this._emit('HAND_ENDED', this.lastHandResult);
  };

  // Transport-friendly sanitized snapshot (hides opponents' hole cards until hand ends)
  PokerEngine.prototype.getPublicState = function (viewerId) {
    const revealAll = this.street === STREETS.SHOWDOWN || this.street === STREETS.HAND_OVER;

    return {
      handNumber: this.handNumber,
      street: this.street,
      streetNameJa: STREET_NAMES_JA[this.street] || this.street,
      config: Object.assign({}, this.config),
      dealerIndex: this.dealerIndex,
      sbIndex: this.sbIndex,
      bbIndex: this.bbIndex,
      turnIndex: this.turnIndex,
      currentBet: this.currentBet,
      minRaise: this.minRaise,
      totalPot: this.getTotalPot(),
      pots: this.pots,
      board: this.board.slice(),
      lastHandResult: this.lastHandResult,
      players: this.players.map(function (p) {
        const showCards = p.id === viewerId || (revealAll && !p.sittingOut);
        return {
          id: p.id,
          name: p.name,
          seatIndex: p.seatIndex,
          isHuman: p.isHuman,
          personality: p.personality,
          avatar: p.avatar,
          stack: p.stack,
          bet: p.bet,
          totalCommitted: p.totalCommitted,
          folded: p.folded,
          allIn: p.allIn,
          sittingOut: p.sittingOut,
          busted: p.busted,
          lastAction: p.lastAction,
          lastActionText: p.lastActionText,
          holeCards: showCards ? p.holeCards.slice() : p.holeCards.map(function () { return null; }),
          cardCount: p.holeCards.length,
        };
      }),
    };
  };

  const EngineModule = {
    STREETS: STREETS,
    STREET_NAMES_JA: STREET_NAMES_JA,
    PokerEngine: PokerEngine,
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.Engine = EngineModule;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = EngineModule;
  }
})(typeof window !== 'undefined' ? window : globalThis);
