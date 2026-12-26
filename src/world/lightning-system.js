// Real-time lightning channel rendering: one procedural geometry per flash,
// replayed by every return stroke via pulse uniforms. The channel is a set of
// nested luminous tubes (hot core, tight glow, wide aura) built once from the
// fractal polyline. A point light, cloud fill, glow sprites and sky scattering
// complete the "instant sun" effect.

import * as THREE from 'three';
import { generateLightning, clamp } from './lightning-generator.js';
import { createStrokePlan, evaluatePulses, shakeExcitation } from './lightning-pulse.js';

const TUBE_SEGMENTS = 8;

const VERTEX = /* glsl */ `
uniform float uRadius;
uniform float uWiden;
attribute vec3 aRingNormal;
attribute float aTaper;
attribute float aU;
attribute float aGate;
attribute float aGain;
attribute float aBranch;
attribute float aSeed;
varying vec3 vNormalView;
varying float vU;
varying float vGate;
varying float vGain;
varying float vBranch;
varying float vSeed;
void main() {
  vec3 p = position + aRingNormal * (uRadius * aTaper * (1.0 + uWiden));
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
  vNormalView = normalize(mat3(viewMatrix) * aRingNormal);
  vU = aU;
  vGate = aGate;
  vGain = aGain;
  vBranch = aBranch;
  vSeed = aSeed;
}
`;

const COMMON_UNIFORMS = /* glsl */ `
uniform float uTime;
uniform float uLeaderProgress;
uniform float uLeaderEnergy;
uniform float uStrokeFront;
uniform float uStrokeAmp;
uniform float uBranchDim;
uniform float uTail;
uniform float uHDR;
uniform float uOpacity;
uniform vec3 uColorHot;
uniform vec3 uColorCool;
uniform vec3 uColorGlow;
varying vec3 vNormalView;
varying float vU;
varying float vGate;
varying float vGain;
varying float vBranch;
varying float vSeed;

// Brightness of the channel at this vertex (0 = dark, ~1 = stroke peak).
float channelEnergy(float includeLeader) {
  // Stepped leader: everything above the descending tip is faintly lit,
  // a compact luminous head marks the tip.
  float leadBody = 1.0 - smoothstep(uLeaderProgress - 0.028, uLeaderProgress + 0.006, vU);
  float leadHead = exp(-pow((vU - uLeaderProgress + 0.002) / 0.020, 2.0));
  float stepFlicker = 0.86 + 0.14 * sin(vU * 173.0 + vSeed * 31.0 + floor(uTime * 42.0) * 1.7);
  float lead = (leadBody * 0.21 + leadHead * 1.0) * uLeaderEnergy * includeLeader * stepFlicker;

  // Return stroke: wavefront travels UP the channel (front 1 -> 0).
  float strokeLit = smoothstep(uStrokeFront - 0.024, uStrokeFront + 0.012, vGate);
  float strokeBand = exp(-pow((vGate - uStrokeFront) / 0.034, 2.0));
  float stroke = strokeLit * (0.70 + 0.52 * strokeBand) * uStrokeAmp;

  // Afterglow: residual ionisation after the final stroke.
  float tailLit = smoothstep(uStrokeFront - 0.03, uStrokeFront + 0.03, vGate) * uTail * 0.1 * 0.9;

  float gain = vGain * mix(1.0, uBranchDim, vBranch);
  float vary = 0.88 + 0.12 * sin(vU * 131.0 + vSeed * 57.0);
  float topFade = smoothstep(0.0, 0.03, vGate);
  return max(max(lead, stroke), tailLit) * gain * vary * topFade;
}
`;

const FRAG_HEAD = /* glsl */ `
void main() {
  float facing = clamp(normalize(vNormalView).z, 0.0, 1.0);
  float e = channelEnergy(1.0);
`;

