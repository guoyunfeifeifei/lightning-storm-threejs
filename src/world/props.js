// Hand-built storm valley props: wind-bent bare trees, a split-rail fence,
// a distant farmhouse with one warm window, rocks, grass tufts and a utility
// pole line. Everything casts/receives real shadows from the lightning light.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { terrainHeight } from './terrain.js';
import { createRng } from './lightning-generator.js';

const UP = new THREE.Vector3(0, 1, 0);

function addLimb(arr, p0, p1, r0, r1, radial) {
  const dir = new THREE.Vector3().subVectors(p1, p0);
  const len = dir.length();
  if (len < 1e-4) return;
  const geo = new THREE.CylinderGeometry(Math.max(r1, 0.004), Math.max(r0, 0.004), len, radial, 1, true);
  geo.translate(0, len * 0.5, 0);
  const q = new THREE.Quaternion().setFromUnitVectors(UP, dir.clone().normalize());
  geo.applyQuaternion(q);
  geo.translate(p0.x, p0.y, p0.z);
  arr.push(geo);
}

function perpAxis(d, rng) {
  let a = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5);
  a.addScaledVector(d, -a.dot(d));
  if (a.lengthSq() < 1e-5) a.set(1, 0, 0).addScaledVector(d, -d.x);
  return a.normalize();
}

function buildTreeGeometry(seed, height, lean, depthMax = 5) {
  const rng = createRng(seed);
  const parts = [];
  const wind = new THREE.Vector3(lean, 0, -0.05);
  const maxY = height * 1.12;

  function limb(p, dir, len, r0, r1, depth, radial) {
    const segCount = depth >= 4 ? 4 : 3;
    let cur = p.clone();
    const d = dir.clone().normalize();
    const segLen = len / segCount;
    for (let s = 0; s < segCount; s++) {
      d.addScaledVector(wind, 0.085 + 0.035 * depth);
      d.x += (rng() - 0.5) * 0.11;
      d.z += (rng() - 0.5) * 0.09;
      d.y -= depth <= 1 ? 0.045 : 0.008;
      d.normalize();
      const next = cur.clone().addScaledVector(d, segLen);
      const ra = THREE.MathUtils.lerp(r0, r1, s / segCount);
      const rb = THREE.MathUtils.lerp(r0, r1, (s + 1) / segCount);
      addLimb(parts, cur, next, ra, rb, radial);
      cur = next;
    }
    if (depth <= 0 || cur.y > maxY) return;
    // Main continuation + side limbs, with the crown swept downwind.
    const children = depth >= 4 ? (rng() < 0.55 ? 3 : 2) : (rng() < 0.62 ? 2 : 1);
    for (let c = 0; c < children; c++) {
      const axis = perpAxis(d, rng);
      const isLeader = c === 0;
      let ang = isLeader ? 0.22 + rng() * 0.26 : 0.5 + rng() * 0.52;
      const nd = d.clone().applyAxisAngle(axis, ang);
      // Side limbs should visibly fork away from the parent line.
      nd.addScaledVector(axis, isLeader ? 0.0 : (c % 2 ? 0.12 : -0.12));
      nd.x += lean * (depth >= 3 ? 0.34 : 0.25);
      nd.y += depth >= 2 ? 0.10 : -0.02 - rng() * 0.12;
      nd.normalize();
      if (nd.y < -0.35) { nd.y = -0.35; nd.normalize(); }
      const cl = len * (0.63 + rng() * 0.15) * (isLeader ? 1.0 : 0.82);
      const childR = r1 * (isLeader ? 0.94 : 0.78);
      limb(cur, nd, cl, childR, childR * (0.52 + rng() * 0.08), depth - 1, depth <= 2 ? 3 : 4);
    }
    // Occasional short broken-off stub for a weather-beaten silhouette.
    if (depth <= 3 && depth >= 1 && rng() < 0.28) {
      const ax = perpAxis(d, rng);
      const nd = d.clone().applyAxisAngle(ax, 0.95 + rng() * 0.35);
      nd.y -= 0.25;
      nd.normalize();
      const stub = cur.clone().addScaledVector(nd, len * 0.22);
      addLimb(parts, cur, stub, r1 * 0.6, r1 * 0.4, 3);
    }
  }

  const baseR = height * 0.031;
  const dir0 = new THREE.Vector3(0.10 + lean * 0.24, 1.0, -0.04).normalize();
  limb(new THREE.Vector3(0, 0, 0), dir0, height * 0.39, baseR, baseR * 0.66, depthMax, 6);
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  merged.computeBoundingSphere();
  return merged;
}

