// Sky, horizon, trees, polytunnels, farm buildings and props around the greenhouse
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROLE } from './minimal.js';

// Distant things carry their light and haze in the vertex colours, so the scene fog and the
// lamps do not reach them. Only the yard props near the greenhouse are lit by the scene.
const TAU = Math.PI * 2;
const HAZE = new THREE.Color(0x1c2236);
const HAZE_WEST = new THREE.Color(0x4a2f33);
const WEST = new THREE.Vector3(-1, 0, -0.35).normalize();
const KEY = new THREE.Vector3(-9, 8.5, 7).normalize();
const RIM = new THREE.Vector3(8, 6, -9).normalize();
const WARM = 0xffb765;

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Mixes the dusk haze of the direction (x, z) into colour c. */
function haze(c, x, z, amount = 1) {
  const d = Math.hypot(x, z);
  const west = Math.max(0, (x * WEST.x + z * WEST.z) / (d || 1)) ** 3;
  const air = HAZE.clone().lerp(HAZE_WEST, west);
  return c.lerp(air, THREE.MathUtils.clamp((d - 16) / 115, 0, 0.82) * amount);
}

/** Flat-shaded, non-indexed copy of geo with a colour per vertex. */
function paint(geo, hex, mode, alpha) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const size = alpha == null ? 3 : 4;
  const col = new Float32Array(p.count * size);
  const base = new THREE.Color(hex);
  const c = new THREE.Color();
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    c.copy(base);
    if (mode !== 'lit') {
      if (mode !== 'glow') {
        v.fromBufferAttribute(n, i);
        const light = 0.62 + 0.3 * v.y + 0.55 * Math.max(0, v.dot(KEY)) + 0.3 * Math.max(0, v.dot(RIM));
        c.multiplyScalar(light);
      }
      haze(c, p.getX(i), p.getZ(i), mode === 'glow' ? 0.3 : 1);
    }
    c.toArray(col, i * size);
    if (size === 4) col[i * size + 3] = alpha;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, size));
  return g;
}

/** Collects painted parts and line segments. */
class Parts {
  constructor() {
    this.far = [];
    this.near = [];
    this.film = [];
    this.seg = [];
    this.halos = [];
    this.shadows = [];
  }

  box(w, h, d, x, y, z, hex, { ry = 0, mode, to = this.far } = {}) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.rotateY(ry);
    g.translate(x, y, z);
    to.push(paint(g, hex, mode));
  }

  cyl(rTop, rBottom, h, x, y, z, hex, { sides = 8, open = false, mode, to = this.far } = {}) {
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, sides, 1, open);
    g.translate(x, y, z);
    to.push(paint(g, hex, mode));
  }

  /** Square rod from a to b. */
  rod(a, b, r, hex, { mode, to = this.far } = {}) {
    const from = new THREE.Vector3(...a);
    const dir = new THREE.Vector3(...b).sub(from);
    const g = new THREE.BoxGeometry(r, dir.length(), r);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize()));
    g.translate(from.x + dir.x / 2, from.y + dir.y / 2, from.z + dir.z / 2);
    to.push(paint(g, hex, mode));
  }

  quad(a, b, c, d, hex, { mode, alpha, to = this.far } = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3));
    to.push(paint(g, hex, mode, alpha));
  }

  line(...points) {
    for (let i = 1; i < points.length; i++) this.seg.push(...points[i - 1], ...points[i]);
  }

  ring(x, y, z, r, n = 20) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push([x + Math.cos((i / n) * TAU) * r, y, z + Math.sin((i / n) * TAU) * r]);
    this.line(...pts);
  }

  wireBox(x, z, w, d, h) {
    const c = [[x - w / 2, z - d / 2], [x + w / 2, z - d / 2], [x + w / 2, z + d / 2], [x - w / 2, z + d / 2]];
    for (const y of [0, h]) this.line(...[...c, c[0]].map(([a, b]) => [a, y, b]));
    for (const [a, b] of c) this.line([a, 0, b], [a, h, b]);
  }
}

