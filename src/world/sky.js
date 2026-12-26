// Storm sky dome: procedural turbulent cloud deck projected onto a horizontal
// cloud base, with lightning scattering strongest near the channel top.

import * as THREE from 'three';

const SKY_VERT = /* glsl */ `
varying vec3 vWorldPos;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */ `
precision highp float;
uniform float uTime;
uniform float uFlash;
uniform float uPulse;
uniform float uCloudHeight;
uniform float uCoverage;
uniform float uGlowRadius;
uniform float uScatGain;
uniform float uHotGain;
uniform vec3 uLightPos;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uWarmGlow;
uniform vec3 uFlashColor;
uniform vec3 uCloudDark;
uniform vec3 uCloudMid;
varying vec3 vWorldPos;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float fbm3(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 3; i++) {
    s += a * vnoise(p);
    p = m * p * 2.03 + vec2(11.3, 5.7);
    a *= 0.5;
  }
  return s / 0.875;
}
float fbm4(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = m * p * 2.03 + vec2(11.3, 5.7);
    a *= 0.5;
  }
  return s / 0.9375;
}
float fbm5(vec2 p) {
  float s = 0.0;
  float a = 0.5;
  mat2 m = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 5; i++) {
    s += a * vnoise(p);
    p = m * p * 2.03 + vec2(11.3, 5.7);
    a *= 0.5;
  }
  return s / 0.96875;
}

