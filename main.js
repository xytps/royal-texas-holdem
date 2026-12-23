(function (global) {
  'use strict';

  const TH = global.TexasHoldem;
  const sound = new TH.SoundManager();
  const localController = new TH.LocalGameController({
    playerCount: 5,
    startingStack: 2000,
    smallBlind: 10,
    bigBlind: 20,
    cpuSpeed: 'normal',
    humanName: 'あなた',
  });
  const pvpController = new TH.PvpGameController({
    humanName: 'あなた',
    startingStack: 2000,
    smallBlind: 10,
    bigBlind: 20,
    wsUrl: '',
  });

  let activeController = localController;
  const ui = new TH.PokerUI(localController, sound);

  localController.onUpdate(function (evt) {
    if (activeController === localController) {
      ui.render(evt.snapshot, evt.type, evt.payload);
    }
  });

  pvpController.onUpdate(function (evt) {
    if (activeController === pvpController) {
      ui.render(evt.snapshot, evt.type, evt.payload);
    }
  });

  // Initialize table on load
  localController.initTable();
  ui.renderCpuPersonalityControls(TH.CPU_ROSTER, localController.options.cpuPersonalities);

  const btnPvpMode = document.getElementById('btnPvpMode');
  function enterPvpMode() {
    localController._clearTimer();
    activeController = pvpController;
    ui.controller = pvpController;
    btnPvpMode.textContent = '🤖 CPU戦へ戻る';
    btnPvpMode.classList.remove('btn-secondary');
    btnPvpMode.classList.add('btn-primary');
    pvpController.findAndJoinMatch({
      humanName: localController.options.humanName,
      startingStack: localController.options.startingStack,
      smallBlind: localController.options.smallBlind,
      bigBlind: localController.options.bigBlind,
      wsUrl: document.getElementById('optWsUrl') ? document.getElementById('optWsUrl').value : '',
    });
  }

  function enterCpuMode() {
    pvpController.leaveMatch(true);
    activeController = localController;
    ui.controller = localController;
    btnPvpMode.textContent = '⚔️ 対人戦';
    btnPvpMode.classList.remove('btn-primary');
    btnPvpMode.classList.add('btn-secondary');
    localController.initTable();
  }

  btnPvpMode.addEventListener('click', function () {
    if (activeController === localController) {
      enterPvpMode();
    } else {
      enterCpuMode();
    }
  });

  document.getElementById('btnRetryMatch').addEventListener('click', function () {
    if (activeController === pvpController) {
      enterPvpMode();
    }
  });

  // Action buttons
  document.getElementById('btnStartHand').addEventListener('click', function () {
    activeController.startHand();
  });

  document.getElementById('btnRebuy').addEventListener('click', function () {
    const snap = activeController.getSnapshot();
    const viewerId = snap.viewerId || 'hero';
    const hero = snap.publicState.players.find(function (p) { return p.id === viewerId; });
    if (hero && hero.stack <= 0) {
      activeController.rebuyHero();
    } else if (activeController.rebuyAllBusted) {
      activeController.rebuyAllBusted();
    }
    if (activeController === localController) {
      activeController.startHand();
    }
  });

  document.getElementById('btnResetTable').addEventListener('click', function () {
    if (activeController === localController) {
      localController.initTable();
    }
  });

  document.getElementById('btnFold').addEventListener('click', function () {
    activeController.submitHumanAction('fold');
  });

  document.getElementById('btnCheckCall').addEventListener('click', function () {
    const legal = activeController.getSnapshot().legalActions;
    if (!legal) return;
    activeController.submitHumanAction(legal.canCheck ? 'check' : 'call');
  });

  document.getElementById('btnBetRaise').addEventListener('click', function () {
    const legal = activeController.getSnapshot().legalActions;
    if (!legal || !legal.canBetOrRaise) return;
    const val = typeof ui.selectedBetAmount === 'number' ? ui.selectedBetAmount : Number(betSlider.value);
    const actionType = val >= legal.maxRaiseTo ? 'allin' : (legal.isBet ? 'bet' : 'raise');
    activeController.submitHumanAction(actionType, val);
  });

  const betSlider = document.getElementById('betSlider');
  betSlider.addEventListener('input', function () {
    const legal = activeController.getSnapshot().legalActions;
    if (!legal) return;
    let val = Number(betSlider.value);
    const step = Math.max(1, Math.min(5, activeController.getSnapshot().publicState.config.smallBlind));
    if (val > legal.minRaiseTo && val < legal.maxRaiseTo - step) {
      val = Math.round((val - legal.minRaiseTo) / step) * step + legal.minRaiseTo;
      val = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, val));
    }
    ui._syncBetButtonText(val, legal);
  });

  // Bet Presets
  document.querySelectorAll('[data-preset]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      const legal = activeController.getSnapshot().legalActions;
      if (!legal || !legal.canBetOrRaise) return;
      const preset = btn.getAttribute('data-preset');
      let target = legal.minRaiseTo;
      if (preset === 'min') {
        target = legal.minRaiseTo;
      } else if (preset === 'half') {
        target = legal.currentBet + Math.round((legal.totalPot + legal.toCall) * 0.5);
      } else if (preset === 'pot') {
        target = legal.currentBet + legal.totalPot + legal.toCall;
      } else if (preset === 'allin') {
        target = legal.maxRaiseTo;
      }
      target = Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, target));
      betSlider.value = target;
      ui._syncBetButtonText(target, legal);
    });
  });

  // Header Controls
  const btnSound = document.getElementById('btnSound');
  btnSound.addEventListener('click', function () {
    sound.setEnabled(!sound.enabled);
    btnSound.textContent = sound.enabled ? '🔊 音ON' : '🔇 音OFF';
  });

  const historyDrawer = document.getElementById('historyDrawer');
  document.getElementById('btnHistory').addEventListener('click', function () {
    historyDrawer.classList.toggle('collapsed');
  });
  document.getElementById('btnCloseHistory').addEventListener('click', function () {
    historyDrawer.classList.add('collapsed');
  });

  // Modals
  const guideModal = document.getElementById('guideModal');
  const settingsModal = document.getElementById('settingsModal');

  document.getElementById('btnGuide').addEventListener('click', function () {
    ui.renderHandGuideList();
    guideModal.classList.remove('hidden');
  });

  document.getElementById('btnSettings').addEventListener('click', function () {
    const opts = localController.options;
    document.getElementById('optPlayerName').value = opts.humanName || 'あなた';
    document.getElementById('optPlayerCount').value = String(opts.playerCount || 5);
    document.getElementById('optStartingStack').value = String(opts.startingStack || 2000);
    document.getElementById('optBlinds').value = (opts.smallBlind || 10) + '-' + (opts.bigBlind || 20);
    document.getElementById('optCpuSpeed').value = opts.cpuSpeed || 'normal';
    document.getElementById('optDeckColor').value = document.body.classList.contains('four-color-deck') ? 'four' : 'two';
    document.getElementById('optWsUrl').value = pvpController.options.wsUrl || '';
    ui.renderCpuPersonalityControls(TH.CPU_ROSTER, opts.cpuPersonalities);
    settingsModal.classList.remove('hidden');
  });

  document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.getElementById(btn.getAttribute('data-close-modal')).classList.add('hidden');
    });
  });

  [guideModal, settingsModal].forEach(function (backdrop) {
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) backdrop.classList.add('hidden');
    });
  });

  function readCpuPersonalitiesFromModal() {
    const map = {};
    document.querySelectorAll('[data-cpu-id]').forEach(function (sel) {
      map[sel.getAttribute('data-cpu-id')] = sel.value;
    });
    return map;
  }

  function applyDeckColor() {
    const mode = document.getElementById('optDeckColor').value;
    document.body.classList.toggle('four-color-deck', mode === 'four');
  }

  document.getElementById('btnApplyLiveSettings').addEventListener('click', function () {
    applyDeckColor();
    pvpController.options.wsUrl = document.getElementById('optWsUrl').value.trim();
    localController.updateSettings({
      cpuSpeed: document.getElementById('optCpuSpeed').value,
      cpuPersonalities: readCpuPersonalitiesFromModal(),
    });
    settingsModal.classList.add('hidden');
  });

  document.getElementById('btnApplyRestart').addEventListener('click', function () {
    applyDeckColor();
    const blindParts = document.getElementById('optBlinds').value.split('-').map(Number);
    const nameVal = document.getElementById('optPlayerName').value.trim() || 'あなた';
    const stackVal = Number(document.getElementById('optStartingStack').value);
    pvpController.options.humanName = nameVal;
    pvpController.options.startingStack = stackVal;
    pvpController.options.smallBlind = blindParts[0];
    pvpController.options.bigBlind = blindParts[1];
    pvpController.options.wsUrl = document.getElementById('optWsUrl').value.trim();

    if (activeController === pvpController) {
      enterPvpMode();
    } else {
      localController.initTable({
        humanName: nameVal,
        playerCount: Number(document.getElementById('optPlayerCount').value),
        startingStack: stackVal,
        smallBlind: blindParts[0],
        bigBlind: blindParts[1],
        cpuSpeed: document.getElementById('optCpuSpeed').value,
        cpuPersonalities: readCpuPersonalitiesFromModal(),
      });
    }
    settingsModal.classList.add('hidden');
  });

  // Re-layout seats smoothly on screen resize / orientation change
  let resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (ui.currentSnapshot) {
        ui._renderSeats(ui.currentSnapshot.publicState, ui.currentSnapshot.viewerId || 'hero');
      }
    }, 100);
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', function (e) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) return;
    if (!guideModal.classList.contains('hidden') || !settingsModal.classList.contains('hidden')) {
      if (e.key === 'Escape') {
        guideModal.classList.add('hidden');
        settingsModal.classList.add('hidden');
      }
      return;
    }

    const snap = activeController.getSnapshot();
    const legal = snap.legalActions;
    const STREETS = TH.Engine.STREETS;

    if (e.code === 'Space' && (snap.publicState.street === STREETS.IDLE || snap.publicState.street === STREETS.HAND_OVER)) {
      e.preventDefault();
      const btnStart = document.getElementById('btnStartHand');
      if (!btnStart.classList.contains('hidden') && !btnStart.disabled) {
        activeController.startHand();
      }
      return;
    }

    if (!legal) return;
    const k = e.key.toLowerCase();
    if (k === 'f') {
      activeController.submitHumanAction('fold');
    } else if (k === 'c') {
      activeController.submitHumanAction(legal.canCheck ? 'check' : 'call');
    } else if (k === 'r' && legal.canBetOrRaise) {
      const val = typeof ui.selectedBetAmount === 'number' ? ui.selectedBetAmount : Number(betSlider.value);
      const actionType = val >= legal.maxRaiseTo ? 'allin' : (legal.isBet ? 'bet' : 'raise');
      activeController.submitHumanAction(actionType, val);
    }
  });
})(typeof window !== 'undefined' ? window : globalThis);