function canvasTexture(w, h, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------- sky

function makeSky(rand) {
  const tex = canvasTexture(1024, 512, (ctx, w, h) => {
    // v runs from the zenith (row 0) over the horizon (row h / 2)
    const row = (deg) => (h * (90 - deg)) / 180;
    const g = ctx.createLinearGradient(0, 0, 0, h);
    for (const [deg, col] of [[90, '#050916'], [40, '#09112a'], [18, '#13203f'], [9, '#24325a'], [4, '#3d3d60'],
      [1.5, '#5b4460'], [0, '#4a3548'], [-4, '#171a26'], [-90, '#0c0c0c']]) g.addColorStop(row(deg) / h, col);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Last light in the west. SphereGeometry: u = 0 looks to -x, u = 0.25 to +z
    const west = (((Math.atan2(WEST.z, -WEST.x) / TAU) + 1) % 1) * w;
    const glow = (deg, spanX, spanDeg, rgb, a) => {
      for (const x of [west - w, west, west + w]) {
        ctx.save();
        ctx.translate(x, row(deg));
        ctx.scale(spanX, (spanDeg * h) / 180);
        const r = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
        r.addColorStop(0, `rgba(${rgb},${a})`);
        r.addColorStop(0.45, `rgba(${rgb},${a * 0.45})`);
        r.addColorStop(1, `rgba(${rgb},0)`);
        ctx.fillStyle = r;
        ctx.fillRect(-1, -1, 2, 2);
        ctx.restore();
      }
    };
    glow(3, 330, 15, '168,78,68', 0.6);
    glow(1.2, 220, 6, '232,120,60', 0.7);
    glow(0.3, 100, 3, '255,188,110', 0.75);

    // Thin clouds: long flat streaks, warm underneath near the sunset
    for (let i = 0; i < 70; i++) {
      const x = rand() * w;
      const deg = 3 + rand() ** 1.6 * 20;
      const near = Math.max(0, 1 - Math.min(Math.abs(x - west), w - Math.abs(x - west)) / 260);
      const rgb = near > 0.25 && deg < 12 ? '232,128,96' : '108,120,164';
      const len = 30 + rand() * 110;
      const r = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
      r.addColorStop(0, `rgba(${rgb},${0.07 + near * 0.12})`);
      r.addColorStop(1, `rgba(${rgb},0)`);
      ctx.fillStyle = r;
      for (let k = 0; k < 5; k++) {
        const cx = x + (rand() - 0.5) * len;
        const cy = row(deg) + (rand() - 0.5) * 5;
        const rx = len * (0.4 + rand() * 0.5);
        const ry = 1.2 + rand() * 2.2;
        for (const wrap of [-w, 0, w]) { // the picture closes to a ring: no cloud ends at its edge
          ctx.save();
          ctx.translate(cx + wrap, cy);
          ctx.scale(rx, ry);
          ctx.fillRect(-1, -1, 2, 2);
          ctx.restore();
        }
      }
    }
  });
  tex.wrapS = THREE.RepeatWrapping; // the filter reads across the closing edge too
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(125, 48, 40),
    new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, toneMapped: false, depthWrite: false, dithering: true }),
  );
  sky.renderOrder = 3; // after the opaque farm: only the sky that shows is shaded

  const pos = [];
  const col = [];
  const dir = new THREE.Vector3();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  for (let i = 0; i < 260; i++) {
    const az = rand() * TAU;
    const el = THREE.MathUtils.degToRad(5 + rand() ** 1.3 * 70);
    dir.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
    a.set(-dir.z, 0, dir.x).normalize();
    b.crossVectors(dir, a);
    const s = i < 14 ? 0.2 : 0.08 + rand() * 0.07;
    const p = dir.clone().multiplyScalar(122);
    for (const [u, v] of [[-s, 0], [0, -s], [s, 0], [-s, 0], [s, 0], [0, s]]) {
      pos.push(p.x + a.x * u + b.x * v, p.y + a.y * u + b.y * v, p.z + a.z * u + b.z * v);
    }
    const light = (i < 14 ? 0.8 : 0.12 + rand() * 0.35) * Math.min(1, el * 4);
    for (let k = 0; k < 6; k++) col.push(light * 0.85, light * 0.9, light);
  }
  const starGeo = new THREE.BufferGeometry();
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  starGeo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const stars = new THREE.Mesh(starGeo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, fog: false, toneMapped: false,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  stars.renderOrder = -1;
  return { sky, stars };
}

// ---------------------------------------------------------------- horizon and trees

function hills(parts) {
  const layers = [
    { r: 92, base: 1.2, amp: 2.6, hex: 0x0f1620, air: 0.25, phase: 1.7 },
    { r: 108, base: 3.4, amp: 3.6, hex: 0x1c2136, air: 0.3, phase: 4.2 },
  ];
  const n = 144;
  for (const { r, base, amp, hex, air, phase } of layers) {
    const height = (a) => base + amp * (0.5 * Math.sin(a * 3 + phase) + 0.3 * Math.sin(a * 7 + phase * 2) + 0.2 * Math.sin(a * 13));
    const at = (i, y) => {
      const a = (i / n) * TAU;
      return [Math.cos(a) * r, y ?? height(a), Math.sin(a) * r];
    };
    for (let i = 0; i < n; i++) {
      const c = new THREE.Color(hex);
      const [x, , z] = at(i + 0.5);
      haze(c, x, z, air);
      parts.quad(at(i, -3), at(i + 1, -3), at(i + 1), at(i), c.getHex(), { mode: 'lit' });
      parts.line(at(i), at(i + 1));
    }
  }
}

/** One tree shape used by many instances: a lumpy ellipsoid of unit height, darker below. */
function treeShape(rand) {
  const g = new THREE.IcosahedronGeometry(0.5, 2);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const bumps = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = [p.getX(i), p.getY(i), p.getZ(i)].map((v) => v.toFixed(3)).join();
    if (!bumps.has(key)) bumps.set(key, 0.82 + rand() * 0.34);
    const k = bumps.get(key);
    const y = p.getY(i) + 0.5;
    const taper = 1.15 - 0.55 * y;
    p.setXYZ(i, p.getX(i) * k * taper, y, p.getZ(i) * k * taper);
    col.fill(0.5 + 0.75 * y, i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

function trees(parts, rand) {
  const list = []; // [x, z, width, height]
  const row = (x0, z0, x1, z1, step, w, h) => {
    const n = Math.round(Math.hypot(x1 - x0, z1 - z0) / step);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      list.push([x0 + (x1 - x0) * t + (rand() - 0.5), z0 + (z1 - z0) * t + (rand() - 0.5),
        w * (0.8 + rand() * 0.4), h * (0.78 + rand() * 0.34)]);
    }
  };
  // Poplar windbreaks
  row(-72, 34, -68, -6, 2.6, 2.1, 10);
  row(-70, -26, -67, -40, 2.6, 2.1, 9.5);
  row(-60, -52, -44, -66, 2.6, 2.1, 10.5);
  row(-22, -74, 26, -72, 2.7, 2.2, 10);
  row(56, -40, 58, 14, 2.8, 2.1, 9.5);
  row(30, 62, -12, 68, 2.8, 2.2, 10);
  // Hedges and tree lines along the far fields
  row(-78, -18, -66, -40, 3.4, 4.2, 3.4);
  row(-52, 52, -28, 66, 3.6, 4.5, 4);
  row(40, -62, 64, -50, 3.4, 4.6, 4.2);
  row(68, 30, 44, 56, 3.8, 4.8, 4.4);
  row(-80, 44, -62, 58, 3.4, 5, 4.6);
  for (let i = 0; i < 150; i++) {
    const a = rand() * TAU;
    const r = 80 + rand() * 9;
    list.push([Math.cos(a) * r, Math.sin(a) * r, 3.5 + rand() * 3, 2.4 + rand() * 2.6]);
  }

  const mesh = new THREE.InstancedMesh(
    treeShape(rand),
    new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false }),
    list.length,
  );
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  list.forEach(([x, z, w, h], i) => {
    q.setFromAxisAngle(up, rand() * TAU);
    m.compose(new THREE.Vector3(x, -0.1, z), q, new THREE.Vector3(w, h, w));
    mesh.setMatrixAt(i, m);
    const c = new THREE.Color(rand() < 0.5 ? 0x10211a : 0x152417);
    mesh.setColorAt(i, haze(c, x, z, 0.75));
    if (i < list.length - 150) {
      const side = [-z, x].map((v) => (v / Math.hypot(x, z)) * w * 0.5);
      const at = (s, y) => [x + side[0] * s, y * h, z + side[1] * s];
      parts.line(at(0, 0.08), at(0.9, 0.3), at(0.7, 0.68), at(0, 1), at(-0.7, 0.68), at(-0.9, 0.3), at(0, 0.08), at(0, 0));
    }
  });
  return mesh;
}

