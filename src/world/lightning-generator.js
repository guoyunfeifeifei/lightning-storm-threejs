// Procedural cloud-to-ground lightning channel generator.
// Pure JavaScript (no Three.js): deterministic 3D midpoint displacement for the
// main channel, recursive downward branching, and exact attachment metadata.

export function createRng(seed) {
  let a = (seed >>> 0) || 1;
  return function rng() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gaussian(rng) {
  let u = 0;
  let v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, t) => a + (b - a) * t;

const V = {
  add: (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }),
  sub: (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z }),
  mul: (a, s) => ({ x: a.x * s, y: a.y * s, z: a.z * s }),
  len: (a) => Math.hypot(a.x, a.y, a.z),
  norm: (a) => {
    const l = Math.hypot(a.x, a.y, a.z);
    return l > 1e-9 ? { x: a.x / l, y: a.y / l, z: a.z / l } : { x: 0, y: -1, z: 0 };
  },
  dot: (a, b) => a.x * b.x + a.y * b.y + a.z * b.z,
  cross: (a, b) => ({
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  }),
};

/**
 * 3D midpoint displacement with power-law persistence.
 * Starts with [a, b] and bisects "depth" times, adding a Gaussian
 * displacement perpendicular to each segment. "amp" is the standard
 * deviation of the first displacement as a fraction of segment length;
 * every subsequent level is scaled by "persistence" (= 2^-H, H is the
 * Hurst roughness exponent).
 */