function makeTrees(scene) {
  const bark = new THREE.MeshStandardMaterial({
    color: 0x35261c, roughness: 0.93, metalness: 0.0,
  });
  const defs = [
    // x, z, height, lean, seed, depth
    [-15.8, 9.0, 13.6, 0.42, 101, 5],
    [22.5, 1.5, 11.2, 0.26, 227, 4],
    [-27.5, -17.0, 9.6, 0.34, 311, 4],
    [29.5, -23.0, 10.4, 0.30, 419, 4],
    [-37.0, -38.0, 8.2, 0.24, 521, 4],
    [39.0, -48.0, 9.0, 0.32, 613, 4],
    [-45.0, 3.0, 9.4, 0.36, 733, 4],
    [50.0, -9.0, 8.6, 0.28, 811, 3],
  ];
  const group = new THREE.Group();
  group.name = 'trees';
  const list = [];
  for (const [x, z, h, lean, seed, depth] of defs) {
    const geo = buildTreeGeometry(seed, h, lean, depth);
    const mesh = new THREE.Mesh(geo, bark);
    mesh.position.set(x, terrainHeight(x, z) - 0.04, z);
    mesh.rotation.y = ((seed % 7) - 3) * 0.055;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.name = 'tree-' + seed;
    group.add(mesh);
    list.push(mesh);
  }
  scene.add(group);
  return { group, material: bark, trees: list };
}