// ---------------------------------------------------------------- polytunnels

function* tunnel(parts, rand, cx, lit) {
  const z0 = -28;
  const z1 = 2;
  const half = 3;
  const n = 12;
  // Cross section: a semicircle with slightly raised sides
  const section = (i, z, s = 1) => {
    const a = (i / n) * Math.PI;
    return [cx - Math.cos(a) * half * s, Math.sin(a) ** 0.8 * 3 * s, z];
  };
  const hoopHex = lit ? 0xc99a66 : 0x8b97ab;
  for (let z = z0; z <= z1; z += 2) {
    const pts = [];
    for (let i = 0; i <= n; i++) pts.push(section(i, z, 0.985));
    for (let i = 0; i < n; i++) parts.rod(pts[i], pts[i + 1], 0.09, hoopHex, lit ? { mode: 'glow' } : {});
    parts.line(...pts);
  }
  for (const i of [0, n / 2, n]) {
    parts.rod(section(i, z0), section(i, z1), i === n / 2 ? 0.08 : 0.14, 0x77808c);
    parts.line(section(i, z0), section(i, z1));
  }
  // Film, brighter low down where the lamps are
  for (let i = 0; i < n; i++) {
    const low = 1 - Math.sin(((i + 0.5) / n) * Math.PI);
    const hex = lit ? new THREE.Color(0xc9814a).lerp(new THREE.Color(0xf0b56c), low).getHex() : i === 2 || i === 3 ? 0x8292b4 : 0x56637f;
    parts.quad(section(i, z0), section(i + 1, z0), section(i + 1, z1), section(i, z1), hex,
      { mode: 'glow', alpha: lit ? 0.3 : 0.34, to: parts.film });
  }
  // End walls with a double door
  for (const z of [z0, z1]) {
    for (let i = 0; i < n; i++) {
      parts.quad([cx, 0, z], [cx, 0, z], section(i, z), section(i + 1, z), lit ? 0xd9975a : 0x4a566f,
        { mode: 'glow', alpha: lit ? 0.22 : 0.4, to: parts.film });
    }
    for (const x of [cx - 1, cx, cx + 1]) {
      parts.rod([x, 0, z], [x, 2.2, z], 0.09, 0x8d8173);
      parts.line([x, 0, z], [x, 2.2, z]);
    }
    parts.rod([cx - 1, 2.2, z], [cx + 1, 2.2, z], 0.09, 0x8d8173);
    parts.line([cx - 1, 2.2, z], [cx + 1, 2.2, z]);
    for (const x of [cx - 2.1, cx + 2.1]) {
      parts.rod([x, 0, z], [x, 2.25, z], 0.07, 0x6d6a66);
      parts.line([x, 0, z], [x, 2.25, z]);
    }
  }
  yield;
  // Plant rows on soil beds
  for (const x of [-2, -0.75, 0.75, 2]) {
    parts.box(0.8, 0.16, z1 - z0 - 1, cx + x, 0.08, (z0 + z1) / 2, lit ? 0x4a2c18 : 0x17120f, { mode: lit ? 'glow' : undefined });
    for (let z = z0 + 0.8; z < z1 - 0.5; z += 0.85) {
      const g = new THREE.IcosahedronGeometry(0.23 + rand() * 0.14, 0);
      g.translate(cx + x + (rand() - 0.5) * 0.15, 0.32, z + (rand() - 0.5) * 0.2);
      parts.far.push(paint(g, lit ? (rand() < 0.5 ? 0x5f8a2e : 0x7ea23a) : 0x1d3020, lit ? undefined : 'lit'));
    }
  }
  if (lit) {
    parts.quad([cx - 2.8, 0.03, z0], [cx + 2.8, 0.03, z0], [cx + 2.8, 0.03, z1], [cx - 2.8, 0.03, z1], 0x6b4022, { mode: 'glow' });
    for (let z = z0 + 3; z < z1; z += 6) {
      parts.box(0.5, 0.08, 0.16, cx, 2.55, z, 0xfff0cf, { mode: 'glow' });
      parts.halos.push([cx, 2.45, z, 3, 0.5]);
    }
    parts.halos.push([cx, 1.7, z1 + 0.3, 4, 0.3, 0, 1]);
  } else {
    parts.shadows.push([cx, (z0 + z1) / 2, 8.5, z1 - z0 + 3]);
  }
}

// ---------------------------------------------------------------- glasshouse block

