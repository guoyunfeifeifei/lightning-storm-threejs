// End-to-end interaction + simulation checks in a real browser (Edge headless, GPU).
// Run with the dev server active: npm run test:interaction
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = process.env.BASE || 'http://127.0.0.1:5186/';
const EXE = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const results = [];
const ok = (name, extra = '') => { results.push({ name, extra }); console.log('PASS', name, extra ? '— ' + extra : ''); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  executablePath: EXE, headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-sandbox', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1', '--autoplay-policy=no-user-gesture-required'],
});
const logs = [];
function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${tag}] ${m.type()}: ${m.text().slice(0, 600)}`); });
  page.on('pageerror', (e) => logs.push(`[${tag}] PAGEERROR: ${String(e.stack || e).slice(0, 1200)}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`[${tag}] HTTP ${r.status()}: ${r.url()}`); });
}

// ===========================================================================
// PART A — deterministic, frozen scenario checks
// ===========================================================================
{
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  watch(page, 'frozen');
  await page.goto(BASE + '?seed=20261225&freeze=1&t=0&dpr=1', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__app && window.__app.ready === true, null, { timeout: 120000 });
  await page.evaluate(() => document.fonts.ready);
  await sleep(500);

  const s0 = await page.evaluate(() => window.__app.state());
  assert.equal(s0.phase, 'idle');
  assert.equal(s0.time, 0);
  assert.equal(s0.auto, true);
  assert.equal(s0.frozen, true);
  assert.equal(s0.stats, null);
  ok('frozen scenario boots to idle at t=0');

  const plan = await page.evaluate(() => window.__app.planFor(0));
  assert.equal(plan.slot, 'hero');
  assert.equal(plan.start, 3.2);
  assert.equal(plan.x, -2);
  assert.equal(plan.z, -58);
  assert.equal(plan.strokeCount, 4);
  assert.ok(plan.leaderDuration > 0.3 && plan.leaderDuration < 0.45);
  ok('hero plan: deterministic event, 4 return strokes', `leader=${plan.leaderDuration.toFixed(3)}s firstPeak=${plan.firstPeak.toFixed(3)}s lastPeak=${plan.lastPeak.toFixed(3)}s`);

  // --- Leader: faint violet-blue channel descending from cloud to ground.
  const tLeader = plan.start + plan.leaderDuration * 0.62;
  await page.evaluate((t) => window.__app.seek(t), tLeader);
  await sleep(160);
  const sL = await page.evaluate(() => window.__app.state());
  assert.equal(sL.phase, 'leader');
  assert.ok(Math.abs(sL.leaderProgress - 0.62) < 0.04, 'leader progress ' + sL.leaderProgress);
  assert.ok(sL.leaderEnergy > 0.5);
  assert.equal(sL.strokeAmp, 0);
  assert.equal(sL.channelBuildCount, 1);
  assert.equal(sL.strokeReplayCount, 0);
  assert.ok(sL.lights.lightIntensity < 8000, 'leader light stays dim: ' + sL.lights.lightIntensity);
  assert.ok(sL.lights.cloudGlow < 0.1, 'cloud barely lit during leader');
  const uiL = await page.evaluate(() => ({
    title: document.getElementById('hudTitle').textContent,
    sub: document.getElementById('hudSub').textContent,
    step: document.getElementById('tPhaseEn').textContent,
    hudClass: document.getElementById('eventHud').className,
    pips: [...document.querySelectorAll('#hudPips .pip i')].map((el) => el.style.width),
  }));
  assert.equal(uiL.title, 'Stepped Leader');
  assert.equal(uiL.sub, '先导下行');
  assert.equal(uiL.step, 'STEPPED LEADER');
  assert.ok(uiL.hudClass.includes('phase-leader'));
  assert.deepEqual(uiL.pips, ['0%', '0%', '0%', '0%']);
  ok('stepped leader phase: channel descending, dim light, DOM synced');

  // --- Return strokes: wave front + pulse train on one geometry.
  await page.evaluate((t) => window.__app.seek(t), plan.firstPeak + 0.012);
  await sleep(160);
  const s1 = await page.evaluate(() => window.__app.state());
  assert.equal(s1.phase, 'return');
  assert.equal(s1.dominantStroke, 0);
  assert.ok(s1.strokeAmp > 0.55, 'first peak pulse amp ' + s1.strokeAmp);
  assert.ok(s1.strokeFront > 0.1 && s1.strokeFront < 0.95, 'first wave front in flight: ' + s1.strokeFront);
  assert.ok(s1.cameraShake > 0.3, 'camera shake at peak: ' + s1.cameraShake);
  assert.ok(s1.lights.lightIntensity > 6000, 'point light fires at peak: ' + Math.round(s1.lights.lightIntensity));
  assert.ok(s1.cloudGlow > 0.2, 'cloud glow raised: ' + s1.cloudGlow);
  assert.equal(s1.channelBuildCount, 1);
  assert.equal(s1.strokeReplayCount, 0);
  const geoId = s1.activeGeometryId;
  assert.ok(geoId !== null);
  const peakOffsets = s1.camera.offsets;
  assert.ok(Math.abs(peakOffsets.roll) + Math.abs(peakOffsets.x) + Math.abs(peakOffsets.y) > 0.02, 'camera actually displaced by shake');
  const ui1 = await page.evaluate(() => ({
    title: document.getElementById('hudTitle').textContent,
    sub: document.getElementById('hudSub').textContent,
    step: document.getElementById('tPhaseEn').textContent,
    exposure: document.getElementById('tExposure').textContent,
    nodes: document.getElementById('mNodes').textContent,
    branches: document.getElementById('mBranches').textContent,
    strokes: document.getElementById('mStrokes').textContent,
    pips: [...document.querySelectorAll('#hudPips .pip i')].map((el) => el.style.width),
  }));
  assert.equal(ui1.title, 'Return Stroke I');
  assert.equal(ui1.step, 'RETURN STROKE I');
  assert.equal(ui1.nodes, '257');
  assert.equal(ui1.strokes, '4');
  assert.ok(Number(ui1.branches) >= 8, 'branch count ' + ui1.branches);
  assert.ok(ui1.pips[0] !== '0%', 'first pip advanced: ' + ui1.pips[0]);
  ok('first return stroke: wavefront in flight, point light on, cloud glow, shake, DOM telemetry', `light=${Math.round(s1.lights.lightIntensity)} glow=${s1.cloudGlow.toFixed(2)} shake=${s1.cameraShake.toFixed(2)} branches=${ui1.branches}`);

  // Step through every stroke peak; geometry must be built once and replayed.
  let firstExposure = s1.exposure;
  let prevReplay = 0;
  for (let i = 1; i < plan.strokeCount; i++) {
    await page.evaluate((t) => window.__app.seek(t), plan.peaks[i] + 0.012);
    await sleep(160);
    const si = await page.evaluate(() => window.__app.state());
    assert.equal(si.phase, 'return', 'stroke ' + i + ' phase');
    assert.equal(si.dominantStroke, i, 'dominant stroke ' + i);
    assert.ok(si.strokeAmp > 0.15, 'stroke ' + i + ' amp ' + si.strokeAmp);
    assert.equal(si.channelBuildCount, 1, 'geometry built exactly once');
    assert.equal(si.strokeReplayCount, i, 'replay counter');
    assert.ok(si.lights.lightIntensity > 1500, 'stroke ' + i + ' relights point light: ' + Math.round(si.lights.lightIntensity));
    assert.ok(si.cameraShake > 0.25, 'stroke ' + i + ' shakes camera: ' + si.cameraShake);
    if (i === 1) {
      assert.ok(si.exposure < firstExposure - 0.05, `exposure adapts down: ${firstExposure.toFixed(2)} -> ${si.exposure.toFixed(2)}`);
      const ui2 = await page.evaluate(() => ({
        title: document.getElementById('hudTitle').textContent,
        step: document.getElementById('tPhaseEn').textContent,
        exposure: document.getElementById('tExposure').textContent,
      }));
      assert.equal(ui2.title, 'Return Stroke II');
      assert.equal(ui2.step, 'RETURN STROKE II');
      assert.ok(ui2.exposure.includes('−'), 'exposure readout negative EV: ' + ui2.exposure);
      ok('camera exposure auto-adapts after first blinding pulse', `exposure ${firstExposure.toFixed(2)} -> ${si.exposure.toFixed(2)}, UI ${ui2.exposure}`);
      // geometry id reuse inside a continuous forward run
      await page.evaluate(() => window.__app.seek(0));
      await sleep(60);
      await page.evaluate((t) => window.__app.advance(t, true), tLeader);
      const a0 = await page.evaluate(() => window.__app.state());
      await page.evaluate((t) => window.__app.advance(t, true), plan.firstPeak + 0.012 - tLeader);
      const a1 = await page.evaluate(() => window.__app.state());
      await page.evaluate((t) => window.__app.advance(t, true), plan.peaks[1] + 0.012 - (plan.firstPeak + 0.012));
      const a2 = await page.evaluate(() => window.__app.state());
      await page.evaluate((t) => window.__app.advance(t, true), plan.peaks[2] + 0.012 - (plan.peaks[1] + 0.012));
      const a3 = await page.evaluate(() => window.__app.state());
      assert.equal(a0.channelBuildCount, 1);
      assert.equal(a1.channelBuildCount, 1);
      assert.equal(a2.channelBuildCount, 1);
      assert.equal(a3.channelBuildCount, 1);
      assert.equal(a0.activeGeometryId, a1.activeGeometryId);
      assert.equal(a1.activeGeometryId, a2.activeGeometryId);
      assert.equal(a2.activeGeometryId, a3.activeGeometryId);
      assert.equal(a3.strokeReplayCount, 2);
      assert.ok(a1.lights.lightIntensity > 6000 || a2.lights.lightIntensity > 4000 || a3.lights.lightIntensity > 2000);
      ok('forward play: all strokes share one geometry (1 build, 3 replay pulses)', `geoId=${a1.activeGeometryId} builds=1 replays=${a3.strokeReplayCount}`);
    }
    prevReplay = i;
  }
  ok('subsequent return strokes replay the same path with pulse peaks', `strokes=${plan.strokeCount} replays=${prevReplay}`);

  // --- Wavefront direction check: seek slightly after each stroke starts.
  await page.evaluate((t) => window.__app.seek(t), plan.strokePlan[0].t0 + 0.003);
  await sleep(80);
  const wStart = await page.evaluate(() => window.__app.state());
  await page.evaluate((t) => window.__app.seek(t), plan.strokePlan[0].t0 + plan.strokePlan[0].wave * 0.6);
  await sleep(80);
  const wMid = await page.evaluate(() => window.__app.state());
  await page.evaluate((t) => window.__app.seek(t), plan.strokePlan[0].t0 + plan.strokePlan[0].wave + 0.004);
  await sleep(80);
  const wEnd = await page.evaluate(() => window.__app.state());
  assert.ok(wStart.strokeFront > 0.9, 'wave starts at the ground (front≈1): ' + wStart.strokeFront);
  assert.ok(wMid.strokeFront < wStart.strokeFront && wMid.strokeFront > wEnd.strokeFront, 'wave front decreases toward cloud');
  assert.equal(wEnd.strokeFront, 0);
  ok('return-stroke wavefront travels ground -> cloud', `front ${wStart.strokeFront.toFixed(2)} -> ${wMid.strokeFront.toFixed(2)} -> ${wEnd.strokeFront.toFixed(2)}`);

  // --- Afterglow and return to idle.
  await page.evaluate((t) => window.__app.seek(t), plan.lastPeak + 0.42);
  await sleep(160);
  const sA = await page.evaluate(() => window.__app.state());
  assert.equal(sA.phase, 'afterglow');
  assert.ok(sA.tail > 0 && sA.tail < 0.03, 'tail ' + sA.tail);
  assert.ok(sA.strokeAmp < 0.03, 'pulse has decayed: ' + sA.strokeAmp);
  assert.ok(sA.exposure < 1.02, 'exposure still recovering: ' + sA.exposure.toFixed(2));
  assert.equal(sA.channelBuildCount, 1);
  await page.evaluate((t) => window.__app.seek(t), plan.endTime + 0.3);
  await sleep(160);
  const sI = await page.evaluate(() => window.__app.state());
  assert.equal(sI.phase, 'idle');
  assert.equal(sI.phaseActive, false);
  assert.equal(sI.lights.lightIntensity, 0);
  assert.ok(sI.cloudGlow < 0.05, 'cloud glow decays: ' + sI.cloudGlow);
  const idleUi = await page.evaluate(() => ({
    title: document.getElementById('hudTitle').textContent,
    kicker: document.getElementById('hudKicker').textContent,
    step: document.getElementById('tPhaseEn').textContent,
    next: document.getElementById('nextReadout').textContent,
    clock: document.getElementById('clockReadout').textContent,
  }));
  assert.equal(idleUi.title, 'Standby');
  assert.equal(idleUi.step, 'STANDBY');
  assert.ok(idleUi.next.includes('下一次放电'), 'countdown shown: ' + idleUi.next);
  ok('afterglow decays then UI returns to Standby with countdown', `${idleUi.clock} / ${idleUi.next}`);

  // --- Manual trigger hold (deterministic) + auto hold bookkeeping.
  await page.evaluate(() => window.__app.seek(0));
  const trig = await page.evaluate(() => window.__app.trigger({ seed: 424242, slot: 'hero', hold: true }));
  assert.ok(trig.peakTimes === undefined);
  assert.equal(trig.slot, 'hero');
  assert.ok(trig.start > 0 && trig.start < 0.1);
  const sT0 = await page.evaluate(() => window.__app.state());
  assert.equal(sT0.event.id >= 2000, true);
  assert.equal(sT0.totalEvents, 1);
  await page.evaluate((d) => window.__app.advance(d, true), 0.09);
  const sTLead = await page.evaluate(() => window.__app.state());
  assert.equal(sTLead.phase, 'leader');
  assert.equal(sTLead.channelBuildCount, 1);
  await page.evaluate((d) => window.__app.advance(d, true), trig.firstPeak + 0.012 - sTLead.time);
  const sT1 = await page.evaluate(() => window.__app.state());
  assert.equal(sT1.phase, 'return');
  assert.equal(sT1.channelBuildCount, 1);
  assert.ok(sT1.lights.lightIntensity > 5000);
  ok('manual trigger builds a fresh channel and plays at once', `seed=${trig.seed} light=${Math.round(sT1.lights.lightIntensity)}`);

  // --- Views and camera controls.
  await page.evaluate((t) => window.__app.seek(t), plan.firstPeak + 0.012);
  await page.evaluate(() => window.__app.setView('tele'));
  await sleep(1300);
  const sV = await page.evaluate(() => window.__app.state());
  assert.equal(sV.view, 'tele');
  assert.ok(Math.abs(sV.camera.position[2] - 24) < 0.6, 'tele camera z≈24: ' + sV.camera.position[2]);
  assert.ok(Math.abs(sV.camera.fov - 35) < 0.6, 'tele fov≈35: ' + sV.camera.fov);
  ok('view preset: telephoto composition', `fov=${sV.camera.fov.toFixed(1)} z=${sV.camera.position[2].toFixed(1)}`);

  // Drag to orbit on the canvas.
  await page.mouse.move(750, 450);
  await page.mouse.down();
  await page.mouse.move(860, 480, { steps: 8 });
  await page.mouse.up();
  await sleep(450);
  const sO = await page.evaluate(() => window.__app.state());
  assert.ok(Math.abs(sO.camera.orbit.yaw) > 0.1, 'orbit yaw changed: ' + sO.camera.orbit.yaw);
  // Wheel zoom.
  await page.mouse.move(750, 450);
  await page.mouse.wheel(0, -500);
  await sleep(450);
  const sZ = await page.evaluate(() => window.__app.state());
  assert.ok(sZ.camera.orbit.zoom < 0.95, 'wheel zoom changed: ' + sZ.camera.orbit.zoom);
  // Double click resets orbit.
  await page.mouse.dblclick(750, 450);
  await sleep(500);
  const sR = await page.evaluate(() => window.__app.state());
  assert.ok(Math.abs(sR.camera.orbit.yaw) < 0.01 && Math.abs(sR.camera.orbit.pitch) < 0.01 && Math.abs(sR.camera.orbit.zoom - 1) < 0.01, 'dblclick resets orbit');
  ok('pointer orbit, wheel zoom and double-click reset work', `yaw ${sO.camera.orbit.yaw.toFixed(2)}, zoom ${sZ.camera.orbit.zoom.toFixed(2)}`);

  // Panel toggle and view button.
  await page.click('#btnPanel');
  await sleep(600);
  let panelState = await page.evaluate(() => ({ pressed: document.getElementById('btnPanel').getAttribute('aria-pressed'), cls: document.getElementById('ui').className, panel: window.__app.state().panel }));
  assert.equal(panelState.pressed, 'false');
  assert.ok(panelState.cls.includes('panel-hidden'));
  assert.equal(panelState.panel, false);
  await page.click('#btnPanel');
  await sleep(600);
  panelState = await page.evaluate(() => ({ pressed: document.getElementById('btnPanel').getAttribute('aria-pressed'), cls: document.getElementById('ui').className }));
  assert.equal(panelState.pressed, 'true');
  assert.ok(!panelState.cls.includes('panel-hidden'));
  await page.click('.seg-btn[data-view="ridge"]');
  await sleep(900);
  const sRidge = await page.evaluate(() => ({ s: window.__app.state(), active: document.querySelector('.seg-btn.is-active')?.dataset.view }));
  assert.equal(sRidge.s.view, 'ridge');
  assert.equal(sRidge.active, 'ridge');
  assert.ok(Math.abs(sRidge.s.camera.position[2] - 52) < 0.8);
  ok('telemetry panel toggle and view buttons work');

  // Clean logs for the frozen run.
  assert.deepEqual(logs.filter((l) => l.startsWith('[frozen]')), [], 'console errors/warnings in frozen run');
  ok('frozen run: zero console errors, warnings or 404s');
  await page.close();
}

