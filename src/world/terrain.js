// Storm valley terrain, wet ground material and layered ridge silhouettes.

import * as THREE from 'three';
import { fbm2, valueNoise2, clamp, lerp, smoothstep } from './noise.js';

/** Shared height field (also used by lightning attachment and prop placement). */
export function terrainHeight(x, z) {
  const broad = fbm2(x * 0.017 + 3.2, z * 0.017 + 7.4, { octaves: 4, seed: 11 }) - 0.5;
  const medium = fbm2(x * 0.058 + 1.1, z * 0.058 - 2.3, { octaves: 3, seed: 37 }) - 0.5;
  const fine = valueNoise2(x * 0.31, z * 0.31, 63) - 0.5;
  // Keep the stage around the hero strike gently depressed so the channel
  // reads as dropping into a shallow valley floor.
  const stage = Math.exp(-((x + 2) * (x + 2) + (z + 58) * (z + 58)) / (38 * 38));
  let h = broad * 3.1 + medium * 0.72 + fine * 0.055 - stage * 0.42;
  // Gentle rise in the mid-distance on both flanks.
  h += smoothstep(28, 120, Math.abs(x)) * smoothstep(20, -110, z) * 1.6;
  return h;
}

function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createGroundTextures(anisotropy) {
  const S = 512;
  const albedo = document.createElement('canvas');
  const rough = document.createElement('canvas');
  const bump = document.createElement('canvas');
  albedo.width = rough.width = bump.width = S;
  albedo.height = rough.height = bump.height = S;
  const actx = albedo.getContext('2d');
  const rctx = rough.getContext('2d');
  const bctx = bump.getContext('2d');
  const aimg = actx.createImageData(S, S);
  const rimg = rctx.createImageData(S, S);
  const bimg = bctx.createImageData(S, S);
  const TILE = 46; // metres represented by one tile

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const u = px / S;
      const v = py / S;
      const wx = u;
      const wz = v;
      // Multi-scale ground variation: grass, mud, stones.
      const n1 = fbm2(wx * 4.2, wz * 4.2, { octaves: 4, seed: 301 });
      const n2 = fbm2(wx * 13.0, wz * 13.0, { octaves: 3, seed: 409 });
      const n3 = fbm2(wx * 41.0 + 5, wz * 41.0 + 9, { octaves: 2, seed: 71 });
      const grain = valueNoise2(px * 0.62, py * 0.62, 9);
      // Puddles: low-frequency pools, slightly stretched along the wind.
      const poolN = fbm2(wx * 2.6 + 4.2, wz * 2.0 + 1.8, { octaves: 4, seed: 811 });
      const poolN2 = fbm2(wx * 6.5, wz * 5.5, { octaves: 3, seed: 133 });
      const poolField = poolN * 0.8 + poolN2 * 0.2;
      const puddle = smoothstep(0.6, 0.645, poolField + (n2 - 0.5) * 0.05) *
        smoothstep(0.28, 0.5, poolN2);
      // small damp halo around puddles
      const damp = smoothstep(0.55, 0.64, poolField + (n2 - 0.5) * 0.05);

      // Albedo: cold, wet grass/mud. Values are intentionally low-key.
      let r = lerp(19, 32, n1) + (n2 - 0.5) * 14 + (n3 - 0.5) * 6;
      let g = lerp(23, 35, n1) + (n2 - 0.5) * 13 + (n3 - 0.5) * 5;
      let b = lerp(12, 19, n1) + (n2 - 0.5) * 6 + (n3 - 0.5) * 3;
      // muddy / olive patches
      const mud = smoothstep(0.55, 0.72, fbm2(wx * 3.1 + 8, wz * 3.1 + 2, { octaves: 3, seed: 55 }));
      r = lerp(r, 27 + (n2 - 0.5) * 9, mud * 0.55);
      g = lerp(g, 22 + (n2 - 0.5) * 8, mud * 0.55);
      b = lerp(b, 13 + (n2 - 0.5) * 5, mud * 0.55);
      // stones / dry grass flecks
      const fleck = smoothstep(0.72, 0.86, grain) * 0.35;
      r += fleck * 15 * n2;
      g += fleck * 16 * n2;
      b += fleck * 11 * n2;
      // darken puddles, slight blue reflection tint
      r = lerp(r, 8, puddle * 0.94);
      g = lerp(g, 11, puddle * 0.94);
      b = lerp(b, 16, puddle * 0.94);
      // damp darkening
      r *= 1 - damp * 0.16;
      g *= 1 - damp * 0.15;
      b *= 1 - damp * 0.13;

      const idx = (py * S + px) * 4;
      aimg.data[idx] = clamp(r, 0, 255);
      aimg.data[idx + 1] = clamp(g, 0, 255);
      aimg.data[idx + 2] = clamp(b, 0, 255);
      aimg.data[idx + 3] = 255;

      // Roughness: water-slick puddles vs matte grass.
      const roughVal = clamp(lerp(0.9 + (n2 - 0.5) * 0.16 + (grain - 0.5) * 0.12, 0.44, puddle), 0.36, 0.98);
      const rv = Math.round(roughVal * 255);
      rimg.data[idx] = rv;
      rimg.data[idx + 1] = rv;
      rimg.data[idx + 2] = rv;
      rimg.data[idx + 3] = 255;

      // Bump: clods, grass tufts, flat water.
      let bv = 128 + ((n2 - 0.5) * 76 + (n3 - 0.5) * 66 + (grain - 0.5) * 34);
      bv = lerp(bv, 128 - (n2 - 0.5) * 8, puddle);
      bimg.data[idx] = clamp(bv, 0, 255);
      bimg.data[idx + 1] = clamp(bv, 0, 255);
      bimg.data[idx + 2] = clamp(bv, 0, 255);
      bimg.data[idx + 3] = 255;
    }
  }
  actx.putImageData(aimg, 0, 0);
  rctx.putImageData(rimg, 0, 0);
  bctx.putImageData(bimg, 0, 0);

  const mk = (canvas, colorSpace) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = colorSpace;
    t.anisotropy = Math.min(8, anisotropy || 1);
    t.needsUpdate = true;
    return t;
  };
  return {
    map: mk(albedo, THREE.SRGBColorSpace),
    roughnessMap: mk(rough, THREE.NoColorSpace),
    bumpMap: mk(bump, THREE.NoColorSpace),
    tileSize: TILE,
  };
}