export function midpointDisplace(a, b, opts = {}) {
  const {
    depth = 8,
    persistence = 0.56,
    amp = 0.18,
    rng,
    flattenY = 1.0,
    limit,
  } = opts;
  if (!rng) throw new Error('midpointDisplace requires rng');
  let pts = [a, b];
  const segLen = V.len(V.sub(b, a));
  let sigma = segLen * amp;
  for (let level = 0; level < depth; level++) {
    const next = new Array(pts.length * 2 - 1);
    for (let i = 0; i < pts.length - 1; i++) {
      const p = pts[i];
      const q = pts[i + 1];
      const mid = { x: (p.x + q.x) * 0.5, y: (p.y + q.y) * 0.5, z: (p.z + q.z) * 0.5 };
      const dir = V.norm(V.sub(q, p));
      // Orthonormal basis perpendicular to the segment.
      const ref = Math.abs(dir.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
      const u = V.norm(V.cross(dir, ref));
      const v = V.cross(dir, u);
      // A Gaussian radius and a random angle give an isotropic displacement
      // in the plane normal to the segment.
      const ang = rng() * Math.PI * 2;
      const rad = Math.abs(gaussian(rng)) * 0.85 + 0.15 * gaussian(rng);
      const off = {
        x: (u.x * Math.cos(ang) + v.x * Math.sin(ang)) * rad * sigma,
        y: (u.y * Math.cos(ang) + v.y * Math.sin(ang)) * rad * sigma * flattenY,
        z: (u.z * Math.cos(ang) + v.z * Math.sin(ang)) * rad * sigma,
      };
      mid.x += off.x;
      mid.y += off.y;
      mid.z += off.z;
      if (limit) {
        mid.x = clamp(mid.x, limit.minX, limit.maxX);
        mid.z = clamp(mid.z, limit.minZ, limit.maxZ);
        mid.y = clamp(mid.y, limit.minY, limit.maxY);
      }
      // Keep the main channel from looping far back above its parent
      // endpoint while still permitting small upward kinks.
      if (flattenY < 0.999 && mid.y > Math.max(p.y, q.y) + 1.2) {
        mid.y = Math.max(p.y, q.y) + 1.2;
      }
      next[i * 2] = p;
      next[i * 2 + 1] = mid;
    }
    next[next.length - 1] = pts[pts.length - 1];
    pts = next;
    sigma *= persistence;
  }
  return pts;
}

function pointAt(pts, u) {
  const n = pts.length - 1;
  const f = clamp(u, 0, 1) * n;
  const i = Math.min(n - 1, Math.floor(f));
  const t = f - i;
  const a = pts[i];
  const b = pts[i + 1];
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function tangentAt(pts, i) {
  const a = pts[Math.max(0, i - 1)];
  const b = pts[Math.min(pts.length - 1, i + 1)];
  return V.norm(V.sub(b, a));
}

function makeBranch(opts) {
  const {
    parentPts, attachU, startU, gate, direction, length, rng, level, gain,
    depth, persistence, amp, groundY, cloudTop, droop = 0.1,
  } = opts;
  const start = pointAt(parentPts, attachU);
  const dir = V.norm(direction);
  // Base curve bends downward more than a straight ray, like a real stepped
  // branch that loses its horizontal momentum.
  const end = {
    x: start.x + dir.x * length,
    y: start.y + dir.y * length - droop * length,
    z: start.z + dir.z * length,
  };
  end.y = Math.max(end.y, groundY + 2.5);
  const pts = midpointDisplace(start, end, {
    depth, persistence, amp, rng, flattenY: 1.0,
    limit: {
      minX: start.x - 120, maxX: start.x + 120,
      minZ: start.z - 120, maxZ: start.z + 120,
      minY: groundY + 1.2, maxY: cloudTop + 6,
    },
  });
  pts[0] = { ...start };
  return { pts, attachU, startU, gate, level, gain, direction: dir, length };
}

/**
 * Generate a complete cloud-to-ground discharge channel.
 * @param {object} o
 * @param {number} o.seed
 * @param {number} o.x ground attachment x
 * @param {number} o.z ground attachment z
 * @param {(x:number,z:number)=>number} [o.groundHeight]
 * @param {number} [o.cloudTop] cloud-top y where the channel starts
 * @param {number} [o.scale] magnitude multiplier
 */
export function generateLightning(o = {}) {
  const seed = (o.seed ?? 1) >>> 0;
  const rng = createRng(seed ^ 0x9e3779b9);
  const scale = clamp(o.scale ?? 1, 0.6, 1.4);
  const groundHeight = typeof o.groundHeight === 'function' ? o.groundHeight : () => 0;
  const cloudTop = o.cloudTop ?? 88;
  const cloudBase = o.cloudBase ?? 74;
  const gx = o.x ?? 0;
  const gz = o.z ?? -58;
  const groundY = typeof o.groundY === 'number' ? o.groundY : groundHeight(gx, gz);
  const topOffsetX = (o.topOffsetX ?? -3.5) - rng() * 4.5 * scale;
  const topOffsetZ = (o.topOffsetZ ?? -3.0) - rng() * 5.0 * scale;
  const top = {
    x: gx + topOffsetX * scale,
    y: cloudTop,
    z: gz + topOffsetZ * scale,
  };
  const ground = { x: gx, y: groundY, z: gz };

  // Depth 8 -> 257 nodes; persistence 0.56 -> Hurst roughness H ~= 0.84.
  const depth = o.depth ?? 8;
  const persistence = o.persistence ?? 0.56;
  const roughness = o.amp ?? 0.17;
  const mainPts = midpointDisplace(top, ground, {
    depth, persistence, amp: roughness, rng, flattenY: 0.55,
    limit: {
      minX: gx - 26, maxX: gx + 26,
      minZ: gz - 22, maxZ: gz + 22,
      minY: groundY, maxY: cloudTop + 8,
    },
  });
  mainPts[0] = { ...top };
  mainPts[mainPts.length - 1] = { ...ground };
  const N = mainPts.length;
  const mainHeight = Math.max(20, cloudTop - groundY);
  const main = mainPts.map((p, i) => {
    const u = i / (N - 1);
    return {
      x: p.x, y: p.y, z: p.z, u, gate: u,
      taper: (0.58 + 0.42 * Math.min(1, u / 0.2)) * (1 - 0.16 * Math.max(0, (u - 0.82) / 0.18)),
      gain: 1,
      branch: 0,
      seed: (seed % 997) / 997,
    };
  });

  const branches = [];
  const primaryCount = clamp(
    Math.round((o.branchCount ?? 10) * (0.85 + 0.35 * (scale - 0.6)) + (rng() * 2 - 1)),
    5, 15,
  );
  const used = new Set();
  let side = rng() < 0.5 ? -1 : 1;
  const attachUs = [];
  for (let b = 0; b < primaryCount; b++) {
    // Branches cluster slightly in the upper two thirds of the main channel.
    const f = (b + 0.2 + rng() * 0.65) / primaryCount;
    const u = clamp(0.06 + 0.72 * Math.pow(f, 1.12), 0.055, 0.8);
    let idx = Math.round(u * (N - 1));
    let guard = 0;
    while ((used.has(idx) || idx <= 2 || idx >= N - 6) && guard++ < 24) {
      idx += guard % 2 === 0 ? 2 : -2;
      idx = clamp(idx, 3, N - 8);
    }
    if (used.has(idx)) continue;
    used.add(idx);
    const attachU = idx / (N - 1);
    attachUs.push(attachU);
    if (rng() < 0.7) side *= -1;
    const start = mainPts[idx];
    // Down-and-out direction with moderate randomness, biased across frame.
    const lateral = side * (0.55 + rng() * 0.75);
    const across = (rng() - 0.5) * 0.55;
    const down = 0.55 + rng() * 0.5;
    const dir = V.norm({ x: lateral, y: -down, z: across });
    const avail = Math.max(6, start.y - groundY);
    const lenFrac = clamp(0.48 - 0.44 * attachU, 0.07, 0.44) * (0.82 + rng() * 0.4);
    const length = Math.max(4.5, avail * lenFrac);
    const gain = (0.6 + rng() * 0.26) * (1.04 - attachU * 0.22);
    const bSeed = rng();
    const br = makeBranch({
      parentPts: mainPts, attachU, startU: attachU, gate: attachU,
      direction: dir, length, rng, level: 0, gain,
      depth: 6, persistence: 0.54, amp: 0.2, groundY, cloudTop, droop: 0.16,
    });
    br.branch = 1;
    br.seed = bSeed;
    br.parentIdx = idx;
    branches.push(br);

    // Secondary forks peel off around the middle of the primary branch.
    const forks = rng() < 0.72 ? (rng() < 0.3 ? 2 : 1) : 0;
    for (let k = 0; k < forks; k++) {
      const s0 = 0.3 + rng() * 0.36;
      const pIdx = Math.round(s0 * (br.pts.length - 1));
      const p = br.pts[pIdx];
      if (p.y < groundY + 6) continue;
      const bt = tangentAt(br.pts, pIdx);
      const forkSide = rng() < 0.5 ? -1 : 1;
      const fdir = V.norm({
        x: bt.x * 0.55 + forkSide * (0.35 + rng() * 0.55),
        y: Math.min(-0.32, bt.y * 0.65 - 0.15 - rng() * 0.3),
        z: bt.z * 0.55 + (rng() - 0.5) * 0.65,
      });
      const flen = Math.max(2.8, length * (0.28 + rng() * 0.24));
      const uParent = attachU + (1 - attachU) * s0;
      const fbr = makeBranch({
        parentPts: br.pts, attachU: s0, startU: uParent, gate: attachU,
        direction: fdir, length: flen, rng, level: 1,
        gain: gain * (0.58 + rng() * 0.14),
        depth: 5, persistence: 0.53, amp: 0.21, groundY, cloudTop, droop: 0.14,
      });
      fbr.branch = 1;
      fbr.seed = rng();
      fbr.parentBranch = branches.length - 1;
      fbr.timeStart = uParent;
      branches.push(fbr);
    }
  }

  // Assign temporal (leader arrival) U coordinates: 0 at cloud, 1 at ground.
  for (let bi = 0; bi < branches.length; bi++) {
    const br = branches[bi];
    const n = br.pts.length;
    const tStart = br.level === 0 ? br.attachU : br.timeStart;
    br.points = br.pts.map((p, i) => {
      const local = i / (n - 1);
      const u = tStart + (1 - tStart) * local * (tStart < 0.98 ? 0.97 : 1);
      const taper = br.level === 0
        ? Math.max(0.08, 0.8 * Math.pow(1 - local, 0.42) * (0.86 + 0.26 * (1 - local)))
        : Math.max(0.06, 0.62 * Math.pow(1 - local, 0.5));
      return {
        x: p.x, y: p.y, z: p.z, u: Math.min(0.995, u), gate: br.gate,
        taper, gain: br.gain, branch: 1, seed: br.seed, level: br.level,
      };
    });
    br.nodeCount = n;
  }

  const branchUs = attachUs.sort((a, b) => a - b);
  const allPoints = main.concat(...branches.map((b) => b.points));
  const branchCount = branches.length;

  return {
    seed, scale, cloudTop, cloudBase, groundY, ground, top,
    main, branches, branchUs, mainDepth: depth, persistence,
    roughAmp: roughness, branchCount, primaryBranchCount: primaryCount,
    nodeCount: allPoints.length, mainNodeCount: N, height: mainHeight,
    lightAnchor: pointAt(main, o.lightAnchorU ?? 0.5),
    midpoint: pointAt(main, 0.55),
    groundPoint: ground,
  };
}