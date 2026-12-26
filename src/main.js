import '@fontsource/cormorant-garamond/latin-500.css';
import '@fontsource/cormorant-garamond/latin-600.css';
import '@fontsource/cormorant-garamond/latin-500-italic.css';
import '@fontsource/cormorant-garamond/latin-600-italic.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import './style.css';

import * as THREE from 'three';
import { createTerrain } from './world/terrain.js';
import { createRidges } from './world/terrain.js';
import { createProps } from './world/props.js';
import { createSky } from './world/sky.js';
import { createWeather } from './world/weather.js';
import { createPost } from './world/post.js';
import { LightningSystem } from './world/lightning-system.js';
import { CameraRig, proximityForEvent } from './world/camera.js';
import {
  createStrokePlan, evaluatePulses, IDLE_PULSE,
} from './world/lightning-pulse.js';
import {
  buildSchedule, extendSchedule, pickTriggerEvent, STORM_SLOTS,
} from './world/lightning-schedule.js';
import { StormUI } from './ui.js';
import { StormAudio } from './audio.js';

const app = { ready: false, error: null };
window.__app = app;
const dbg = {};
window.__dbg = dbg;

// ----------------------------------------------------------------- query ---
const q = new URLSearchParams(window.location.search);
const num = (v, fallback) => (v !== null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : fallback);
const isNarrow = window.innerWidth < 760;
const slowParam = q.get('slow');
const slowOn = slowParam === '1' || (slowParam !== null && Number(slowParam) > 0 && Number(slowParam) < 0.9);
const tParam = q.has('t') ? num(q.get('t'), 0) : null;
const config = {
  seed: Math.max(1, Math.floor(num(q.get('seed'), 20261225))) >>> 0,
  view: q.get('view') || 'ridge',
  auto: q.get('auto') !== '0',
  ui: q.get('ui') !== '0',
  panel: q.get('panel') !== '0',
  frozen: q.get('freeze') === '1' || tParam !== null,
  slowOn,
  slow: slowOn ? 0.16 : 1,
  dpr: Math.min(1.75, Math.max(0.75, num(q.get('dpr'), Math.min(window.devicePixelRatio || 1, isNarrow ? 1.5 : 1.5)))),
  quality: q.get('quality') || (isNarrow ? 'medium' : 'high'),
  tParam,
};

// -------------------------------------------------------------- renderer ---
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas, antialias: false, alpha: false, stencil: false, depth: true,
    powerPreference: 'high-performance', preserveDrawingBuffer: false,
  });
} catch (err) {
  app.error = String(err && err.message ? err.message : err);
  const lp = document.querySelector('#loader .loader-inner p');
  if (lp) lp.textContent = '无法初始化 WebGL：请启用硬件加速后刷新';
  throw err;
}
renderer.setPixelRatio(config.dpr);
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NoToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x03050a, 1);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(48, window.innerWidth / window.innerHeight, 0.1, 1600);

// World building order matters: terrain first, then props that sit on it.
const terrain = createTerrain(scene, renderer);
const ridges = createRidges(scene);
const props = createProps(scene);
const sky = createSky(scene);
const weather = createWeather(scene, { rainCount: config.quality === 'low' ? 700 : isNarrow ? 900 : 1600 });
const lightning = new LightningSystem(scene);

// Faint blue night ambient; boosted by the flash so the whole environment
// reads as one instant light source rather than a lit layer on black.
const HEMI_BASE = new THREE.Color(0x536c99);
const HEMI_FLASH = new THREE.Color(0xa2b9ff);
const HEMI_GROUND = new THREE.Color(0x05070a);
const HEMI_GROUND_FLASH = new THREE.Color(0x1b2942);
const hemi = new THREE.HemisphereLight(HEMI_BASE, HEMI_GROUND, 0.70);
hemi.name = 'night-ambient';
scene.add(hemi);

const post = createPost(renderer, scene, camera, {
  samples: config.quality === 'low' || isNarrow ? 2 : 4,
  bloomStrength: 0.76, bloomRadius: 0.60, bloomThreshold: 0.95,
});