function makeFragment(kind) {
  if (kind === 'core') {
    return COMMON_UNIFORMS + FRAG_HEAD + /* glsl */ `
  if (e < 0.0003 || facing < 0.001) discard;
  // Front-facing centre of the tube is hottest; silhouette fades naturally.
  float prof = pow(facing, 3.2);
  float hot = clamp(e * 1.15, 0.0, 1.0);
  vec3 col = mix(uColorCool, uColorHot, pow(hot, 0.6) * (0.55 + 0.45 * prof));
  col = mix(col, vec3(0.54, 0.40, 1.0), (1.0 - facing) * 0.30);
  gl_FragColor = vec4(col * prof * e * uHDR * uOpacity, 1.0);
}
`;
  }
  if (kind === 'glow') {
    return COMMON_UNIFORMS + FRAG_HEAD + /* glsl */ `
  float prof = pow(facing, 2.4) * 0.86 + pow(facing, 1.15) * 0.14;
  vec3 col = mix(uColorGlow, uColorCool, clamp(e * 0.35, 0.0, 0.55));
  gl_FragColor = vec4(col * prof * e * uHDR * uOpacity, 1.0);
}
`;
  }
  return COMMON_UNIFORMS + FRAG_HEAD + /* glsl */ `
  float e2 = channelEnergy(0.0);
  float prof = pow(facing, 1.85);
  vec3 col = mix(uColorGlow, vec3(0.52, 0.36, 1.0), 0.35);
  gl_FragColor = vec4(col * prof * e2 * uHDR * uOpacity, 1.0);
}
`;
}

function vecNorm(v) {
  const l = Math.hypot(v[0], v[1], v[2]);
  return l > 1e-8 ? [v[0] / l, v[1] / l, v[2] / l] : [0, 0, 1];
}
function vecCross(a, b) {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}
function vecDot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }

function makeTangents(points) {
  const n = points.length;
  const tans = new Array(n);
  for (let i = 0; i < n; i++) {
    const a = points[Math.max(0, i - 1)];
    const b = points[Math.min(n - 1, i + 1)];
    const t = vecNorm([b.x - a.x, b.y - a.y, b.z - a.z]);
    tans[i] = [Number.isFinite(t[0]) ? t[0] : 0, Number.isFinite(t[1]) ? t[1] : -1, Number.isFinite(t[2]) ? t[2] : 0];
  }
  return tans;
}

/** Rotate a vector around a unit axis using Rodrigues' formula. */
function rotateAround(v, axis, angle) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = vecDot(v, axis);
  const cr = vecCross(axis, v);
  return [
    v[0] * c + cr[0] * s + axis[0] * d * (1 - c),
    v[1] * c + cr[1] * s + axis[1] * d * (1 - c),
    v[2] * c + cr[2] * s + axis[2] * d * (1 - c),
  ];
}

/**
 * Build the merged unit-radius tube geometry (8-sided rings with parallel
 * transport frames). Shader uniforms set the radius of each luminous layer.
 */