function venlo(parts, rand) {
  const x0 = -16;
  const x1 = 16;
  const zf = -42;
  const zb = -62;
  const gutter = 4.3;
  const ridge = 5.5;
  const frame = 0x97a1b4;
  const pane = (a, b, c, d, hex, alpha) => parts.quad(a, b, c, d, hex, { mode: 'glow', alpha, to: parts.film });
  const bar = (a, b, r = 0.09) => {
    parts.rod(a, b, r, frame);
    parts.line(a, b);
  };
  parts.quad([x0, 0.04, zf], [x1, 0.04, zf], [x1, 0.04, zb], [x0, 0.04, zb], 0x5a361d, { mode: 'glow' });
  // Crop rows and the lamps above them
  for (let x = x0 + 1; x < x1; x += 2) {
    for (let z = zf - 1.2; z > zb + 1; z -= 1.5) {
      parts.box(0.75, 0.7 + rand() * 0.8, 1.2, x + (rand() - 0.5) * 0.2, 0.6, z, rand() < 0.5 ? 0x23401d : 0x35541f, { mode: 'glow' });
    }
    parts.box(0.12, 0.1, zf - zb - 3, x, 3.55, (zf + zb) / 2, 0xffdfa6, { mode: 'glow' });
  }
  // Walls: a warm lower and a cooler upper pane in each bay
  const wall = (a, b, bays) => {
    const at = (t, y) => [a[0] + (b[0] - a[0]) * t, y, a[1] + (b[1] - a[1]) * t];
    for (let i = 0; i < bays; i++) {
      const s = i / bays;
      const t = (i + 1) / bays;
      const warm = new THREE.Color(0xf2a957).multiplyScalar(0.8 + rand() * 0.35).getHex();
      parts.quad(at(s, 0), at(t, 0), at(t, 0.45), at(s, 0.45), 0x2b2a30);
      pane(at(s, 0.45), at(t, 0.45), at(t, 2.4), at(s, 2.4), warm, 0.46);
      pane(at(s, 2.4), at(t, 2.4), at(t, gutter), at(s, gutter), 0xb98a68, 0.3);
    }
    for (let i = 0; i <= bays; i++) bar(at(i / bays, 0), at(i / bays, gutter), 0.08);
    for (const y of [0.45, 2.4, gutter]) bar(at(0, y), at(1, y), y === gutter ? 0.18 : 0.06);
  };
  wall([x0, zf], [x1, zf], 16);
  wall([x1, zf], [x1, zb], 10);
  wall([x1, zb], [x0, zb], 16);
  wall([x0, zb], [x0, zf], 10);
  // Eight pitched spans with ridge vents
  for (let x = x0; x < x1; x += 4) {
    const mid = x + 2;
    pane([x, gutter, zf], [mid, ridge, zf], [mid, ridge, zb], [x, gutter, zb], 0x6f7fa8, 0.3);
    pane([mid, ridge, zf], [x + 4, gutter, zf], [x + 4, gutter, zb], [mid, ridge, zb], 0x9a7d78, 0.34);
    for (const z of [zf, zb]) {
      pane([x, gutter, z], [x + 4, gutter, z], [mid, ridge, z], [mid, ridge, z], 0xc08d66, 0.36);
      bar([x, gutter, z], [mid, ridge, z]);
      bar([mid, ridge, z], [x + 4, gutter, z]);
    }
    bar([mid, ridge, zf], [mid, ridge, zb], 0.12);
    bar([x, gutter, zf], [x, gutter, zb], 0.14);
    for (let z = zf - 4; z > zb; z -= 4) {
      bar([x, gutter, z], [mid, ridge, z], 0.05);
      bar([mid, ridge, z], [x + 4, gutter, z], 0.05);
    }
    for (let z = zf - 2; z > zb + 3; z -= 6) {
      // Open vent flap
      pane([mid, ridge, z], [mid, ridge, z - 2.4], [mid + 1.3, ridge - 0.1, z - 2.4], [mid + 1.3, ridge - 0.1, z], 0x9fb0d0, 0.45);
      bar([mid + 1.3, ridge - 0.1, z], [mid + 1.3, ridge - 0.1, z - 2.4], 0.06);
    }
  }
  bar([x1, gutter, zf], [x1, gutter, zb], 0.14);
  for (let x = x0 + 4; x < x1; x += 8) parts.halos.push([x, 2.3, zf + 0.6, 5.5, 0.28, 0, 1]);
  parts.shadows.push([0, (zf + zb) / 2, 36, 24]);
}

// ---------------------------------------------------------------- water, store, barn

function tank(parts) {
  const x = -13.5;
  const z = -23;
  // Corrugated wall: rings of two radii
  for (let i = 0; i < 16; i++) {
    const g = new THREE.CylinderGeometry(i % 2 ? 2 : 1.93, i % 2 ? 1.93 : 2, 0.155, 28, 1, true);
    g.translate(x, 0.13 + i * 0.155, z);
    parts.far.push(paint(g, i % 2 ? 0x8693a6 : 0x5d6879));
  }
  parts.cyl(0.15, 2.06, 0.5, x, 2.83, z, 0x6d788b, { sides: 28 });
  parts.cyl(0.18, 0.18, 0.2, x, 3.1, z, 0x50586a);
  for (const y of [0.05, 0.9, 1.75, 2.58]) parts.ring(x, y, z, 2, 28);
  for (let i = 0; i < 8; i++) {
    const c = Math.cos((i / 8) * TAU) * 2;
    const s = Math.sin((i / 8) * TAU) * 2;
    parts.line([x + c, 0, z + s], [x + c, 2.58, z + s], [x, 3.1, z]);
  }
  parts.shadows.push([x, z, 5.6, 5.6]);

  // Pump house with a lit window and door lamp
  const px = -17.5;
  const pz = -27;
  parts.box(3, 2.2, 2.4, px, 1.1, pz, 0x6a5a52);
  for (const s of [-1, 1]) {
    parts.quad([px - 1.7, 2.15, pz + s * 1.45], [px + 1.7, 2.15, pz + s * 1.45], [px + 1.7, 3, pz], [px - 1.7, 3, pz], 0x454c5c);
    parts.quad([px + s * 1.5, 2.2, pz - 1.2], [px + s * 1.5, 2.2, pz + 1.2], [px + s * 1.5, 3, pz], [px + s * 1.5, 3, pz], 0x6a5a52);
  }
  parts.box(0.75, 1.6, 0.06, px - 0.6, 0.8, pz + 1.22, 0x2e2724);
  parts.box(0.7, 0.55, 0.06, px + 0.7, 1.35, pz + 1.22, WARM, { mode: 'glow' });
  parts.box(0.06, 0.55, 0.7, px + 1.52, 1.35, pz, WARM, { mode: 'glow' });
  parts.halos.push([px + 0.7, 1.35, pz + 1.4, 2.4, 0.5, 0, 1], [px - 0.6, 1.95, pz + 1.35, 1.2, 0.8, 0, 1]);
  parts.wireBox(px, pz, 3, 2.4, 2.2);
  for (const s of [-1.5, 1.5]) parts.line([px + s, 2.2, pz - 1.2], [px + s, 3, pz], [px + s, 2.2, pz + 1.2]);
  parts.line([px - 1.5, 3, pz], [px + 1.5, 3, pz]);
  parts.rod([px + 1.5, 0.3, pz], [x - 2, 0.3, z - 0.4], 0.14, 0x4b5566);
  parts.shadows.push([px, pz, 4.6, 4]);
}