export function createTerrain(scene, renderer) {
  const X0 = -230, X1 = 230, Z0 = -380, Z1 = 190;
  const NX = 184, NZ = 176;
  const cols = NX + 1;
  const rows = NZ + 1;
  const positions = new Float32Array(cols * rows * 3);
  const uvs = new Float32Array(cols * rows * 2);
  const indices = new Uint32Array(NX * NZ * 6);
  let pi = 0, ui = 0;
  for (let iz = 0; iz < rows; iz++) {
    const z = lerp(Z0, Z1, iz / NZ);
    for (let ix = 0; ix < cols; ix++) {
      const x = lerp(X0, X1, ix / NX);
      positions[pi++] = x;
      positions[pi++] = terrainHeight(x, z);
      positions[pi++] = z;
      uvs[ui++] = x / 46;
      uvs[ui++] = z / 46;
    }
  }
  let ii = 0;
  for (let iz = 0; iz < NZ; iz++) {
    for (let ix = 0; ix < NX; ix++) {
      const a = iz * cols + ix;
      const b = a + 1;
      const c = a + cols;
      const d = c + 1;
      indices[ii++] = a; indices[ii++] = c; indices[ii++] = b;
      indices[ii++] = b; indices[ii++] = c; indices[ii++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();

  const tex = createGroundTextures(renderer.capabilities.getMaxAnisotropy());
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    roughnessMap: tex.roughnessMap,
    bumpMap: tex.bumpMap,
    bumpScale: 0.42,
    roughness: 1.0,
    metalness: 0.0,
    color: 0xffffff,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'storm-ground';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  scene.add(mesh);

  return { mesh, material: mat, textures: tex, heightAt: terrainHeight };
}

const RIDGE_VERT = /* glsl */ `
uniform float uBaseY;
uniform float uRangeY;
varying float vY;
varying float vDepth;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vY = (wp.y - uBaseY) / max(uRangeY, 1.0);
  vDepth = wp.z;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const RIDGE_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uHaze;
uniform vec3 uLit;
uniform float uFlash;
uniform float uPulse;
uniform float uHazeMix;
uniform float uBaseY;
uniform float uRangeY;
varying float vY;
void main() {
  float up = clamp(vY, 0.0, 1.6);
  // Silhouette base dissolves into horizon haze; ridgeline catches the flash.
  vec3 col = mix(uHaze, uColor, mix(uHazeMix, 1.0, clamp(up * 2.2, 0.0, 1.0)));
  float rim = smoothstep(0.25, 0.95, up);
  col += uLit * (uFlash * 0.28 + uPulse * 0.24) * (0.02 + 0.46 * rim);
  gl_FragColor = vec4(col, 1.0);
}
`;

function buildRidgeGeometry({ z, width, segments, baseY, peaks, seed, roughness, minCenter }) {
  const xs = [];
  const tops = [];
  for (let i = 0; i <= segments; i++) {
    const f = i / segments;
    const x = lerp(-width / 2, width / 2, f);
    let h = baseY;
    for (const pk of peaks) h += pk.amp * Math.exp(-Math.pow((x - pk.x) / pk.sigma, 2));
    const broad = fbm2(x * 0.009 + seed * 0.37, 3.1, { octaves: 4, seed }) - 0.5;
    const jag = fbm2(x * 0.036 + 9.2, 7.7, { octaves: 4, seed: seed + 17 }) - 0.5;
    const teeth = Math.abs(fbm2(x * 0.085, 2.3, { octaves: 2, seed: seed + 53 }) - 0.5);
    h += broad * roughness.broad + jag * roughness.jag + teeth * roughness.teeth;
    if (minCenter) {
      const c = 1 - smoothstep(18, 120, Math.abs(x));
      h = lerp(h, Math.min(h, minCenter + jag * roughness.jag * 0.6), c);
    }
    h = Math.max(h, 1.5 + jag * 2.0);
    xs.push(x);
    tops.push(h);
  }
  const positions = [];
  const indices = [];
  for (let i = 0; i <= segments; i++) {
    positions.push(xs[i], -4, z, xs[i], tops[i], z);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    indices.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setIndex(indices);
  return { geometry: g, minTop: Math.min(...tops), maxTop: Math.max(...tops) };
}

function createRidge(scene, opts) {
  const { geometry, minTop, maxTop } = buildRidgeGeometry(opts);
  const uniforms = {
    uColor: { value: new THREE.Color(opts.color) },
    uHaze: { value: new THREE.Color(opts.haze) },
    uLit: { value: new THREE.Color(opts.lit) },
    uFlash: { value: 0 },
    uPulse: { value: 0 },
    uHazeMix: { value: opts.hazeMix },
    uBaseY: { value: -4 },
    uRangeY: { value: Math.max(10, maxTop + 4) },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: RIDGE_VERT,
    fragmentShader: RIDGE_FRAG,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = 'ridge-' + opts.name;
  mesh.frustumCulled = false;
  mesh.renderOrder = -5 + (opts.order || 0);
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);
  return { mesh, uniforms, minTop, maxTop };
}

export function createRidges(scene) {
  // Near ridge: high shoulders left and right, a low saddle behind the strike.
  const near = createRidge(scene, {
    name: 'near', z: -272, width: 500, segments: 210, baseY: 8,
    peaks: [
      { x: -142, amp: 31, sigma: 62 },
      { x: -72, amp: 10, sigma: 34 },
      { x: 170, amp: 36, sigma: 78 },
      { x: 92, amp: 14, sigma: 38 },
    ],
    seed: 19, roughness: { broad: 8.5, jag: 6.5, teeth: 4.2 }, minCenter: 5.5,
    color: '#05080f', haze: '#0d1523', lit: '#7f98d8', hazeMix: 0.24, order: 1,
  });
  // Far ridge: softer, hazier, with a broad central massif.
  const far = createRidge(scene, {
    name: 'far', z: -356, width: 620, segments: 190, baseY: 11,
    peaks: [
      { x: -230, amp: 43, sigma: 100 },
      { x: 250, amp: 47, sigma: 110 },
      { x: 15, amp: 24, sigma: 105 },
      { x: -45, amp: 14, sigma: 45 },
    ],
    seed: 73, roughness: { broad: 9.5, jag: 5.0, teeth: 2.8 }, minCenter: 12,
    color: '#070c15', haze: '#0e1827', lit: '#7c92cc', hazeMix: 0.40, order: 0,
  });
  return {
    near, far,
    update(cloudGlow, pulseFlash) {
      for (const layer of [near, far]) {
        layer.uniforms.uFlash.value = cloudGlow;
        layer.uniforms.uPulse.value = pulseFlash;
      }
    },
  };
}