const rig = new CameraRig(camera, terrain.heightAt);
rig.setPreset(config.view, true);
rig.update(0, { time: 0, excitation: 0, proximity: 1, theta: 0 }, true);

const audio = new StormAudio();

// ------------------------------------------------------------- simulation ---
const sim = {
  clock: 0,
  frozen: config.frozen,
  auto: config.auto,
  slow: config.slow,
  baseExposure: 1.15,
  exposure: 1.15,
  adaptation: 0,
  brightMemory: 0,
  cloudGlow: 0,
  shake: 0,
  schedule: [],
  nextIndex: 0,
  autoHoldUntil: 0,
  active: null,
  lastChannel: null,
  lastPlan: null,
  lastEvent: null,
  triggerCount: 0,
  totalEvents: 0,
  sound: false,
  panel: config.panel,
  fps: 0,
  fpsAcc: 0,
  fpsFrames: 0,
  steps: 0,
};

Object.assign(dbg, { scene, camera, renderer, terrain, ridges, props, sky, weather, lightning, post, rig, audio, hemi, sim });
const DEFAULT_LIGHT_POS = new THREE.Vector3(0, 40, -58);
const LOOKS = {
  bloomStrength: 0.76,
  bloomRadius: 0.60,
  bloomThreshold: 0.95,
  coreHDR: 12.5,
  glowHDR: 1.85,
  auraHDR: 0.25,
  lightPower: 9500,
  fillPower: 1.8,
  hemiBase: 0.70,
  exposureAdapt: 0.64,
  memoryGain: 0.86,
  cloudSpriteGain: 0.14,
  midGlowGain: 0.40,
  groundGlowGain: 0.5,
  skyScatGain: 0.50,
  skyHotGain: 0.35,
  reflectionGain: 1.0,
};

function resetSim() {
  sim.clock = 0;
  sim.cloudGlow = 0;
  sim.adaptation = 0;
  sim.brightMemory = 0;
  sim.exposure = sim.baseExposure;
  sim.shake = 0;
  sim.nextIndex = 0;
  sim.autoHoldUntil = 0;
  sim.triggerCount = 0;
  sim.totalEvents = 0;
  sim.steps = 0;
  sim.schedule = buildSchedule(config.seed, { firstStart: 3.2, horizon: 600 });
  sim.active = null;
  sim.lastChannel = null;
  sim.lastPlan = null;
  sim.lastEvent = null;
  lightning.clear();
  lightning.strokeReplayCount = 0;
  lightning.channelBuildCount = 0;
  hemi.intensity = LOOKS.hemiBase;
  hemi.color.copy(HEMI_BASE);
  hemi.groundColor.copy(HEMI_GROUND);
}

function startEvent(ev, { manual = false, silent = false } = {}) {
  const { channel, plan } = lightning.setEvent(ev, terrain.heightAt);
  lightning.aimReflection(rig.base.pos);
  const theta = ((ev.seed % 997) / 997) * Math.PI * 2 + (ev.id % 13) * 0.37;
  const prox = proximityForEvent(ev, rig.base.pos);
  sim.active = { event: ev, channel, plan, theta, proximity: prox, manual };
  sim.lastChannel = channel;
  sim.lastPlan = plan;
  sim.lastEvent = ev;
  sim.totalEvents++;
  if (!silent && audio.enabled) {
    const d = Math.hypot(ev.x - rig.base.pos.x, ev.z - rig.base.pos.z);
    audio.playThunder({ ...plan, x: ev.x }, { distance: d, proximity: prox });
  }
  return sim.active;
}