/** Lattice tower; the wheel is a separate mesh so that it can turn. */
function windPump(parts) {
  const x = -10.2;
  const z = -29;
  const top = 8;
  const leg = (i, y) => {
    const s = 1.25 - (y / top) * 1.0;
    return [x + (i === 1 || i === 2 ? s : -s), y, z + (i > 1 ? s : -s)];
  };
  const hex = 0x9aa6bb;
  for (let i = 0; i < 4; i++) {
    parts.rod(leg(i, 0), leg(i, top), 0.11, hex);
    parts.line(leg(i, 0), leg(i, top));
    for (let y = 0; y < top - 1; y += 2) {
      const j = (i + 1) % 4;
      for (const [a, b] of [[leg(i, y), leg(j, y + 2)], [leg(j, y), leg(i, y + 2)], [leg(i, y + 2), leg(j, y + 2)]]) {
        parts.rod(a, b, 0.05, hex);
        parts.line(a, b);
      }
    }
  }
  parts.box(0.35, 0.35, 0.8, x, top + 0.2, z, 0x788398);
  // Tail vane
  parts.rod([x, top + 0.2, z], [x, top + 0.2, z - 2.1], 0.07, hex);
  parts.quad([x, top - 0.15, z - 1.6], [x, top - 0.35, z - 2.7], [x, top + 0.8, z - 2.7], [x, top + 0.55, z - 1.6], 0xb4757a);
  parts.line([x, top, z], [x, top + 0.2, z - 1.6], [x, top - 0.35, z - 2.7], [x, top + 0.8, z - 2.7], [x, top + 0.2, z - 1.6]);
  parts.shadows.push([x, z, 4, 4]);

  const hub = [x, top + 0.2, z + 0.55];
  const R = 1.55;
  const wheel = new Parts();
  const at = (a, r, dz = 0) => [Math.cos(a) * r, Math.sin(a) * r, dz];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * TAU;
    wheel.quad(at(a, 0.45), at(a + 0.08, 0.45, 0.04), at(a + 0.24, R, 0.1), at(a, R), 0xb9c4d8, { mode: 'lit' });
    wheel.rod(at(a, R * 0.92), at(a + TAU / 16, R * 0.92), 0.04, 0x8b95a8, { mode: 'lit' });
    wheel.rod(at(a, 0), at(a, R), 0.03, 0x6b7488, { mode: 'lit' });
  }
  const moved = (p) => [p[0] + hub[0], p[1] + hub[1], p[2] + hub[2]];
  for (const r of [0.45, R]) {
    for (let i = 0; i < 20; i++) parts.line(moved(at((i / 20) * TAU, r)), moved(at(((i + 1) / 20) * TAU, r)));
  }
  for (let i = 0; i < 8; i++) parts.line(hub, moved(at((i / 8) * TAU, R)));
  return { geometry: mergeGeometries(wheel.far), hub };
}

function barn(parts) {
  const x = -34;
  const z = -48;
  const wall = 0x7a3d36;
  parts.box(14, 4, 9, x, 2, z, wall);
  // Gambrel roof
  const prof = [[-4.9, 3.95], [-3.2, 6.1], [0, 7.2], [3.2, 6.1], [4.9, 3.95]];
  for (let i = 0; i < 4; i++) {
    const [a, b] = [prof[i], prof[i + 1]];
    parts.quad([x - 7.3, a[1], z + a[0]], [x + 7.3, a[1], z + a[0]], [x + 7.3, b[1], z + b[0]], [x - 7.3, b[1], z + b[0]], 0x49536a);
    for (const s of [-7, 7]) {
      parts.quad([x + s, a[1], z + a[0]], [x + s, b[1], z + b[0]], [x + s, 4, z], [x + s, 4, z], wall);
    }
  }
  for (const s of [-7.3, 0, 7.3]) parts.line(...prof.map(([pz, y]) => [x + s, y, z + pz]));
  for (const [pz, y] of prof) parts.line([x - 7.3, y, z + pz], [x + 7.3, y, z + pz]);
  parts.wireBox(x, z, 14, 9, 4);
  // Doors and windows towards the yard (+z and +x)
  parts.box(3.2, 3, 0.08, x, 1.5, z + 4.52, 0x3a2220);
  for (const s of [-1.62, 0, 1.62]) {
    parts.box(0.12, 3, 0.1, x + s, 1.5, z + 4.55, 0xa8a096);
    parts.line([x + s, 0, z + 4.56], [x + s, 3, z + 4.56]);
  }
  parts.line([x - 1.62, 3, z + 4.56], [x + 1.62, 3, z + 4.56]);
  for (const s of [-5, 5]) {
    parts.box(1, 0.8, 0.06, x + s, 2.2, z + 4.52, WARM, { mode: 'glow' });
    parts.halos.push([x + s, 2.2, z + 4.8, 3.4, 0.4, 0, 1]);
  }
  parts.box(0.06, 0.9, 1.1, x + 7.02, 5.1, z, WARM, { mode: 'glow' });
  parts.box(0.34, 0.25, 0.34, x, 3.65, z + 4.75, 0xfff0cc, { mode: 'glow' });
  parts.halos.push([x, 3.55, z + 4.9, 5, 0.85, 0, 1], [x, 1.8, z + 5.4, 4, 0.22, 0, 1]);
  parts.shadows.push([x, z, 18, 12.5]);

  // Silo
  const sx = x + 10.5;
  const sz = z - 1;
  for (let i = 0; i < 8; i++) parts.cyl(1.9, 1.9, 1.12, sx, 0.56 + i * 1.12, sz, i % 2 ? 0x77849a : 0x8290a6, { sides: 20, open: true });
  const dome = new THREE.SphereGeometry(1.95, 20, 6, 0, TAU, 0, Math.PI / 2);
  dome.scale(1, 0.75, 1);
  dome.translate(sx, 8.95, sz);
  parts.far.push(paint(dome, 0x8d9ab0));
  parts.box(0.16, 0.16, 0.16, sx, 10.5, sz, 0xff5a4a, { mode: 'glow' });
  parts.halos.push([sx, 10.5, sz, 1.4, 0.5]);
  for (const y of [0.05, 3, 6, 8.96]) parts.ring(sx, y, sz, 1.9);
  for (let i = 0; i < 6; i++) {
    const c = Math.cos((i / 6) * TAU);
    const s = Math.sin((i / 6) * TAU);
    parts.line([sx + c * 1.9, 0, sz + s * 1.9], [sx + c * 1.9, 8.96, sz + s * 1.9], [sx + c * 1.2, 10.1, sz + s * 1.2], [sx, 10.43, sz]);
  }
  parts.shadows.push([sx, sz, 5.4, 5.4]);
}