export function buildChannelGeometry(channel) {
  const channels = [channel.main, ...channel.branches.map((b) => b.points)];
  const R = TUBE_SEGMENTS;
  let totalPts = 0;
  let totalSegs = 0;
  for (const pts of channels) { totalPts += pts.length; totalSegs += pts.length - 1; }
  const vCount = totalPts * R;
  const pos = new Float32Array(vCount * 3);
  const nrm = new Float32Array(vCount * 3);
  const taper = new Float32Array(vCount);
  const aU = new Float32Array(vCount);
  const aGate = new Float32Array(vCount);
  const aGain = new Float32Array(vCount);
  const aBranch = new Float32Array(vCount);
  const aSeed = new Float32Array(vCount);
  const indices = new Uint32Array(totalSegs * R * 6);

  let vi = 0;
  let ii = 0;
  for (const pts of channels) {
    const tans = makeTangents(pts);
    let tPrev = tans[0];
    const ref = Math.abs(tPrev[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    let nrmPrev = vecNorm(vecCross(tPrev, ref));
    let base = vi;
    for (let j = 0; j < pts.length; j++) {
      const p = pts[j];
      const t = tans[j];
      if (j > 0) {
        const axis = vecCross(tPrev, t);
        const sinL = Math.hypot(axis[0], axis[1], axis[2]);
        if (sinL > 1e-6) {
          nrmPrev = rotateAround(nrmPrev, [axis[0] / sinL, axis[1] / sinL, axis[2] / sinL], Math.atan2(sinL, vecDot(tPrev, t)));
        }
        const d = vecDot(nrmPrev, t);
        nrmPrev = vecNorm([nrmPrev[0] - t[0] * d, nrmPrev[1] - t[1] * d, nrmPrev[2] - t[2] * d]);
        tPrev = t;
      }
      const bPrev = vecNorm(vecCross(t, nrmPrev));
      const ok = Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)
        && Number.isFinite(p.taper) && Number.isFinite(p.u) && Number.isFinite(p.gate) && Number.isFinite(p.gain);
      for (let k = 0; k < R; k++) {
        const a = (k / R) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        const rn = [
          nrmPrev[0] * ca + bPrev[0] * sa,
          nrmPrev[1] * ca + bPrev[1] * sa,
          nrmPrev[2] * ca + bPrev[2] * sa,
        ];
        pos[vi * 3] = ok ? p.x : 0;
        pos[vi * 3 + 1] = ok ? p.y : 0;
        pos[vi * 3 + 2] = ok ? p.z : 0;
        nrm[vi * 3] = rn[0];
        nrm[vi * 3 + 1] = rn[1];
        nrm[vi * 3 + 2] = rn[2];
        taper[vi] = ok ? p.taper : 0;
        aU[vi] = ok ? p.u : 0;
        aGate[vi] = ok ? p.gate : 0;
        aGain[vi] = ok ? p.gain : 0;
        aBranch[vi] = p.branch ? 1 : 0;
        aSeed[vi] = p.seed ?? 0;
        vi++;
      }
    }
    for (let j = 0; j < pts.length - 1; j++) {
      for (let k = 0; k < R; k++) {
        const a = base + j * R + k;
        const b = base + j * R + ((k + 1) % R);
        const c = base + (j + 1) * R + k;
        const d = base + (j + 1) * R + ((k + 1) % R);
        // Outward-facing winding for a ring ordered (normal, binormal, tangent).
        indices[ii++] = a; indices[ii++] = b; indices[ii++] = c;
        indices[ii++] = b; indices[ii++] = d; indices[ii++] = c;
      }
    }
    base = vi;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aRingNormal', new THREE.BufferAttribute(nrm, 3));
  g.setAttribute('aTaper', new THREE.BufferAttribute(taper, 1));
  g.setAttribute('aU', new THREE.BufferAttribute(aU, 1));
  g.setAttribute('aGate', new THREE.BufferAttribute(aGate, 1));
  g.setAttribute('aGain', new THREE.BufferAttribute(aGain, 1));
  g.setAttribute('aBranch', new THREE.BufferAttribute(aBranch, 1));
  g.setAttribute('aSeed', new THREE.BufferAttribute(aSeed, 1));
  g.setIndex(new THREE.BufferAttribute(indices, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40, -60), 220);
  return g;
}

function makeGlowTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0.0, 'rgba(255,255,255,1)');
  g.addColorStop(0.12, 'rgba(255,255,255,0.78)');
  g.addColorStop(0.3, 'rgba(255,255,255,0.38)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.025)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeMaterial(kind, radius, hdr, color) {
  const uniforms = {
    uTime: { value: 0 },
    uLeaderProgress: { value: 0 },
    uLeaderEnergy: { value: 0 },
    uStrokeFront: { value: 0 },
    uStrokeAmp: { value: 0 },
    uBranchDim: { value: 1 },
    uTail: { value: 0 },
    uHDR: { value: hdr },
    uOpacity: { value: 1 },
    uRadius: { value: radius },
    uWiden: { value: 0 },
    uColorHot: { value: new THREE.Color(1.0, 0.955, 0.9) },
    uColorCool: { value: new THREE.Color(0.40, 0.58, 1.0) },
    uColorGlow: { value: color },
  };
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX,
    fragmentShader: makeFragment(kind),
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    toneMapped: false,
  });
}

