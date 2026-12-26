// Deterministic screenshot suite. Requires a running dev/preview server.
// Usage: npm run shots          (BASE=http://127.0.0.1:5186/)
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';

const W = Number(process.env.W || 1600), H = Number(process.env.H || 1000);
const outDir = process.env.OUTDIR || path.resolve(process.cwd(), 'screenshots');
fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(path.join(outDir, 'sequence'), { recursive: true });
const base = process.env.BASE || 'http://127.0.0.1:5186/';
const exe = process.env.EDGE_PATH || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;

const browser = await chromium.launch({
  executablePath: exe, headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-webgl', '--disable-gpu-sandbox', '--hide-scrollbars', '--mute-audio', '--force-device-scale-factor=1'],
});
const logs = [];
function watch(page, tag) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') logs.push(`[${tag}] ${m.type()}: ${m.text().slice(0, 600)}`); });
  page.on('pageerror', (e) => logs.push(`[${tag}] PAGEERROR: ${String(e.stack || e).slice(0, 1200)}`));
  page.on('response', (r) => { if (r.status() >= 400) logs.push(`[${tag}] HTTP ${r.status()}: ${r.url()}`); });
}

async function openPage({ width = W, height = H, query = '' }) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
  const tag = `${width}x${height}${query ? ' ' + query : ''}`;
  watch(page, tag);
  await page.goto(base + '?' + query, { waitUntil: 'load', timeout: 120000 });
  await page.waitForFunction(() => window.__app && (window.__app.ready === true || window.__app.error), null, { timeout: 120000 });
  const err = await page.evaluate(() => window.__app.error);
  if (err) throw new Error('App failed: ' + err);
  await page.evaluate(() => document.fonts.ready);
  // Let the loader veil finish fading (1.05 s CSS transition) before any capture.
  await page.waitForTimeout(1250);
  return page;
}

async function grab(page, out, t, { view = null, settle = 320, evalBefore = null } = {}) {
  if (view) {
    await page.evaluate((v) => window.__app.setView(v), view);
    await page.waitForTimeout(220);
  }
  if (t !== null && t !== undefined) await page.evaluate((tt) => window.__app.seek(tt), t);
  if (evalBefore) await page.evaluate(evalBefore);
  await page.waitForTimeout(settle);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: path.join(outDir, out), timeout: 120000 });
  return page.evaluate(() => window.__app.state());
}

const want = (name) => !only || only.some((k) => name.includes(k));
const report = [];
const logShot = (out, st, extra = '') => {
  report.push({ out, phase: st.phase, time: +st.time.toFixed(3), exposureEV: +st.exposureEV.toFixed(2), view: st.view, ...(extra ? { extra } : {}) });
  console.log('SHOT', out, 'phase=' + st.phase, 't=' + st.time.toFixed(3), 'EV=' + st.exposureEV.toFixed(2), 'view=' + st.view, 'geo#' + st.activeGeometryId, extra);
};

// ---- UI-edition hero sequence (1600x1000) -----------------------------------
if (want('01')) {
  const page = await openPage({ query: 'seed=20261225&freeze=1&t=0&dpr=1' });
  const plan = await page.evaluate(() => window.__app.planFor(0));
  logShot('01-standby.png', await grab(page, '01-standby.png', 0.62), 'nextAuto=' + ((await page.evaluate(() => window.__app.state())).nextAutoIn).toFixed(1));
  logShot('02-stepped-leader.png', await grab(page, '02-stepped-leader.png', plan.start + plan.leaderDuration * 0.82, { settle: 420 }));
  logShot('03-return-stroke-1.png', await grab(page, '03-return-stroke-1.png', plan.firstPeak + 0.014, { settle: 420 }));
  logShot('04-return-stroke-2.png', await grab(page, '04-return-stroke-2.png', plan.peaks[1] + 0.014, { settle: 420 }));
  logShot('05-return-stroke-3.png', await grab(page, '05-return-stroke-3.png', plan.peaks[2] + 0.014, { settle: 420 }));
  logShot('06-afterglow.png', await grab(page, '06-afterglow.png', plan.lastPeak + 0.42, { settle: 420 }));
  await page.close();
}