function makeFence(scene) {
  const rng = createRng(8081);
  const parts = [];
  const z = 15.0;
  const startX = -44, endX = 48, step = 3.35;
  const postBase = [];
  const addBox = (w, h, d, pos, rotY = 0, rotZ = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0, rotY, rotZ, 'YXZ'));
    m.setPosition(pos.x, pos.y, pos.z);
    g.applyMatrix4(m);
    parts.push(g);
  };
  const xs = [];
  for (let x = startX; x <= endX; x += step) {
    xs.push(x + (rng() - 0.5) * 0.35);
  }
  for (const x of xs) {
    const zz = z + (rng() - 0.5) * 0.22;
    const base = terrainHeight(x, zz);
    const h = 1.25 + (rng() - 0.5) * 0.16;
    // add a slightly crooked top by stacking two boxes
    addBox(0.15, h * 0.6, 0.13, new THREE.Vector3(x, base + h * 0.3, zz), (rng() - 0.5) * 0.1, (rng() - 0.5) * 0.08);
    addBox(0.13, h * 0.42, 0.12, new THREE.Vector3(x + 0.035, base + h * 0.6 + h * 0.2, zz), (rng() - 0.5) * 0.14, 0.06 + (rng() - 0.5) * 0.08);
    postBase.push({ x, z: zz, base, h });
  }
  // rails between neighbors; a few are broken or missing
  for (let i = 0; i < postBase.length - 1; i++) {
    const a = postBase[i], b = postBase[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const span = Math.hypot(dx, dz);
    const rotY = Math.atan2(-dz, dx);
    for (const level of [0.48, 0.92]) {
      if (rng() < 0.12) continue; // missing rail
      const broken = rng() < 0.12;
      const zOff = level === 0.48 ? 0.07 : -0.055;
      if (!broken) {
        const pa = { x: a.x + Math.cos(rotY) * 0.06, y: a.base + a.h * level, z: a.z + zOff };
        const pb = { x: b.x - Math.cos(rotY) * 0.06, y: b.base + b.h * level + (rng() - 0.5) * 0.05, z: b.z + zOff };
        const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, mz = (pa.z + pb.z) / 2;
        const tilt = Math.atan2(pb.y - pa.y, span);
        addBox(span - 0.1, 0.085, 0.075, new THREE.Vector3(mx, my, mz), rotY, tilt);
      } else {
        // one half of the rail, sagging
        const f0 = 0.0, f1 = 0.6 + rng() * 0.22;
        const pa = { x: a.x, y: a.base + a.h * level, z: a.z + zOff };
        const pb = { x: a.x + dx * f1, y: a.base + a.h * (level - 0.08 - rng() * 0.1), z: a.z + dz * f1 + zOff };
        const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2, mz = (pa.z + pb.z) / 2;
        const len = Math.hypot(pb.x - pa.x, pb.y - pa.y, pb.z - pa.z);
        const tilt = Math.atan2(pb.y - pa.y, Math.hypot(pb.x - pa.x, pb.z - pa.z));
        addBox(len, 0.082, 0.074, new THREE.Vector3(mx, my, mz), rotY, tilt);
      }
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  const mat = new THREE.MeshStandardMaterial({ color: 0x3d2e22, roughness: 0.9, metalness: 0 });
  const mesh = new THREE.Mesh(merged, mat);
  mesh.name = 'split-rail-fence';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

function prismRoofGeo(width, depth, eaveY, ridgeY) {
  // Simple gabled roof prism, ridge along X; origin at roof eave height.
  const x0 = -width / 2, x1 = width / 2;
  const z0 = -depth / 2, z1 = depth / 2;
  const r = ridgeY - eaveY;
  const pos = [
    // front slope (z1 side)
    x0, 0, z1, x1, 0, z1, x1, r, 0,
    x0, 0, z1, x1, r, 0, x0, r, 0,
    // back slope (z0 side)
    x1, 0, z0, x0, 0, z0, x0, r, 0,
    x1, 0, z0, x0, r, 0, x1, r, 0,
    // gable ends
    x0, 0, z0, x0, 0, z1, x0, r, 0,
    x1, 0, z1, x1, 0, z0, x1, r, 0,
  ];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function makeFarmhouse(scene) {
  const group = new THREE.Group();
  group.name = 'farmhouse';
  const cx = 21.5, cz = -39.0;
  const base = terrainHeight(cx, cz);
  const W = 8.4, D = 5.6, H = 4.3, roofH = 2.6;
  const wallMat = new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 0.86, metalness: 0.02 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x15171d, roughness: 0.72, metalness: 0.08 });
  const bodies = [];
  const addBox = (w, h, d, x, y, z, ry = 0) => {
    const g = new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Matrix4().makeRotationY(ry);
    m.setPosition(x, y, z);
    g.applyMatrix4(m);
    bodies.push(g);
  };
  // main walls
  addBox(W, H, D, cx, base + H / 2, cz);
  // side annex shed
  addBox(3.0, 2.6, 4.0, cx + W / 2 + 1.4, base + 1.3, cz - 0.6);
  // chimney
  addBox(0.62, 2.6, 0.62, cx - 1.6, base + H + 1.35, cz - 0.9);
  const walls = new THREE.Mesh(mergeGeometries(bodies, false), wallMat);
  for (const g of bodies) g.dispose();
  walls.castShadow = true;
  walls.receiveShadow = true;
  group.add(walls);

  const roofGeo = prismRoofGeo(W + 0.9, D + 0.9, base + H, base + H + roofH);
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.castShadow = true;
  roof.receiveShadow = true;
  roof.material.side = THREE.DoubleSide;
  group.add(roof);
  // Annex mono-pitch roof
  const shedRoof = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.16, 4.5), roofMat);
  shedRoof.position.set(cx + W / 2 + 1.4, base + 2.72, cz - 0.6);
  shedRoof.rotation.z = -0.16;
  shedRoof.castShadow = true;
  group.add(shedRoof);

  // Warm window facing the camera (+z wall) and a second tiny one on the left.
  const winMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(6.2, 2.8, 0.85), toneMapped: false });
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.98), winMat);
  const wx = cx + 1.25, wy = base + 2.38, wz = cz + D / 2 + 0.012;
  win.position.set(wx, wy, wz);
  group.add(win);
  // window mullions
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.8 });
  const mv = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.02, 0.05), frameMat);
  mv.position.set(wx, wy, wz + 0.02);
  group.add(mv);
  const mh = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.055, 0.05), frameMat);
  mh.position.set(wx, wy + 0.05, wz + 0.02);
  group.add(mh);
  // tiny second window
  const win2 = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.55), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 0.7, 0.25), toneMapped: false }));
  win2.position.set(cx - 2.2, base + 2.5, wz);
  group.add(win2);

  // Soft warm halo sprite so the window blooms gently in the rain.
  const halo = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeWarmGlowTexture(), color: 0xff9c52, blending: THREE.AdditiveBlending,
    transparent: true, depthWrite: false, opacity: 0.3, toneMapped: false,
  }));
  halo.position.set(wx, wy, wz + 0.25);
  halo.scale.set(3.2, 2.7, 1);
  group.add(halo);

  const warmLight = new THREE.PointLight(0xff9a50, 7, 22, 2.0);
  warmLight.position.set(wx, wy + 0.2, wz + 1.6);
  group.add(warmLight);

  scene.add(group);
  return { group, warmLight, halo, windowMesh: win, base, x: cx, z: cz };
}

function makeWarmGlowTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.16)');
  g.addColorStop(0.8, 'rgba(255,255,255,0.02)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

function makeRocks(scene) {
  const rng = createRng(5591);
  const count = 46;
  const geo = new THREE.DodecahedronGeometry(1, 0);
  // randomize vertices a little so instances feel like rough fieldstone
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const k = 0.82 + rng() * 0.36;
    pos.setXYZ(i, pos.getX(i) * k, pos.getY(i) * (0.62 + rng() * 0.25), pos.getZ(i) * k);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ color: 0x30353b, roughness: 0.88, metalness: 0.02, flatShading: true });
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'fieldstones';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    let x, z, s;
    // Keep the central sightline mostly clear of large boulders.
    do {
      x = (rng() - 0.5) * 92;
      z = 22 - rng() * 72;
      s = 0.25 + Math.pow(rng(), 2.1) * 1.15;
    } while (Math.abs(x + 2) < 4 + s && z > -64 && z < -20);
    dummy.position.set(x, terrainHeight(x, z) + s * 0.24, z);
    dummy.rotation.set(rng() * 0.4, rng() * Math.PI * 2, rng() * 0.3);
    dummy.scale.set(s * (0.8 + rng() * 0.5), s * (0.65 + rng() * 0.45), s * (0.8 + rng() * 0.5));
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}

