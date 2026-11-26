// Zero-dependency Web Audio ASMR synthesizer for felt-tip marker glide, ink bloom, and chimes
export class SoundEngine {
  constructor() {
    this.enabled = true;
    this.ctx = null;
    this.noiseNode = null;
    this.strokeGain = null;
    this.strokeFilter = null;
    this.isStroking = false;
  }

  _ensureCtx() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggle() {
    this.enabled = !this.enabled;
    if (!this.enabled) this.stopStroke();
    return this.enabled;
  }

  // Soft tactile cap-click / marimba tap when picking a marker or tool
  playPop(pitch = 1.0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(680 * pitch, now + 0.055);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.085);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  // Satisfying liquid ink-soak bloom pop when bucket-filling a region
  playBloom() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.14);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.19);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);

    // Subtle shimmer overtone
    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880, now + 0.04);
    osc2.frequency.exponentialRampToValueAtTime(1180, now + 0.18);
    gain2.gain.setValueAtTime(0.0001, now + 0.04);
    gain2.gain.linearRampToValueAtTime(0.035, now + 0.07);
    gain2.gain.exponentialRampToValueAtTime(0.0006, now + 0.22);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.04);
    osc2.stop(now + 0.23);
  }

  // Sparkling chord on saving finished artwork
  playSaveChime() {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const now = ctx.currentTime;
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0008, t);
      gain.gain.linearRampToValueAtTime(0.065, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0006, t + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  // Continuous soft ASMR alcohol-marker paper-glide friction sound
  startStroke() {
    const ctx = this._ensureCtx();
    if (!ctx || this.isStroking) return;
    this.isStroking = true;

    const bufferSize = ctx.sampleRate * 1.5;
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.06 * white) / 1.06;
      data[i] = last * 3.0;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1450;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.value = 0.0001;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    this.noiseNode = src;
    this.strokeFilter = filter;
    this.strokeGain = gain;
  }

  updateStroke(speedPxPerFrame, isGlitter = false) {
    if (!this.isStroking || !this.ctx || !this.strokeGain || !this.strokeFilter) return;
    const now = this.ctx.currentTime;
    const norm = Math.min(1, speedPxPerFrame / 28);
    const targetGain = norm > 0.03 ? 0.012 + norm * 0.042 : 0.0004;
    const targetFreq = (isGlitter ? 2400 : 1250) + norm * 950;
    this.strokeGain.gain.setTargetAtTime(targetGain, now, 0.025);
    this.strokeFilter.frequency.setTargetAtTime(targetFreq, now, 0.03);
  }

  stopStroke() {
    if (!this.isStroking) return;
    this.isStroking = false;
    if (this.ctx && this.strokeGain && this.noiseNode) {
      const now = this.ctx.currentTime;
      const node = this.noiseNode;
      try {
        this.strokeGain.gain.setTargetAtTime(0.0001, now, 0.02);
        setTimeout(() => {
          try { node.stop(); node.disconnect(); } catch (_) {}
        }, 120);
      } catch (_) {}
    }
    this.noiseNode = null;
    this.strokeFilter = null;
    this.strokeGain = null;
  }
}
