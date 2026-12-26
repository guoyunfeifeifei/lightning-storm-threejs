// Node-only verification of the procedural lightning core.
import assert from 'node:assert/strict';
import {
  generateLightning, midpointDisplace, createRng, clamp,
} from '../src/world/lightning-generator.js';
import {
  createStrokePlan, evaluatePulses, flashHistory, strokeEnvelope,
  shakeExcitation,
} from '../src/world/lightning-pulse.js';
import {
  buildSchedule, pickTriggerEvent, STORM_SLOTS, extendSchedule,
} from '../src/world/lightning-schedule.js';

const results = [];
function test(name, fn) {
  const t0 = performance.now();
  fn();
  results.push({ name, ms: +(performance.now() - t0).toFixed(2) });
  console.log('PASS', name);
}

test('midpoint displacement: bisection, endpoints, persistence', () => {
  const a = { x: 0, y: 100, z: 0 };
  const b = { x: 2, y: 0, z: -3 };
  const rng = createRng(12345);
  const pts = midpointDisplace(a, b, { depth: 8, persistence: 0.56, amp: 0.17, rng, flattenY: 0.55 });
  assert.equal(pts.length, 257);
  assert.deepEqual(pts[0], a);
  assert.deepEqual(pts[256], b);
  for (let i = 1; i < pts.length; i++) {
    assert.ok(Number.isFinite(pts[i].x) && Number.isFinite(pts[i].y) && Number.isFinite(pts[i].z));
  }
  const maxDev = Math.max(...pts.map((p) => Math.abs(p.x - (a.x + (b.x - a.x) * (pts.indexOf(p) / 256)))));
  assert.ok(maxDev > 1.0, 'path must bend away from a straight line');
  // Bisection property: node at odd index 1 is the displaced midpoint of endpoints.
  assert.equal(pts.length, 2 ** 8 + 1);
  let total = 0;
  const n = 400;
  for (let k = 0; k < n; k++) {
    const r = createRng(1000 + k);
    const p = midpointDisplace({ x: 0, y: 0, z: 0 }, { x: 0, y: -80, z: 0 }, { rng: r, depth: 3, amp: 0.17, persistence: 0.56, flattenY: 1 });
    total += Math.abs(p[4].x); // level-2 midpoint displacement
  }
  const mean = total / n;
  assert.ok(mean > 0.15 && mean < 6, 'displacement scale is sane: ' + mean);
});

test('channel generator: main trunk, branches and attachment', () => {
  const channel = generateLightning({ seed: 20261225, x: -2, z: -58, groundHeight: () => 0.4 });
  assert.equal(channel.main.length, 257);
  assert.equal(channel.mainNodeCount, 257);
  assert.equal(channel.mainDepth, 8);
  assert.equal(channel.persistence, 0.56);
  assert.deepEqual(channel.main[0], { ...channel.top, u: 0, gate: 0, taper: channel.main[0].taper, gain: 1, branch: 0, seed: channel.main[0].seed });
  const last = channel.main[256];
  assert.equal(last.x, -2);
  assert.equal(last.z, -58);
  assert.equal(last.y, 0.4);
  assert.equal(last.u, 1);
  assert.ok(channel.branchCount >= 8 && channel.branchCount <= 32, 'branch count: ' + channel.branchCount);
  assert.ok(channel.branchCount > channel.primaryBranchCount, 'secondary forks should exist');
  const all = channel.main.concat(...channel.branches.map((b) => b.points));
  assert.equal(channel.nodeCount, all.length);
  for (const p of all) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
    assert.ok(p.y >= channel.groundY - 1e-6, 'no node below ground');
    assert.ok(p.u >= 0 && p.u <= 1);
    assert.ok(Number.isFinite(p.taper) && p.taper > 0);
  }
  // Every primary branch starts exactly on a main-channel node.
  const mainKeys = new Set(channel.main.map((p) => `${p.x.toFixed(6)},${p.y.toFixed(6)},${p.z.toFixed(6)}`));
  for (const br of channel.branches.filter((b) => b.level === 0)) {
    const p0 = br.points[0];
    assert.ok(mainKeys.has(`${p0.x.toFixed(6)},${p0.y.toFixed(6)},${p0.z.toFixed(6)}`), 'primary branch must attach to the trunk');
    assert.ok(p0.gain < 1, 'branches are dimmer than the trunk');
    // Branch leader arrival starts at its attachment point on the trunk timeline.
    assert.ok(Math.abs(p0.u - br.attachU) < 1e-9);
  }
  // Branch gains and tips taper away.
  for (const br of channel.branches) {
    assert.ok(br.points[br.points.length - 1].taper < br.points[0].taper);
    for (const p of br.points) assert.equal(p.gate, br.gate);
  }
  // Branches go down and outward: overall drop must exceed 0.
  const drops = channel.branches.filter((b) => b.level === 0).map((b) => b.points[0].y - b.points[b.points.length - 1].y);
  assert.ok(drops.every((d) => d > 1.0), 'primary branches descend');
  // Determinism.
  const again = generateLightning({ seed: 20261225, x: -2, z: -58, groundHeight: () => 0.4 });
  assert.deepEqual(again.main[128], channel.main[128]);
  assert.equal(again.branchCount, channel.branchCount);
});

