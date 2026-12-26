// Return-stroke pulse scheduling for a single lightning discharge.
// Pure JavaScript: the channel geometry is generated once, while every return
// stroke replays along that same geometry with its own pulse envelope.

import { createRng, clamp, lerp } from './lightning-generator.js';

export const LEADER_DURATION = 0.4;

/**
 * Build the multi-stroke plan for one flash. Real negative cloud-to-ground
 * flashes usually contain 3-5 return strokes (sometimes more). The first
 * stroke is strongest; subsequent strokes reuse the same ionised channel.
 */
export function createStrokePlan(seed, startTime, opts = {}) {
  const rng = createRng((seed ^ 0x51ed270b) >>> 0);
  const leaderDuration = opts.leaderDuration ?? (0.32 + rng() * 0.1);
  const attachTime = startTime + leaderDuration;
  const strokeCount = opts.strokes ?? clamp(Math.round(2 + rng() * 3.4), 2, 5);
  const waveBase = 0.03;
  const strokes = [];
  let t0 = attachTime;

  for (let i = 0; i < strokeCount; i++) {
    const isFirst = i === 0;
    const attack = isFirst ? 0.014 + rng() * 0.005 : 0.011 + rng() * 0.005;
    const decay = isFirst ? 0.055 + rng() * 0.018 : 0.034 + rng() * 0.017;
    const energy = isFirst ? 1.0 : (0.6 + rng() * 0.35) * (1.06 - 0.05 * i);
    const wave = waveBase + rng() * 0.012;
    const mComponents = [];
    if (!isFirst && rng() < 0.55) {
      const mc = rng() < 0.3 ? 2 : 1;
      for (let k = 0; k < mc; k++) {
        mComponents.push({
          delay: (k + 0.6 + rng() * 0.5) * 0.07,
          attack: 0.026 + rng() * 0.02,
          decay: 0.045 + rng() * 0.032,
          amp: 0.14 + rng() * 0.13,
        });
      }
    }
    strokes.push({
      index: i, t0, attack, decay, energy, wave, mComponents,
      peakTime: t0 + attack,
    });
    // Interstroke gap: wait for most of the decay, then a short dark gap.
    if (i < strokeCount - 1) {
      const gap = 0.028 + rng() * 0.05;
      t0 += attack + decay * 2.35 + gap;
      // Ensure visible separation between consecutive peaks.
      t0 = Math.max(t0, strokes[i].t0 + 0.115);
    }
  }

  const last = strokes[strokes.length - 1];
  const lastPeak = last.t0 + last.attack;
  const endTime = lastPeak + 0.12 + 1.15;
  const peaks = strokes.map((s) => s.peakTime);
  return {
    seed, startTime, attachTime, leaderDuration, strokes,
    strokeCount, peaks, lastPeak, endTime,
    firstPeak: peaks[0],
    afterglowTau: 0.28,
  };
}

function baseEnvelope(s, t) {
  const x = t - s.t0;
  if (x <= 0) return 0;
  if (x < s.attack) return Math.pow(x / s.attack, 2.4);
  return Math.exp(-(x - s.attack) / s.decay);
}

/** Pulse amplitude (normalised, 1.0 = stroke peak) for stroke s at time t. */
export function strokeEnvelope(s, t, includeM = true) {
  let e = baseEnvelope(s, t);
  if (includeM) {
    for (let i = 0; i < s.mComponents.length; i++) {
      const m = s.mComponents[i];
      const mx = t - (s.t0 + s.attack + m.delay);
      if (mx > 0) e += m.amp * (1 - Math.exp(-mx / m.attack)) * Math.exp(-mx / m.decay);
    }
  }
  return e;
}

/** Total brightness history (used for the telemetry graph and tests). */
export function flashHistory(plan, t) {
  if (t < plan.startTime) return 0;
  const u = clamp((t - plan.startTime) / plan.leaderDuration, 0, 1);
  let v = t < plan.attachTime ? 0.035 * u * u : 0;
  for (let i = 0; i < plan.strokes.length; i++) {
    v += plan.strokes[i].energy * strokeEnvelope(plan.strokes[i], t);
  }
  if (t > plan.lastPeak) {
    v += 0.1 * Math.exp(-(t - plan.lastPeak) / plan.afterglowTau);
  }
  return v;
}