const GROUND_GLOW_FRAG = /* glsl */ `
uniform float uAmp;
uniform vec3 uColor;
varying vec2 vUv;
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r2 = dot(p, p);
  float r = sqrt(r2);
  if (r > 1.0) discard;
  float g = exp(-r2 * 5.2) * 0.78 + exp(-r2 * 1.4) * 0.22;
  g += exp(-r2 * 38.0) * 0.55;
  gl_FragColor = vec4(uColor * g * uAmp, 1.0);
}
`;
const GROUND_GLOW_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const REFLECT_FRAG = /* glsl */ `
precision highp float;
uniform float uAmp;
uniform float uTime;
uniform vec3 uColor;
varying vec2 vUv;
float hash21r(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoiser(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21r(i), hash21r(i + vec2(1.0, 0.0)), f.x),
             mix(hash21r(i + vec2(0.0, 1.0)), hash21r(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm2r(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 3; i++) { s += a * vnoiser(p); p = p * 2.07 + vec2(7.1, 3.3); a *= 0.5; }
  return s / 0.875;
}
void main() {
  float x = (vUv.x - 0.5) * 2.0;
  float y = vUv.y;
  // Broken, rippling reflection column stretched along the view direction.
  float n1 = fbm2r(vec2(x * 4.2 + 3.0, y * 19.0 - uTime * 0.55));
  float n2 = vnoiser(vec2(x * 15.0 - 2.0, y * 54.0 - uTime * 1.4));
  float wet = smoothstep(0.40, 0.67, n1 * 0.72 + n2 * 0.28 + 0.14);
  float widthProfile = exp(-x * x * 5.2) + 0.28 * exp(-x * x * 1.5);
  float depthFade = exp(-y * 1.55) * smoothstep(1.0, 0.82, y);
  float edgeFade = smoothstep(0.0, 0.035, y);
  float val = widthProfile * depthFade * (0.25 + 0.75 * wet) * edgeFade;
  vec3 col = mix(vec3(0.34, 0.48, 0.98), vec3(0.82, 0.90, 1.0), wet);
  gl_FragColor = vec4(col * val * uAmp * 0.58, 1.0);
}
`;
const REFLECT_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;
function buildReflectionGeometry(g, cameraPos, length, scale, groundHeight) {
  // Terrain-conforming strip: from 2 m behind the attachment point to `length`
  // metres toward the camera. v = 0 at the strike, v = 1 toward the viewer.
  let dx = cameraPos.x - g.x;
  let dz = cameraPos.z - g.z;
  const dist = Math.hypot(dx, dz) || 1;
  dx /= dist; dz /= dist;
  const px = -dz;
  const pz = dx;
  const N = 26;
  const pos = new Float32Array((N + 1) * 2 * 3);
  const uv = new Float32Array((N + 1) * 2 * 2);
  for (let i = 0; i <= N; i++) {
    const s = i / N;
    const along = -2.0 + s * (length + 2.0);
    const cx = g.x + dx * along;
    const cz = g.z + dz * along;
    const halfW = 6.6 * scale * (0.72 + 0.42 * s);
    for (let k = 0; k < 2; k++) {
      const side = k === 0 ? -1 : 1;
      const x = cx + px * halfW * side;
      const z = cz + pz * halfW * side;
      const y = groundHeight(x, z) + 0.32;
      const vi = i * 2 + k;
      pos[vi * 3] = x; pos[vi * 3 + 1] = y; pos[vi * 3 + 2] = z;
      uv[vi * 2] = k; uv[vi * 2 + 1] = s;
    }
  }
  const idx = [];
  for (let i = 0; i < N; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((g.x + cameraPos.x) * 0.5, g.y + 1, (g.z + cameraPos.z) * 0.5), 90);
  return geo;
}

export class LightningSystem {
  constructor(scene, opts = {}) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'lightning';
    this.group.frustumCulled = false;
    scene.add(this.group);

    this.coreMat = makeMaterial('core', 0.074, opts.coreHDR ?? 10.5, new THREE.Color(0.2, 0.34, 1.0));
    this.glowMat = makeMaterial('glow', 0.40, opts.glowHDR ?? 1.1, new THREE.Color(0.19, 0.36, 1.0));
    this.auraMat = makeMaterial('aura', 1.42, opts.auraHDR ?? 0.16, new THREE.Color(0.16, 0.26, 0.95));
    this.materials = [this.coreMat, this.glowMat, this.auraMat];

