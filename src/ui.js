// DOM overlay: telemetry panel, live pulse graph, phase HUD, and controls.

import { flashHistory, clamp } from './world/lightning-pulse.js';

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];

function fmtClock(t) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `T+ ${String(m).padStart(2, '0')}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}

export class StormUI {
  constructor(handlers) {
    this.h = handlers;
    this.el = {};
    const ids = [
      'ui', 'loader', 'btnTrigger', 'btnAuto', 'btnSlow', 'btnSound', 'btnPanel',
      'eventHud', 'hudKicker', 'hudTitle', 'hudSub', 'hudDesc', 'hudPips',
      'tPhaseNo', 'tPhase', 'tPhaseEn', 'tExposure', 'mNodes', 'mBranches', 'mStrokes',
      'pulseGraph', 'clockReadout', 'nextReadout', 'telemetry', 'toast',
    ];
    for (const id of ids) this.el[id] = document.getElementById(id);
    this.segBtns = Array.from(document.querySelectorAll('.seg-btn'));
    this._cache = new Map();
    this._toastTimer = 0;
    this._fireTimer = 0;
    this._lastGraph = 0;
    this._pipCount = -1;
    this._hudClass = '';
    this._bind();
  }

  _bind() {
    const e = this.el;
    e.btnTrigger.addEventListener('click', () => {
      this.fireButtonFeedback();
      this.h.onTrigger?.();
    });
    e.btnAuto.addEventListener('click', () => this.h.onAutoToggle?.());
    e.btnSlow.addEventListener('click', () => this.h.onSlowToggle?.());
    e.btnSound.addEventListener('click', () => this.h.onSoundToggle?.());
    e.btnPanel.addEventListener('click', () => this.h.onPanelToggle?.());
    for (const btn of this.segBtns) {
      btn.addEventListener('click', () => this.h.onView?.(btn.dataset.view));
    }
    e.telemetry.addEventListener('transitionend', () => { if (this._lastModel) this._drawGraph(this._lastModel, true); });
  }

  fireButtonFeedback() {
    const b = this.el.btnTrigger;
    b.classList.remove('is-firing');
    // Restart the CSS animation.
    void b.offsetWidth;
    b.classList.add('is-firing');
    clearTimeout(this._fireTimer);
    this._fireTimer = setTimeout(() => b.classList.remove('is-firing'), 420);
  }

  finishLoading() {
    document.body.classList.add('is-ready');
    this.el.loader.classList.add('is-done');
  }

  setUI(on) {
    this.el.ui.classList.toggle('ui-off', !on);
  }

  setPanel(open) {
    this.el.ui.classList.toggle('panel-hidden', !open);
    this.el.btnPanel.setAttribute('aria-pressed', open ? 'true' : 'false');
  }

  setAuto(on) {
    this.el.btnAuto.classList.toggle('is-on', on);
    this.el.btnAuto.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  setSlow(on, factor = 0.16) {
    this.el.btnSlow.classList.toggle('is-on', on);
    this.el.btnSlow.setAttribute('aria-pressed', on ? 'true' : 'false');
    const small = this.el.btnSlow.querySelector('small');
    if (small) small.textContent = on ? `${factor}×` : '0.16×';
  }

  setSound(on, supported = true) {
    this.el.btnSound.classList.toggle('is-on', on);
    this.el.btnSound.setAttribute('aria-pressed', on ? 'true' : 'false');
    const small = this.el.btnSound.querySelector('small');
    if (small) small.textContent = !supported ? 'N/A' : on ? 'ON' : 'OFF';
  }

  setView(mode) {
    for (const btn of this.segBtns) btn.classList.toggle('is-active', btn.dataset.view === mode);
  }

  toast(message, ms = 2200) {
    const t = this.el.toast;
    t.textContent = message;
    t.classList.add('is-show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => t.classList.remove('is-show'), ms);
  }

  _set(key, el, value) {
    if (this._cache.get(key) === value) return;
    this._cache.set(key, value);
    el.textContent = value;
  }

  _setClass(key, el, value) {
    if (this._cache.get(key) === value) return;
    this._cache.set(key, value);
    el.className = value;
  }

  ensurePips(count) {
    if (this._pipCount === count) return;
    this._pipCount = count;
    const box = this.el.hudPips;
    box.innerHTML = '';
    if (!count) {
      box.classList.add('is-empty');
      for (let i = 0; i < 5; i++) {
        const pip = document.createElement('span');
        pip.className = 'pip';
        pip.innerHTML = '<i></i>';
        box.appendChild(pip);
      }
      return;
    }
    box.classList.remove('is-empty');
    for (let i = 0; i < count; i++) {
      const pip = document.createElement('span');
      pip.className = 'pip';
      pip.innerHTML = '<i></i>';
      box.appendChild(pip);
    }
  }

  /**
   * @param {object} m view model:
   *   time, auto, slow, mode, nextAuto, event, channel, plan, pulse, exposure, baseExposure, everEvent
   */
  update(m, forceGraph = false) {
    const e = this.el;
    const plan = m.plan;
    const channel = m.channel;
    const pulse = m.pulse;
    const active = !!(plan && pulse && pulse.active);

    // ---- toolbar / meta ---------------------------------------------------
    this._set('clock', e.clockReadout, fmtClock(m.time));
    let nextText;
    if (!m.auto) nextText = '自动巡演已暂停';
    else if (m.nextAuto != null) nextText = `下一次放电 ${Math.max(0, m.nextAuto).toFixed(1).padStart(4, '0')}s`;
    else nextText = '等待新的放电';
    this._set('next', e.nextReadout, nextText);

    // ---- exposure & stats -------------------------------------------------
    const ev = Math.log2(Math.max(0.05, m.exposure) / Math.max(0.05, m.baseExposure));
    const evText = `${ev < -0.04 ? '−' : ev > 0.04 ? '+' : ''}${Math.abs(ev).toFixed(1)} EV`;
    this._set('ev', e.tExposure, evText);
    this._set('nodes', e.mNodes, channel ? String(channel.mainNodeCount) : '—');
    this._set('branches', e.mBranches, channel ? String(channel.branchCount) : '—');
    this._set('strokes', e.mStrokes, plan ? String(plan.strokeCount) : '—');

    // ---- phase copy -------------------------------------------------------
    let hudClass = 'event-hud phase-idle';
    let title = 'Standby';
    let sub = '待机';
    let kicker = '当前状态 · STANDBY';
    let desc;
    let tNo = '—';
    let tPhase = '等待放电';
    let tPhaseEn = 'STANDBY';
    let accent = '#8ea6d2';

    if (!active) {
      if (m.nextAuto != null && m.auto) {
        desc = `下一次自动放电约在 ${Math.max(0, m.nextAuto).toFixed(1)} 秒后抵达。按空格可立即触发。`;
      } else {
        desc = '自动巡演已暂停。按空格或「触发闪电」开始一次放电。';
      }
      // If a previous event finished, keep its telemetry visible but dimmed.
      if (plan && m.time > plan.endTime) {
        for (const pip of e.hudPips.children) {
          pip.classList.remove('is-current');
          const bar = pip.firstElementChild;
          if (bar) bar.style.width = '100%';
        }
        e.hudPips.style.opacity = '0.42';
      } else {
        e.hudPips.style.opacity = '';
      }
    } else if (pulse.phase === 'leader') {
      hudClass = 'event-hud phase-leader';
      title = 'Stepped Leader';
      sub = '先导下行';
      kicker = `当前放电 · EVENT #${String((m.event?.id ?? 0) + 1).padStart(4, '0')} · SEED ${String(m.event?.seed ?? 0).slice(-6)}`;
      desc = '先导自云底逐级击穿空气，主干与分叉沿下行的击穿前沿依次显形。';
      tNo = 'L';
      tPhase = '先导下行';
      tPhaseEn = 'STEPPED LEADER';
      accent = '#8fb3ff';
      e.hudPips.style.opacity = '0.55';
    } else if (pulse.phase === 'return') {
      const idx = Math.max(0, pulse.dominantStroke);
      const rn = ROMAN[idx] || String(idx + 1);
      hudClass = 'event-hud phase-return';
      title = `Return Stroke ${rn}`;
      sub = `第 ${idx + 1} / ${plan.strokeCount} 次回击`;
      kicker = `当前放电 · EVENT #${String((m.event?.id ?? 0) + 1).padStart(4, '0')} · SEED ${String(m.event?.seed ?? 0).slice(-6)}`;
      desc = `回击沿同一电离通道自地面向云底回窜，第 ${idx + 1} / ${plan.strokeCount} 次脉冲正在点亮分形通道。`;
      tNo = String(idx + 1).padStart(2, '0');
      tPhase = `回击 ${rn}`;
      tPhaseEn = `RETURN STROKE ${rn}`;
      accent = '#eaf2ff';
      e.hudPips.style.opacity = '';
    } else {
      hudClass = 'event-hud phase-afterglow';
      title = 'Afterglow';
      sub = '通道余辉';
      kicker = `放电 #${String((m.event?.id ?? 0) + 1).padStart(4, '0')} · AFTERGLOW`;
      desc = '回击结束，通道余辉正快速衰减；同一几何通道等待下一次回击或新的放电。';
      tNo = 'AG';
      tPhase = '通道余辉';
      tPhaseEn = 'AFTERGLOW';
      accent = '#8ca7d9';
      e.hudPips.style.opacity = '0.8';
    }

    this._setClass('hudClass', e.eventHud, hudClass);
    this._set('title', e.hudTitle, title);
    this._set('sub', e.hudSub, sub);
    this._set('kicker', e.hudKicker, kicker);
    this._set('desc', e.hudDesc, desc);
    this._set('tNo', e.tPhaseNo, tNo);
    this._set('tPhase', e.tPhase, tPhase);
    this._set('tPhaseEn', e.tPhaseEn, tPhaseEn);
    if (this._cache.get('accent') !== accent) {
      this._cache.set('accent', accent);
      e.tPhaseNo.style.color = accent;
    }

    // ---- stroke pips ------------------------------------------------------
    this.ensurePips(plan ? plan.strokeCount : 0);
    const pips = e.hudPips.children;
    if (plan && pips.length) {
      const t = m.time;
      for (let i = 0; i < pips.length; i++) {
        const s = plan.strokes[i];
        let width = 0;
        if (active) {
          if (t >= s.t0) {
            const span = Math.max(0.08, s.attack + s.decay * 1.7);
            width = clamp((t - s.t0) / span, 0, 1) * 100;
          }
        } else if (t > s.t0) {
          width = 100;
        }
        pips[i].firstElementChild.style.width = width.toFixed(1) + '%';
        const isCurrent = active && pulse.phase === 'return' && pulse.dominantStroke === i;
        pips[i].classList.toggle('is-current', isCurrent);
      }
    }

    this._lastModel = m;
    this._drawGraph(m, forceGraph);
  }

  _drawGraph(m, force = false) {
    const canvas = this.el.pulseGraph;
    if (!canvas) return;
    const now = performance.now();
    if (!force && now - this._lastGraph < 34) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    this._lastGraph = now;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = Math.round(rect.width * dpr);
    const H = Math.round(rect.height * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = rect.width;
    const h = rect.height;
    ctx.clearRect(0, 0, w, h);

    const plan = m.plan;
    const t = m.time;
    const top = 10;
    const bottom = h - 9;

    // faint horizontal guide lines
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(180, 204, 255, 0.085)';
    for (const f of [0.25, 0.5, 0.75, 1.0]) {
      const y = Math.round(bottom - (bottom - top) * f) + 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!plan) {
      ctx.strokeStyle = 'rgba(160, 185, 235, 0.32)';
      ctx.beginPath();
      ctx.moveTo(0, bottom + 0.5);
      ctx.lineTo(w, bottom + 0.5);
      ctx.stroke();
      // tiny sleeping pulse dots
      ctx.fillStyle = 'rgba(170, 194, 240, 0.4)';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(w * 0.5 + (i - 1) * 6, bottom - 5, 1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(186, 204, 238, 0.45)';
      ctx.font = '8px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('NO DISCHARGE · STANDBY', w * 0.5, 16);
      return;
    }

    const active = !!(m.pulse && m.pulse.active);
    const ended = t > plan.endTime;
    const t0 = plan.startTime - 0.045;
    const t1 = plan.endTime;
    const X = (tt) => ((tt - t0) / (t1 - t0)) * w;

    const N = Math.max(180, Math.round(w * 1.15));
    const vals = new Array(N + 1);
    let vmax = 1.0;
    for (let i = 0; i <= N; i++) {
      const tt = t0 + ((t1 - t0) * i) / N;
      const v = flashHistory(plan, tt);
      vals[i] = v;
      if (v > vmax) vmax = v;
    }
    vmax *= 1.08;
    const Y = (v) => bottom - clamp(v / vmax, 0, 1.06) * (bottom - top);

    // Leader phase band.
    ctx.fillStyle = 'rgba(105, 140, 235, 0.075)';
    ctx.fillRect(X(plan.startTime), top - 3, Math.max(1, X(plan.attachTime) - X(plan.startTime)), bottom - top + 3);
    ctx.fillStyle = 'rgba(150, 178, 240, 0.46)';
    ctx.font = '7px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('LEADER', X(plan.startTime) + 4, top + 2);

    // Future waveform, dim.
    ctx.beginPath();
    ctx.moveTo(X(t0), bottom);
    for (let i = 0; i <= N; i++) ctx.lineTo(X(t0 + ((t1 - t0) * i) / N), Y(vals[i]));
    ctx.lineTo(X(t1), bottom);
    ctx.closePath();
    ctx.fillStyle = 'rgba(110, 142, 224, 0.085)';
    ctx.fill();

    // Waveform trace (future dim / past brighter).
    const cursorT = clamp(t, t0, t1);
    const drawCurve = (from, to, style, lw, fillBottom, fillStyle) => {
      const i0 = Math.max(0, Math.floor(((from - t0) / (t1 - t0)) * N));
      const i1 = Math.min(N, Math.ceil(((to - t0) / (t1 - t0)) * N));
      if (i1 <= i0) return;
      ctx.beginPath();
      if (fillBottom) {
        ctx.moveTo(X(t0 + ((t1 - t0) * i0) / N), bottom);
        for (let i = i0; i <= i1; i++) ctx.lineTo(X(t0 + ((t1 - t0) * i) / N), Y(vals[i]));
        ctx.lineTo(X(t0 + ((t1 - t0) * i1) / N), bottom);
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.fill();
      }
      ctx.beginPath();
      for (let i = i0; i <= i1; i++) {
        const x = X(t0 + ((t1 - t0) * i) / N);
        const y = Y(vals[i]);
        if (i === i0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = style;
      ctx.lineWidth = lw;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.stroke();
    };

    const dim = ended ? 0.46 : 1.0;
    if (!active) {
      // completed or idle: full trace, gently dimmed
      ctx.save();
      ctx.globalAlpha = dim;
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      grad.addColorStop(0, 'rgba(136, 170, 255, 0.42)');
      grad.addColorStop(1, 'rgba(110, 140, 224, 0.04)');
      drawCurve(t0, t1, 'rgba(155, 186, 255, 0.42)', 1.2, true, grad);
      drawCurve(t0, t1, 'rgba(208, 224, 255, 0.92)', 1.45, false);
      for (let i = 0; i < plan.strokes.length; i++) {
        const s = plan.strokes[i];
        const sx = X(s.peakTime);
        const sy = Y(flashHistory(plan, s.peakTime));
        ctx.fillStyle = 'rgba(236, 244, 255, 0.9)';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.1, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    // Future trace.
    if (cursorT < t1 - 0.002) {
      drawCurve(cursorT, t1, 'rgba(150, 178, 240, 0.38)', 1.15, false);
    }
    // Past trace + area fill.
    if (cursorT > t0 + 0.002) {
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      grad.addColorStop(0, 'rgba(136, 170, 255, 0.46)');
      grad.addColorStop(1, 'rgba(110, 140, 224, 0.045)');
      const curI = Math.min(N, Math.max(0, Math.round(((cursorT - t0) / (t1 - t0)) * N)));
      // partial fill up to cursor by interpolating the current value
      ctx.beginPath();
      ctx.moveTo(X(t0), bottom);
      for (let i = 0; i <= curI; i++) {
        ctx.lineTo(X(t0 + ((t1 - t0) * i) / N), Y(vals[i]));
      }
      const cv = flashHistory(plan, cursorT);
      ctx.lineTo(X(cursorT), Y(cv));
      ctx.lineTo(X(cursorT), bottom);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      drawCurve(t0, cursorT, 'rgba(224, 237, 255, 0.96)', 1.65, false);
    }

    // Stroke peak markers and cursor.
    const cv = flashHistory(plan, cursorT);
    for (let i = 0; i < plan.strokes.length; i++) {
      const s = plan.strokes[i];
      if (s.peakTime > cursorT) break;
      const px = X(s.peakTime);
      const py = Y(flashHistory(plan, s.peakTime));
      ctx.strokeStyle = 'rgba(196, 214, 255, 0.18)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(px) + 0.5, py + 4);
      ctx.lineTo(Math.round(px) + 0.5, bottom);
      ctx.stroke();
      ctx.fillStyle = '#eef4ff';
      ctx.beginPath();
      ctx.arc(px, py, 2.0, 0, Math.PI * 2);
      ctx.fill();
    }
    const cx = X(cursorT);
    const cy = Y(cv);
    ctx.strokeStyle = 'rgba(236, 245, 255, 0.55)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(cx) + 0.5, top - 4);
    ctx.lineTo(Math.round(cx) + 0.5, bottom);
    ctx.stroke();
    const glowR = 3.2 + 3.0 * clamp(cv, 0, 1);
    const halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, glowR * 3.3);
    halo.addColorStop(0, 'rgba(226, 238, 255, 0.95)');
    halo.addColorStop(0.3, 'rgba(150, 186, 255, 0.55)');
    halo.addColorStop(1, 'rgba(110, 150, 255, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, glowR * 3.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.3, 0, Math.PI * 2);
    ctx.fill();
  }
}