function step(dt, { silent = false, snapCamera = false } = {}) {
  sim.clock += dt;
  sim.steps++;

  // Extend the deterministic schedule well ahead of time.
  if (sim.schedule.length && sim.clock > sim.schedule[sim.schedule.length - 1].start - 60) {
    extendSchedule(config.seed, sim.schedule, sim.clock + 660);
  }

  // Automatic discharges.
  if (sim.auto) {
    let guard = 0;
    while (
      sim.nextIndex < sim.schedule.length &&
      sim.schedule[sim.nextIndex].start <= sim.clock + 1e-9 &&
      guard++ < 8
    ) {
      const ev = sim.schedule[sim.nextIndex];
      if (sim.clock < sim.autoHoldUntil - 0.2) {
        ev.start = sim.autoHoldUntil; // manual strike gets the stage to itself
        break;
      }
      sim.nextIndex++;
      startEvent(ev, { manual: false, silent });
    }
  }

  // Proximity depends on the live camera composition.
  if (sim.active) {
    sim.active.proximity = proximityForEvent(sim.active.event, rig.base.pos);
    lightning.aimReflection(rig.base.pos);
  }
  const plan = sim.active ? sim.active.plan : null;
  const pulse = plan ? evaluatePulses(plan, sim.clock) : { ...IDLE_PULSE };

  // Emissive cloud glow: fast rise, slower decay, driven by the pulse train.
  const inst = pulse.active ? Math.min(2.4, Math.max(0, pulse.flash)) : 0;
  if (inst > sim.cloudGlow) {
    sim.cloudGlow += (inst - sim.cloudGlow) * (1 - Math.exp(-dt / 0.045));
  } else {
    sim.cloudGlow *= Math.exp(-dt / (pulse.active ? 0.23 : 0.32));
  }
  if (sim.cloudGlow < 0.0004) sim.cloudGlow = 0;

  // Eye / camera auto-exposure: quick constriction, slow dark re-adaptation.
  // A slow brightness memory keeps the iris constricted between strokes so
  // later strokes read as dimmer after the first blinding pulse.
  const direct = pulse.active ? Math.min(2.2, Math.max(0, pulse.strokesTotal)) : 0;
  const pulseFlash = direct;
  const lightNow = pulse.active ? Math.max(0, pulse.flash) : 0;
  sim.brightMemory = Math.max(lightNow, sim.brightMemory * Math.exp(-dt / 1.05));
  if (sim.brightMemory < 0.0006) sim.brightMemory = 0;
  const load = pulse.active
    ? Math.min(1.8, Math.max(0, 0.62 * sim.cloudGlow + 0.46 * pulse.strokesTotal + 0.06 * pulse.leaderEnergy))
    : 0;
  const targetAdapt = Math.min(1, Math.max(load, LOOKS.memoryGain * sim.brightMemory) / 1.25);
  const tauA = targetAdapt > sim.adaptation ? 0.06 : 0.85;
  sim.adaptation += (targetAdapt - sim.adaptation) * (1 - Math.exp(-dt / tauA));
  sim.adaptation = Math.min(1, Math.max(0, sim.adaptation));
  sim.exposure = sim.baseExposure * (1 - LOOKS.exposureAdapt * sim.adaptation);

  const channel = sim.active ? sim.active.channel : null;
  const lightPos = channel ? channel.top : DEFAULT_LIGHT_POS;

  sky.update({
    time: sim.clock, cloudGlow: sim.cloudGlow, pulseFlash, lightPos,
    glowRadius: 25 * (channel ? channel.scale : 1), coverage: 0.425,
  });
  ridges.update(sim.cloudGlow, pulseFlash);
  weather.update({
    time: sim.clock, camera, cloudGlow: sim.cloudGlow, pulseFlash,
    lightPos: channel ? channel.groundPoint : null,
  });

  // Hemisphere sky fill follows the cloud deck flash.
  hemi.intensity = LOOKS.hemiBase + 1.1 * Math.min(1.6, sim.cloudGlow) + 0.28 * direct;
  hemi.color.copy(HEMI_BASE).lerp(HEMI_FLASH, Math.min(1, 0.8 * sim.cloudGlow + 0.35 * direct));
  hemi.groundColor.copy(HEMI_GROUND).lerp(HEMI_GROUND_FLASH, Math.min(1, 0.8 * sim.cloudGlow));

  const lt = lightning.update(sim.clock, sim.cloudGlow);
  const excitation = sim.active ? lt.shake : 0;
  sim.shake = excitation;

  rig.update(dt, {
    time: sim.clock, excitation,
    proximity: sim.active ? sim.active.proximity : 1,
    theta: sim.active ? sim.active.theta : 0,
  }, snapCamera);

  const fu = post.finalPass.uniforms;
  fu.uTime.value = sim.clock;
  fu.uExposure.value = sim.exposure;
  fu.uFlash.value = Math.min(1.6, Math.max(0, direct * 0.7 + sim.cloudGlow * 0.45));
  fu.uFade.value = 1.0;
}