/** A distant farmhouse: two lit windows are enough at this range. */
function farmhouse(parts, x, z, ry) {
  parts.box(8, 3.4, 5, x, 1.7, z, 0x3a3540, { ry });
  const roof = new THREE.CylinderGeometry(3.2, 3.2, 8.4, 3, 1);
  roof.rotateZ(Math.PI / 2);
  roof.rotateX(-Math.PI / 2);
  roof.scale(1, 0.62, 1);
  roof.rotateY(ry);
  roof.translate(x, 4.35, z);
  parts.far.push(paint(roof, 0x2b2c3a));
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  for (const u of [-2.6, -0.9, 2.2]) {
    const wx = x + c * u + s * 2.53;
    const wz = z - s * u + c * 2.53;
    parts.box(0.8, 0.9, 0.08, wx, 1.7, wz, WARM, { ry, mode: 'glow' });
    parts.halos.push([wx, 1.7, wz, 3, 0.45, s, c]);
  }
  // Walls and gable roof as lines, turned with the house
  const at = (u, v, y) => [x + c * u + s * v, y, z - s * u + c * v];
  for (const u of [-4.2, 4.2]) parts.line(at(u, -2.77, 3.4), at(u, 0, 6.3), at(u, 2.77, 3.4));
  for (const [v, y] of [[-2.77, 3.4], [0, 6.3], [2.77, 3.4]]) parts.line(at(-4.2, v, y), at(4.2, v, y));
  for (const y of [0, 3.4]) parts.line(at(-4, -2.5, y), at(4, -2.5, y), at(4, 2.5, y), at(-4, 2.5, y), at(-4, -2.5, y));
  for (const u of [-4, 4]) for (const v of [-2.5, 2.5]) parts.line(at(u, v, 0), at(u, v, 3.4));
}

// ---------------------------------------------------------------- poles, fences, yard props

function powerLine(parts) {
  const poles = [];
  for (let i = 0; i < 8; i++) poles.push([-49 - i * 0.3, 44 - i * 13]);
  const wires = [-0.9, 0, 0.9];
  poles.forEach(([x, z], i) => {
    parts.cyl(0.11, 0.18, 8.6, x, 4.3, z, 0x57463c, { sides: 6 });
    parts.box(2.3, 0.14, 0.14, x, 8.2, z, 0x57463c);
    parts.line([x, 0, z], [x, 8.6, z]);
    parts.line([x - 1.15, 8.2, z], [x + 1.15, 8.2, z]);
    for (const w of wires) parts.box(0.1, 0.22, 0.1, x + w, 8.38, z, 0x8fa0b4);
    if (!i) return;
    const [px, pz] = poles[i - 1];
    for (const w of wires) {
      const pts = [];
      for (let k = 0; k <= 6; k++) {
        const t = k / 6;
        pts.push([px + (x - px) * t + w, 8.45 - 1.8 * t * (1 - t), pz + (z - pz) * t]);
      }
      for (let k = 0; k < 6; k++) parts.rod(pts[k], pts[k + 1], 0.035, 0x11141c);
      parts.line(...pts);
    }
  });
}

/** Post and rail fence; h stays at 0.65 m near the greenhouse. */
function fence(parts, x0, z0, x1, z1, h, hex) {
  const n = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / 2));
  const at = (i, y) => [x0 + ((x1 - x0) * i) / n, y, z0 + ((z1 - z0) * i) / n];
  for (let i = 0; i <= n; i++) {
    parts.rod(at(i, 0), at(i, h), 0.1, hex);
    parts.line(at(i, 0), at(i, h));
  }
  for (const y of [h * 0.5, h * 0.88]) {
    parts.rod(at(0, y), at(n, y), 0.06, hex);
    parts.line(at(0, y), at(n, y));
  }
}

