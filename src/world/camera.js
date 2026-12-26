// Camera rig: three compositions, drag-to-orbit within gentle limits, wheel
// zoom, handheld breathing and flash-driven multi-frequency camera shake.

import * as THREE from 'three';
import { clamp, lerp } from './noise.js';

const PRESET_DEFS = {
  ridge: { pos: [0, 4.7, 52], target: [0, 22.0, -50], fov: 48 },
  tele: { pos: [-3.5, 4.5, 24], target: [0, 22.5, -60], fov: 35 },
  close: { pos: [12.5, 2.3, 26], target: [-6.0, 24.0, -50], fov: 52 },
};

export class CameraRig {
  constructor(camera, heightAt) {
    this.camera = camera;
    this.heightAt = heightAt;
    this.mode = 'ridge';
    this.user = { yaw: 0, pitch: 0, zoom: 1 };
    this.cur = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 48 };
    this.base = { pos: new THREE.Vector3(), target: new THREE.Vector3(), fov: 48 };
    this.shake = 0;
    this.lastOffsets = { x: 0, y: 0, roll: 0, pitch: 0, yaw: 0 };
    this._pos = new THREE.Vector3();
    this._target = new THREE.Vector3();
    this._offset = new THREE.Vector3();
    this._up = new THREE.Vector3(0, 1, 0);
    this.setPreset('ridge', true);
  }

  presetPosition(mode) {
    const p = PRESET_DEFS[mode];
    const yBase = this.heightAt(p.pos[0], p.pos[2]);
    return {
      pos: new THREE.Vector3(p.pos[0], yBase + p.pos[1], p.pos[2]),
      target: new THREE.Vector3(p.target[0], p.target[1], p.target[2]),
      fov: p.fov,
    };
  }

  setPreset(mode, immediate = false) {
    if (!PRESET_DEFS[mode]) mode = 'ridge';
    this.mode = mode;
    this.user.yaw = 0;
    this.user.pitch = 0;
    this.user.zoom = 1;
    if (immediate) {
      const p = this.presetPosition(mode);
      this.cur.pos.copy(p.pos);
      this.cur.target.copy(p.target);
      this.cur.fov = p.fov;
    }
  }

  resetOrbit() {
    this.user.yaw = 0;
    this.user.pitch = 0;
    this.user.zoom = 1;
  }

  orbitBy(dx, dy) {
    // Drag right rotates the view to the left (grab-the-scene feel).
    this.user.yaw = clamp(this.user.yaw - dx * 0.0034, -0.62, 0.62);
    this.user.pitch = clamp(this.user.pitch + dy * 0.0024, -0.16, 0.22);
  }

  zoomBy(delta) {
    this.user.zoom = clamp(this.user.zoom * Math.exp(delta * 0.00085), 0.66, 1.36);
  }

  /** Desired pose from the preset + user orbit offsets. */
  computeGoal() {
    const p = this.presetPosition(this.mode);
    const off = this._offset.copy(p.pos).sub(p.target);
    // Orbit around the look-at target.
    off.applyAxisAngle(this._up, this.user.yaw);
    // Pitch is applied around the camera's local right vector.
    const right = new THREE.Vector3().crossVectors(off, this._up).normalize();
    off.applyAxisAngle(right, this.user.pitch);
    off.multiplyScalar(this.user.zoom);
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    // Narrow portrait screens get a wider lens and a slightly longer lens-to-subject distance.
    const portrait = clamp((0.85 - aspect) / 0.42, 0, 1);
    off.multiplyScalar(1 + 0.14 * portrait);
    return {
      pos: this._pos.copy(p.target).add(off),
      target: this._target.copy(p.target),
      fov: p.fov + portrait * 10.5,
    };
  }

  /**
   * Update the camera.
   * @param {number} dt seconds
   * @param {{time:number, excitation:number, proximity:number, theta:number}} shake
   * @param {boolean} immediate snap preset transition
   */
  update(dt, shake, immediate = false) {
    const goal = this.computeGoal();
    const k = immediate ? 1 : 1 - Math.exp(-dt * 5.2);
    this.cur.pos.lerp(goal.pos, k);
    this.cur.target.lerp(goal.target, k);
    this.cur.fov = lerp(this.cur.fov, goal.fov, k);

    this.base.pos.copy(this.cur.pos);
    this.base.target.copy(this.cur.target);
    this.base.fov = this.cur.fov;

    const cam = this.camera;
    cam.position.copy(this.cur.pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(this.cur.target);

    const t = shake.time;
    const theta = shake.theta;
    const s = (shake.excitation || 0) * (shake.proximity ?? 1);
    this.shake = s;

    // Impact shake: three incommensurate frequencies per axis; the envelope
    // already rings down from shakeExcitation(). A small directional kick on
    // each stroke sells the pressure wave hitting the tripod.
    const sx = (Math.sin(t * 73.2 + theta) * 0.60 + Math.sin(t * 121.7 + 1.3 + theta * 2.0) * 0.40) * 0.115 * s;
    const sy = (Math.sin(t * 89.1 + 2.1 + theta) * 0.55 + Math.sin(t * 143.9 + 0.4) * 0.45) * 0.090 * s;
    const roll = (Math.sin(t * 61.4 + 0.8 + theta) * 0.62 + Math.sin(t * 103.9 + 2.6) * 0.38) * 0.0082 * s;
    const pitchOff = Math.sin(t * 79.3 + 1.7 + theta) * 0.0036 * s;
    const yawOff = Math.sin(t * 67.7 + 4.1 + theta) * 0.0034 * s;
    const kick = -0.085 * s;

    // Idle tripod breathing.
    const hhX = Math.sin(t * 0.71) * 0.032 + Math.sin(t * 1.93 + 1.1) * 0.013;
    const hhY = Math.cos(t * 0.53) * 0.024 + Math.sin(t * 1.37 + 0.2) * 0.008;
    const hhRoll = Math.sin(t * 0.41 + 2.0) * 0.0011;
    const hhPitch = Math.sin(t * 0.83 + 0.7) * 0.0006;

    cam.translateX(sx + hhX);
    cam.translateY(sy + hhY + kick);
    cam.rotateZ(roll + hhRoll);
    cam.rotateX(pitchOff + hhPitch);
    cam.rotateY(yawOff);

    cam.fov = this.cur.fov + s * 0.22; // slight lens breath on impact
    cam.updateProjectionMatrix();
    this.lastOffsets = { x: sx + hhX, y: sy + hhY + kick, roll, pitch: pitchOff, yaw: yawOff };

    return { shake: s, offsets: this.lastOffsets };
  }

  /** Distance from the unshaken camera position to a world point. */
  distanceTo(pos) {
    return this.base.pos.distanceTo(pos);
  }
}

export function proximityForEvent(event, camPos, scale = 1) {
  const dx = event.x - camPos.x;
  const dz = event.z - camPos.z;
  const horizontal = Math.hypot(dx, dz);
  return clamp((95 / Math.max(20, horizontal)) * (event.scale ?? 1), 0.55, 1.7) * (scale === 1 ? 1 : 1);
}

export { PRESET_DEFS };