// ------------------------------------------------------------------ view ---
function nextAutoDelay() {
  if (!sim.auto || sim.nextIndex >= sim.schedule.length) return null;
  const d = sim.schedule[sim.nextIndex].start - sim.clock;
  return d > 0.05 ? d : null;
}

function buildViewModel() {
  const active = sim.active;
  const plan = active ? active.plan : sim.lastPlan;
  const channel = active ? active.channel : sim.lastChannel;
  const pulse = plan ? evaluatePulses(plan, sim.clock) : { ...IDLE_PULSE };
  return {
    time: sim.clock, auto: sim.auto, slow: sim.slow, mode: rig.mode,
    nextAuto: nextAutoDelay(), event: sim.lastEvent, channel, plan, pulse,
    exposure: sim.exposure, baseExposure: sim.baseExposure,
    everEvent: sim.totalEvents > 0,
  };
}

let uiDirty = false;
function syncUI(forceGraph = false) {
  ui.update(buildViewModel(), forceGraph);
}

function render() {
  post.render();
}

function handleResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(config.dpr);
  renderer.setSize(w, h, false);
  post.setSize(w, h);
  uiDirty = true;
  if (sim.frozen) { render(); syncUI(true); }
}
window.addEventListener('resize', handleResize);

// ---------------------------------------------------------------- actions ---
function seek(t) {
  const target = Math.max(0, Number.isFinite(Number(t)) ? Number(t) : 0);
  const mode = rig.mode;
  resetSim();
  rig.setPreset(mode, true);
  rig.update(0, { time: 0, excitation: 0, proximity: 1, theta: 0 }, true);
  let guard = 0;
  while (sim.clock < target - 1e-7 && guard++ < 300000) {
    const dt = Math.min(1 / 60, target - sim.clock);
    step(dt, { silent: true, snapCamera: true });
  }
  render();
  syncUI(true);
  uiDirty = false;
  return publicState();
}

function advance(seconds, doRender = true) {
  const dt = Math.max(0, Number(seconds) || 0);
  step(dt, { silent: true, snapCamera: false });
  if (doRender) render();
  syncUI(true);
  uiDirty = false;
  return publicState();
}

function triggerLightning(opts = {}) {
  let seed = opts.seed !== undefined ? Number(opts.seed) >>> 0 : undefined;
  if (seed === undefined) {
    seed = (Math.imul(sim.triggerCount + 1, 0x9e3779b1) ^ Math.imul(config.seed + 7, 0x85ebca6b) ^ ((Math.random() * 0xffffffff) >>> 0)) >>> 0;
  }
  let forceSlot;
  if (opts.slot !== undefined && opts.slot !== null) {
    if (typeof opts.slot === 'number') forceSlot = opts.slot;
    else forceSlot = STORM_SLOTS.findIndex((s) => s.name === opts.slot);
    if (forceSlot < 0) forceSlot = undefined;
  }
  const start = sim.clock + 0.025;
  const ev = pickTriggerEvent(seed, start, {
    id: 2000 + sim.triggerCount, forceSlot,
    strokes: opts.strokes, branches: opts.branches,
  });
  sim.triggerCount++;
  const preview = createStrokePlan(ev.seed, ev.start, { strokes: ev.strokes });
  sim.autoHoldUntil = ev.start + (preview.endTime - preview.startTime) + 0.55;
  startEvent(ev, { manual: true, silent: false });
  if (opts.hold !== true) sim.frozen = false;
  uiDirty = true;
  if (sim.frozen) { render(); syncUI(true); }
  return eventSummary(ev, preview);
}