export const IDLE_PULSE = Object.freeze({
  active: false, phase: 'idle', leaderProgress: 0, leaderAmp: 0, leaderEnergy: 0,
  leaderEnded: false, strokeFront: 0, strokeAmp: 0, strokePulse: 0, branchDim: 1,
  dominantStroke: -1, tail: 0, flash: 0, strokesTotal: 0, preFlash: 0,
  elapsed: 0, timestamp: 0,
});

/**
 * Evaluate the full discharge state at time t.
 * - leaderProgress: 0 at cloud, 1 at ground (leader travels downward).
 * - strokeFront: 1 at ground, 0 at cloud (return stroke travels upward).
 * - strokeAmp: summed brightness envelope of all overlapping strokes.
 */
export function evaluatePulses(plan, t) {
  if (!plan || t < plan.startTime || t > plan.endTime) return { ...IDLE_PULSE };
  const elapsed = t - plan.startTime;
  const leaderProgress = clamp(elapsed / plan.leaderDuration, 0, 1);
  const leaderEnded = t >= plan.attachTime;
  const preFlash = leaderEnded ? 0.0 : 0.028 * Math.pow(leaderProgress, 2.4);
  // Leader steps flicker at a few tens of Hz while the tip descends.
  const stepPhase = Math.sin(leaderProgress * Math.PI * 2 * 7.5 + plan.seed * 0.017);
  const leaderEnergy = leaderEnded ? 0 : 0.78 + 0.22 * stepPhase * stepPhase;
  const leaderAmp = leaderEnded ? 0 : 1;

  let strokesTotal = 0;
  let dominant = -1;
  let dominantScore = -1;
  let strokePulseMax = 0;
  for (let i = 0; i < plan.strokes.length; i++) {
    const s = plan.strokes[i];
    const e = strokeEnvelope(s, t, true);
    const contrib = e * s.energy;
    strokesTotal += contrib;
    strokePulseMax = Math.max(strokePulseMax, baseEnvelope(s, t) * s.energy);
    if (contrib > dominantScore) {
      dominantScore = contrib;
      dominant = i;
    }
  }

  let strokeFront = 0;
  let branchDim = 1;
  let dominantStroke = -1;
  if (dominant >= 0) {
    const s = plan.strokes[dominant];
    strokeFront = clamp(1 - (t - s.t0) / s.wave, 0, 1);
    branchDim = dominant === 0 ? 1.0 : 0.74;
    dominantStroke = dominant;
  }
  // The channel stays hot for a short while after the last return stroke.
  const tailRaw = t > plan.lastPeak ? Math.exp(-(t - plan.lastPeak) / plan.afterglowTau) : 0;
  const tail = 0.1 * clamp(tailRaw, 0, 1);

  let phase;
  const last = plan.strokes[plan.strokes.length - 1];
  if (!leaderEnded) phase = 'leader';
  else if (t < last.t0 + last.attack + last.decay * 5.6) phase = 'return';
  else phase = 'afterglow';

  const flash = preFlash + strokesTotal + (tailRaw > 0 ? 0.22 * tailRaw : 0);
  return {
    active: true,
    phase,
    leaderProgress,
    leaderAmp,
    leaderEnergy: leaderAmp * leaderEnergy,
    leaderEnded,
    strokeFront,
    strokeAmp: strokesTotal,
    strokePulse: strokePulseMax,
    branchDim,
    dominantStroke,
    tail,
    tailRaw,
    flash,
    strokesTotal,
    preFlash,
    elapsed,
    timestamp: t,
  };
}

/** Camera-shake excitation: each return stroke kicks and rings down. */
export function shakeExcitation(plan, t) {
  if (!plan) return 0;
  let sum = 0;
  for (let i = 0; i < plan.strokes.length; i++) {
    const s = plan.strokes[i];
    const x = t - s.t0;
    if (x > 0) {
      sum += s.energy * (1 - Math.exp(-x / 0.011)) * Math.exp(-x / 0.17);
    }
  }
  return sum;
}

export { createRng, clamp, lerp };