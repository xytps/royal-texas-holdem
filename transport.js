(function (global) {
  'use strict';

  const EngineModule = global.TexasHoldem.Engine;
  const CpuAI = global.TexasHoldem.CpuAI;

  const CPU_ROSTER = [
    { id: 'cpu1', name: 'レオ', avatar: '🦁', defaultPersonality: 'tag' },
    { id: 'cpu2', name: 'ミア', avatar: '🦊', defaultPersonality: 'lag' },
    { id: 'cpu3', name: 'ケン', avatar: '🐻', defaultPersonality: 'calling' },
    { id: 'cpu4', name: 'ユキ', avatar: '❄️', defaultPersonality: 'nit' },
    { id: 'cpu5', name: 'カイ', avatar: '⚡', defaultPersonality: 'tag' },
  ];

  const SPEED_DELAYS = {
    fast: 340,
    normal: 800,
    slow: 1400,
  };

  // Abstracted controller interface so an online WebSocket transport can replace this later
  function LocalGameController(options) {
    this.options = Object.assign({
      playerCount: 5,
      startingStack: 2000,
      smallBlind: 10,
      bigBlind: 20,
      cpuSpeed: 'normal',
      humanName: 'あなた',
      cpuPersonalities: {},
    }, options || {});

    this.engine = new EngineModule.PokerEngine({
      smallBlind: this.options.smallBlind,
      bigBlind: this.options.bigBlind,
      startingStack: this.options.startingStack,
    });
    this.humanId = 'hero';
    this.timerId = null;
    this.listeners = [];
    this.stats = {
      handsPlayed: 0,
      handsWon: 0,
      vpipHands: 0,
      pfrHands: 0,
      biggestPot: 0,
      _currentHandVpip: false,
      _currentHandPfr: false,
    };

    this.engine.onEvent(this._handleEngineEvent.bind(this));
  }

  LocalGameController.prototype.onUpdate = function (fn) {
    this.listeners.push(fn);
    return function () {
      this.listeners = this.listeners.filter(function (l) { return l !== fn; });
    }.bind(this);
  };

  LocalGameController.prototype._notify = function (eventType, payload) {
    const snapshot = this.getSnapshot();
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i]({ type: eventType, payload: payload, snapshot: snapshot });
    }
  };

  LocalGameController.prototype._clearTimer = function () {
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
  };

  LocalGameController.prototype.initTable = function (newOptions) {
    this._clearTimer();
    if (newOptions) {
      Object.assign(this.options, newOptions);
    }
    this.engine.updateConfig({
      smallBlind: Number(this.options.smallBlind),
      bigBlind: Number(this.options.bigBlind),
      startingStack: Number(this.options.startingStack),
    });

    const totalSeats = Math.max(2, Math.min(6, Number(this.options.playerCount) || 5));
    const players = [{
      id: this.humanId,
      name: this.options.humanName || 'あなた',
      isHuman: true,
      avatar: '👑',
      personality: 'human',
      stack: this.engine.config.startingStack,
    }];

    for (let i = 0; i < totalSeats - 1; i++) {
      const cpu = CPU_ROSTER[i];
      const customP = this.options.cpuPersonalities[cpu.id] || cpu.defaultPersonality;
      players.push({
        id: cpu.id,
        name: cpu.name,
        isHuman: false,
        avatar: cpu.avatar,
        personality: customP,
        stack: this.engine.config.startingStack,
      });
    }

    this.engine.setupPlayers(players);
    this.stats = {
      handsPlayed: 0,
      handsWon: 0,
      vpipHands: 0,
      pfrHands: 0,
      biggestPot: 0,
      _currentHandVpip: false,
      _currentHandPfr: false,
    };
    this._notify('TABLE_READY', {});
  };

  LocalGameController.prototype.startHand = function () {
    this._clearTimer();
    this.stats._currentHandVpip = false;
    this.stats._currentHandPfr = false;
    const started = this.engine.startHand();
    if (started) {
      this.stats.handsPlayed += 1;
    }
    return started;
  };

  LocalGameController.prototype.rebuyHero = function () {
    const hero = this.engine.players.find(function (p) { return p.id === this.humanId; }.bind(this));
    if (hero) {
      hero.stack = this.engine.config.startingStack;
      hero.sittingOut = false;
      hero.busted = false;
    }
    this._notify('REBUY', {});
  };

  LocalGameController.prototype.rebuyAllBusted = function () {
    for (let i = 0; i < this.engine.players.length; i++) {
      const p = this.engine.players[i];
      if (p.stack <= 0) {
        p.stack = this.engine.config.startingStack;
        p.sittingOut = false;
        p.busted = false;
      }
    }
    this._notify('REBUY', {});
  };

  LocalGameController.prototype.submitHumanAction = function (actionType, targetAmount) {
    const legal = this.engine.getLegalActions(this.humanId);
    if (!legal) return false;

    if (this.engine.street === EngineModule.STREETS.PREFLOP) {
      if ((actionType === 'call' || actionType === 'bet' || actionType === 'raise' || actionType === 'allin') && !this.stats._currentHandVpip) {
        this.stats._currentHandVpip = true;
        this.stats.vpipHands += 1;
      }
      if ((actionType === 'bet' || actionType === 'raise' || actionType === 'allin') && !this.stats._currentHandPfr) {
        this.stats._currentHandPfr = true;
        this.stats.pfrHands += 1;
      }
    }

    this.engine.applyAction(this.humanId, actionType, targetAmount);
    return true;
  };

  LocalGameController.prototype._handleEngineEvent = function (evt) {
    if (evt.type === 'HAND_ENDED') {
      const result = evt.payload;
      if (result && result.totalPot > this.stats.biggestPot) {
        this.stats.biggestPot = result.totalPot;
      }
      const heroWon = result && result.winners && result.winners.some(function (w) {
        return w.playerId === this.humanId;
      }.bind(this));
      if (heroWon) {
        this.stats.handsWon += 1;
      }
    }

    this._notify(evt.type, evt.payload);

    if (evt.type === 'TURN_CHANGED') {
      const currentPlayer = this.engine.players[this.engine.turnIndex];
      if (currentPlayer && !currentPlayer.isHuman) {
        this._scheduleCpuTurn(currentPlayer);
      }
    } else if (evt.type === 'ALLIN_RUNOUT_STEP') {
      this._scheduleRunout();
    }
  };

  LocalGameController.prototype._scheduleCpuTurn = function (player) {
    this._clearTimer();
    const baseDelay = SPEED_DELAYS[this.options.cpuSpeed] || SPEED_DELAYS.normal;
    const jitter = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
    this.timerId = setTimeout(function () {
      const legal = this.engine.getLegalActions(player.id);
      if (!legal) return;
      const decision = CpuAI.chooseAction(this.engine.getPublicState(player.id), player, legal);
      this.engine.applyAction(player.id, decision.type, decision.amount);
    }.bind(this), jitter);
  };

  LocalGameController.prototype._scheduleRunout = function () {
    this._clearTimer();
    this.timerId = setTimeout(function () {
      this.engine.stepAllInRunout();
    }.bind(this), 950);
  };

  LocalGameController.prototype.updateSettings = function (partial) {
    Object.assign(this.options, partial || {});
    this.engine.updateConfig({
      smallBlind: Number(this.options.smallBlind),
      bigBlind: Number(this.options.bigBlind),
      startingStack: Number(this.options.startingStack),
    });
    if (partial && partial.cpuPersonalities) {
      for (let i = 0; i < this.engine.players.length; i++) {
        const p = this.engine.players[i];
        if (!p.isHuman && partial.cpuPersonalities[p.id]) {
          p.personality = partial.cpuPersonalities[p.id];
        }
      }
    }
    this._notify('SETTINGS_UPDATED', {});
  };

  LocalGameController.prototype.getSnapshot = function () {
    return {
      mode: 'local-cpu',
      publicState: this.engine.getPublicState(this.humanId),
      legalActions: this.engine.getLegalActions(this.humanId),
      history: this.engine.history.slice(-120),
      stats: Object.assign({}, this.stats),
      options: Object.assign({}, this.options),
    };
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.CPU_ROSTER = CPU_ROSTER;
  global.TexasHoldem.LocalGameController = LocalGameController;
})(typeof window !== 'undefined' ? window : globalThis);
