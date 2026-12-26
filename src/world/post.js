// HDR post pipeline: RenderPass -> NaN/overflow sanitize -> UnrealBloom ->
// custom final pass (radial chromatic aberration, ACES tone map, split tone,
// vignette, film grain). Scene exposure is driven by the eye-adaptation model.

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

const COMMON_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SANITIZE_FRAG = /* glsl */ `
uniform sampler2D tDiffuse;
varying vec2 vUv;
float clean(float x) {
  if (!(x == x)) return 0.0;          // NaN
  if (x < 0.0) return 0.0;
  if (x > 120.0) return 120.0;        // overflow / Inf clamp
  return x;
}
void main() {
  vec4 c = texture2D(tDiffuse, vUv);
  gl_FragColor = vec4(clean(c.r), clean(c.g), clean(c.b), 1.0);
}
`;

const FINAL_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDiffuse;
uniform float uExposure;
uniform float uTime;
uniform float uFlash;
uniform float uChroma;
uniform float uGrain;
uniform float uVignette;
uniform float uFade;
varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float hash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 aces(vec3 x) {
  // Narkowicz ACES filmic approximation, tuned for slightly lifted night shadows.
  const float a = 2.51, b = 0.03, c = 2.43, d = 0.59, e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}

void main() {
  vec2 uv = vUv;
  vec2 d = uv - 0.5;
  float rr = dot(d, d);

  // Lens chromatic aberration grows with flash brightness: the frame bends
  // slightly under the impulse.
  float ca = uChroma * (0.00055 + 0.0036 * clamp(uFlash, 0.0, 1.6));
  float radial = 0.55 + rr * 2.1;
  vec3 col;
  col.r = texture2D(tDiffuse, uv + d * ca * radial).r;
  col.g = texture2D(tDiffuse, uv).g;
  col.b = texture2D(tDiffuse, uv - d * ca * radial).b;

  // Lens veiling glare: when the flash peaks, a tiny fraction of the bright
  // core is spread evenly across the frame.
  float glare = uFlash * 0.016;
  col += vec3(0.45, 0.56, 0.88) * glare;

  col *= uExposure;

  col = aces(col);

  // Filmic split tone: midnight shadows lean cyan-blue, highlights stay neutral.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  vec3 shadowTint = vec3(0.93, 0.985, 1.07);
  vec3 highTint = vec3(1.015, 1.0, 0.985);
  col *= mix(shadowTint, highTint, smoothstep(0.04, 0.72, luma));

  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  // A touch of lifted blacks keeps the night from crushing to pure OLED black.
  col = col * 0.975 + vec3(0.007, 0.009, 0.013);

  // Gentle vignette.
  float vig = smoothstep(1.02, 0.24, rr * 1.48);
  col *= mix(1.0 - 0.40 * uVignette, 1.0, vig);

  // Film grain, stronger in midtones and shadows, snapping with the flash.
  float g1 = hash12(gl_FragCoord.xy + vec2(uTime * 61.3, uTime * 19.1)) - 0.5;
  float g2 = hash13(vec3(gl_FragCoord.xy * 0.5, floor(uTime * 24.0) * 1.37)) - 0.5;
  float grain = (g1 * 0.68 + g2 * 0.32) * uGrain * (0.42 + 0.58 * (1.0 - luma)) * (1.0 + 0.55 * clamp(uFlash, 0.0, 1.2));
  col += grain;

  col = max(col, 0.0) * uFade;
  gl_FragColor = vec4(col, 1.0);
}
`;

export function createPost(renderer, scene, camera, opts = {}) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const dpr = renderer.getPixelRatio();
  const samples = opts.samples ?? 4;
  const rt = new THREE.WebGLRenderTarget(Math.floor(width * dpr), Math.floor(height * dpr), {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    depthBuffer: true,
    stencilBuffer: false,
    samples,
  });
  rt.texture.name = 'hdr-scene';
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(dpr);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  const sanitizePass = new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: COMMON_VERT,
    fragmentShader: SANITIZE_FRAG,
  });
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    opts.bloomStrength ?? 0.95,
    opts.bloomRadius ?? 0.72,
    opts.bloomThreshold ?? 0.82,
  );
  bloomPass.name = 'LightningBloom';
  const finalPass = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      uExposure: { value: 1.0 },
      uTime: { value: 0 },
      uFlash: { value: 0 },
      uChroma: { value: 1.0 },
      uGrain: { value: 0.042 },
      uVignette: { value: 1.0 },
      uFade: { value: 1.0 },
    },
    vertexShader: COMMON_VERT,
    fragmentShader: FINAL_FRAG,
  });
  finalPass.name = 'FilmicFinal';

  composer.addPass(renderPass);
  composer.addPass(sanitizePass);
  composer.addPass(bloomPass);
  composer.addPass(finalPass);

  return {
    composer, renderPass, sanitizePass, bloomPass, finalPass, rt,
    setSize(w, h) {
      composer.setSize(w, h);
    },
    setDpr(dprNow) {
      composer.setPixelRatio(dprNow);
      composer.setSize(window.innerWidth, window.innerHeight);
    },
    render() {
      composer.render();
    },
  };
}