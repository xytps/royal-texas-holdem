(function (global) {
  'use strict';

  const EngineModule = global.TexasHoldem.Engine;

  function makePlayerId() {
    return 'u_' + Math.random().toString(36).slice(2, 9);
  }

  function defaultWsUrl() {
    if (typeof window === 'undefined') return '';
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return proto + '//' + window.location.host;
    }
    return 'ws://localhost:3000';
  }

  function PvpGameController(options) {
    this.options = Object.assign({
      humanName: 'あなた',
      wsUrl: '',
      startingStack: 2000,
      smallBlind: 10,
      bigBlind: 20,
      maxSeats: 6,
    }, options || {});

    this.viewerId = makePlayerId();
    this.mode = 'pvp';
    this.transport = null; // 'ws' | 'tab'
    this.ws = null;
    this.channel = null;
    this.isHost = false;
    this.roomId = null;
    this.status = 'idle'; // 'idle' | 'searching' | 'waiting' | 'playing' | 'error'
    this.statusText = '';
    this.listeners = [];
    this.history = [];
    this.stats = {
      handsPlayed: 0,
      handsWon: 0,
      vpipHands: 0,
      pfrHands: 0,
      biggestPot: 0,
      _currentHandVpip: false,
      _currentHandPfr: false,
    };

    // Host-side engine when running in BroadcastChannel tab mode
    this.hostEngine = null;
    this.lobbyPeers = []; // [{ id, name, avatar, stack }]
    this.latestSnapshot = null;
    this._searchTimer = null;
    this._runoutTimer = null;
  }

  PvpGameController.prototype.onUpdate = function (fn) {
    this.listeners.push(fn);
    return function () {
      this.listeners = this.listeners.filter(function (l) { return l !== fn; });
    }.bind(this);
  };

  PvpGameController.prototype._notify = function (eventType, payload) {
    const snap = this.getSnapshot();
    for (let i = 0; i < this.listeners.length; i++) {
      this.listeners[i]({ type: eventType, payload: payload, snapshot: snap });
    }
  };

  PvpGameController.prototype.findAndJoinMatch = function (opts) {
    this.leaveMatch(true);
    if (opts) Object.assign(this.options, opts);

    this.status = 'searching';
    this.statusText = '空いている対戦部屋を自動検索中...';
    this._notify('PVP_STATUS', { status: this.status, statusText: this.statusText });

    const wsTarget = (this.options.wsUrl || '').trim() || defaultWsUrl();
    if (wsTarget && typeof WebSocket !== 'undefined') {
      this._tryWebSocketMatch(wsTarget);
    } else {
      this._startTabAutoMatch();
    }
  };

  PvpGameController.prototype._tryWebSocketMatch = function (wsUrl) {
    let settled = false;
    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (e) {
      this._startTabAutoMatch();
      return;
    }

    const fallbackTimer = setTimeout(function () {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch (err) {}
        this._startTabAutoMatch();
      }
    }.bind(this), 900);

    ws.onopen = function () {
      settled = true;
      clearTimeout(fallbackTimer);
      this.ws = ws;
      this.transport = 'ws';
      this.statusText = 'サーバーに接続しました。部屋を検索中...';
      this._notify('PVP_STATUS', { status: this.status, statusText: this.statusText });
      ws.send(JSON.stringify({
        type: 'AUTO_MATCH',
        playerId: this.viewerId,
        name: this.options.humanName || 'あなた',
        startingStack: Number(this.options.startingStack) || 2000,
        smallBlind: Number(this.options.smallBlind) || 10,
        bigBlind: Number(this.options.bigBlind) || 20,
      }));
    }.bind(this);

    ws.onmessage = function (evt) {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch (e) {
        return;
      }
      this._handleWsMessage(msg);
    }.bind(this);

    ws.onerror = function () {
      if (!settled) {
        settled = true;
        clearTimeout(fallbackTimer);
        this._startTabAutoMatch();
      }
    }.bind(this);

    ws.onclose = function () {
      if (this.transport === 'ws' && this.status !== 'idle') {
        this.status = 'error';
        this.statusText = 'サーバーから切断されました';
        this._notify('PVP_STATUS', { status: this.status, statusText: this.statusText });
      }
    }.bind(this);
  };

  PvpGameController.prototype._handleWsMessage = function (msg) {
    if (msg.type === 'MATCH_JOINED') {
      this.roomId = msg.roomId;
      this.isHost = Boolean(msg.isHost);
      this.status = 'waiting';
      this.statusText = 'オンライン対戦部屋に自動参加しました（参加人数: ' + (msg.playerCount || 1) + '人）';
      this.latestSnapshot = msg.snapshot || null;
      this._notify('PVP_MATCH_JOINED', msg);
    } else if (msg.type === 'STATE_UPDATE') {
      this.latestSnapshot = msg.snapshot;
      if (msg.history) this.history = msg.history;
      if (msg.snapshot && msg.snapshot.publicState) {
        const st = msg.snapshot.publicState.street;
        this.status = (st === EngineModule.STREETS.IDLE) ? 'waiting' : 'playing';
        if (msg.eventType === 'HAND_STARTED') {
          this.stats.handsPlayed += 1;
          this.stats._currentHandVpip = false;
          this.stats._currentHandPfr = false;
        } else if (msg.eventType === 'HAND_ENDED' && msg.payload) {
          if (msg.payload.totalPot > this.stats.biggestPot) {
            this.stats.biggestPot = msg.payload.totalPot;
          }
          if (msg.payload.winners && msg.payload.winners.some(function (w) { return w.playerId === this.viewerId; }.bind(this))) {
            this.stats.handsWon += 1;
          }
        }
      }
      this._notify(msg.eventType || 'STATE_UPDATE', msg.payload || {});
    } else if (msg.type === 'ROOM_INFO') {
      this.statusText = msg.statusText || this.statusText;
      this._notify('PVP_STATUS', { status: this.status, statusText: this.statusText });
    }
  };

  // Same-browser tab auto-matchmaking fallback via BroadcastChannel
  PvpGameController.prototype._startTabAutoMatch = function () {
    if (typeof BroadcastChannel === 'undefined') {
      this.status = 'error';
      this.statusText = 'WebSocketサーバー未接続です。別端末と対戦するには server/server.js を起動してください。';
      this._notify('PVP_STATUS', { status: this.status, statusText: this.statusText });
      return;
    }

    this.transport = 'tab';
    this.channel = new BroadcastChannel('royal-holdem-auto-lobby');
    let joined = false;

    this.channel.onmessage = function (evt) {
      const msg = evt.data;
      if (!msg || msg.senderId === this.viewerId) return;

      if (msg.type === 'DISCOVER_ROOM' && this.isHost && this.lobbyPeers.length < this.options.maxSeats) {
        this.channel.postMessage({
          type: 'ROOM_OFFER',
          senderId: this.viewerId,
          targetId: msg.senderId,
          roomId: this.roomId,
          playerCount: this.lobbyPeers.length,
        });
      } else if (msg.type === 'ROOM_OFFER' && msg.targetId === this.viewerId && !joined && !this.isHost) {
        joined = true;
        clearTimeout(this._searchTimer);
        this.roomId = msg.roomId;
        this.status = 'waiting';
        this.statusText = '同一ブラウザ内の対戦部屋に自動参加しました！';
        this.channel.postMessage({
          type: 'JOIN_REQUEST',
          senderId: this.viewerId,
          roomId: this.roomId,
          player: {
            id: this.viewerId,
            name: this.options.humanName || 'あなた',
            avatar: '🧑',
            stack: Number(this.options.startingStack) || 2000,
          },
        });
      } else if (msg.type === 'JOIN_REQUEST' && this.isHost && msg.roomId === this.roomId) {
        this._hostAddPeer(msg.player);
      } else if (msg.type === 'LEAVE_ROOM' && this.isHost && msg.roomId === this.roomId) {
        this._hostRemovePeer(msg.senderId);
      } else if (msg.type === 'ACTION_REQ' && this.isHost && msg.roomId === this.roomId) {
        if (this.hostEngine) {
          try {
            this.hostEngine.applyAction(msg.senderId, msg.actionType, msg.targetAmount);
          } catch (e) {}
        }
      } else if (msg.type === 'START_HAND_REQ' && this.isHost && msg.roomId === this.roomId) {
        this.startHand();
      } else if (msg.type === 'REBUY_REQ' && this.isHost && msg.roomId === this.roomId) {
        this._hostRebuyPlayer(msg.senderId);
      } else if (msg.type === 'STATE_SYNC' && !this.isHost && msg.roomId === this.roomId) {
        const myData = msg.perPlayer[this.viewerId];
        if (myData) {
          this.latestSnapshot = myData;
          this.history = msg.history || [];
          const st = myData.publicState.street;
          this.status = (st === EngineModule.STREETS.IDLE) ? 'waiting' : 'playing';
          this.statusText = '対人戦中（参加: ' + myData.publicState.players.length + '人）';
          this._notify(msg.eventType || 'STATE_UPDATE', msg.payload || {});
        }
      }
    }.bind(this);

    this.channel.postMessage({
      type: 'DISCOVER_ROOM',
      senderId: this.viewerId,
    });

    this._searchTimer = setTimeout(function () {
      if (!joined) {
        this._becomeTabHost();
      }
    }.bind(this), 450);
  };

  PvpGameController.prototype._becomeTabHost = function () {
    this.isHost = true;
    this.roomId = 'auto_' + Math.random().toString(36).slice(2, 7);
    this.status = 'waiting';
    this.statusText = '空き部屋が見つからなかったため新規作成しました。別タブで「対人戦」を開くと自動で入室します（別端末同士は server/server.js を起動）';

    this.lobbyPeers = [{
      id: this.viewerId,
      name: this.options.humanName || 'あなた',
      avatar: '👑',
      stack: Number(this.options.startingStack) || 2000,
    }];

    this.hostEngine = new EngineModule.PokerEngine({
      smallBlind: Number(this.options.smallBlind) || 10,
      bigBlind: Number(this.options.bigBlind) || 20,
      startingStack: Number(this.options.startingStack) || 2000,
    });

    this.hostEngine.onEvent(function (evt) {
      if (evt.type === 'ALLIN_RUNOUT_STEP') {
        clearTimeout(this._runoutTimer);
        this._runoutTimer = setTimeout(function () {
          if (this.hostEngine) this.hostEngine.stepAllInRunout();
        }.bind(this), 950);
      }
      this._broadcastHostState(evt.type, evt.payload);
    }.bind(this));

    this._rebuildHostPlayers();
    this._broadcastHostState('PVP_MATCH_JOINED', {});
  };

  PvpGameController.prototype._rebuildHostPlayers = function () {
    if (!this.hostEngine) return;
    const mapped = this.lobbyPeers.map(function (p) {
      return {
        id: p.id,
        name: p.name,
        isHuman: true,
        avatar: p.avatar,
        personality: 'human',
        stack: p.stack,
      };
    });
    this.hostEngine.setupPlayers(mapped);
  };

  PvpGameController.prototype._hostAddPeer = function (player) {
    if (this.lobbyPeers.some(function (p) { return p.id === player.id; })) return;
    if (this.lobbyPeers.length >= this.options.maxSeats) return;
    this.lobbyPeers.push(player);
    this.statusText = player.name + ' が自動参加しました（現在 ' + this.lobbyPeers.length + '人）';

    if (this.hostEngine.street === EngineModule.STREETS.IDLE) {
      this._rebuildHostPlayers();
      this._broadcastHostState('PVP_PLAYER_JOINED', { player: player });
      if (this.lobbyPeers.length >= 2) {
        setTimeout(function () {
          if (this.hostEngine && this.hostEngine.street === EngineModule.STREETS.IDLE && this.lobbyPeers.length >= 2) {
            this.startHand();
          }
        }.bind(this), 600);
      }
    } else {
      this.hostEngine.players.push({
        id: player.id,
        name: player.name,
        seatIndex: this.hostEngine.players.length,
        isHuman: true,
        personality: 'human',
        avatar: player.avatar,
        stack: player.stack,
        holeCards: [],
        bet: 0,
        totalCommitted: 0,
        folded: true,
        allIn: false,
        sittingOut: true,
        hasActed: false,
        canRaise: false,
        lastAction: null,
        lastActionText: '次ハンドから参加',
        busted: false,
      });
      this._broadcastHostState('PVP_PLAYER_JOINED', { player: player });
    }
  };

  PvpGameController.prototype._hostRemovePeer = function (peerId) {
    this.lobbyPeers = this.lobbyPeers.filter(function (p) { return p.id !== peerId; });
    if (this.hostEngine) {
      const target = this.hostEngine.players.find(function (p) { return p.id === peerId; });
      if (target) {
        target.sittingOut = true;
        target.folded = true;
      }
      this._broadcastHostState('PVP_PLAYER_LEFT', { playerId: peerId });
    }
  };

  PvpGameController.prototype._hostRebuyPlayer = function (playerId) {
    if (!this.hostEngine) return;
    const target = this.hostEngine.players.find(function (p) { return p.id === playerId; });
    if (target) {
      target.stack = this.hostEngine.config.startingStack;
      target.sittingOut = false;
      target.busted = false;
    }
    this._broadcastHostState('REBUY', {});
  };

  PvpGameController.prototype._broadcastHostState = function (eventType, payload) {
    if (!this.hostEngine) return;
    const perPlayer = {};
    for (let i = 0; i < this.hostEngine.players.length; i++) {
      const p = this.hostEngine.players[i];
      perPlayer[p.id] = {
        mode: 'pvp',
        viewerId: p.id,
        publicState: this.hostEngine.getPublicState(p.id),
        legalActions: this.hostEngine.getLegalActions(p.id),
        history: this.hostEngine.history.slice(-120),
        stats: this.stats,
        options: this.options,
      };
    }

    if (perPlayer[this.viewerId]) {
      this.latestSnapshot = perPlayer[this.viewerId];
      this.history = this.hostEngine.history.slice(-120);
      if (eventType === 'HAND_STARTED') {
        this.stats.handsPlayed += 1;
        this.stats._currentHandVpip = false;
        this.stats._currentHandPfr = false;
      } else if (eventType === 'HAND_ENDED' && payload) {
        if (payload.totalPot > this.stats.biggestPot) this.stats.biggestPot = payload.totalPot;
        if (payload.winners && payload.winners.some(function (w) { return w.playerId === this.viewerId; }.bind(this))) {
          this.stats.handsWon += 1;
        }
      }
      this._notify(eventType, payload);
    }

    if (this.channel) {
      this.channel.postMessage({
        type: 'STATE_SYNC',
        senderId: this.viewerId,
        roomId: this.roomId,
        eventType: eventType,
        payload: payload,
        perPlayer: perPlayer,
        history: this.hostEngine.history.slice(-120),
      });
    }
  };

  PvpGameController.prototype.startHand = function () {
    if (this.transport === 'ws' && this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify({ type: 'START_HAND', playerId: this.viewerId }));
      return true;
    }
    if (this.transport === 'tab') {
      if (this.isHost && this.hostEngine) {
        return this.hostEngine.startHand();
      }
      if (this.channel) {
        this.channel.postMessage({
          type: 'START_HAND_REQ',
          senderId: this.viewerId,
          roomId: this.roomId,
        });
        return true;
      }
    }
    return false;
  };

  PvpGameController.prototype.submitHumanAction = function (actionType, targetAmount) {
    const snap = this.getSnapshot();
    if (snap && snap.publicState && snap.publicState.street === EngineModule.STREETS.PREFLOP) {
      if ((actionType === 'call' || actionType === 'bet' || actionType === 'raise' || actionType === 'allin') && !this.stats._currentHandVpip) {
        this.stats._currentHandVpip = true;
        this.stats.vpipHands += 1;
      }
      if ((actionType === 'bet' || actionType === 'raise' || actionType === 'allin') && !this.stats._currentHandPfr) {
        this.stats._currentHandPfr = true;
        this.stats.pfrHands += 1;
      }
    }

    if (this.transport === 'ws' && this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify({
        type: 'ACTION',
        playerId: this.viewerId,
        actionType: actionType,
        targetAmount: targetAmount,
      }));
      return true;
    }
    if (this.transport === 'tab') {
      if (this.isHost && this.hostEngine) {
        this.hostEngine.applyAction(this.viewerId, actionType, targetAmount);
        return true;
      }
      if (this.channel) {
        this.channel.postMessage({
          type: 'ACTION_REQ',
          senderId: this.viewerId,
          roomId: this.roomId,
          actionType: actionType,
          targetAmount: targetAmount,
        });
        return true;
      }
    }
    return false;
  };

  PvpGameController.prototype.rebuyHero = function () {
    if (this.transport === 'ws' && this.ws && this.ws.readyState === 1) {
      this.ws.send(JSON.stringify({ type: 'REBUY', playerId: this.viewerId }));
      return;
    }
    if (this.transport === 'tab') {
      if (this.isHost) {
        this._hostRebuyPlayer(this.viewerId);
      } else if (this.channel) {
        this.channel.postMessage({
          type: 'REBUY_REQ',
          senderId: this.viewerId,
          roomId: this.roomId,
        });
      }
    }
  };

  PvpGameController.prototype.leaveMatch = function (silent) {
    clearTimeout(this._searchTimer);
    clearTimeout(this._runoutTimer);
    if (this.ws) {
      try { this.ws.close(); } catch (e) {}
      this.ws = null;
    }
    if (this.channel) {
      try {
        this.channel.postMessage({
          type: 'LEAVE_ROOM',
          senderId: this.viewerId,
          roomId: this.roomId,
        });
        this.channel.close();
      } catch (e) {}
      this.channel = null;
    }
    this.hostEngine = null;
    this.isHost = false;
    this.roomId = null;
    this.latestSnapshot = null;
    this.status = 'idle';
    if (!silent) {
      this._notify('PVP_LEFT', {});
    }
  };

  PvpGameController.prototype.getSnapshot = function () {
    if (this.latestSnapshot) {
      return Object.assign({}, this.latestSnapshot, {
        mode: 'pvp',
        viewerId: this.viewerId,
        pvpStatus: this.status,
        pvpStatusText: this.statusText,
        pvpTransport: this.transport,
        stats: Object.assign({}, this.stats),
      });
    }
    return {
      mode: 'pvp',
      viewerId: this.viewerId,
      pvpStatus: this.status,
      pvpStatusText: this.statusText,
      pvpTransport: this.transport,
      publicState: {
        handNumber: 0,
        street: EngineModule.STREETS.IDLE,
        streetNameJa: 'マッチング中',
        config: {
          smallBlind: Number(this.options.smallBlind) || 10,
          bigBlind: Number(this.options.bigBlind) || 20,
          startingStack: Number(this.options.startingStack) || 2000,
        },
        dealerIndex: 0,
        sbIndex: -1,
        bbIndex: -1,
        turnIndex: -1,
        currentBet: 0,
        minRaise: 20,
        totalPot: 0,
        pots: [],
        board: [],
        lastHandResult: null,
        players: [{
          id: this.viewerId,
          name: this.options.humanName || 'あなた',
          seatIndex: 0,
          isHuman: true,
          avatar: '👑',
          stack: Number(this.options.startingStack) || 2000,
          bet: 0,
          folded: false,
          busted: false,
          holeCards: [],
        }],
      },
      legalActions: null,
      history: this.history,
      stats: Object.assign({}, this.stats),
      options: Object.assign({}, this.options),
    };
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.PvpGameController = PvpGameController;
})(typeof window !== 'undefined' ? window : globalThis);