void main() {
  vec3 dir = normalize(vWorldPos - cameraPosition);
  float dy = dir.y;
  float h = clamp(dy, 0.0, 1.0);

  // Night sky gradient: ink-blue zenith, slightly lifted blue-grey horizon.
  vec3 sky = mix(uHorizon, uZenith, pow(h, 0.48));
  sky += uWarmGlow * exp(-h * 26.0);

  float stroke = uFlash * 0.82 + uPulse * 0.38;
  // The whole sky is briefly lifted by a flash inside the cloud deck.
  sky += uFlashColor * (uFlash * 0.075 + uPulse * 0.030) * (0.35 + 0.65 * exp(-h * 2.6));

  vec3 col = sky;

  if (dy > 0.004) {
    float t = (uCloudHeight - cameraPosition.y) / max(dy, 0.004);
    t = min(t, 1280.0);
    vec2 p = cameraPosition.xz + dir.xz * t;
    vec2 uv = p * 0.0094;
    vec2 drift = vec2(uTime * 0.0055, uTime * 0.0014);

    // Large-scale domain warp folds the cloud base into rolling turbulence.
    vec2 w = vec2(
      fbm3(uv * 0.52 + vec2(1.7, 9.2) + drift * 0.30),
      fbm3(uv * 0.52 + vec2(8.3, 2.8) - drift * 0.22)
    );
    vec2 q = uv + (w - 0.5) * 1.55;

    float base = fbm5(q + drift);
    float billow = fbm4(q * 2.25 + vec2(w.y * 1.4 + 3.0, w.x * 1.0 + 7.0) - drift * 0.5);
    // Medium-scale puffs and ridged lumps give the cloud base its turbulent,
    // cauliflower-like texture.
    vec2 qd = q * 3.6 + vec2(w.y * 1.1 + 4.0, w.x * 0.9 + 1.0) - drift * 0.7;
    float cel = fbm4(qd);
    float cel2 = fbm3(q * 7.4 + vec2(2.0, 6.0) + drift * 1.1 + vec2(w.x, w.y) * 0.5);
    float rid = 1.0 - abs(fbm3(q * 4.9 + vec2(9.0, 2.0) + drift * 0.2) * 2.0 - 1.0);
    float field = base * 0.53 + billow * 0.23 + cel * 0.16 + rid * 0.08;

    // More gaps near the horizon, a solid ragged storm deck higher up.
    float horizonOpen = smoothstep(0.25, 0.012, dy) * 0.085;
    float thr = uCoverage + horizonOpen;
    float d = smoothstep(thr, thr + 0.105, field);
    float fringe = smoothstep(thr - 0.045, thr + 0.085, field);
    float thick = smoothstep(thr + 0.12, thr + 0.38, field);
    float puff = clamp((cel * 0.62 + cel2 * 0.38 - 0.34) * 2.05, 0.0, 1.15);
    float wisp = smoothstep(0.34, 0.68, cel2);

    // Lightning light at the strike point on the cloud plane.
    vec2 toLight = uLightPos.xz - p;
    float dist = length(toLight);
    vec2 ldir = toLight / max(dist, 0.001);
    float r2 = dist * dist;
    float prox = exp(-r2 / (uGlowRadius * uGlowRadius));
    float proxWide = exp(-r2 / (uGlowRadius * uGlowRadius * 5.0));
    float wide = 1.0 / (1.0 + r2 / (170.0 * 170.0));

    // Fake relief: is this part of the deck thicker or thinner toward the
    // strike? Bright rims and dark hollows emerge without a raymarcher.
    float toward = fbm3(q + ldir * 0.24 + drift + 2.0);
    float towardCel = fbm3(qd + ldir * 0.55 + drift + 2.0);
    float relief = clamp(0.42 + (base - toward) * 5.6 + (cel - towardCel) * 7.5, 0.0, 1.4);

    // Ambient cloud body: dark, with a little sky light caught on the fringes.
    vec3 cloudCol = uCloudDark * (0.40 + 0.78 * fringe + 0.28 * cel);
    cloudCol += uCloudMid * fringe * (0.10 + 0.46 * puff * (0.40 + 0.60 * relief) + 0.20 * rid);
    cloudCol += uHorizon * 0.18 * fringe * (1.0 - smoothstep(thr, thr + 0.28, field));

    // Scattered lightning light: hot near the channel, wide and blue further out.
    float nearLit = prox * (0.34 + 1.02 * relief) + proxWide * 0.16 + wide * 0.11;
    float lit = nearLit * (0.22 + 0.78 * fringe) * (0.30 + 0.70 * puff) * (1.0 - 0.28 * thick) * (0.62 + 0.38 * wisp);
    vec3 flashTint = mix(uFlashColor, vec3(0.78, 0.84, 1.0), clamp(prox * 0.86, 0.0, 1.0));
    cloudCol += flashTint * lit * stroke * uScatGain * 1.42;
    // Hot, whitish heart of the cloud directly around the channel.
    float heart = pow(prox, 2.0) * (0.25 + 0.75 * puff) * (0.35 + 0.65 * wisp) * (0.78 + 0.22 * rid);
    cloudCol += vec3(0.82, 0.87, 1.0) * heart * stroke * uHotGain * 1.05;

    float horizonFade = smoothstep(0.0, 0.055, dy);
    float alpha = d * horizonFade;
    col = mix(sky, cloudCol, alpha);

    // Broken lower cloud fringe / scud near the horizon line.
    float haze = exp(-dy * 24.0);
    col = mix(col, sky * 1.08 + uFlashColor * (uFlash * 0.10 + uPulse * 0.03), haze * 0.38);
  } else {
    col = mix(uHorizon, uHorizon * 0.55, smoothstep(0.0, -0.15, dy));
    col += uFlashColor * (uFlash * 0.06 + uPulse * 0.025);
  }

  gl_FragColor = vec4(max(col, 0.0), 1.0);
}
`;

export function createSky(scene) {
  const uniforms = {
    uTime: { value: 0 },
    uFlash: { value: 0 },
    uPulse: { value: 0 },
    uCloudHeight: { value: 74 },
    uCoverage: { value: 0.425 },
    uGlowRadius: { value: 42 },
    uScatGain: { value: 0.66 },
    uHotGain: { value: 0.55 },
    uLightPos: { value: new THREE.Vector3(0, 40, -58) },
    uZenith: { value: new THREE.Color('#03050a') },
    uHorizon: { value: new THREE.Color('#162033') },
    uWarmGlow: { value: new THREE.Color('#2f2119').multiplyScalar(0.35) },
    uFlashColor: { value: new THREE.Color('#9fb8ff') },
    uCloudDark: { value: new THREE.Color('#0c1220').multiplyScalar(0.72) },
    uCloudMid: { value: new THREE.Color('#1e2d49').multiplyScalar(0.8) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: true,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(720, 48, 28), material);
  mesh.name = 'storm-sky';
  mesh.frustumCulled = false;
  mesh.renderOrder = -10;
  mesh.matrixAutoUpdate = false;
  scene.add(mesh);

  return {
    mesh,
    uniforms,
    update({ time, cloudGlow, pulseFlash, lightPos, glowRadius, coverage }) {
      uniforms.uTime.value = time;
      uniforms.uFlash.value = cloudGlow;
      uniforms.uPulse.value = pulseFlash;
      if (lightPos) uniforms.uLightPos.value.copy(lightPos);
      if (glowRadius !== undefined) uniforms.uGlowRadius.value = glowRadius;
      if (coverage !== undefined) uniforms.uCoverage.value = coverage;
    },
  };
}