// ---- Clean hero frames, alternative views and the near strike ---------------
if (want('07') || want('sequence')) {
  const page = await openPage({ query: 'seed=20261225&freeze=1&t=0&dpr=1&ui=0' });
  const plan = await page.evaluate(() => window.__app.planFor(0));
  if (want('07')) {
    logShot('07-hero-first-stroke-clean.png', await grab(page, '07-hero-first-stroke-clean.png', plan.firstPeak + 0.015, { settle: 360 }));
    logShot('08-idle-clean.png', await grab(page, '08-idle-clean.png', 0.8, { settle: 320 }));
    logShot('09-telephoto-leader.png', await grab(page, '09-telephoto-leader.png', plan.start + plan.leaderDuration * 0.86, { view: 'tele', settle: 500 }));
    logShot('10-telephoto-return.png', await grab(page, '10-telephoto-return.png', plan.firstPeak + 0.015, { view: 'tele', settle: 360 }));
    logShot('11-low-angle-return.png', await grab(page, '11-low-angle-return.png', plan.peaks[1] + 0.014, { view: 'close', settle: 360 }));
    const ev3 = (await page.evaluate(() => window.__app.schedule(3, 1)))[0];
    logShot('12-near-strike.png', await grab(page, '12-near-strike.png', ev3.firstPeak + 0.015, { view: 'ridge', settle: 420 }), 'event slot=' + ev3.slot + ' at ' + ev3.x.toFixed(1) + ',' + ev3.z.toFixed(1));
  }
  // Contact-sheet frames: leader, touchdown, every stroke peak, valley, afterglow.
  const valley = (plan.peaks[0] + plan.peaks[1]) / 2;
  const frames = [
    ['00', 'Stepped leader', plan.start + plan.leaderDuration * 0.62],
    ['01', 'Attachment · ignition', plan.attachTime + 0.01],
    ['02', 'Return stroke I', plan.firstPeak + 0.012],
    ['03', 'Valley · eye adapts', valley],
    ['04', 'Return stroke II', plan.peaks[1] + 0.012],
    ['05', 'Return stroke III', plan.peaks[2] + 0.012],
    ['06', 'Return stroke IV', plan.peaks[3] + 0.012],
    ['07', 'Afterglow', plan.lastPeak + 0.48],
  ];
  const meta = [];
  if (want('sequence')) {
    await page.evaluate((v) => window.__app.setView(v), 'ridge');
    await page.waitForTimeout(200);
    for (const [id, label, t] of frames) {
      const st = await grab(page, `sequence/frame-${id}.png`, t, { settle: 240 });
      meta.push({ id, label, t: +t.toFixed(3), phase: st.phase, exposureEV: +st.exposureEV.toFixed(2), flash: +st.flash.toFixed(2), cloudGlow: +st.cloudGlow.toFixed(2), shake: +st.cameraShake.toFixed(2), geometryId: st.activeGeometryId, buildCount: st.channelBuildCount, replayCount: st.strokeReplayCount });
    }
    fs.writeFileSync(path.join(outDir, 'sequence', 'frames.json'), JSON.stringify(meta, null, 2));
    console.log('SEQUENCE frames captured:', meta.map((m) => `${m.id}:${m.phase}:EV${m.exposureEV}`).join(' '));
  }
  await page.close();
}

// ---- Wide desktop layout -----------------------------------------------------
if (want('13')) {
  const page = await openPage({ width: 1920, height: 1080, query: 'seed=20261225&freeze=1&t=0&dpr=1' });
  const plan = await page.evaluate(() => window.__app.planFor(0));
  logShot('13-wide-1920-return.png', await grab(page, '13-wide-1920-return.png', plan.firstPeak + 0.014, { settle: 420 }));
  await page.close();
}

// ---- Mobile layout (390x844) -------------------------------------------------
if (want('14')) {
  const page = await openPage({ width: 390, height: 844, query: 'seed=20261225&freeze=1&t=0&dpr=1' });
  const plan = await page.evaluate(() => window.__app.planFor(0));
  logShot('14-mobile-standby.png', await grab(page, '14-mobile-standby.png', 0.62, { settle: 420 }));
  logShot('15-mobile-return.png', await grab(page, '15-mobile-return.png', plan.firstPeak + 0.014, { settle: 420 }));
  logShot('16-mobile-stepped-leader.png', await grab(page, '16-mobile-stepped-leader.png', plan.start + plan.leaderDuration * 0.8, { settle: 420 }));
  await page.close();
}

await browser.close();
fs.writeFileSync(path.join(outDir, 'shots-report.json'), JSON.stringify({ generatedAt: new Date().toISOString(), viewport: `${W}x${H}`, shots: report, logs }, null, 2));
console.log(JSON.stringify({ shots: report.length, logs: logs.slice(0, 20), errors: logs.length }));
if (logs.length) process.exitCode = 1;