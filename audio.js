(function (global) {
  'use strict';

  function SoundManager() {
    this.ctx = null;
    this.enabled = true;
    this.volume = 0.55;
  }

  SoundManager.prototype._ensureContext = function () {
    if (!this.enabled) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(function () {});
    }
    return this.ctx;
  };

  SoundManager.prototype.setEnabled = function (enabled) {
    this.enabled = Boolean(enabled);
  };

  SoundManager.prototype._noiseBurst = function (duration, filterFreq, gainVal) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const sampleCount = Math.floor(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (sampleCount * 0.35));
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.value = gainVal * this.volume;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  };

  SoundManager.prototype._tone = function (freq, duration, type, gainVal, delay) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainVal * this.volume, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  };

  SoundManager.prototype.playDeal = function () {
    this._noiseBurst(0.065, 1800, 0.22);
  };

  SoundManager.prototype.playFlip = function () {
    this._noiseBurst(0.075, 2400, 0.24);
    this._tone(520, 0.06, 'triangle', 0.08, 0.01);
  };

  SoundManager.prototype.playChip = function (heavy) {
    const count = heavy ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const delay = i * 0.032;
      this._tone(2400 + i * 320, 0.055, 'triangle', 0.14, delay);
      this._tone(3950 + i * 210, 0.04, 'sine', 0.08, delay);
    }
  };

  SoundManager.prototype.playCheck = function () {
    this._tone(160, 0.06, 'sine', 0.22, 0);
    this._tone(145, 0.06, 'sine', 0.18, 0.085);
  };

  SoundManager.prototype.playFold = function () {
    this._noiseBurst(0.09, 900, 0.18);
  };

  SoundManager.prototype.playTurnAlert = function () {
    this._tone(660, 0.08, 'sine', 0.09, 0);
    this._tone(880, 0.10, 'sine', 0.09, 0.07);
  };

  SoundManager.prototype.playWin = function () {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    for (let i = 0; i < notes.length; i++) {
      this._tone(notes[i], 0.26, 'triangle', 0.15, i * 0.075);
    }
  };

  global.TexasHoldem = global.TexasHoldem || {};
  global.TexasHoldem.SoundManager = SoundManager;
})(typeof window !== 'undefined' ? window : globalThis);