function makeGrass(scene) {
  const rng = createRng(4049);
  // Tuft: five tapered, wind-leaning blades as thin triangles.
  const verts = [];
  const blade = (angle, lean, h, w, px, pz) => {
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const tipX = px + lean * ca, tipZ = pz + lean * sa;
    const bx = px - sa * w, bz = pz + ca * w;
    const cx = px + sa * w, cz = pz - ca * w;
    // Two faces (double-sided is set on material too, this adds thickness)
    verts.push(bx, 0, bz, cx, 0, cz, tipX, h, tipZ);
  };
  for (let b = 0; b < 6; b++) {
    const a = (b / 6) * Math.PI * 2 + rng() * 0.8;
    blade(a, 0.05 + rng() * 0.16, 0.28 + rng() * 0.28, 0.014 + rng() * 0.012, (rng() - 0.5) * 0.14, (rng() - 0.5) * 0.14);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    color: 0x3b4d30, roughness: 0.92, metalness: 0, side: THREE.DoubleSide,
  });
  const count = 2600;
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'grass-tufts';
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  for (let i = 0; i < count; i++) {
    let x, z;
    if (i < 1950) {
      x = (rng() - 0.5) * 68;
      z = 12.5 + rng() * 36;
    } else {
      x = (rng() - 0.5) * 120;
      z = -28 + rng() * 46;
    }
    // keep the camera pad clear and avoid dense grass right on the fence line
    if (Math.abs(x) < 2.8 && z > 43) { x += x < 0 ? -4 : 4; }
    const s = 0.75 + rng() * 1.05;
    dummy.position.set(x, terrainHeight(x, z) - 0.015, z);
    dummy.rotation.set(0, rng() * Math.PI * 2, 0);
    dummy.scale.set(s, s * (0.8 + rng() * 0.5), s);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
    const tint = 0.78 + rng() * 0.36;
    col.setRGB(tint, tint * (0.95 + rng() * 0.18), tint * 0.9);
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  scene.add(mesh);
  return mesh;
}

function makeUtilityPoles(scene) {
  const parts = [];
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x27211c, roughness: 0.92 });
  const poles = [
    { x: 35.0, z: -14.0, r: 0.13, top: 8.6 },
    { x: 43.5, z: -60.0, r: 0.12, top: 8.9 },
  ];
  const tops = [];
  for (const p of poles) {
    const base = terrainHeight(p.x, p.z) - 0.2;
    const top = base + p.top;
    addLimb(parts, new THREE.Vector3(p.x, base, p.z), new THREE.Vector3(p.x + 0.25, top, p.z - 0.1), p.r, p.r * 0.62, 6);
    // crossarm
    const armY = top - 0.85;
    addLimb(parts, new THREE.Vector3(p.x - 1.5, armY, p.z - 0.1), new THREE.Vector3(p.x + 1.6, armY + 0.05, p.z - 0.12), 0.075, 0.06, 5);
    tops.push({
      x: p.x, z: p.z - 0.1, armY,
      insulators: [-1.25, 0.0, 1.25].map((dx) => new THREE.Vector3(p.x + dx + 0.1, armY + 0.26, p.z - 0.1)),
    });
    // small insulator pins
    for (const ins of tops[tops.length - 1].insulators) {
      addLimb(parts, new THREE.Vector3(ins.x, armY, ins.z), new THREE.Vector3(ins.x, ins.y, ins.z), 0.055, 0.045, 4);
    }
  }
  // Sagging wires between the two crossarms.
  for (let w = 0; w < 3; w++) {
    const a = tops[0].insulators[w];
    const b = tops[1].insulators[w];
    const N = 16;
    let prev = a.clone();
    for (let i = 1; i <= N; i++) {
      const f = i / N;
      const sag = Math.sin(f * Math.PI) * 1.15;
      const p = new THREE.Vector3().lerpVectors(a, b, f);
      p.y -= sag + 0.18;
      addLimb(parts, prev, p, 0.026, 0.026, 3);
      prev = p;
    }
  }
  const merged = mergeGeometries(parts, false);
  for (const g of parts) g.dispose();
  const mesh = new THREE.Mesh(merged, poleMat);
  mesh.name = 'utility-line';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function createProps(scene) {
  const trees = makeTrees(scene);
  const fence = makeFence(scene);
  const farmhouse = makeFarmhouse(scene);
  const rocks = makeRocks(scene);
  const grass = makeGrass(scene);
  const utility = makeUtilityPoles(scene);
  return { trees, fence, farmhouse, rocks, grass, utility };
}