// Rain streaks and low drifting mist, both lit by the lightning flash.

import * as THREE from 'three';

const RAIN_VERT = /* glsl */ `
uniform float uTime;
uniform vec3 uCamPos;
uniform vec3 uLightPos;
uniform float uFlash;
uniform float uPulse;
attribute vec3 aSeed;
attribute float aTip;
varying vec3 vTint;

void main() {
  float H = 24.0;
  float R = 52.0;
  float sp = mix(16.0, 27.0, fract(aSeed.x * 5.37));
  float fall = mod(aSeed.y * H + uTime * sp, H);
  vec3 dropDir = normalize(vec3(0.16, -1.0, 0.055));
  vec3 base;
  base.x = uCamPos.x + (aSeed.x - 0.5) * R + fall * 0.16;
  base.z = uCamPos.z + (aSeed.z - 0.5) * R + fall * 0.055;
  base.y = uCamPos.y + 16.0 - fall;
  float len = mix(0.38, 0.88, fract(aSeed.z * 9.17));
  vec3 p = base - dropDir * (aTip * len);

  float d = distance(p, uLightPos);
  float nearFade = smoothstep(0.7, 2.6, distance(p, uCamPos));
  float lit = (uFlash * 0.80 + uPulse * 0.50) * (560.0 / (d * d + 520.0));
  // faint base visibility so the rain reads even between flashes
  vec3 col = vec3(0.24, 0.30, 0.42) * 0.05 + vec3(0.56, 0.68, 0.95) * lit * 1.30;
  vTint = col * nearFade;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`;

const RAIN_FRAG = /* glsl */ `
uniform float uOpacity;
varying vec3 vTint;
void main() {
  gl_FragColor = vec4(vTint * uOpacity, 1.0);
}
`;

const MIST_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MIST_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uFlash;
uniform float uPulse;
uniform float uAlpha;
uniform float uSpeed;
uniform float uScale;
uniform float uYPower;
uniform vec3 uColor;
uniform vec3 uLit;
uniform float uPlaneCenterX;
uniform float uPlaneWidth;
uniform vec3 uLightPos;
varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
             mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm3(vec2 p) {
  float s = 0.0, a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = m * p * 2.03 + vec2(7.1, 3.3); a *= 0.5; }
  return s / 0.875;
}

void main() {
  float x = vUv.x;
  vec2 q = vec2(x * uScale + uTime * 0.006 * uSpeed, vUv.y * 2.6 - uTime * 0.009 * uSpeed);
  float n = fbm3(q) * 0.72 + fbm3(q * vec2(2.7, 2.1) + vec2(4.0, 1.5) - uTime * 0.004) * 0.28;
  float body = smoothstep(0.38, 0.78, n);
  float vertical = exp(-vUv.y * uYPower) * smoothstep(0.0, 0.12, vUv.y);
  float edgeFade = smoothstep(0.0, 0.16, x) * smoothstep(1.0, 0.84, x);
  float density = body * vertical * edgeFade;

  float worldX = uPlaneCenterX + (x - 0.5) * uPlaneWidth;
  float prox = exp(-pow((worldX - uLightPos.x) / 46.0, 2.0));
  float flashAmt = uFlash * 0.9 + uPulse * 0.5;
  float lit = clamp(flashAmt * (0.20 + 0.95 * prox), 0.0, 1.7);
  vec3 col = mix(uColor, uLit, lit);
  float alpha = density * uAlpha;
  gl_FragColor = vec4(col, alpha);
}
`;

export function createWeather(scene, opts = {}) {
  // ---- Rain -------------------------------------------------------------
  const COUNT = opts.rainCount ?? 1500;
  const positions = new Float32Array(COUNT * 2 * 3);
  const seeds = new Float32Array(COUNT * 2 * 3);
  const tips = new Float32Array(COUNT * 2);
  let rngState = 0x51f15e1d;
  const rand = () => {
    rngState = (rngState + 0x6d2b79f5) | 0;
    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let vi = 0;
  for (let i = 0; i < COUNT; i++) {
    const sx = rand(), sy = rand(), sz = rand();
    for (let k = 0; k < 2; k++) {
      seeds[vi * 3 + 0] = sx;
      seeds[vi * 3 + 1] = sy;
      seeds[vi * 3 + 2] = sz;
      tips[vi] = k;
      vi++;
    }
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  rainGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 3));
  rainGeo.setAttribute('aTip', new THREE.BufferAttribute(tips, 1));
  const rainUniforms = {
    uTime: { value: 0 },
    uCamPos: { value: new THREE.Vector3(0, 5, 50) },
    uLightPos: { value: new THREE.Vector3(0, 40, -58) },
    uFlash: { value: 0 },
    uPulse: { value: 0 },
    uOpacity: { value: 0.50 },
  };
  const rainMat = new THREE.ShaderMaterial({
    uniforms: rainUniforms,
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const rain = new THREE.LineSegments(rainGeo, rainMat);
  rain.name = 'rain';
  rain.frustumCulled = false;
  rain.renderOrder = 12;
  scene.add(rain);

  // ---- Mist layers ------------------------------------------------------
  const mistDefs = [
    { z: -88, y: 7.8, w: 320, h: 19, color: '#0a1220', lit: '#92adff', alpha: 0.34, speed: 1.0, scale: 7.5, yPower: 2.6, order: 6 },
    { z: -128, y: 11.0, w: 420, h: 26, color: '#0c1524', lit: '#8ea8f2', alpha: 0.42, speed: 0.6, scale: 6.0, yPower: 2.9, order: 5 },
  ];
  const mists = [];
  for (const m of mistDefs) {
    const uniforms = {
      uTime: { value: 0 }, uFlash: { value: 0 }, uPulse: { value: 0 },
      uAlpha: { value: m.alpha }, uSpeed: { value: m.speed }, uScale: { value: m.scale },
      uYPower: { value: m.yPower },
      uColor: { value: new THREE.Color(m.color) },
      uLit: { value: new THREE.Color(m.lit) },
      uPlaneCenterX: { value: 0 }, uPlaneWidth: { value: m.w },
      uLightPos: { value: new THREE.Vector3(0, 40, -58) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: MIST_VERT,
      fragmentShader: MIST_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(m.w, m.h), mat);
    mesh.position.set(0, m.y, m.z);
    mesh.name = 'ground-mist';
    mesh.renderOrder = m.order;
    mesh.frustumCulled = false;
    scene.add(mesh);
    mists.push({ mesh, uniforms });
  }

  return {
    rain,
    mists,
    uniforms: rainUniforms,
    update({ time, camera, cloudGlow, pulseFlash, lightPos }) {
      rainUniforms.uTime.value = time;
      rainUniforms.uCamPos.value.copy(camera.position);
      rainUniforms.uFlash.value = cloudGlow;
      rainUniforms.uPulse.value = pulseFlash;
      if (lightPos) rainUniforms.uLightPos.value.set(lightPos.x, 32, lightPos.z);
      for (const m of mists) {
        m.uniforms.uTime.value = time;
        m.uniforms.uFlash.value = cloudGlow;
        m.uniforms.uPulse.value = pulseFlash;
        if (lightPos) m.uniforms.uLightPos.value.set(lightPos.x, 30, lightPos.z);
      }
    },
  };
}