function setAuto(on) {
  sim.auto = !!on;
  config.auto = sim.auto;
  ui.setAuto(sim.auto);
  uiDirty = true;
  if (sim.frozen) syncUI(true);
}

function setSlow(on) {
  sim.slow = on ? 0.16 : 1;
  config.slowOn = !!on;
  ui.setSlow(!!on, 0.16);
  uiDirty = true;
  if (sim.frozen) syncUI(true);
}

function setView(mode) {
  rig.setPreset(mode, false);
  ui.setView(rig.mode);
  uiDirty = true;
  if (sim.frozen) syncUI(true);
}

function setPanel(open) {
  sim.panel = !!open;
  ui.setPanel(sim.panel);
  uiDirty = true;
  if (sim.frozen) setTimeout(() => { syncUI(true); }, 500);
}

function setFrozen(on) {
  sim.frozen = !!on;
  uiDirty = true;
  if (sim.frozen) syncUI(true);
}

async function toggleSound() {
  if (sim.sound) {
    audio.disable();
    sim.sound = false;
    ui.setSound(false, audio.supported);
    uiDirty = true;
    return sim.sound;
  }
  try {
    await audio.enable();
    sim.sound = true;
    ui.setSound(true, true);
    uiDirty = true;
  } catch (err) {
    sim.sound = false;
    ui.setSound(false, audio.supported);
    ui.toast(audio.supported ? '浏览器阻止了音频，请再次点击「雷声」' : '当前浏览器不支持 Web Audio');
  }
  return sim.sound;
}

// --------------------------------------------------------------------- UI ---
const ui = new StormUI({
  onTrigger: () => { triggerLightning(); },
  onAutoToggle: () => { setAuto(!sim.auto); if (config.frozen && sim.frozen) syncUI(true); },
  onSlowToggle: () => { setSlow(!(sim.slow < 0.9)); },
  onSoundToggle: () => { toggleSound(); },
  onPanelToggle: () => { setPanel(!sim.panel); },
  onView: (mode) => { setView(mode); },
});

ui.setUI(config.ui);
ui.setAuto(sim.auto);
ui.setSlow(config.slowOn, 0.16);
ui.setSound(false, audio.supported);
ui.setView(rig.mode);
ui.setPanel(config.panel);

// ----------------------------------------------------------- pointer input ---
let dragging = false;
let dragMoved = false;
let lastPX = 0;
let lastPY = 0;
let activePointer = null;
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  dragging = true;
  dragMoved = false;
  activePointer = e.pointerId;
  lastPX = e.clientX;
  lastPY = e.clientY;
  try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  canvas.classList.add('is-dragging');
});
canvas.addEventListener('pointermove', (e) => {
  if (!dragging || e.pointerId !== activePointer) return;
  const dx = e.clientX - lastPX;
  const dy = e.clientY - lastPY;
  lastPX = e.clientX;
  lastPY = e.clientY;
  if (Math.abs(dx) + Math.abs(dy) > 0.5) dragMoved = true;
  rig.orbitBy(dx, dy);
  uiDirty = true;
});
function endDrag(e) {
  if (e.pointerId !== activePointer) return;
  dragging = false;
  activePointer = null;
  canvas.classList.remove('is-dragging');
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (e) => {
  e.preventDefault();
  rig.zoomBy(e.deltaY);
  uiDirty = true;
}, { passive: false });
canvas.addEventListener('dblclick', () => { rig.resetOrbit(); uiDirty = true; });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = document.activeElement && document.activeElement.tagName;
  if (e.code === 'Space') {
    if (tag === 'BUTTON') return; // let the focused button receive the native click
    e.preventDefault();
    if (e.repeat) return;
    ui.fireButtonFeedback();
    triggerLightning();
    return;
  }
  if (e.repeat) return;
  switch (e.code) {
    case 'KeyA': setAuto(!sim.auto); if (sim.frozen) syncUI(true); break;
    case 'KeyS': setSlow(!(sim.slow < 0.9)); break;
    case 'KeyM': toggleSound(); break;
    case 'KeyH': setPanel(!sim.panel); break;
    case 'Digit1': setView('ridge'); break;
    case 'Digit2': setView('tele'); break;
    case 'Digit3': setView('close'); break;
    default: break;
  }
});