// ===========================================================================
// PART B — live loop, auto schedule, toolbar, keyboard, audio, resize
// ===========================================================================
{
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  watch(page, 'live');
  await page.goto(BASE + '?seed=20261225&dpr=1', { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__app && window.__app.ready === true, null, { timeout: 120000 });
  await sleep(650);
  const a = await page.evaluate(() => window.__app.state());
  await sleep(550);
  const b = await page.evaluate(() => window.__app.state());
  assert.ok(b.time > a.time + 0.35, 'simulation clock is advancing in live mode');
  assert.equal(a.frozen, false);
  ok('live loop advances simulation time', `${a.time.toFixed(2)}s -> ${b.time.toFixed(2)}s`);

  // Click the main trigger button before the auto hero fires.
  await page.click('#btnTrigger');
  await page.waitForFunction(() => {
    const s = window.__app.state();
    return s.event && s.event.id >= 2000 && s.phase === 'return' && s.strokeAmp > 0.25;
  }, null, { timeout: 4000 });
  const tr = await page.evaluate(() => window.__app.state());
  assert.equal(tr.phase, 'return');
  assert.equal(tr.event.slot !== undefined, true);
  assert.equal(tr.totalEvents, 1);
  assert.ok(tr.channelBuildCount >= 1);
  assert.ok(tr.strokeAmp > 0.25, 'manual strike is flashing: ' + tr.strokeAmp);
  ok('trigger button fires an immediate manual discharge', `event=${tr.event.id} slot=${tr.event.slot} strokeAmp=${tr.strokeAmp.toFixed(2)}`);

  // Slow motion toggle: sim time must run at 0.16x real time.
  await page.click('#btnSlow');
  const slowOn = await page.evaluate(() => ({ s: window.__app.state(), label: document.querySelector('#btnSlow small').textContent, pressed: document.getElementById('btnSlow').getAttribute('aria-pressed') }));
  assert.ok(Math.abs(slowOn.s.slow - 0.16) < 1e-6);
  assert.equal(slowOn.pressed, 'true');
  assert.equal(slowOn.label, '0.16×');
  const t0 = await page.evaluate(() => window.__app.state().time);
  await sleep(620);
  const t1 = await page.evaluate(() => window.__app.state().time);
  const delta = t1 - t0;
  assert.ok(delta > 0.055 && delta < 0.16, 'slow-mode delta ' + delta.toFixed(3) + ' (expected ~0.10 over 0.62s real)');
  ok('slow motion 0.16x verified', `sim advanced ${delta.toFixed(3)}s in 0.62s real`);
  await page.click('#btnSlow');
  const slowOff = await page.evaluate(() => window.__app.state());
  assert.equal(slowOff.slow, 1);

  // Wait for the automatically scheduled hero strike (totalEvents >= 2).
  await page.waitForFunction(() => window.__app.state().totalEvents >= 2, null, { timeout: 12000 });
  const auto = await page.evaluate(() => window.__app.state());
  assert.ok(auto.event && auto.event.id < 2000, 'auto event is the scheduled one');
  assert.equal(auto.event.slot, 'hero');
  ok('automatic scheduler fired the hero discharge (second event)', `event=${auto.event.id} slot=${auto.event.slot} at t=${auto.time.toFixed(2)}s`);

  // Auto toggle off: nextAutoIn must become null and UI reflects it.
  await page.click('#btnAuto');
  const autoOff = await page.evaluate(() => ({ s: window.__app.state(), pressed: document.getElementById('btnAuto').getAttribute('aria-pressed') }));
  assert.equal(autoOff.s.auto, false);
  assert.equal(autoOff.s.nextAutoIn, null);
  assert.equal(autoOff.pressed, 'false');
  await sleep(350);
  const autoOffState = await page.evaluate(() => window.__app.state());
  assert.equal(autoOffState.auto, false);
  ok('auto-tour toggle pauses the scheduler and clears the countdown');
  await page.click('#btnAuto');
  const autoOn = await page.evaluate(() => window.__app.state());
  assert.equal(autoOn.auto, true);
  assert.ok(autoOn.nextAutoIn !== null && autoOn.nextAutoIn > 0);
  ok('auto-tour resumes with a new countdown', `next in ${autoOn.nextAutoIn.toFixed(1)}s`);

  // Sound toggle (Web Audio unlocked by the click gesture).
  await page.click('#btnSound');
  await sleep(700);
  const snd = await page.evaluate(() => ({ s: window.__app.state(), pressed: document.getElementById('btnSound').getAttribute('aria-pressed'), label: document.querySelector('#btnSound small').textContent }));
  assert.equal(snd.s.sound, true, 'sound enabled');
  assert.equal(snd.pressed, 'true');
  assert.equal(snd.label, 'ON');
  ok('procedural thunder audio enables from user click');
  await page.click('#btnSound');
  await sleep(250);
  const sndOff = await page.evaluate(() => window.__app.state());
  assert.equal(sndOff.sound, false);

  // Live view buttons (tele then close then ridge).
  await page.evaluate(() => window.__app.trigger({ seed: 777, slot: 'hero', hold: false }));
  await page.click('.seg-btn[data-view="tele"]');
  await sleep(1500);
  const vt = await page.evaluate(() => window.__app.state());
  assert.equal(vt.view, 'tele');
  assert.ok(Math.abs(vt.camera.position[2] - 24) < 0.9);
  await page.click('.seg-btn[data-view="close"]');
  await sleep(1500);
  const vc = await page.evaluate(() => window.__app.state());
  assert.equal(vc.view, 'close');
  assert.ok(Math.abs(vc.camera.position[2] - 26) < 0.9);
  ok('live view switching tele -> close moves the camera', `tele z=${vt.camera.position[2].toFixed(1)} close z=${vc.camera.position[2].toFixed(1)}`);

  // Keyboard: Space triggers (blur any focused button first so the canvas receives it).
  await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); });
  const evBefore = await page.evaluate(() => window.__app.state().totalEvents);
  await page.keyboard.press('Space');
  await sleep(180);
  const kSpace = await page.evaluate(() => window.__app.state());
  assert.ok(kSpace.totalEvents === evBefore + 1, 'Space triggers a new event');
  assert.ok(kSpace.event.id >= 2000, 'keyboard event is manual');
  ok('Space key triggers a manual discharge');

  // Keyboard toggles: S (slow), H (panel), M (sound).
  await page.keyboard.press('KeyS');
  assert.ok(Math.abs((await page.evaluate(() => window.__app.state().slow)) - 0.16) < 1e-6);
  await page.keyboard.press('KeyS');
  assert.equal(await page.evaluate(() => window.__app.state().slow), 1);
  await page.keyboard.press('KeyH');
  await sleep(500);
  assert.equal(await page.evaluate(() => window.__app.state().panel), false);
  await page.keyboard.press('KeyH');
  await sleep(500);
  assert.equal(await page.evaluate(() => window.__app.state().panel), true);
  ok('keyboard shortcuts S (slow), H (panel) work');

  // Frame rate (headless Radeon GPU) and resize.
  await sleep(700);
  const fpsState = await page.evaluate(() => ({ fps: window.__app.state().fps, t: window.__app.state().time }));
  assert.ok(fpsState.fps > 20, 'fps too low: ' + fpsState.fps);
  ok('real-time frame rate', `${fpsState.fps.toFixed(1)} fps at 1600x1000 (headless Edge, dpr=1)`);
  await page.setViewportSize({ width: 1280, height: 800 });
  await sleep(600);
  const resized = await page.evaluate(() => {
    const c = document.getElementById('scene');
    return { w: c.clientWidth, h: c.clientHeight, rw: c.width, rh: c.height, ready: window.__app.state().ready };
  });
  assert.equal(resized.w, 1280);
  assert.equal(resized.h, 800);
  assert.equal(resized.rw, 1280);
  assert.equal(resized.rh, 800);
  assert.equal(resized.ready, true);
  ok('window resize re-sizes canvas and HDR composer');

  assert.deepEqual(logs.filter((l) => l.startsWith('[live]')), [], 'console errors/warnings in live run');
  ok('live run: zero console errors, warnings or 404s');
  await page.close();
}

await browser.close();
console.log('\n' + JSON.stringify({ passed: results.length, checks: results.map((r) => r.name) }, null, 2));
if (logs.length) {
  console.log('LOGS', JSON.stringify(logs, null, 2));
  process.exitCode = 1;
}