    this.coreMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.coreMat);
    this.glowMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.glowMat);
    this.auraMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.auraMat);
    for (const [m, order, name] of [[this.auraMesh, 18, 'aura'], [this.glowMesh, 19, 'glow'], [this.coreMesh, 20, 'core']]) {
      m.frustumCulled = false;
      m.renderOrder = order;
      m.name = 'lightning-' + name;
      m.matrixAutoUpdate = false;
      this.group.add(m);
    }

    // Instant main light: cool-white point light at the lower channel.
    this.strikeLight = new THREE.PointLight(0xc4d6ff, 0, 260, 2.0);
    this.strikeLight.name = 'lightning-strike-light';
    this.strikeLight.castShadow = true;
    this.strikeLight.shadow.mapSize.set(1024, 1024);
    this.strikeLight.shadow.camera.near = 4;
    this.strikeLight.shadow.camera.far = 240;
    this.strikeLight.shadow.bias = -0.0012;
    this.strikeLight.shadow.normalBias = 0.22;
    this.strikeLight.shadow.autoUpdate = false;
    this.strikeLight.shadow.needsUpdate = true;
    this.strikeLight.position.set(0, 36, -55);
    scene.add(this.strikeLight);
    this.lightPower = opts.lightPower ?? 52000;

    // Soft directional fill from the flashing cloud deck.
    this.fillLight = new THREE.DirectionalLight(0x8aa4ff, 0);
    this.fillLight.name = 'lightning-cloud-fill';
    this.fillLight.position.set(-28, 70, -55);
    this.fillLight.target.position.set(0, 4, 0);
    scene.add(this.fillLight);
    scene.add(this.fillLight.target);
    this.fillPower = opts.fillPower ?? 2.2;

    // Volumetric-looking glows (diffuse light in cloud, haze and ground).
    this.glowTex = makeGlowTexture();
    this.cloudGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: 0x91b0ff, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, depthTest: true, opacity: 0, toneMapped: false,
    }));
    this.cloudGlow.name = 'cloud-glow';
    this.cloudGlow.renderOrder = 9;
    scene.add(this.cloudGlow);
    this.midGlow = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTex, color: 0x6a8cff, blending: THREE.AdditiveBlending,
      transparent: true, depthWrite: false, depthTest: true, opacity: 0, toneMapped: false,
    }));
    this.midGlow.name = 'channel-haze';
    this.midGlow.renderOrder = 17;
    scene.add(this.midGlow);

    this.groundGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        uniforms: {
          uAmp: { value: 0 },
          uColor: { value: new THREE.Color(0.55, 0.7, 1.0) },
        },
        vertexShader: GROUND_GLOW_VERT,
        fragmentShader: GROUND_GLOW_FRAG,
        transparent: true, depthWrite: false, depthTest: true,
        blending: THREE.AdditiveBlending, toneMapped: false,
      }),
    );
    this.groundGlow.name = 'ground-flash';
    this.groundGlow.renderOrder = 16;
    this.groundGlow.rotation.x = -Math.PI / 2;
    this.groundGlow.visible = false;
    scene.add(this.groundGlow);

    this.cloudSpriteGain = 1;
    this.midGlowGain = 1;
    this.groundGlowGain = 1;
    this.reflectionGain = 1;
    this.reflectionLength = 72;

    this.reflection = new THREE.Mesh(
      new THREE.BufferGeometry(),
      new THREE.ShaderMaterial({
        uniforms: {
          uAmp: { value: 0 },
          uTime: { value: 0 },
          uColor: { value: new THREE.Color(0.55, 0.7, 1.0) },
        },
        vertexShader: REFLECT_VERT,
        fragmentShader: REFLECT_FRAG,
        transparent: true, depthWrite: false, depthTest: true,
        blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
      }),
    );
    this.reflection.name = 'wet-ground-reflection';
    this.reflection.renderOrder = 15;
    this.reflection.frustumCulled = false;
    this.reflection.visible = false;
    scene.add(this.reflection);

    this.event = null;
    this.plan = null;
    this.channel = null;
    this.currentPulse = { ...evaluatePulses(null, 0) };
    this.lastPulse = this.currentPulse;
    this.lastShake = 0;
    this.channelBuildCount = 0;
    this.strokeReplayCount = 0;
    this.lastDominantStroke = -1;
    this.activeGeometryId = null;
  }

  /** Install a new discharge. Geometry is built exactly once here. */
  setEvent(event, groundHeight) {
    this.event = event;
    this.groundHeight = groundHeight;
    this._reflKey = '';
    const channel = generateLightning({
      seed: event.seed, x: event.x, z: event.z, scale: event.scale ?? 1,
      branches: event.branches, groundHeight,
    });
    const plan = createStrokePlan(event.seed, event.start, { strokes: event.strokes });
    this.channel = channel;
    this.plan = plan;
    this.channelBuildCount++;

    const geom = buildChannelGeometry(channel);
    const old = this.coreMesh.geometry;
    this.coreMesh.geometry = geom;
    this.glowMesh.geometry = geom;
    this.auraMesh.geometry = geom;
    if (old && old !== geom) old.dispose();
    this.activeGeometryId = geom.id;

    const anchor = channel.lightAnchor;
    this.strikeLight.position.set(anchor.x, anchor.y, anchor.z);
    this.strikeLight.intensity = 0;
    this.strikeLight.shadow.needsUpdate = true;

    const top = channel.top;
    const baseY = channel.cloudBase ?? 74;
    this.cloudGlow.position.set(top.x - 1.5 * channel.scale, baseY + 1.0, top.z - 1.5);
    const s = channel.scale;
    this.cloudGlow.scale.set(94 * s, 66 * s, 1);
    this.midGlow.position.set(anchor.x, anchor.y + 9, anchor.z - 3.0);
    this.midGlow.scale.set(44 * s, 52 * s, 1);
    const g = channel.groundPoint;
    this.groundGlow.position.set(g.x, g.y + 0.22, g.z);
    this.groundGlow.scale.set(36 * s, 36 * s, 1);
    this.groundGlow.visible = true;
    this.reflection.visible = true;
    this.lastDominantStroke = -1;
    this.group.visible = true;
    this.cloudGlow.visible = true;
    this.midGlow.visible = true;
    return { channel, plan };
  }

  /** Remove the active discharge from the scene (used when rewinding time). */
  clear() {
    this.event = null;
    this.plan = null;
    this.channel = null;
    this.group.visible = false;
    this.cloudGlow.visible = false;
    this.midGlow.visible = false;
    this.groundGlow.visible = false;
    this.reflection.visible = false;
    this.reflection.material.uniforms.uAmp.value = 0;
    this.strikeLight.intensity = 0;
    this.fillLight.intensity = 0;
    this.cloudGlow.material.opacity = 0;
    this.midGlow.material.opacity = 0;
    this.groundGlow.material.uniforms.uAmp.value = 0;
    this.lastPulse = { ...evaluatePulses(null, 0) };
    this.currentPulse = this.lastPulse;
    this.lastShake = 0;
    this.lastFrame = null;
    this.lastDominantStroke = -1;
  }

  setEnabled(on) {
    this.group.visible = on;
    this.cloudGlow.visible = on;
    this.midGlow.visible = on;
    this.groundGlow.visible = on && !!this.event;
  }

  /** Lay the terrain-conforming reflection column from the strike toward the camera. */
  aimReflection(cameraPos) {
    if (!this.channel) return;
    const key = `${Math.round(cameraPos.x * 2)},${Math.round(cameraPos.z * 2)},${this.channel.seed},${this.channel.groundPoint.x.toFixed(2)}`;
    if (key === this._reflKey) return;
    this._reflKey = key;
    const g = this.channel.groundPoint;
    const dist = Math.hypot(cameraPos.x - g.x, cameraPos.z - g.z) || 1;
    const len = Math.min(this.reflectionLength, Math.max(22, dist - 8));
    const geo = buildReflectionGeometry(g, cameraPos, len, this.channel.scale || 1, this.groundHeight || (() => g.y));
    const old = this.reflection.geometry;
    this.reflection.geometry = geo;
    if (old) old.dispose();
    this.reflection.position.set(0, 0, 0);
    this.reflection.rotation.set(0, 0, 0);
    this.reflection.scale.set(1, 1, 1);
    // Store the strike-end and viewer-end coordinates for diagnostics.
    this.reflectionEnds = {
      start: [g.x, g.y + 0.32, g.z],
      end: [g.x + (cameraPos.x - g.x) * (len / dist), 0, g.z + (cameraPos.z - g.z) * (len / dist)],
    };
  }

  /** Advance the lightning system to absolute time t (seconds). */
  update(t, cloudGlow) {
    const plan = this.plan;
    const pulse = plan ? evaluatePulses(plan, t) : { ...evaluatePulses(null, 0) };
    const shake = plan ? shakeExcitation(plan, t) : 0;
    this.lastPulse = pulse;
    this.lastShake = shake;

    const leaderE = pulse.leaderEnergy * (pulse.active ? 1 : 0);
    const strokeAmp = pulse.active ? pulse.strokeAmp : 0;
    const tail = pulse.active ? pulse.tailRaw : 0;
    for (const mat of this.materials) {
      const u = mat.uniforms;
      u.uTime.value = t;
      u.uLeaderProgress.value = pulse.leaderProgress;
      u.uLeaderEnergy.value = leaderE;
      u.uStrokeFront.value = pulse.strokeFront;
      u.uStrokeAmp.value = strokeAmp;
      u.uBranchDim.value = pulse.branchDim;
      u.uTail.value = pulse.active ? pulse.tailRaw : 0;
    }
    this.glowMat.uniforms.uWiden.value = 0.08 + 0.20 * Math.min(1.5, strokeAmp) + 0.05 * tail;
    this.auraMat.uniforms.uWiden.value = 0.16 + 0.42 * Math.min(1.5, strokeAmp) + 0.22 * tail;
    this.auraMat.uniforms.uLeaderEnergy.value = 0; // aura only around the return stroke
    this.coreMat.uniforms.uOpacity.value = pulse.active ? 1 : 0;
    this.glowMat.uniforms.uOpacity.value = pulse.active ? 1 : 0;
    this.auraMat.uniforms.uOpacity.value = pulse.active ? 1 : 0;

    const direct = strokeAmp;
    // Point light: the channel as an instantaneous main light. Leader adds a
    // faint blue-violet pre-glow before the return stroke fires at the ground.
    const lightAmt = direct + leaderE * 0.035 + tail * 0.09;
    const evScale = this.channel ? 0.82 + 0.18 * this.channel.scale : 1;
    this.strikeLight.intensity = this.lightPower * evScale * lightAmt;
    const leadFrac = leaderE / (lightAmt + 1e-4);
    this.strikeLight.color.setRGB(0.74 - 0.12 * leadFrac, 0.83 - 0.02 * leadFrac, 1.0);
    this.fillLight.intensity = this.fillPower * (0.60 * cloudGlow + 0.32 * Math.min(1.8, direct + tail * 0.25));

    // Shadow maps only need refreshing while the flash is alive.
    if (this.strikeLight.shadow.autoUpdate === false) {
      this.strikeLight.shadow.needsUpdate = (lightAmt > 0.002 || cloudGlow > 0.01);
    }

    // Glow sprites are pulse-driven, not just steady averages.
    const cg = this.cloudGlow.material;
    const cloudAmt = clamp(0.42 * cloudGlow + 0.30 * direct + 0.10 * leaderE, 0, 1.8);
    cg.opacity = cloudAmt * 0.62 * this.cloudSpriteGain;
    cg.color.setRGB(0.40, 0.56, 1.0).multiplyScalar(0.95 + 0.5 * Math.min(1.4, direct));
    const mg = this.midGlow.material;
    mg.opacity = clamp(0.10 * leaderE + 0.36 * direct + 0.25 * tail, 0, 1.2) * this.midGlowGain;
    mg.color.setRGB(0.36, 0.5, 1.0).multiplyScalar(0.8 + 0.5 * Math.min(1.2, direct));
    this.groundGlow.material.uniforms.uAmp.value = clamp(direct * 1.1 + 0.035 * leaderE + tail * 0.35, 0, 2.0) * this.groundGlowGain;
    this.groundGlow.visible = !!this.event && (pulse.active || cloudGlow > 0.001) && this.group.visible;
    const refl = this.reflection;
    if (this.channel) {
      refl.material.uniforms.uTime.value = t;
      refl.material.uniforms.uAmp.value = clamp(direct * 1.05 + leaderE * 0.02 + tail * 0.28, 0, 2.0) * this.reflectionGain;
      refl.visible = !!this.event && (pulse.active || cloudGlow > 0.002) && this.group.visible;
    } else {
      refl.visible = false;
    }

    if (pulse.dominantStroke !== this.lastDominantStroke) {
      if (pulse.phase === 'return' && pulse.dominantStroke > this.lastDominantStroke) {
        this.strokeReplayCount++;
      }
      this.lastDominantStroke = pulse.dominantStroke;
    }

    this.currentPulse = pulse;
    this.lastFrame = {
      flash: pulse.active ? pulse.flash : 0, direct, leaderE, tail, cloudGlow,
      lightIntensity: this.strikeLight.intensity,
      fillIntensity: this.fillLight.intensity,
      cloudSpriteOpacity: cg.opacity,
      groundGlowAmp: this.groundGlow.material.uniforms.uAmp.value,
      coreStrokeAmp: this.coreMat.uniforms.uStrokeAmp.value,
      coreLeaderEnergy: this.coreMat.uniforms.uLeaderEnergy.value,
      coreStrokeFront: this.coreMat.uniforms.uStrokeFront.value,
    };
    return { pulse, shake };
  }
}