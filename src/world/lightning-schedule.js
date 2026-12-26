// Deterministic storm schedule: storm cells around the valley floor. The
// first slot is the composition-safe hero strike; following slots move the
// attachment point left, right, closer and further to keep the show varied.

import { createRng, clamp } from './lightning-generator.js';

export const STORM_SLOTS = [
  { name: 'hero', x: -2.0, z: -58, scale: 1.0, strokes: 4, branches: 11, interval: 0 },
  { name: 'far-right', x: 10.5, z: -72, scale: 0.9, strokes: 3, branches: 9, interval: 6.4 },
  { name: 'mid-left', x: -16, z: -46, scale: 0.95, strokes: 5, branches: 10, interval: 7.2 },
  { name: 'near-right', x: 17, z: -24, scale: 0.95, strokes: 3, branches: 8, interval: 8.6 },
  { name: 'valley', x: 2.5, z: -82, scale: 1.15, strokes: 5, branches: 14, interval: 6.8 },
  { name: 'center', x: -8, z: -62, scale: 0.9, strokes: 3, branches: 8, interval: 7.6 },
  { name: 'far-left', x: -24, z: -68, scale: 0.85, strokes: 4, branches: 9, interval: 6.2 },
  { name: 'near-left', x: -14, z: -32, scale: 0.9, strokes: 3, branches: 8, interval: 7.4 },
];

function eventFromSlot(slot, id, start, rng, opts = {}) {
  const jitterAmt = opts.jitter ?? 1;
  const isHero = slot.name === 'hero' && jitterAmt === 0;
  const x = slot.x + (isHero ? 0 : (rng() - 0.5) * 3.6 * jitterAmt);
  const z = slot.z + (isHero ? 0 : (rng() - 0.5) * 5.0 * jitterAmt);
  const scale = isHero ? slot.scale : slot.scale * (0.94 + rng() * 0.14);
  const strokesBase = opts.strokes ?? slot.strokes;
  const strokes = clamp(strokesBase + (isHero ? 0 : (rng() < 0.35 ? (rng() < 0.5 ? -1 : 1) : 0)), 2, 5);
  const branchesBase = opts.branches ?? slot.branches;
  const branches = clamp(Math.round(branchesBase * (isHero ? 1 : 0.92 + rng() * 0.2)), 5, 15);
  const baseSeed = (opts.baseSeed ?? 0) >>> 0;
  const mixed = (
    Math.imul(id + 17, 0x45d9f3b) ^
    Math.imul(Math.round(slot.x * 31 + 101), 0x27d4eb2d) ^
    Math.imul((baseSeed + 1) | 0, 0x85ebca6b) ^
    Math.imul(Math.round(start * 1000) + 7, 0x9e3779b1)
  ) >>> 0;
  const seed = (opts.seed ?? (mixed || 1)) >>> 0;
  return {
    id, slot: slot.name, start, x, z, scale, strokes, branches, seed,
    firstPeak: null,
  };
}

/**
 * Build a deterministic list of automatic discharges covering [0, horizon].
 * The hero strike is always at firstStart (-2, -58). Later events follow the
 * slot rotation and seeded jitter.
 */
export function buildSchedule(seed, opts = {}) {
  const { firstStart = 3.2, horizon = 600, jitterFirst = false } = opts;
  const rng = createRng((seed ^ 0xa53c9e1d) >>> 0);
  const events = [];
  let t = firstStart;
  let id = 0;
  while (t < horizon) {
    const slot = STORM_SLOTS[id % STORM_SLOTS.length];
    let ev;
    if (id === 0 && !jitterFirst) {
      ev = eventFromSlot(slot, id, t, rng, { jitter: 0, baseSeed: seed });
    } else {
      ev = eventFromSlot(slot, id, t, rng, { jitter: 1, baseSeed: seed });
    }
    events.push(ev);
    const base = slot.interval || 6.6;
    const interval = base + (id === 0 ? 0 : (rng() - 0.5) * 2.2);
    t += clamp(interval, 5.2, 10.5);
    id++;
  }
  return events;
}

/** Extend an existing schedule by one more segment after the last event. */
export function extendSchedule(seed, existing, horizon) {
  const last = existing[existing.length - 1];
  let t = last.start + 6.4;
  let id = existing.length;
  const rng = createRng((seed ^ Math.imul(id + 1, 0x9e3779b1)) >>> 0);
  while (t < horizon) {
    const slot = STORM_SLOTS[id % STORM_SLOTS.length];
    existing.push(eventFromSlot(slot, id, t, rng, { jitter: 1, baseSeed: seed }));
    const interval = (slot.interval || 6.6) + (rng() - 0.5) * 2.2;
    t += clamp(interval, 5.2, 10.5);
    id++;
  }
  return existing;
}

/** Pick a manual trigger event. Slot 3 (near-right) is rarer but dramatic. */
export function pickTriggerEvent(seed, startTime, opts = {}) {
  const rng = createRng(seed >>> 0);
  const weights = STORM_SLOTS.map((s, i) => (s.name === 'near-right' ? 0.7 : s.name === 'hero' ? 1.3 : 1.0));
  let total = weights.reduce((a, b) => a + b, 0);
  let pick = rng() * total;
  let chosen = 0;
  for (let i = 0; i < weights.length; i++) {
    pick -= weights[i];
    if (pick <= 0) { chosen = i; break; }
  }
  if (opts.forceSlot) chosen = opts.forceSlot;
  const slot = { ...STORM_SLOTS[chosen] };
  return eventFromSlot(slot, opts.id ?? 10000 + (seed % 1000), startTime, rng, {
    jitter: 0, baseSeed: seed, seed: opts.eventSeed,
    strokes: opts.strokes, branches: opts.branches,
  });
}

/** Index of the first event whose start lies in [t0, t1). */
export function eventsBetween(schedule, t0, t1) {
  return schedule.filter((e) => e.start >= t0 && e.start < t1);
}