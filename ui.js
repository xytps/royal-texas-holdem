(function (global) {
  'use strict';

  const Evaluator = global.TexasHoldem.Evaluator;
  const CpuAI = global.TexasHoldem.CpuAI;
  const EngineModule = global.TexasHoldem.Engine;

  // Seat coordinates (% left, % top) around the oval table depending on total player count (Hero is always index 0 at bottom center)
  const SEAT_LAYOUTS = {
    2: [
      { left: 50, top: 88 },
      { left: 50, top: 12 },
    ],
    3: [
      { left: 50, top: 88 },
      { left: 18, top: 20 },
      { left: 82, top: 20 },
    ],
    4: [
      { left: 50, top: 88 },
      { left: 10, top: 50 },
      { left: 50, top: 11 },
      { left: 90, top: 50 },
    ],
    5: [
      { left: 50, top: 88 },
      { left: 10, top: 54 },
      { left: 26, top: 12 },
      { left: 74, top: 12 },
      { left: 90, top: 54 },
    ],
    6: [
      { left: 50, top: 88 },
      { left: 10, top: 60 },
      { left: 16, top: 16 },
      { left: 50, top: 10 },
      { left: 84, top: 16 },
      { left: 90, top: 60 },
    ],
  };

  const MOBILE_SEAT_LAYOUTS = {
    2: [
      { left: 50, top: 89 },
      { left: 50, top: 11 },
    ],
    3: [
      { left: 50, top: 89 },
      { left: 24, top: 15 },
      { left: 76, top: 15 },
    ],
    4: [
      { left: 50, top: 89 },
      { left: 19, top: 50 },
      { left: 50, top: 11 },
      { left: 81, top: 50 },
    ],
    5: [
      { left: 50, top: 89 },
      { left: 19, top: 58 },
      { left: 25, top: 14 },
      { left: 75, top: 14 },
      { left: 81, top: 58 },
    ],
    6: [
      { left: 50, top: 89 },
      { left: 19, top: 61 },
      { left: 21, top: 19 },
      { left: 50, top: 9 },
      { left: 79, top: 19 },
      { left: 81, top: 61 },
    ],
  };

  function triggerTextEffect(el, fxClass) {
    if (!el) return;
    el.classList.remove(fxClass);
    void el.offsetWidth;
    el.classList.add(fxClass);
  }

  const HAND_EXAMPLES = [
    '9♠ 7♦ 5♣ 3♥ 2♠',
    'A♠ A♥ K♦ 9♣ 4♠',
    'K♠ K♥ 8♦ 8♣ A♠',
    'Q♠ Q♥ Q♦ 9♣ 4♠',
    '10♠ 9♦ 8♣ 7♥ 6♠',
    'A♥ J♥ 9♥ 6♥ 2♥',
    'K♠ K♥ K♦ 7♣ 7♠',
    'J♠ J♥ J♦ J♣ A♠',
    '9♥ 8♥ 7♥ 6♥ 5♥',
    'A♠ K♠ Q♠ J♠ 10♠',
  ];

  function createCardElement(card, opts) {
    opts = opts || {};
    const el = document.createElement('div');
    if (!card) {
      el.className = 'playing-card card-back' + (opts.mini ? ' mini-card' : '');
      return el;
    }

    const classes = ['playing-card', 'suit-' + card.suit];
    if (opts.hero) classes.push('hero-card');
    if (opts.mini) classes.push('mini-card');
    if (opts.highlight) classes.push('win-highlight');
    el.className = classes.join(' ');

    const topCorner = document.createElement('div');
    topCorner.className = 'card-corner';
    topCorner.innerHTML = '<span>' + card.label + '</span><span>' + card.symbol + '</span>';

    const centerSuit = document.createElement('div');
    centerSuit.className = 'card-center-suit';
    centerSuit.textContent = card.symbol;

    el.appendChild(topCorner);
    el.appendChild(centerSuit);
    return el;
  }

  function PokerUI(controller, sound) {
    this.controller = controller;
    this.sound = sound;
    this.currentSnapshot = null;
    this.el = {
      tableMetaText: document.getElementById('tableMetaText'),
      streetBadge: document.getElementById('streetBadge'),
      potValue: document.getElementById('potValue'),
      sidePots: document.getElementById('sidePots'),
      boardCards: document.getElementById('boardCards'),
      resultBanner: document.getElementById('resultBanner'),
      seatsLayer: document.getElementById('seatsLayer'),

      handPercentLabel: document.getElementById('handPercentLabel'),
      handTitleLabel: document.getElementById('handTitleLabel'),
      handSubLabel: document.getElementById('handSubLabel'),
      handMeterFill: document.getElementById('handMeterFill'),

      controlsIdle: document.getElementById('controlsIdle'),
      controlsTurn: document.getElementById('controlsTurn'),
      controlsWaiting: document.getElementById('controlsWaiting'),
      waitingText: document.getElementById('waitingText'),

      btnStartHand: document.getElementById('btnStartHand'),
      btnRebuy: document.getElementById('btnRebuy'),
      btnResetTable: document.getElementById('btnResetTable'),

      raiseRow: document.getElementById('raiseRow'),
      betSlider: document.getElementById('betSlider'),
      betAmountDisplay: document.getElementById('betAmountDisplay'),
      btnFold: document.getElementById('btnFold'),
      btnCheckCall: document.getElementById('btnCheckCall'),
      btnBetRaise: document.getElementById('btnBetRaise'),

      historyDrawer: document.getElementById('historyDrawer'),
      historyList: document.getElementById('historyList'),
      statHands: document.getElementById('statHands'),
      statWins: document.getElementById('statWins'),
      statVpip: document.getElementById('statVpip'),
      statMaxPot: document.getElementById('statMaxPot'),

      handRankList: document.getElementById('handRankList'),
      cpuPersonalityGrid: document.getElementById('cpuPersonalityGrid'),
      pvpStatusBar: document.getElementById('pvpStatusBar'),
      pvpStatusText: document.getElementById('pvpStatusText'),
    };
  }

  PokerUI.prototype.render = function (snapshot, eventType, payload) {
    this.currentSnapshot = snapshot;
    const state = snapshot.publicState;
    const legal = snapshot.legalActions;
    const viewerId = snapshot.viewerId || 'hero';

    if (this.el.pvpStatusBar) {
      if (snapshot.mode === 'pvp') {
        this.el.pvpStatusBar.classList.remove('hidden');
        this.el.pvpStatusText.textContent = snapshot.pvpStatusText || 'オンライン対戦モード';
      } else {
        this.el.pvpStatusBar.classList.add('hidden');
      }
    }

    this._renderHeader(state);
    this._renderBoardAndPot(state);
    this._renderSeats(state, viewerId);
    this._renderHandMeter(state, viewerId);
    this._renderControls(state, legal, snapshot);
    this._renderHistoryAndStats(snapshot);
    this._playEventSound(eventType, payload, state, viewerId);
  };

  PokerUI.prototype._playEventSound = function (eventType, payload, state, viewerId) {
    if (!this.sound) return;
    if (eventType === 'HAND_STARTED') {
      this.sound.playDeal();
    } else if (eventType === 'STREET_CHANGED') {
      this.sound.playFlip();
    } else if (eventType === 'PLAYER_ACTED' && payload) {
      if (payload.actionType === 'fold') this.sound.playFold();
      else if (payload.actionType === 'check') this.sound.playCheck();
      else this.sound.playChip(payload.actionType === 'allin' || payload.actionType === 'raise');
    } else if (eventType === 'HAND_ENDED') {
      this.sound.playWin();
    } else if (eventType === 'TURN_CHANGED') {
      const active = state.players[state.turnIndex];
      if (active && active.id === viewerId) {
        this.sound.playTurnAlert();
      }
    }
  };

  PokerUI.prototype._renderHeader = function (state) {
    this.el.tableMetaText.textContent =
      'Hand #' + state.handNumber +
      ' ・ Blinds ' + state.config.smallBlind + ' / ' + state.config.bigBlind +
      ' ・ ' + state.streetNameJa;
    if (this.el.streetBadge.textContent !== state.streetNameJa) {
      this.el.streetBadge.textContent = state.streetNameJa;
      triggerTextEffect(this.el.streetBadge, 'text-fx-pop');
    }
  };

  PokerUI.prototype._renderBoardAndPot = function (state) {
    const potText = state.totalPot.toLocaleString();
    if (this.el.potValue.textContent !== potText) {
      this.el.potValue.textContent = potText;
      triggerTextEffect(this.el.potValue, 'text-fx-pop');
    }

    this.el.sidePots.innerHTML = '';
    if (state.pots && state.pots.length > 1) {
      for (let i = 0; i < state.pots.length; i++) {
        const sp = document.createElement('span');
        sp.className = 'side-pot-chip';
        sp.textContent = state.pots[i].name + ': ' + state.pots[i].amount.toLocaleString();
        this.el.sidePots.appendChild(sp);
      }
    }

    const highlightSet = new Set(
      (state.lastHandResult && state.lastHandResult.highlightCardIds) || []
    );

    this.el.boardCards.innerHTML = '';
    for (let i = 0; i < 5; i++) {
      const card = state.board[i];
      if (card) {
        this.el.boardCards.appendChild(
          createCardElement(card, { highlight: highlightSet.has(card.id) })
        );
      } else {
        const slot = document.createElement('div');
        slot.className = 'card-slot';
        this.el.boardCards.appendChild(slot);
      }
    }

    if (state.lastHandResult && state.lastHandResult.winners && state.lastHandResult.winners.length > 0) {
      let text = state.lastHandResult.winners.map(function (w) {
        return '🏆 ' + w.name + ' +' + w.amount.toLocaleString() + '（' + w.handNameJa + '）';
      }).join(' ／ ');
      if (state.lastHandResult.uncalledReturns && state.lastHandResult.uncalledReturns.length > 0) {
        const retText = state.lastHandResult.uncalledReturns.map(function (r) {
          return '↩️ ' + r.name + ' ' + r.amount.toLocaleString() + '返却';
        }).join(' ');
        text += ' ／ ' + retText;
      }
      if (this.el.resultBanner.textContent !== text || this.el.resultBanner.classList.contains('hidden')) {
        this.el.resultBanner.textContent = text;
        this.el.resultBanner.classList.remove('hidden');
        triggerTextEffect(this.el.resultBanner, 'text-fx-pop');
      }
    } else {
      this.el.resultBanner.classList.add('hidden');
      this.el.resultBanner.textContent = '';
    }
  };

  PokerUI.prototype._renderSeats = function (state, viewerId) {
    viewerId = viewerId || 'hero';
    const players = state.players;
    const isMobile = typeof window !== 'undefined' && window.innerWidth <= 640;
    const layoutMap = isMobile ? MOBILE_SEAT_LAYOUTS : SEAT_LAYOUTS;
    const layout = layoutMap[players.length] || layoutMap[6];
    const winnerIds = new Set(
      state.lastHandResult && state.lastHandResult.winners
        ? state.lastHandResult.winners.map(function (w) { return w.playerId; })
        : []
    );
    const highlightSet = new Set(
      (state.lastHandResult && state.lastHandResult.highlightCardIds) || []
    );

    const heroIdx = players.findIndex(function (p) { return p.id === viewerId; });
    const rotateOffset = heroIdx >= 0 ? heroIdx : 0;

    this.el.seatsLayer.innerHTML = '';

    for (let visualIdx = 0; visualIdx < players.length; visualIdx++) {
      const origIdx = (rotateOffset + visualIdx) % players.length;
      const p = players[origIdx];
      const isMe = p.id === viewerId;
      const pos = layout[visualIdx] || { left: 50, top: 50 };

      const seat = document.createElement('div');
      const seatClasses = ['seat'];
      if (isMe) seatClasses.push('is-hero');
      if (state.turnIndex === origIdx) seatClasses.push('is-active');
      if (p.folded) seatClasses.push('is-folded');
      if (p.busted) seatClasses.push('is-busted');
      if (winnerIds.has(p.id)) seatClasses.push('is-winner');
      seat.className = seatClasses.join(' ');
      seat.style.left = pos.left + '%';
      seat.style.top = pos.top + '%';

      // Hole Cards
      const cardsWrap = document.createElement('div');
      cardsWrap.className = 'seat-cards';
      for (let c = 0; c < p.holeCards.length; c++) {
        const card = p.holeCards[c];
        cardsWrap.appendChild(
          createCardElement(card, {
            hero: isMe,
            mini: !isMe,
            highlight: Boolean(card && highlightSet.has(card.id)),
          })
        );
      }

      // Player Box
      const box = document.createElement('div');
      box.className = 'seat-box';

      // Position Badges (D, SB, BB)
      const badges = document.createElement('div');
      badges.className = 'seat-badges';
      if (state.dealerIndex === origIdx && state.handNumber > 0) {
        badges.innerHTML += '<span class="pos-badge pos-d" title="ディーラーボタン">D</span>';
      }
      if (state.sbIndex === origIdx && state.handNumber > 0) {
        badges.innerHTML += '<span class="pos-badge pos-sb" title="スモールブラインド">SB</span>';
      }
      if (state.bbIndex === origIdx && state.handNumber > 0) {
        badges.innerHTML += '<span class="pos-badge pos-bb" title="ビッグブラインド">BB</span>';
      }
      box.appendChild(badges);

      // Action Speech Badge
      if (p.lastActionText) {
        const act = document.createElement('div');
        act.className = 'seat-action-badge act-' + (p.lastAction || 'info');
        act.textContent = p.lastActionText;
        box.appendChild(act);
      }

      const topRow = document.createElement('div');
      topRow.className = 'seat-top';
      const styleInfo = !p.isHuman && CpuAI.PERSONALITIES[p.personality]
        ? CpuAI.PERSONALITIES[p.personality].shortJa
        : '';

      const nameWrap = document.createElement('span');
      nameWrap.className = 'seat-name-wrap';
      const avatarSpan = document.createElement('span');
      avatarSpan.textContent = p.avatar;
      const nameSpan = document.createElement('span');
      nameSpan.textContent = p.name;
      nameWrap.appendChild(avatarSpan);
      nameWrap.appendChild(nameSpan);
      topRow.appendChild(nameWrap);

      if (styleInfo) {
        const tagSpan = document.createElement('span');
        tagSpan.className = 'seat-style-tag';
        tagSpan.textContent = styleInfo;
        topRow.appendChild(tagSpan);
      }

      const bottomRow = document.createElement('div');
      bottomRow.className = 'seat-bottom';
      const stackSpan = document.createElement('span');
      stackSpan.className = 'seat-stack';
      stackSpan.textContent = '🪙 ' + p.stack.toLocaleString();
      bottomRow.appendChild(stackSpan);

      if (p.bet > 0) {
        const betSpan = document.createElement('span');
        betSpan.className = 'seat-bet-pill';
        betSpan.textContent = 'BET ' + p.bet.toLocaleString();
        bottomRow.appendChild(betSpan);
      }

      box.appendChild(topRow);
      box.appendChild(bottomRow);

      seat.appendChild(cardsWrap);
      seat.appendChild(box);

      // Showdown hand name label under revealed opponents
      if (state.lastHandResult && state.lastHandResult.evaluations && state.lastHandResult.evaluations[p.id]) {
        const handLbl = document.createElement('div');
        handLbl.className = 'seat-hand-label';
        handLbl.textContent = state.lastHandResult.evaluations[p.id].detailJa;
        seat.appendChild(handLbl);
      }

      this.el.seatsLayer.appendChild(seat);
    }
  };

  PokerUI.prototype._renderHandMeter = function (state, viewerId) {
    const hero = state.players.find(function (p) { return p.id === (viewerId || 'hero'); });
    if (!hero || hero.holeCards.length < 2 || hero.folded || hero.sittingOut) {
      const nextTitle = hero && hero.folded ? 'フォールド済み' : '待機中';
      const nextSub = state.handNumber === 0
        ? '「ゲーム開始」を押すとカードが配られます'
        : '次のハンドをお待ちください';
      this.el.handPercentLabel.textContent = '--%';
      if (this.el.handTitleLabel.textContent !== nextTitle) {
        this.el.handTitleLabel.textContent = nextTitle;
        triggerTextEffect(this.el.handTitleLabel, 'text-fx-slide');
      }
      this.el.handSubLabel.textContent = nextSub;
      this.el.handMeterFill.style.width = '0%';
      this._currentCategory = -1;
      return;
    }

    const analysis = Evaluator.analyzePlayerHand(hero.holeCards, state.board);
    if (!analysis) return;

    this.el.handPercentLabel.textContent = analysis.strengthPercent + '%';
    if (this.el.handTitleLabel.textContent !== analysis.titleJa) {
      this.el.handTitleLabel.textContent = analysis.titleJa;
      triggerTextEffect(this.el.handTitleLabel, 'text-fx-slide');
    }
    if (this.el.handSubLabel.textContent !== analysis.subJa) {
      this.el.handSubLabel.textContent = analysis.subJa;
      triggerTextEffect(this.el.handSubLabel, 'text-fx-slide');
    }
    this.el.handMeterFill.style.width = analysis.strengthPercent + '%';
    this._currentCategory = analysis.stage === 'postflop' ? analysis.category : -1;
  };

  PokerUI.prototype._renderControls = function (state, legal, snapshot) {
    const STREETS = EngineModule.STREETS;
    const isIdleOrOver = state.street === STREETS.IDLE || state.street === STREETS.HAND_OVER;
    const isPvp = snapshot && snapshot.mode === 'pvp';
    const viewerId = (snapshot && snapshot.viewerId) || 'hero';

    this.el.controlsIdle.classList.add('hidden');
    this.el.controlsTurn.classList.add('hidden');
    this.el.controlsWaiting.classList.add('hidden');

    if (isIdleOrOver) {
      this.el.controlsIdle.classList.remove('hidden');
      const hero = state.players.find(function (p) { return p.id === viewerId; });
      const activeOthers = state.players.filter(function (p) { return p.id !== viewerId && p.stack > 0; });

      this.el.btnStartHand.classList.remove('hidden');
      this.el.btnStartHand.disabled = false;
      this.el.btnRebuy.classList.add('hidden');
      this.el.btnResetTable.classList.add('hidden');

      if (isPvp && state.players.length < 2) {
        this.el.btnStartHand.disabled = true;
        this.el.btnStartHand.textContent = '🔍 対戦相手を自動検索中...';
      } else if (hero && hero.stack <= 0) {
        this.el.btnStartHand.classList.add('hidden');
        this.el.btnRebuy.classList.remove('hidden');
        if (!isPvp) this.el.btnResetTable.classList.remove('hidden');
      } else if (activeOthers.length === 0 && state.handNumber > 0) {
        this.el.btnStartHand.classList.add('hidden');
        this.el.btnRebuy.textContent = isPvp ? '💰 相手のリバイ待ち...' : '👥 全CPUを復活させて続行';
        if (!isPvp) {
          this.el.btnRebuy.classList.remove('hidden');
          this.el.btnResetTable.classList.remove('hidden');
        }
      } else {
        this.el.btnRebuy.textContent = '💰 チップを補充して続行';
        this.el.btnStartHand.textContent = state.handNumber === 0
          ? '🃏 ゲーム開始 (Space)'
          : '🃏 次のハンドへ (Space)';
      }
      return;
    }

    if (legal) {
      this.el.controlsTurn.classList.remove('hidden');
      this.el.btnCheckCall.textContent = legal.canCheck
        ? 'チェック (C)'
        : 'コール ' + legal.callAmount.toLocaleString() + ' (C)';

      if (legal.canBetOrRaise) {
        this.el.raiseRow.classList.remove('hidden');
        this.el.btnBetRaise.classList.remove('hidden');
        this.el.betSlider.min = legal.minRaiseTo;
        this.el.betSlider.max = legal.maxRaiseTo;
        this.el.betSlider.step = 1;
        this.el.betSlider.value = legal.minRaiseTo;
        this._syncBetButtonText(legal.minRaiseTo, legal);
      } else {
        this.el.raiseRow.classList.add('hidden');
        this.el.btnBetRaise.classList.add('hidden');
      }
      return;
    }

    this.el.controlsWaiting.classList.remove('hidden');
    const actor = state.players[state.turnIndex];
    this.el.waitingText.textContent = actor
      ? (isPvp ? actor.name + ' のアクション待ち...' : actor.name + ' が思考中...')
      : 'カードを配っています...';
  };

  PokerUI.prototype._syncBetButtonText = function (targetAmount, legal) {
    const val = Math.round(Number(targetAmount));
    this.selectedBetAmount = val;
    this.el.betAmountDisplay.textContent = val.toLocaleString();
    if (legal && val >= legal.maxRaiseTo) {
      this.el.btnBetRaise.textContent = 'オールイン ' + val.toLocaleString() + ' (R)';
    } else if (legal && legal.isBet) {
      this.el.btnBetRaise.textContent = 'ベット ' + val.toLocaleString() + ' (R)';
    } else {
      this.el.btnBetRaise.textContent = 'レイズ ' + val.toLocaleString() + ' (R)';
    }
  };

  PokerUI.prototype._renderHistoryAndStats = function (snapshot) {
    const s = snapshot.stats;
    this.el.statHands.textContent = s.handsPlayed;
    this.el.statWins.textContent = s.handsWon;
    const vpip = s.handsPlayed > 0 ? Math.round((s.vpipHands / s.handsPlayed) * 100) : 0;
    this.el.statVpip.textContent = vpip + '%';
    this.el.statMaxPot.textContent = s.biggestPot.toLocaleString();

    this.el.historyList.innerHTML = '';
    const items = snapshot.history.slice().reverse();
    for (let i = 0; i < items.length; i++) {
      const entry = items[i];
      const div = document.createElement('div');
      let cls = 'history-item';
      if (entry.text.indexOf('🏆') === 0) cls += ' is-win';
      else if (entry.text.indexOf('---') === 0) cls += ' is-header';
      div.className = cls;
      div.textContent = entry.text;
      this.el.historyList.appendChild(div);
    }
  };

  PokerUI.prototype.renderHandGuideList = function () {
    const cats = Evaluator.HAND_CATEGORIES;
    this.el.handRankList.innerHTML = '';
    for (let i = cats.length - 1; i >= 0; i--) {
      const c = cats[i];
      const item = document.createElement('div');
      item.className = 'hand-rank-item' + (this._currentCategory === c.id ? ' is-current' : '');
      item.innerHTML =
        '<div><span class="rank-num">#' + (10 - i) + '</span><strong>' + c.nameJa + '</strong> <span style="color:#94a3b8;">(' + c.descJa + ')</span></div>' +
        '<div class="rank-example">' + HAND_EXAMPLES[i] + '</div>';
      this.el.handRankList.appendChild(item);
    }
  };

  PokerUI.prototype.renderCpuPersonalityControls = function (cpuRoster, currentMap) {
    this.el.cpuPersonalityGrid.innerHTML = '';
    const profiles = Object.values(CpuAI.PERSONALITIES);
    for (let i = 0; i < cpuRoster.length; i++) {
      const cpu = cpuRoster[i];
      const card = document.createElement('div');
      card.className = 'cpu-item';

      const label = document.createElement('div');
      label.innerHTML = '<strong>' + cpu.avatar + ' ' + cpu.name + '</strong>';

      const select = document.createElement('select');
      select.setAttribute('data-cpu-id', cpu.id);
      const selectedId = (currentMap && currentMap[cpu.id]) || cpu.defaultPersonality;
      for (let j = 0; j < profiles.length; j++) {
        const prof = profiles[j];
        const opt = document.createElement('option');
        opt.value = prof.id;
        opt.textContent = prof.nameJa + ' (' + prof.shortJa + ')';
        if (prof.id === selectedId) opt.selected = true;
        select.appendChild(opt);
      }

      card.appendChild(label);
      card.appendChild(select);
      this.el.cpuPersonalityGrid.appendChild(card);
    }
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.PokerUI = PokerUI;
})(typeof window !== 'undefined' ? window : globalThis);