test('channel variety across seeds and scales', () => {
  const counts = new Set();
  let minBranches = 99, maxBranches = 0, maxDeviation = 0;
  for (let s = 1; s <= 40; s++) {
    const c = generateLightning({ seed: s * 7919, x: (s % 7) - 3, z: -50 - (s % 5) * 4, scale: 0.85 + (s % 4) * 0.08, groundHeight: () => 0 });
    minBranches = Math.min(minBranches, c.branchCount);
    maxBranches = Math.max(maxBranches, c.branchCount);
    counts.add(c.seed);
    const mx = Math.max(...c.main.map((p) => Math.abs(p.x - c.ground.x)));
    maxDeviation = Math.max(maxDeviation, mx);
    assert.equal(c.main.length, 257);
    assert.ok(c.branchCount >= 5);
  }
  assert.equal(counts.size, 40, 'seeds produce distinct channels');
  assert.ok(minBranches >= 5 && maxBranches <= 34, `branch range ${minBranches}..${maxBranches}`);
  assert.ok(maxDeviation > 4, 'channels should wander laterally: ' + maxDeviation.toFixed(1));
});

test('stroke plan: several return strokes reuse one channel', () => {
  const plan = createStrokePlan(20261225, 3.2, { strokes: 4 });
  assert.equal(plan.strokeCount, 4);
  assert.equal(plan.strokes.length, 4);
  assert.equal(plan.strokes[0].energy, 1.0);
  assert.ok(plan.peaks[0] > plan.attachTime && plan.peaks[0] < plan.attachTime + 0.021, 'first peak follows attachment by its attack time');
  for (let i = 1; i < plan.peaks.length; i++) {
    assert.ok(plan.peaks[i] > plan.peaks[i - 1] + 0.09, 'strokes separated');
  }
  assert.ok(plan.endTime > plan.lastPeak + 1.0);
  // The plan only references a seed; no per-stroke geometry exists.
  assert.deepEqual(Object.keys(plan).sort(), [
    'afterglowTau', 'attachTime', 'endTime', 'firstPeak', 'lastPeak', 'leaderDuration',
    'peaks', 'seed', 'startTime', 'strokeCount', 'strokes',
  ]);
});

test('pulse timeline: leader, first stroke, subsequent strokes, afterglow', () => {
  const plan = createStrokePlan(20261225, 3.2, { strokes: 4 });
  assert.equal(evaluatePulses(plan, 3.0).phase, 'idle');
  const lead = evaluatePulses(plan, plan.startTime + plan.leaderDuration * 0.6);
  assert.equal(lead.phase, 'leader');
  assert.ok(lead.leaderProgress > 0.55 && lead.leaderProgress < 0.65);
  assert.equal(lead.strokeAmp, 0);
  assert.ok(lead.leaderAmp > 0.5);

  const first = evaluatePulses(plan, plan.firstPeak);
  assert.equal(first.phase, 'return');
  assert.ok(Math.abs(first.strokeAmp - 1.0) < 0.08, 'first peak normalized ~1, got ' + first.strokeAmp);
  assert.ok(first.dominantStroke === 0);
  assert.ok(Math.abs(first.strokeFront - (1 - (plan.firstPeak - plan.strokes[0].t0) / plan.strokes[0].wave)) < 1e-6);
  assert.equal(first.branchDim, 1);

  // Wave front moves upward: front=1 at stroke start, 0 after wave duration.
  const s0 = plan.strokes[0];
  const w0 = evaluatePulses(plan, s0.t0 + 0.0001);
  assert.ok(w0.strokeFront > 0.99);
  const w1 = evaluatePulses(plan, s0.t0 + s0.wave + 0.001);
  assert.equal(w1.strokeFront, 0);

  // Every planned stroke produces a distinct local maximum in flashHistory().
  const samples = [];
  for (let t = plan.startTime; t <= plan.endTime; t += 0.002) samples.push([t, flashHistory(plan, t)]);
  const localPeaks = [];
  for (let i = 1; i < samples.length - 1; i++) {
    if (samples[i][1] > samples[i - 1][1] && samples[i][1] >= samples[i + 1][1] && samples[i][1] > 0.25) {
      localPeaks.push(samples[i]);
    }
  }
  assert.ok(localPeaks.length >= 4, 'expected at least 4 bright pulses, got ' + localPeaks.length);
  for (const s of plan.strokes) {
    const near = localPeaks.some(([t]) => Math.abs(t - s.peakTime) < 0.03);
    assert.ok(near, 'stroke ' + s.index + ' peak visible at ' + s.peakTime.toFixed(3));
  }
  // Inter-stroke valleys are darker than the peaks (flicker, not a plateau).
  let valleyMin = Infinity;
  for (let i = 0; i < plan.strokes.length - 1; i++) {
    const a = plan.peaks[i], b = plan.peaks[i + 1];
    let m = Infinity;
    for (let t = a + 0.035; t < b - 0.005; t += 0.002) m = Math.min(m, flashHistory(plan, t));
    valleyMin = Math.min(valleyMin, m);
    const later = evaluatePulses(plan, plan.strokes[i + 1].peakTime);
    assert.ok(later.dominantStroke === i + 1);
    assert.equal(later.branchDim, 0.74, 'later strokes light branches more weakly');
    assert.ok(samples.find(([t]) => Math.abs(t - a) < 0.002)[1] > m * 1.7, 'clear valley between strokes');
  }
  const after = evaluatePulses(plan, plan.lastPeak + 0.12 + 0.6);
  assert.equal(after.phase, 'afterglow');
  assert.ok(after.tail > 0 && after.tail < 0.02);
  assert.equal(evaluatePulses(plan, plan.endTime + 0.01).phase, 'idle');
});