// ------------------------------------------------------------ public API ---
function eventSummary(ev, plan) {
  return {
    id: ev.id, slot: ev.slot, start: ev.start, x: ev.x, z: ev.z, scale: ev.scale,
    seed: ev.seed, strokes: ev.strokes, branches: ev.branches,
    attachTime: plan.attachTime, leaderDuration: plan.leaderDuration,
    firstPeak: plan.firstPeak, peaks: plan.peaks.slice(), lastPeak: plan.lastPeak,
    endTime: plan.endTime, strokeCount: plan.strokeCount,
    strokePlan: plan.strokes.map((s) => ({
      index: s.index, t0: s.t0, wave: s.wave, energy: s.energy, peakTime: s.peakTime,
      attack: s.attack, decay: s.decay, mComponents: s.mComponents.length,
    })),
  };
}

function planFor(id = 0) {
  const ev = sim.schedule[id];
  if (!ev) return null;
  return eventSummary(ev, createStrokePlan(ev.seed, ev.start, { strokes: ev.strokes }));
}

function publicState() {
  const active = sim.active;
  const plan = active ? active.plan : null;
  const pulse = plan ? evaluatePulses(plan, sim.clock) : { ...IDLE_PULSE };
  const ev = sim.lastEvent;
  return {
    ready: app.ready,
    error: app.error,
    frozen: sim.frozen,
    time: sim.clock,
    view: rig.mode,
    auto: sim.auto,
    slow: sim.slow,
    ui: config.ui && !document.getElementById('ui').classList.contains('ui-off'),
    panel: sim.panel && !document.getElementById('ui').classList.contains('panel-hidden'),
    sound: sim.sound,
    event: ev ? { id: ev.id, start: ev.start, slot: ev.slot, x: ev.x, z: ev.z, seed: ev.seed, strokes: ev.strokes, branches: ev.branches, scale: ev.scale } : null,
    phase: pulse.active ? pulse.phase : 'idle',
    phaseActive: !!pulse.active,
    leaderProgress: pulse.leaderProgress,
    leaderEnergy: pulse.leaderEnergy,
    leaderEnded: pulse.leaderEnded,
    strokeFront: pulse.strokeFront,
    strokeAmp: pulse.strokeAmp,
    strokePulse: pulse.strokePulse,
    dominantStroke: pulse.active ? pulse.dominantStroke : -1,
    branchDim: pulse.branchDim,
    tail: pulse.tail,
    strokesTotal: pulse.strokesTotal,
    flash: pulse.active ? pulse.flash : 0,
    cloudGlow: sim.cloudGlow,
    adaptation: sim.adaptation,
    exposure: sim.exposure,
    exposureEV: Math.log2(sim.exposure / sim.baseExposure),
    cameraShake: sim.shake,
    camera: {
      position: camera.position.toArray(),
      fov: camera.fov,
      offsets: { ...rig.lastOffsets },
      orbit: { ...rig.user },
    },
    channelBuildCount: lightning.channelBuildCount,
    strokeReplayCount: lightning.strokeReplayCount,
    activeGeometryId: lightning.event ? lightning.activeGeometryId : null,
    strokeCount: plan ? plan.strokeCount : 0,
    strokePeaks: plan ? plan.peaks.slice() : [],
    eventEnd: plan ? plan.endTime : null,
    stats: sim.lastChannel ? {
      mainNodes: sim.lastChannel.mainNodeCount,
      branchCount: sim.lastChannel.branchCount,
      primaryBranches: sim.lastChannel.primaryBranchCount,
      totalNodes: sim.lastChannel.nodeCount,
      depth: sim.lastChannel.mainDepth,
      persistence: sim.lastChannel.persistence,
      mainGeometry: sim.lastChannel.main.length,
    } : null,
    lights: lightning.lastFrame ? { ...lightning.lastFrame } : null,
    nextAutoIn: nextAutoDelay(),
    fps: sim.fps,
    totalEvents: sim.totalEvents,
    scheduleLength: sim.schedule.length,
    nextIndex: sim.nextIndex,
    render: {
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      programs: renderer.info.programs ? renderer.info.programs.length : 0,
    },
  };
}

