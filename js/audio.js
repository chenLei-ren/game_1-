/* ============================================================
 * WebAudio 合成音效与轻快背景节奏（零外部音频文件）
 * ============================================================ */
(function (global) {
  'use strict';

  class KitchenAudio {
    constructor() {
      this.ctx = null;
      this.enabled = true;
      this.master = null;
      this.bgmTimer = null;
      this.bgmStep = 0;
      this.lastChop = 0;
    }

    ensure() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) return null;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.32;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return this.ctx;
    }

    toggle() {
      this.enabled = !this.enabled;
      if (!this.enabled) this.stopBgm();
      else this.startBgm();
      return this.enabled;
    }

    tone(freq, dur, type, vol, delay, slideTo) {
      const ctx = this.ensure();
      if (!ctx) return;
      const now = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), now + dur);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, vol || 0.2), now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    }

    noise(dur, vol, filterFreq) {
      const ctx = this.ensure();
      if (!ctx) return;
      const n = Math.floor(ctx.sampleRate * dur);
      const buf = ctx.createBuffer(1, n, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = filterFreq || 1200;
      const gain = ctx.createGain();
      gain.gain.value = vol || 0.15;
      src.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      src.start();
    }

    play(name) {
      if (!this.enabled) return;
      switch (name) {
        case 'pick':     this.tone(520, 0.08, 'triangle', 0.18, 0, 720); break;
        case 'place':    this.tone(340, 0.09, 'triangle', 0.16, 0, 250); break;
        case 'add':      this.tone(620, 0.07, 'sine', 0.18, 0, 860); break;
        case 'plate':    this.tone(980, 0.07, 'sine', 0.14); this.tone(1320, 0.08, 'sine', 0.1, 0.05); break;
        case 'chop': {
          const now = performance.now();
          if (now - this.lastChop < 85) return;
          this.lastChop = now;
          this.noise(0.06, 0.18, 1800);
          this.tone(190, 0.04, 'square', 0.07);
          break;
        }
        case 'chopDone': this.tone(680, 0.08, 'triangle', 0.16); this.tone(900, 0.1, 'triangle', 0.14, 0.07); break;
        case 'cookDone': this.tone(740, 0.1, 'sine', 0.16); this.tone(988, 0.14, 'sine', 0.14, 0.09); break;
        case 'washDone': this.tone(880, 0.08, 'sine', 0.14); this.tone(1174, 0.12, 'sine', 0.12, 0.08); break;
        case 'serve':
          [523, 659, 784, 1046].forEach((f, i) => this.tone(f, 0.16, 'triangle', 0.20, i * 0.07));
          break;
        case 'deny':     this.tone(180, 0.16, 'sawtooth', 0.14, 0, 120); break;
        case 'order':    this.tone(880, 0.09, 'sine', 0.16); this.tone(1174, 0.14, 'sine', 0.12, 0.09); break;
        case 'orderFail':this.tone(330, 0.16, 'sawtooth', 0.13, 0, 190); this.tone(220, 0.2, 'sawtooth', 0.11, 0.12, 130); break;
        case 'burn':     this.noise(0.35, 0.22, 420); this.tone(160, 0.3, 'sawtooth', 0.12, 0, 90); break;
        case 'fire':     this.noise(0.5, 0.25, 650); this.tone(440, 0.15, 'square', 0.12); this.tone(440, 0.15, 'square', 0.12, 0.2); break;
        case 'extinguish': this.noise(0.3, 0.16, 2400); this.tone(600, 0.12, 'sine', 0.12, 0.1, 900); break;
        case 'trash':    this.noise(0.12, 0.14, 500); this.tone(200, 0.1, 'triangle', 0.08); break;
        case 'tick':     this.tone(1000, 0.05, 'sine', 0.12); break;
        case 'rush':     [392, 494, 587, 784].forEach((f, i) => this.tone(f, 0.18, 'square', 0.11, i * 0.09)); break;
        case 'end':
          [523, 659, 784, 1046, 1318].forEach((f, i) => this.tone(f, 0.28, 'triangle', 0.18, i * 0.12));
          break;
        case 'start':
          [440, 554, 659, 880].forEach((f, i) => this.tone(f, 0.14, 'triangle', 0.16, i * 0.08));
          break;
      }
    }

    startBgm() {
      if (!this.enabled || this.bgmTimer) return;
      this.ensure();
      // 轻快的厨房律动：低音 + 跳跃旋律
      const bass = [131, 131, 165, 165, 147, 147, 175, 196];
      const lead = [523, 0, 659, 784, 659, 0, 587, 523, 440, 0, 523, 659, 587, 0, 494, 0];
      const stepMs = 190;
      this.bgmTimer = setInterval(() => {
        if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
        const s = this.bgmStep++;
        const b = bass[Math.floor(s / 2) % bass.length];
        if (s % 2 === 0) this.tone(b, 0.17, 'triangle', 0.055);
        const l = lead[s % lead.length];
        if (l) this.tone(l, 0.12, 'sine', 0.042);
        if (s % 2 === 1) this.noise(0.025, 0.018, 5200);
      }, stepMs);
    }

    stopBgm() {
      if (this.bgmTimer) { clearInterval(this.bgmTimer); this.bgmTimer = null; }
    }
  }

  global.KitchenAudio = KitchenAudio;
})(window);