function yardProps(parts, rand) {
  const to = parts.near;
  const lit = { mode: 'lit', to };
  const box = (w, h, d, x, y, z, hex, ry = 0) => parts.box(w, h, d, x, y, z, hex, { ry, ...lit });
  const shadow = (x, z, w, d = w) => parts.shadows.push([x, z, w, d]);
  // Harvest crates: slatted, some with produce, stacked two high
  const crate = (x, y, z, ry, hex, fill) => {
    const c = Math.cos(ry);
    const s = Math.sin(ry);
    const at = (u, v) => [x + c * u + s * v, z - s * u + c * v];
    box(0.56, 0.04, 0.38, x, y + 0.02, z, hex, ry);
    for (const h of [0.1, 0.22]) {
      for (const v of [-0.19, 0.19]) box(0.56, 0.08, 0.025, at(0, v)[0], y + h, at(0, v)[1], hex, ry);
      for (const u of [-0.28, 0.28]) box(0.025, 0.08, 0.38, at(u, 0)[0], y + h, at(u, 0)[1], hex, ry);
    }
    for (const u of [-0.28, 0.28]) for (const v of [-0.19, 0.19]) box(0.04, 0.28, 0.04, at(u, v)[0], y + 0.14, at(u, v)[1], hex, ry);
    if (!fill) return;
    for (let i = 0; i < 9; i++) {
      const g = new THREE.IcosahedronGeometry(0.075, 0);
      const [px, pz] = at(((i % 3) - 1) * 0.16, (Math.floor(i / 3) - 1) * 0.1);
      g.translate(px, y + 0.22 + rand() * 0.04, pz);
      to.push(paint(g, fill, 'lit'));
    }
  };
  crate(-5.1, 0, -1.6, 0.2, 0xa86f3d);
  crate(-5.12, 0.3, -1.6, 0.05, 0xa86f3d, 0xc4472f);
  crate(-5.3, 0, -0.9, -0.15, 0x3f6e8c, 0x6f9a35);
  crate(-4.7, 0, -2.3, 0.7, 0xa86f3d, 0xd7842c);
  shadow(-5.1, -1.6, 1.5, 2.2);
  // Pallets
  for (let k = 0; k < 3; k++) {
    const y = k * 0.15;
    const ry = 0.5 + (k - 1) * 0.07;
    for (let i = -2; i <= 2; i++) box(0.16, 0.03, 0.9, -4.6 + Math.cos(ry) * i * 0.24, y + 0.135, -4.5 - Math.sin(ry) * i * 0.24, 0x9a7a52, ry);
    for (const u of [-0.45, 0, 0.45]) box(0.1, 0.11, 0.9, -4.6 + Math.cos(ry) * u, y + 0.065, -4.5 - Math.sin(ry) * u, 0x7d5f3e, ry);
  }
  shadow(-4.6, -4.5, 1.8);
  // Hose reel with a hose on the ground
  const torus = (r, tube, x, y, z, ry, hex) => {
    const g = new THREE.TorusGeometry(r, tube, 6, 18);
    if (ry === null) g.rotateX(Math.PI / 2);
    else g.rotateY(ry);
    g.translate(x, y, z);
    to.push(paint(g, hex, 'lit'));
  };
  for (let i = 0; i < 5; i++) torus(0.22, 0.035, 5.1 - 0.15 + i * 0.07, 0.36, -2.4, Math.PI / 2, 0x3f7a48);
  for (const s of [-0.24, 0.24]) {
    torus(0.31, 0.022, 5.1 + s, 0.36, -2.4, Math.PI / 2, 0x8b9299);
    for (const d of [-0.2, 0.2]) parts.rod([5.1 + s, 0, -2.4 + d], [5.1 + s, 0.36, -2.4], 0.035, 0x8b9299, lit);
  }
  const hose = new THREE.CatmullRomCurve3([[5, 0.2, -2.2], [4.8, 0.03, -1.6], [5.4, 0.03, -0.8], [4.9, 0.03, 0.1], [5.5, 0.03, 0.9]]
    .map((p) => new THREE.Vector3(...p)));
  to.push(paint(new THREE.TubeGeometry(hose, 48, 0.03, 5), 0x3f7a48, 'lit'));
  shadow(5.1, -2.4, 1.3);
  // Wheelbarrow
  const bx = 4.9;
  const bz = 2.3;
  const tray = new THREE.CylinderGeometry(0.52, 0.3, 0.26, 4, 1, true);
  tray.rotateY(Math.PI / 4);
  tray.scale(0.85, 1, 1.2);
  tray.translate(bx, 0.42, bz);
  to.push(paint(tray, 0x2f7d6a, 'lit'));
  box(0.36, 0.03, 0.5, bx, 0.31, bz, 0x2a5b4f);
  box(0.5, 0.05, 0.72, bx, 0.45, bz, 0x2b1f17);
  torus(0.14, 0.055, bx, 0.19, bz - 0.62, Math.PI / 2, 0x1b1c1f);
  for (const s of [-0.22, 0.22]) {
    parts.rod([bx + s * 0.4, 0.19, bz - 0.62], [bx + s, 0.3, bz + 0.2], 0.035, 0x8b9299, lit);
    parts.rod([bx + s, 0.3, bz + 0.2], [bx + s * 1.2, 0.5, bz + 0.85], 0.035, 0x8b9299, lit);
    parts.rod([bx + s, 0.3, bz + 0.25], [bx + s, 0, bz + 0.3], 0.035, 0x8b9299, lit);
  }
  shadow(bx, bz, 1.2, 1.9);
  // Seed trays with seedlings
  for (const [tx, tz, ry] of [[-5.2, 1.4, 0.1], [-5.2, 1.85, -0.04], [-4.75, 1.6, 0.3], [-5.15, 2.3, 0.05]]) {
    box(0.55, 0.07, 0.36, tx, 0.035, tz, 0x24272c, ry);
    for (let i = 0; i < 15; i++) {
      const u = ((i % 5) - 2) * 0.1;
      const v = (Math.floor(i / 5) - 1) * 0.1;
      const g = new THREE.ConeGeometry(0.035, 0.07 + rand() * 0.05, 4);
      g.translate(tx + Math.cos(ry) * u + Math.sin(ry) * v, 0.11, tz - Math.sin(ry) * u + Math.cos(ry) * v);
      to.push(paint(g, 0x6fae45, 'lit'));
    }
  }
  shadow(-5.05, 1.8, 1.3, 1.8);
  // Water butt
  parts.cyl(0.33, 0.29, 0.66, 4.5, 0.33, -4.3, 0x35566b, { sides: 14, ...lit });
  for (const y of [0.16, 0.5]) torus(0.325, 0.018, 4.5, y, -4.3, null, 0x253c4c);
  parts.cyl(0.35, 0.35, 0.04, 4.5, 0.68, -4.3, 0x223746, { sides: 14, ...lit });
  shadow(4.5, -4.3, 1.2);
}

// ---------------------------------------------------------------- assembly

function softTexture(inner) {
  return canvasTexture(64, 64, (ctx) => {
    const r = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    r.addColorStop(0, `rgba(${inner},1)`);
    r.addColorStop(0.35, `rgba(${inner},0.55)`);
    r.addColorStop(1, `rgba(${inner},0)`);
    ctx.fillStyle = r;
    ctx.fillRect(0, 0, 64, 64);
  });
}