function applyLooks(o = {}) {
  for (const k of Object.keys(o)) {
    if (k === 'exposure') { sim.baseExposure = Number(o[k]); LOOKS.exposure = Number(o[k]); }
    else if (k === 'bloomStrength' || k === 'bloomRadius' || k === 'bloomThreshold') {
      LOOKS[k] = Number(o[k]);
      const bp = post.bloomPass;
      if (k === 'bloomStrength') bp.strength = Number(o[k]);
      if (k === 'bloomRadius') bp.radius = Number(o[k]);
      if (k === 'bloomThreshold') bp.threshold = Number(o[k]);
    } else if (k === 'coreHDR') { LOOKS.coreHDR = Number(o[k]); lightning.coreMat.uniforms.uHDR.value = Number(o[k]); }
    else if (k === 'glowHDR') { LOOKS.glowHDR = Number(o[k]); lightning.glowMat.uniforms.uHDR.value = Number(o[k]); }
    else if (k === 'auraHDR') { LOOKS.auraHDR = Number(o[k]); lightning.auraMat.uniforms.uHDR.value = Number(o[k]); }
    else if (k === 'lightPower') { LOOKS.lightPower = Number(o[k]); lightning.lightPower = Number(o[k]); }
    else if (k === 'fillPower') { LOOKS.fillPower = Number(o[k]); lightning.fillPower = Number(o[k]); }
    else if (k === 'hemiBase') { LOOKS.hemiBase = Number(o[k]); }
    else if (k === 'exposureAdapt') { LOOKS.exposureAdapt = Number(o[k]); }
    else if (k === 'memoryGain') { LOOKS.memoryGain = Number(o[k]); }
    else if (k === 'cloudSpriteGain') { LOOKS.cloudSpriteGain = Number(o[k]); lightning.cloudSpriteGain = Number(o[k]); }
    else if (k === 'midGlowGain') { LOOKS.midGlowGain = Number(o[k]); lightning.midGlowGain = Number(o[k]); }
    else if (k === 'groundGlowGain') { LOOKS.groundGlowGain = Number(o[k]); lightning.groundGlowGain = Number(o[k]); }
    else if (k === 'skyScatGain') { LOOKS.skyScatGain = Number(o[k]); sky.uniforms.uScatGain.value = Number(o[k]); }
    else if (k === 'skyHotGain') { LOOKS.skyHotGain = Number(o[k]); sky.uniforms.uHotGain.value = Number(o[k]); }
    else if (k === 'reflectionGain') { LOOKS.reflectionGain = Number(o[k]); lightning.reflectionGain = Number(o[k]); }
  }
  uiDirty = true;
  return { ...LOOKS, baseExposure: sim.baseExposure };
}

