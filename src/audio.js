// Procedural storm soundscape: looping filtered noise for rain + wind, and a
// delayed thunder crack/rumble synthesised per return stroke. Off by default;
// only starts after a user gesture unlocks the AudioContext.

export class StormAudio {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.master = null;
    this.noiseBuffer = null;
    this.rainNodes = [];
  }

  get supported() {
    return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
  }

  init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 22;
    comp.ratio.value = 6;
    comp.attack.value = 0.004;
    comp.release.value = 0.25;
    this.master.connect(comp).connect(ctx.destination);

    // 4 s of white noise reused for all sources.
    const len = ctx.sampleRate * 4;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 0x1234abcd;
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 4294967296) * 2 - 1;
    }
    this.noiseBuffer = buf;

    // Rain: band-passed noise with slight stereo movement.
    const rain = ctx.createBufferSource();
    rain.buffer = buf;
    rain.loop = true;
    const rainHP = ctx.createBiquadFilter();
    rainHP.type = 'highpass';
    rainHP.frequency.value = 700;
    const rainLP = ctx.createBiquadFilter();
    rainLP.type = 'lowpass';
    rainLP.frequency.value = 7200;
    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.032;
    rain.connect(rainHP).connect(rainLP).connect(rainGain).connect(this.master);
    rain.start();

    // Low wind pressure.
    const wind = ctx.createBufferSource();
    wind.buffer = buf;
    wind.loop = true;
    wind.playbackRate.value = 0.5;
    const windLP = ctx.createBiquadFilter();
    windLP.type = 'lowpass';
    windLP.frequency.value = 170;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.085;
    wind.connect(windLP).connect(windGain).connect(this.master);
    wind.start();

    this.rainGain = rainGain;
    this.windGain = windGain;
    this.rainNodes = [rain, wind];
  }

  async enable() {
    if (!this.supported) throw new Error('Web Audio is not supported in this browser.');
    if (!this.ctx) this.init();
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    this.enabled = true;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0.62, t, 0.25);
  }

  disable() {
    this.enabled = false;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(0.0, t, 0.12);
  }

  burst({ when, duration, type, freqStart, freqEnd, q = 0.7, peak, attack = 0.015, hold = 0.0, release = 0.25, pan = 0 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    // Start at a random offset so bursts never sound identical.
    const offset = Math.random() * 3.0;
    const filt = ctx.createBiquadFilter();
    filt.type = type;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(freqStart, when);
    filt.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), when + duration);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), when + attack);
    if (hold > 0) g.gain.setValueAtTime(Math.max(0.0002, peak), when + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, when + duration);
    let out = g;
    if (ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      g.connect(p);
      out = p;
    }
    src.connect(filt).connect(g);
    out.connect(this.master);
    src.start(when, offset, duration + 0.05);
    src.stop(when + duration + 0.08);
  }

  /**
   * Schedule thunder for one discharge.
   * @param {object} plan stroke plan
   * @param {object} o { distance, proximity, delay }
   */
  playThunder(plan, { distance = 110, proximity = 1, delay = null } = {}) {
    if (!this.enabled || !this.ctx) return;
    const now = this.ctx.currentTime + 0.02;
    const travel = delay ?? Math.min(0.72, Math.max(0.14, distance / 343));
    const vol = Math.min(1.15, Math.max(0.45, proximity)) * 0.9;
    const pan = Math.max(-0.55, Math.min(0.55, (plan.x ?? 0) / 60));
    const base = now + travel;
    // Initial tearing crack (short, bright).
    this.burst({ when: base, duration: 0.22 + 0.08 * plan.strokeCount, type: 'bandpass', freqStart: 2300, freqEnd: 520, q: 0.55, peak: 0.46 * vol, attack: 0.008, release: 0.2, pan });
    // Rolling low rumble that swells and breaks up.
    const swells = 3;
    for (let i = 0; i < swells; i++) {
      const t = base + 0.06 + i * (0.28 + Math.random() * 0.22);
      const peak = (i === 0 ? 0.62 : 0.34 + Math.random() * 0.16) * vol;
      this.burst({ when: t, duration: 1.5 + Math.random() * 1.2, type: 'lowpass', freqStart: 240 - i * 36, freqEnd: 42, q: 0.6, peak, attack: 0.07 + i * 0.07, release: 1.2, pan: pan * (0.5 + Math.random() * 0.5) });
    }
    // Each later return stroke adds a sharper aftershock clap aligned to its peak.
    for (let i = 1; i < plan.strokes.length; i++) {
      const s = plan.strokes[i];
      const t = base + (s.peakTime - plan.startTime);
      const p = (0.16 + s.energy * 0.18) * vol;
      this.burst({ when: t, duration: 0.32 + Math.random() * 0.2, type: 'bandpass', freqStart: 1400 + i * 240, freqEnd: 280, q: 0.5, peak: p, attack: 0.012, release: 0.28, pan: pan * 0.8 });
    }
    // Deep sub-bass weight tied to the first stroke.
    if (this.ctx.createOscillator) {
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(56, base);
      osc.frequency.exponentialRampToValueAtTime(32, base + 1.4);
      g.gain.setValueAtTime(0.0001, base);
      g.gain.exponentialRampToValueAtTime(0.26 * vol, base + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0001, base + 1.7);
      osc.connect(g).connect(this.master);
      osc.start(base);
      osc.stop(base + 1.8);
    }
  }
}