function shadowPlanes(list) {
  const geo = new THREE.PlaneGeometry(1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({
    map: softTexture('0,0,0'), transparent: true, opacity: 0.6, depthWrite: false, fog: false,
    polygonOffset: true, polygonOffsetFactor: -2,
  }), list.length);
  const m = new THREE.Matrix4();
  list.forEach(([x, z, w, d], i) => mesh.setMatrixAt(i, m.makeScale(w, 1, d).setPosition(x, 0.015, z)));
  return mesh;
}

/** Soft glows round the lamps and windows: additive squares that face the camera. Their depth is
 *  that of a point in front of the lamp, so walls and ground do not cut them. A glow on a wall
 *  [fx, fz = its outward direction] fades out before it is seen edge-on or from behind. */
function halos(list) {
  const geo = new THREE.PlaneGeometry(1, 1);
  const light = new Float32Array(list.length);
  const front = new Float32Array(list.length * 2);
  // patchMaterial (minimal.js) puts its shared front into the uAn uniforms, so the glows leave with the world
  const mesh = new THREE.InstancedMesh(geo, new THREE.ShaderMaterial({
    uniforms: {
      map: { value: softTexture('255,176,92') },
      uAnS: { value: 0 }, uAnDir: { value: 1 }, uAnR: { value: 0 }, uAnC: { value: new THREE.Vector3() },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute float aLight;
      attribute vec2 aFront;
      uniform float uAnS, uAnDir, uAnR;
      uniform vec3 uAnC;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec4 centre = modelMatrix * instanceMatrix[3];
        float size = length(instanceMatrix[0].xyz);
        vec4 mid = viewMatrix * centre;
        vUv = uv;
        vLight = aLight;
        if (dot(aFront, aFront) > 0.0) {
          vec3 eye = normalize(cameraPosition - centre.xyz);
          vLight *= smoothstep(0.15, 0.45, dot(vec3(aFront.x, 0.0, aFront.y), eye));
        }
        if (uAnS > 0.5) {
          float d = distance(centre.xyz, uAnC);
          float inside = 1.0 - smoothstep(-0.5, 0.5, (d - uAnR) / (0.55 + d * 0.16));
          vLight *= uAnS > 1.5 ? 1.0 - mix(1.0 - inside, inside, uAnDir) : 0.0;
        }
        gl_Position = projectionMatrix * (mid + vec4(position.xy * size, 0.0, 0.0));
        float pull = min(size * 1.6, 0.5 * length(mid.xyz));
        vec4 near = projectionMatrix * vec4(mid.xyz * (1.0 - pull / length(mid.xyz)), 1.0);
        gl_Position.z = near.z / near.w * gl_Position.w;
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vLight;
      void main() {
        vec4 glow = texture2D(map, vUv);
        gl_FragColor = vec4(glow.rgb, glow.a * vLight);
        #include <colorspace_fragment>
      }`,
  }), list.length);
  const m = new THREE.Matrix4();
  list.forEach(([x, y, z, size, k, fx = 0, fz = 0], i) => {
    mesh.setMatrixAt(i, m.makeScale(size, size, size).setPosition(x, y, z));
    light[i] = k;
    front.set([fx, fz], i * 2);
  });
  geo.setAttribute('aLight', new THREE.InstancedBufferAttribute(light, 1));
  geo.setAttribute('aFront', new THREE.InstancedBufferAttribute(front, 2));
  mesh.frustumCulled = false;
  return mesh;
}

export function* buildSurroundings() {
  const rand = seeded(20261224);
  const parts = new Parts();
  const group = new THREE.Group();
  const add = (mesh, role = ROLE.scenery) => {
    mesh.userData.role = role;
    group.add(mesh);
    return mesh;
  };

  const { sky, stars } = makeSky(rand);
  add(sky, ROLE.sky);
  add(stars, ROLE.sky);
  yield;
  hills(parts);
  yield;
  const forest = trees(parts, rand);
  add(forest);
  yield;
  for (let i = 0; i < 4; i++) {
    yield* tunnel(parts, rand, 20 + i * 8, i === 0);
    yield;
  }
  venlo(parts, rand);
  yield;
  tank(parts);
  const pump = windPump(parts);
  yield;
  barn(parts);
  farmhouse(parts, -66, 14, 1.25);
  farmhouse(parts, 8, 57, Math.PI);
  farmhouse(parts, -59, -17, 1.15);
  yield;
  powerLine(parts);
  fence(parts, -5.5, 10.2, 12, 10.2, 0.65, 0x5b4a3c);
  fence(parts, 15.9, -30, 15.9, 5, 0.65, 0x5b4a3c);
  fence(parts, -46, 39, -8, 39, 1.1, 0x54463c);
  fence(parts, -30, -40, -20, -40, 1.1, 0x54463c);
  yield;
  yardProps(parts, rand);
  yield;

  const flat = (extra) => new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.DoubleSide, fog: false, toneMapped: false, ...extra,
  });
  add(new THREE.Mesh(mergeGeometries(parts.far), flat()));
  yield;
  const props = add(new THREE.Mesh(mergeGeometries(parts.near),
    new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide })));
  props.castShadow = true;
  props.receiveShadow = true;
  yield;
  // The panes write no depth: draw them from the far ones to those near the greenhouse
  const reach = (g) => {
    g.computeBoundingSphere();
    return g.boundingSphere.center.length();
  };
  parts.film.sort((a, b) => reach(b) - reach(a));
  const film = add(new THREE.Mesh(mergeGeometries(parts.film), flat({ transparent: true, depthWrite: false })));
  film.renderOrder = 1;
  const wheel = add(new THREE.Mesh(pump.geometry, flat()));
  wheel.position.set(...pump.hub);
  wheel.userData.moves = true;
  add(shadowPlanes(parts.shadows));
  add(halos(parts.halos)).renderOrder = 2;
  for (const list of [parts.far, parts.near, parts.film]) for (const g of list) g.dispose();
  yield;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(parts.seg, 3));
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  return {
    group,
    lines: [{ geometry, role: ROLE.scenery }],
    update(dt) {
      if (!still?.matches) wheel.rotation.z -= dt * 0.7;
    },
  };
}