Object.assign(app, {
  trigger: (opts) => triggerLightning(opts),
  seek: (t) => seek(t),
  advance: (s, r) => advance(s, r),
  setAuto: (on) => { setAuto(on); return publicState(); },
  setSlow: (on) => { setSlow(on); return publicState(); },
  setView: (mode) => { setView(mode); return publicState(); },
  setPanel: (open) => { setPanel(open); return publicState(); },
  setFrozen: (on) => { setFrozen(on); return publicState(); },
  setSound: () => toggleSound(),
  setLooks: (o) => applyLooks(o),
  state: () => publicState(),
  planFor: (id) => planFor(id),
  schedule: (from = 0, count = 8) => sim.schedule.slice(from, from + count).map((ev) => eventSummary(ev, createStrokePlan(ev.seed, ev.start, { strokes: ev.strokes }))),
  debug: () => ({
    looks: { ...LOOKS, baseExposure: sim.baseExposure },
    lightning: {
      channelBuildCount: lightning.channelBuildCount,
      strokeReplayCount: lightning.strokeReplayCount,
      activeGeometryId: lightning.activeGeometryId,
      lastFrame: lightning.lastFrame ? { ...lightning.lastFrame } : null,
      uniforms: lightning.event ? {
        uStrokeAmp: lightning.coreMat.uniforms.uStrokeAmp.value,
        uLeaderProgress: lightning.coreMat.uniforms.uLeaderProgress.value,
        uStrokeFront: lightning.coreMat.uniforms.uStrokeFront.value,
        uTail: lightning.coreMat.uniforms.uTail.value,
      } : null,
    },
    sky: {
      uFlash: sky.uniforms.uFlash.value, uPulse: sky.uniforms.uPulse.value,
      uLightPos: sky.uniforms.uLightPos.value.toArray(),
    },
    renderer: {
      calls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures,
      pixelRatio: renderer.getPixelRatio(),
    },
    sim: { steps: sim.steps, scheduleLength: sim.schedule.length, nextIndex: sim.nextIndex, autoHoldUntil: sim.autoHoldUntil },
  }),
});

// ------------------------------------------------------------------- boot ---
// Initialise the runtime look values on every system that owns a copy.
lightning.lightPower = LOOKS.lightPower;
lightning.fillPower = LOOKS.fillPower;
lightning.cloudSpriteGain = LOOKS.cloudSpriteGain;
lightning.midGlowGain = LOOKS.midGlowGain;
lightning.groundGlowGain = LOOKS.groundGlowGain;
lightning.reflectionGain = LOOKS.reflectionGain;
lightning.coreMat.uniforms.uHDR.value = LOOKS.coreHDR;
lightning.glowMat.uniforms.uHDR.value = LOOKS.glowHDR;
lightning.auraMat.uniforms.uHDR.value = LOOKS.auraHDR;
sky.uniforms.uScatGain.value = LOOKS.skyScatGain;
sky.uniforms.uHotGain.value = LOOKS.skyHotGain;
resetSim();
ui.setUI(config.ui);
ui.setPanel(config.panel);

// Let the webfonts settle before revealing the overlay.
try {
  await Promise.race([
    document.fonts.ready,
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
} catch { /* fonts are optional */ }

if (config.tParam !== null) {
  seek(config.tParam);
} else {
  step(0, { silent: true, snapCamera: true });
  render();
  syncUI(true);
}
app.ready = true;
ui.finishLoading();

let lastTime = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.max(0, (now - lastTime) / 1000);
  lastTime = now;
  const realDt = Math.min(0.06, rawDt);
  // real-time FPS meter (independent of slow motion)
  sim.fpsAcc += rawDt;
  sim.fpsFrames++;
  if (sim.fpsAcc >= 0.5) {
    sim.fps = sim.fpsFrames / sim.fpsAcc;
    sim.fpsAcc = 0;
    sim.fpsFrames = 0;
  }
  if (!sim.frozen) {
    step(realDt * sim.slow, { silent: false, snapCamera: false });
    render();
    syncUI(false);
  } else {
    // Paused time: only the camera and UI keep responding to interactions.
    if (sim.active) sim.active.proximity = proximityForEvent(sim.active.event, rig.base.pos);
    rig.update(realDt, {
      time: sim.clock, excitation: sim.active ? lightning.lastShake : 0,
      proximity: sim.active ? sim.active.proximity : 1,
      theta: sim.active ? sim.active.theta : 0,
    }, false);
    render();
    if (uiDirty || dragMoved) { syncUI(true); uiDirty = false; dragMoved = false; }
  }
}
requestAnimationFrame((t) => { lastTime = t; frame(t); });