test('pulse statistics over 60 seeded events', () => {
  let strokesTotal = 0, maxFlash = 0, eventsWithM = 0;
  for (let k = 0; k < 60; k++) {
    const plan = createStrokePlan(1000 + k * 37, 2.0);
    assert.ok(plan.strokeCount >= 2 && plan.strokeCount <= 5);
    strokesTotal += plan.strokeCount;
    let peak = 0;
    for (let t = plan.startTime; t <= plan.endTime; t += 0.004) peak = Math.max(peak, flashHistory(plan, t));
    maxFlash = Math.max(maxFlash, peak);
    if (plan.strokes.slice(1).some((s) => s.mComponents.length)) eventsWithM++;
    // Shake kicks at the first stroke and decays.
    const sh0 = shakeExcitation(plan, plan.attachTime - 0.01);
    const sh1 = shakeExcitation(plan, plan.attachTime + 0.05);
    const sh2 = shakeExcitation(plan, plan.endTime + 0.1);
    assert.ok(sh0 === 0 && sh1 > 0.15 && sh2 < 0.02, 'shake kicks then decays');
  }
  assert.ok(strokesTotal / 60 > 2.5, 'mean stroke count ' + (strokesTotal / 60).toFixed(2));
  assert.ok(maxFlash > 1.0 && maxFlash < 3.5, 'flash range sane: ' + maxFlash.toFixed(2));
  assert.ok(eventsWithM > 10, 'some events include M-components');
});

test('deterministic storm schedule and manual triggers', () => {
  const sched = buildSchedule(20261225);
  assert.ok(sched.length > 70, 'schedule covers 600 s: ' + sched.length);
  assert.equal(sched[0].start, 3.2);
  assert.equal(sched[0].slot, 'hero');
  assert.equal(sched[0].x, -2);
  assert.equal(sched[0].z, -58);
  assert.equal(sched[0].strokes, 4);
  assert.ok(sched[0].branches >= 10);
  for (let i = 1; i < sched.length; i++) {
    const gap = sched[i].start - sched[i - 1].start;
    assert.ok(gap >= 5.19 && gap <= 10.6, 'gap ' + gap);
    // No event starts while the previous discharge tail is still alive.
    const prevPlan = createStrokePlan(sched[i - 1].seed, sched[i - 1].start, { strokes: sched[i - 1].strokes });
    assert.ok(prevPlan.endTime < sched[i].start, 'events do not overlap');
  }
  const again = buildSchedule(20261225);
  assert.deepEqual(again.map((e) => [e.start, e.x, e.seed]), sched.map((e) => [e.start, e.x, e.seed]));
  const other = buildSchedule(777);
  assert.equal(other[0].start, 3.2);
  assert.notEqual(other[1].seed, sched[1].seed);
  const manual = pickTriggerEvent(424242, 12.5, { strokes: 3 });
  assert.ok(manual.start === 12.5 && manual.strokes <= 5);
  assert.ok(STORM_SLOTS.some((s) => s.name === manual.slot));
  const ext = extendSchedule(20261225, sched.slice(-3), sched[sched.length - 1].start + 60);
  assert.ok(ext.length > 3);
});

console.log('\n' + JSON.stringify({ passed: results.length, tests: results }, null, 2));