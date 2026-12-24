// Ground, fields, crops, paths and irrigation around the greenhouse
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROLE } from './minimal.js';

const WORLD_R = 91;          // the inner hills have radius 92
const BED_W = 1.2;
const PITCH = 1.65;
const BED_H = 0.17;
const DEVICES = [[3.0, -1.4], [-3.0, -2.4], [-3.3, 1.6]];
const WATER = { x0: -21.5, x1: -9, z0: -31, z1: -19 };   // tank, pump house and wind pump stand here
const YARD = { x0: -6, x1: 6, z0: -5.5, z1: 6 };

function mulberry32(a) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Flat within 50 m, soft relief beyond. */
function groundY(x, z) {
  const k = THREE.MathUtils.smoothstep(Math.hypot(x, z), 50, 72);
  return k * Math.max(0, 0.45 + 0.7 * Math.sin(x * 0.085 + 1.3) * Math.cos(z * 0.07) + 0.35 * Math.sin((x + z) * 0.16));
}

const hex = (h) => new THREE.Color(h);

// ---------- canvas textures ----------

function canvasTexture(w, h, draw, repeat = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Dots that wrap over the edges, so the tile has no seam. */
function speckle(g, w, h, rnd, count, r0, r1, colors, alpha = 1) {
  g.globalAlpha = alpha;
  for (let i = 0; i < count; i++) {
    const r = r0 + rnd() * (r1 - r0);
    const x = rnd() * w, y = rnd() * h;
    g.fillStyle = colors[(rnd() * colors.length) | 0];
    for (const dx of [0, x < r ? w : x > w - r ? -w : null]) {
      for (const dy of [0, y < r ? h : y > h - r ? -h : null]) {
        if (dx === null || dy === null) continue;
        g.beginPath();
        g.ellipse(x + dx, y + dy, r, r * 0.7, i, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  g.globalAlpha = 1;
}

const grainTexture = (rnd) => canvasTexture(512, 512, (g, w, h) => {
  g.fillStyle = '#dcdcdc';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, rnd, 260, 8, 34, ['#ffffff', '#b4b4b4'], 0.22);
  speckle(g, w, h, rnd, 5200, 0.8, 3.2, ['#ffffff', '#f2f2f2', '#a8a8a8', '#8e8e8e'], 0.8);
});

const rowTexture = (rnd) => canvasTexture(256, 256, (g, w, h) => {
  g.fillStyle = '#e8e8e8';
  g.fillRect(0, 0, w, h);
  for (let x = 0; x < w; x += 32) {
    g.fillStyle = '#8c8c8c';
    g.fillRect(x, 0, 11, h);
  }
  speckle(g, w, h, rnd, 2600, 0.8, 3, ['#ffffff', '#c8c8c8', '#808080'], 0.7);
});

/** Compacted gravel with two curved tyre tracks; the ragged edge is cut by alphaTest. */
const yardTexture = (rnd) => canvasTexture(1024, 1024, (g, w, h) => {
  const px = w / (YARD.x1 - YARD.x0), pz = h / (YARD.z1 - YARD.z0);
  const X = (x) => (x - YARD.x0) * px, Z = (z) => (z - YARD.z0) * pz;
  g.fillStyle = '#857057';
  g.beginPath();
  const edge = [];
  for (let i = 0; i <= 40; i++) edge.push([i / 40, 0]);
  for (let i = 0; i <= 40; i++) edge.push([1, i / 40]);
  for (let i = 40; i >= 0; i--) edge.push([i / 40, 1]);
  for (let i = 40; i >= 0; i--) edge.push([0, i / 40]);
  for (const [u, v] of edge) {
    const inset = 8 + rnd() * 34;
    g.lineTo(THREE.MathUtils.clamp(u * w, inset, w - inset), THREE.MathUtils.clamp(v * h, inset, h - inset));
  }
  g.fill();
  g.globalCompositeOperation = 'source-atop';
  speckle(g, w, h, rnd, 220, 24, 90, ['#6a5542', '#9a8468', '#5e4c3a'], 0.32);
  speckle(g, w, h, rnd, 15000, 1, 3.6, ['#b7a488', '#9c8b72', '#5b4b3b', '#c9b9a0', '#6f6253'], 0.85);
  // Wheel tracks: from the service track into the yard and round past the front of the greenhouse
  const tyre = (off) => {
    g.beginPath();
    g.moveTo(X(4.6 + off), Z(6.2));
    g.bezierCurveTo(X(4.6 + off), Z(3.2 - off), X(2.2), Z(3.4 - off), X(-1.2), Z(3.5 - off));
    g.bezierCurveTo(X(-3.8), Z(3.6 - off), X(-4.7 + off), Z(1.0), X(-4.7 + off), Z(-5.6));
    g.stroke();
  };
  g.lineCap = 'round';
  for (const off of [-0.55, 0.55]) {
    g.strokeStyle = 'rgba(52,38,27,0.42)';
    g.lineWidth = 0.34 * px;
    tyre(off);
    g.strokeStyle = 'rgba(40,28,20,0.35)';
    g.lineWidth = 0.2 * px;
    g.setLineDash([7, 8]);
    tyre(off);
    g.setLineDash([]);
  }
  g.globalCompositeOperation = 'source-over';
}, false);

/** 3 m of track across, 6 m along: grass verges, two ruts, grass crown. */
const trackTexture = (rnd) => canvasTexture(256, 512, (g, w, h) => {
  g.fillStyle = '#7b6249';
  g.fillRect(0, 0, w, h);
  speckle(g, w, h, rnd, 2600, 0.8, 3, ['#a58d6e', '#5a4634', '#8e7a60', '#b8a283'], 0.85);
  for (const x of [66, 190]) {
    g.fillStyle = 'rgba(50,35,24,0.55)';
    g.fillRect(x - 22, 0, 44, h);
    for (let y = 0; y < h; y += 16) {
      g.fillStyle = 'rgba(30,20,14,0.3)';
      g.fillRect(x - 17 + rnd() * 3, y, 32, 6);
    }
  }
  const grass = ['#4f6328', '#667a31', '#3d5122', '#75843a'];
  for (const [mid, half, n] of [[128, 24, 650], [6, 20, 420], [250, 20, 420]]) {
    for (let i = 0; i < n; i++) {
      const x = mid + (rnd() + rnd() - 1) * half * 1.5, y = rnd() * h, r = 2 + rnd() * 5;
      g.fillStyle = grass[(rnd() * 4) | 0];
      for (const yy of [y, y - h, y + h]) {
        g.beginPath();
        g.ellipse(x, yy, r * 0.7, r, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
});

// ---------- geometry helpers ----------

/** Triangles with vertex colours and world uv, collected in plain arrays. */
class Soup {
  constructor() { this.p = []; this.c = []; this.u = []; }
  tri(a, b, c, col, uv) {
    for (const [i, v] of [a, b, c].entries()) {
      this.p.push(v[0], v[1], v[2]);
      const k = Array.isArray(col) ? col[i] : col;
      this.c.push(k.r, k.g, k.b);
      const t = uv ? uv[i] : [v[0] / 4, v[2] / 4];
      this.u.push(t[0], t[1]);
    }
  }
  /** a b c d counter-clockwise seen from the front. */
  quad(a, b, c, d, col, uv) {
    const pick = (l, ...i) => (Array.isArray(l) ? i.map((n) => l[n]) : l);
    this.tri(a, b, c, pick(col, 0, 1, 2), uv && pick(uv, 0, 1, 2));
    this.tri(a, c, d, pick(col, 0, 2, 3), uv && pick(uv, 0, 2, 3));
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.computeVertexNormals();
    return g;
  }
}

/** Plant geometry: grey vertex shades, the instance colour gives the hue. Normals lean upwards.
 *  A leaf has a second triangle wound the other way, with the same normals, so that the low sun
 *  lights it from both sides (a double-sided material would turn the normal down). */
function plantGeometry(build) {
  const p = [], c = [];
  const tri = (a, b, d, sa, sb = sa, sd = sa, closed = false) => {
    // Front faces look up and outwards: a back face of a double-sided material is lit from below
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const facing = (u[1] * v[2] - u[2] * v[1]) * (a[0] + b[0] + d[0]) * 0.7 + (u[2] * v[0] - u[0] * v[2]) * 0.8
      + (u[0] * v[1] - u[1] * v[0]) * (a[2] + b[2] + d[2]) * 0.7;
    if (facing < 0 && !closed) [b, d, sb, sd] = [d, b, sd, sb];
    p.push(...a, ...b, ...d);
    c.push(sa, sa, sa, sb, sb, sb, sd, sd, sd);
    if (closed) return;
    p.push(...a, ...d, ...b);
    c.push(sa, sa, sa, sd, sd, sd, sb, sb, sb);
  };
  build(tri);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3));
  const n = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const l = Math.hypot(p[i] * 2.2, 0.8, p[i + 2] * 2.2);
    n.set([p[i] * 2.2 / l, 0.8 / l, p[i + 2] * 2.2 / l], i);
  }
  g.setAttribute('normal', new THREE.BufferAttribute(n, 3));
  return g;
}

const polar = (a, r, y) => [Math.cos(a) * r, y, Math.sin(a) * r];

/** A cupped leaf of 5 triangles: stalk, two shoulders, raised midrib, broad two-point tip. */
function leaf(tri, a, len, wide, lift, tipY, base, shade) {
  const s = polar(a, 0.015, base);
  const l = polar(a - wide, len * 0.66, base + lift);
  const r = polar(a + wide, len * 0.66, base + lift * 0.9);
  const m = polar(a, len * 0.55, base + lift * 0.62);
  const t = polar(a - wide * 0.4, len * 0.98, tipY);
  const u = polar(a + wide * 0.45, len * 0.94, tipY * 1.08);
  tri(s, m, l, shade * 0.55, shade * 0.9, shade);
  tri(s, r, m, shade * 0.55, shade, shade * 0.9);
  tri(l, m, t, shade, shade * 0.9, shade * 1.18);
  tri(m, r, u, shade * 0.9, shade, shade * 1.18);
  tri(m, u, t, shade * 0.9, shade * 1.18, shade * 1.08);
}

function cropGeometries(rnd) {
  const lettuce = plantGeometry((tri) => {
    for (let i = 0; i < 7; i++) leaf(tri, i * 0.898 + rnd() * 0.3, 0.165 + rnd() * 0.03, 0.62, 0.085, 0.085 + rnd() * 0.035, 0.01, 0.85 + rnd() * 0.2);
    for (let i = 0; i < 5; i++) leaf(tri, i * 1.257 + 0.5, 0.1, 0.8, 0.11, 0.125 + rnd() * 0.035, 0.02, 1.15 + rnd() * 0.15);
  });
  const cabbage = plantGeometry((tri) => {
    for (let i = 0; i < 7; i++) leaf(tri, i * 0.898 + rnd() * 0.35, 0.25 + rnd() * 0.04, 0.55, 0.11, 0.1 + rnd() * 0.07, 0.01, 0.72 + rnd() * 0.22);
    const ico = new THREE.IcosahedronGeometry(0.105, 0).attributes.position;
    const v = (i) => [ico.getX(i), ico.getY(i) * 0.9 + 0.11, ico.getZ(i)];
    for (let i = 0; i < ico.count; i += 3) {
      const s = 1.3 + rnd() * 0.25;
      tri(v(i), v(i + 1), v(i + 2), s, s, s, true);
    }
  });
  const carrot = plantGeometry((tri) => {
    for (let i = 0; i < 10; i++) {
      const a = i * 2.4 + rnd(), h = 0.17 + rnd() * 0.11, out = 0.05 + rnd() * 0.09;
      const foot = polar(a, 0.01, 0), mid = polar(a, out * 0.55, h * 0.75), tip = polar(a, out, h);
      tri(foot, polar(a - 0.5, out * 0.6, h * 0.62), mid, 0.5, 1.0, 0.8);
      tri(foot, mid, polar(a + 0.5, out * 0.6, h * 0.62), 0.5, 0.8, 1.0);
      tri(mid, polar(a - 0.35, out * 1.05, h * 0.9), tip, 0.85, 1.1, 1.3);
      tri(mid, tip, polar(a + 0.35, out * 1.05, h * 0.9), 0.85, 1.3, 1.1);
    }
  });
  const leek = plantGeometry((tri) => {
    for (let i = 0; i < 7; i++) {
      const a = i * 2.4 + rnd(), h = 0.24 + rnd() * 0.13, out = 0.04 + rnd() * 0.08;
      const b0 = polar(a - 1.2, 0.018, 0), b1 = polar(a + 1.2, 0.018, 0);
      const m0 = polar(a - 0.22, out * 0.55, h * 0.7), m1 = polar(a + 0.22, out * 0.55, h * 0.7);
      tri(b0, b1, m1, 0.6, 0.6, 1.0);
      tri(b0, m1, m0, 0.6, 1.0, 1.0);
      tri(m0, m1, polar(a, out * 1.5, h * (0.75 + rnd() * 0.3)), 1.0, 1.0, 1.3);
    }
  });
  // Middle distance: an open rosette of 8 triangles, and three blades for the upright kinds
  const midHead = plantGeometry((tri) => {
    const top = [0, 0.12, 0];
    for (let i = 0; i < 4; i++) {
      const a = i * 1.571;
      tri(polar(a - 0.6, 0.17, 0.07), top, polar(a, 0.2, 0.1), 0.85, 1.2, 1.0);
      tri(polar(a, 0.2, 0.1), top, polar(a + 0.6, 0.17, 0.07), 1.0, 1.2, 0.8);
    }
  });
  const midBlades = plantGeometry((tri) => {
    for (let i = 0; i < 4; i++) {
      const a = i * 1.571 + 0.3;
      tri(polar(a - 1.3, 0.05, 0), polar(a + 1.3, 0.05, 0), polar(a, 0.1, 0.25), 0.6, 0.6, 1.25);
    }
  });
  const far = plantGeometry((tri) => {
    const top = [0, 0.16, 0];
    for (let i = 0; i < 4; i++) tri(polar(i * 1.571, 0.24, 0.02), top, polar((i + 1) * 1.571, 0.24, 0.02), 0.8, 1.2, 0.9, true);
  });
  return { lettuce, cabbage, carrot, leek, midHead, midBlades, far };
}

/** Kinds: in-row spacing, rows on a bed, leaf colours, near and middle geometry. */
const KINDS = {
  lettuce: { step: 0.36, rows: [-0.36, 0, 0.36], col: ['#8db83c', '#9cc548'], near: 'lettuce', mid: 'midHead' },
  redLettuce: { step: 0.36, rows: [-0.36, 0, 0.36], col: ['#8e3f3a', '#9d5040'], near: 'lettuce', mid: 'midHead' },
  cabbage: { step: 0.48, rows: [-0.29, 0.29], col: ['#5f9474', '#6fa283'], near: 'cabbage', mid: 'midHead' },
  carrot: { step: 0.19, rows: [-0.36, 0, 0.36], col: ['#4c8c2c', '#5c9a34'], near: 'carrot', mid: 'midBlades' },
  leek: { step: 0.26, rows: [-0.32, 0, 0.32], col: ['#547f68', '#628f72'], near: 'leek', mid: 'midBlades' },
};

/** Bed segments with the crop that grows on each; kind null is a bare, freshly watered bed. */
function bedPlan() {
  const beds = [];
  const west = ['lettuce', 'lettuce', 'redLettuce', null, 'cabbage', 'cabbage', 'cabbage', 'carrot', 'carrot', null, 'leek', 'leek', 'lettuce', 'redLettuce',
    'cabbage', 'cabbage', 'carrot', 'lettuce', 'lettuce', null, 'leek', 'cabbage', 'carrot'];
  const spans = [[-36, -21], [-21, -6.5], [-6.5, 5.1], [10.9, 23.5], [23.5, 36]];
  west.forEach((kind, i) => {
    const x = -7.7 - i * PITCH;
    spans.forEach(([z0, z1], j) => {
      // Neighbouring blocks were sown at other dates and with another crop
      let k = kind;
      if (j === 0 || j === 3) k = west[(i + 9) % west.length];
      if (j === 4) k = west[(i + 15) % west.length];
      const growth = [0.85, 0.62, 1.0, 0.8, 0.55][(j + ((i / 3) | 0)) % 5];
      const push = (a, b) => { if (b - a > 1) beds.push({ x, z0: a + 0.3, z1: b - 0.3, kind: k, growth }); };
      if (x > WATER.x0 && x < WATER.x1 && z0 < WATER.z1 && z1 > WATER.z0) {
        push(z0, Math.min(z1, WATER.z0));
        push(Math.max(z0, WATER.z1), z1);
      } else push(z0, z1);
    });
  });
  [['lettuce', 0.95], ['cabbage', 0.8], ['carrot', 0.9]].forEach(([kind, growth], i) => {
    const x = 7.9 + i * PITCH;
    beds.push({ x, z0: -8, z1: 5.3, kind, growth });
    beds.push({ x, z0: -19.7, z1: -8.7, kind: [null, 'leek', 'redLettuce'][i], growth: 0.7 });
  });
  return beds;
}

export function* buildFields() {
  const rnd = mulberry32(20261224);
  const group = new THREE.Group();
  group.name = 'farm-fields';
  const grain = grainTexture(rnd);
  yield;
  const rowsTex = rowTexture(rnd);
  const lineSets = { scenery: [], plant: [] };
  const seg = (set, x0, y0, z0, x1, y1, z1) => lineSets[set].push(x0, y0, z0, x1, y1, z1);
  const add = (name, geometry, material, role, receive = true) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.receiveShadow = receive;
    mesh.userData.role = role;
    group.add(mesh);
    return mesh;
  };
  // Lambert, and no point lights (see patchMaterial): these surfaces fill much of the picture
  const lambert = (opts) => Object.assign(new THREE.MeshLambertMaterial(opts), { userData: { noPoint: true } });
  const surface = (opts) => lambert({ vertexColors: true, ...opts });

  // ---------- terrain ----------
  {
    const axis = [];
    for (let v = -92; v < 92; v += Math.abs(v + 1) > 48 ? 3 : 2) axis.push(v);
    axis.push(92);
    const n = axis.length;
    const pos = [], col = [], uv = [], idx = [];
    const tones = ['#4d5c2a', '#5c6a30', '#404f24', '#66622f'].map(hex);
    const earth = hex('#6a5237');
    const c = new THREE.Color();
    for (const z of axis) {
      for (const x of axis) {
        pos.push(x, groundY(x, z) - 0.004, z);
        uv.push(x / 5, z / 5);
        const a = 0.5 + 0.5 * Math.sin(x * 0.31 + Math.sin(z * 0.17) * 2) * Math.cos(z * 0.23);
        c.copy(tones[0]).lerp(tones[1], a).lerp(tones[2 + (rnd() < 0.5 ? 0 : 1)], rnd() * 0.55);
        // Trodden earth round the yard
        const d = Math.hypot(Math.max(Math.abs(x) - 6, 0), Math.max(-5.5 - z, z - 6, 0));
        c.lerp(earth, (1 - THREE.MathUtils.smoothstep(d, 0, 3.5)) * 0.75);
        col.push(c.r, c.g, c.b);
      }
    }
    for (let j = 0; j < n - 1; j++) {
      for (let i = 0; i < n - 1; i++) {
        if (Math.hypot(axis[i] + 1, axis[j] + 1) > WORLD_R) continue;
        const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
        idx.push(a, d, b, b, d, e);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    // Drawn after what stands on it, so hidden ground is not shaded
    add('terrain', g, surface({ map: grain }), ROLE.ground).renderOrder = 2;
  }
  yield;

  // ---------- cereal, pasture and ploughed fields ----------
  {
    const soup = new Soup();
    // x0, x1, z0, z1, colour, row direction in radians
    const fields = [
      [-86, -49, -38, -6, '#a8812f', 0.1], [-86, -49, -4, 34, '#5d7a30', 1.57], [-80, -49, -68, -40, '#6e4a2e', 0],
      [-70, -30, 41, 62, '#b08c36', 1.5], [-28, 4, 41, 72, '#647f34', 0.25], [6, 40, 43, 70, '#8c7a2c', -0.3], [42, 72, 30, 58, '#72502f', 0.8],
      [52, 86, -30, 6, '#a8812f', 1.57], [52, 84, 9, 28, '#4f6c2c', 0], [-24, 22, -84, -66, '#8c7a2c', 0.05],
      [24, 60, -74, -40, '#56732e', 1.2], [-58, -20, -82, -62, '#a47c2e', -0.4],
      // Nearer: cover crop and a young sowing across the track, another behind the yard
      [-5.4, 11.6, 11.6, 39, '#557031', 0], [17, 41, 11, 38, '#6c7c33', 1.57], [-5.6, 5.8, -39, -13, '#6b4a31', 0],
    ];
    for (const [x0, x1, z0, z1, color, angle] of fields) {
      const base = hex(color);
      const ca = Math.cos(angle) / 12, sa = Math.sin(angle) / 12;
      const nx = Math.ceil((x1 - x0) / 2.5), nz = Math.ceil((z1 - z0) / 2.5);
      const at = (i, j) => {
        const x = x0 + (x1 - x0) * i / nx, z = z0 + (z1 - z0) * j / nz;
        return [x, groundY(x, z) + (Math.hypot(x, z) > 48 ? 0.09 : 0.014), z];
      };
      const uvAt = (v) => [v[0] * ca + v[2] * sa, v[2] * ca - v[0] * sa];
      for (let i = 0; i < nx; i++) {
        for (let j = 0; j < nz; j++) {
          if (Math.hypot(at(i, j)[0], at(i, j)[2]) > WORLD_R - 2) continue;
          const quad = [at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)];
          const cols = quad.map((v) => base.clone().multiplyScalar(0.92 + 0.16 * Math.sin(v[0] * 0.4 + v[2] * 0.27) ** 2));
          soup.quad(...quad, cols, quad.map(uvAt));
        }
      }
      const corners = [[x0, z0], [x1, z0], [x1, z1], [x0, z1]];
      for (let k = 0; k < 4; k++) {
        const [ax, az] = corners[k], [bx, bz] = corners[(k + 1) % 4];
        const parts = Math.ceil(Math.hypot(bx - ax, bz - az) / 6);
        for (let i = 0; i < parts; i++) {
          const px = ax + (bx - ax) * i / parts, pz = az + (bz - az) * i / parts;
          const qx = ax + (bx - ax) * (i + 1) / parts, qz = az + (bz - az) * (i + 1) / parts;
          if (Math.hypot(px, pz) < WORLD_R - 2) seg('scenery', px, groundY(px, pz) + 0.05, pz, qx, groundY(qx, qz) + 0.05, qz);
        }
      }
    }
    add('far-fields', soup.geometry(), surface({ map: rowsTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), ROLE.ground).renderOrder = 1;
  }
  yield;

  // ---------- yard ----------
  {
    const map = yardTexture(rnd);
    const g = new THREE.PlaneGeometry(YARD.x1 - YARD.x0, YARD.z1 - YARD.z0);
    g.rotateX(-Math.PI / 2);
    g.translate((YARD.x0 + YARD.x1) / 2, 0.006, (YARD.z0 + YARD.z1) / 2);
    add('yard', g, new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 }), ROLE.ground).renderOrder = 1;
    const y = 0.02;
    const c = [[YARD.x0, YARD.z0], [YARD.x1, YARD.z0], [YARD.x1, YARD.z1], [YARD.x0, YARD.z1]];
    for (let k = 0; k < 4; k++) seg('scenery', c[k][0], y, c[k][1], c[(k + 1) % 4][0], y, c[(k + 1) % 4][1]);
  }
  yield;

  // ---------- service track ----------
  {
    const soup = new Soup();
    const white = hex('#ffffff');
    const strip = (along, at, from, to, y) => {
      for (let s = from; s < to; s += 3) {
        const e = Math.min(s + 3, to);
        const P = (t, off) => (along === 'x' ? [t, groundY(t, at + off) + y, at + off] : [at + off, groundY(at + off, t) + y, t]);
        const uv = [[0, s / 6], [1, s / 6], [1, e / 6], [0, e / 6]];
        if (along === 'x') soup.quad(P(s, -1.5), P(s, 1.5), P(e, 1.5), P(e, -1.5), white, uv);
        else soup.quad(P(s, -1.5), P(e, -1.5), P(e, 1.5), P(s, 1.5), white, [uv[0], uv[3], uv[2], uv[1]]);
        for (const off of [-1.5, -0.75, 0.75, 1.5]) seg('scenery', ...P(s, off).map((v, i) => (i === 1 ? v + 0.02 : v)), ...P(e, off).map((v, i) => (i === 1 ? v + 0.02 : v)));
      }
    };
    strip('x', 8, -52, 56, 0.024);
    strip('z', 14, -40, 46, 0.02);
    add('track', soup.geometry(), surface({ map: trackTexture(rnd) }), ROLE.ground).renderOrder = 1;
  }
  yield;

  // ---------- raised beds, furrows, drip lines ----------
  const beds = bedPlan();
  const pipes = [];
  {
    const soil = new Soup();
    const drip = new Soup();
    const moist = hex('#4c3324'), top = hex('#77533a'), side = hex('#8a6342'), foot = hex('#66492f'), floor = hex('#73573a');
    const dripCol = hex('#565d66'), wet = hex('#3b281b');
    // Furrow floors under the whole fields: x0, x1, z0, z1
    for (const [x0, x1, z0, z1] of [[-45, -6.6, -36, -31], [-45, -21.5, -31, -19], [-9, -6.6, -31, -19], [-45, -6.6, -19, 5.4], [-45, -6.6, 10.6, 36], [6.9, 12.2, -20.2, 5.6]]) {
      soil.quad([x0, 0.01, z0], [x0, 0.01, z1], [x1, 0.01, z1], [x1, 0.01, z0], floor);
    }
    // Profile across a bed: offset, height, colour
    const half = BED_W / 2;
    for (const bed of beds) {
      const bare = !bed.kind;
      const t = bare ? moist : top;
      const prof = [[-half - 0.07, 0.01, foot], [-half + 0.07, BED_H * 0.86, side], [-half + 0.17, BED_H, t], [0, BED_H - 0.012, t], [half - 0.17, BED_H, t], [half - 0.07, BED_H * 0.86, side], [half + 0.07, 0.01, foot]];
      const len = bed.z1 - bed.z0;
      const n = Math.max(1, Math.round(len / (Math.abs(bed.x) < 17 ? 1.1 : 3)));
      const shade = [];
      for (let j = 0; j <= n; j++) shade.push(0.86 + rnd() * 0.28);
      for (let j = 0; j < n; j++) {
        const za = bed.z0 + len * j / n, zb = bed.z0 + len * (j + 1) / n;
        for (let i = 0; i < prof.length - 1; i++) {
          const [a, ay, ac] = prof[i], [b, by, bc] = prof[i + 1];
          soil.quad([bed.x + a, ay, za], [bed.x + a, ay, zb], [bed.x + b, by, zb], [bed.x + b, by, za],
            [ac.clone().multiplyScalar(shade[j]), ac.clone().multiplyScalar(shade[j + 1]), bc.clone().multiplyScalar(shade[j + 1]), bc.clone().multiplyScalar(shade[j])]);
        }
      }
      // Ends of the bed
      for (const [z, dir] of [[bed.z0, -1], [bed.z1, 1]]) {
        for (let i = 0; i < prof.length - 1; i++) {
          const a = [bed.x + prof[i][0], prof[i][1], z], b = [bed.x + prof[i + 1][0], prof[i + 1][1], z], c = [bed.x, 0.01, z];
          if (dir > 0) soil.tri(c, b, a, side); else soil.tri(c, a, b, side);
        }
      }
      const near = Math.hypot(bed.x, THREE.MathUtils.clamp(0, bed.z0, bed.z1)) < 26;
      for (const off of [-0.19, 0.19]) {
        const x = bed.x + off, y = BED_H + 0.006;
        const ribbon = (w, h, col) => drip.quad([x - w, h, bed.z0], [x - w, h, bed.z1], [x + w, h, bed.z1], [x + w, h, bed.z0], col);
        if (near) ribbon(0.075, y - 0.005, wet);
        ribbon(0.016, y + 0.004, dripCol);
      }
      for (const off of [-half + 0.1, half - 0.1]) seg('scenery', bed.x + off, BED_H + 0.01, bed.z0, bed.x + off, BED_H + 0.01, bed.z1);
      for (const z of [bed.z0, bed.z1]) seg('scenery', bed.x - half + 0.1, BED_H + 0.01, z, bed.x + half - 0.1, BED_H + 0.01, z);
    }
    add('beds', soil.geometry(), surface({ map: grain, emissive: 0x0c0704 }), ROLE.scenery);
    add('drip-lines', drip.geometry(), surface(), ROLE.scenery);
  }
  yield;

  // ---------- main pipe and valves ----------
  {
    const tube = (ax, ay, az, bx, by, bz, r, color) => {
      const a = new THREE.Vector3(ax, ay, az), b = new THREE.Vector3(bx, by, bz);
      const d = b.clone().sub(a);
      const g = new THREE.CylinderGeometry(r, r, d.length(), 6, 1, true);
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
      g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
      paint(g, color);
      pipes.push(g);
    };
    const paint = (g, color) => {
      const k = hex(color), n = g.attributes.position.count;
      const c = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.set([k.r, k.g, k.b], i * 3);
      g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    };
    const main = '#3d5f74';
    const run = (ax, az, bx, bz, r = 0.045) => {
      tube(ax, 0.09, az, bx, 0.09, bz, r, main);
      seg('scenery', ax, 0.1, az, bx, 0.1, bz);
    };
    run(-44.8, 5.5, -6.6, 5.5);
    run(-44.8, 10.5, -6.6, 10.5);
    run(-6.6, -20, -6.6, 10.5, 0.055);   // feed past the field corner
    run(-9.5, -20, -6.6, -20, 0.055);    // to the pump house
    run(6.9, 5.7, 11.9, 5.7, 0.038);
    const valve = (x, z, dir) => {
      tube(x, 0.09, z, x, 0.3, z, 0.028, '#8f969b');
      tube(x, 0.2, z, x, 0.2, z + dir * 0.3, 0.022, '#22262a');
      const wheel = new THREE.TorusGeometry(0.065, 0.014, 4, 8);
      wheel.rotateX(Math.PI / 2);
      wheel.translate(x, 0.31, z);
      paint(wheel, '#c0472f');
      pipes.push(wheel);
      seg('scenery', x, 0.09, z, x, 0.31, z);
      seg('scenery', x - 0.07, 0.31, z, x + 0.07, 0.31, z);
    };
    for (let i = 0; i < 23; i++) {
      const x = -7.7 - i * PITCH;
      valve(x, 5.5, -1);
      valve(x, 10.5, 1);
    }
    for (let i = 0; i < 3; i++) valve(7.9 + i * PITCH, 5.7, -1);
    const g = mergeGeometries(pipes.map((p) => (p.index ? p.toNonIndexed() : p)), false);
    add('pipes', g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15 }), ROLE.scenery, false);
  }
  yield;

  // ---------- crops ----------
  const geo = cropGeometries(rnd);
  const buckets = new Map();
  const put = (key, x, y, z, s, color) => {
    let list = buckets.get(key);
    if (!list) buckets.set(key, list = []);
    list.push([x, y, z, s, rnd() * Math.PI * 2, color.clone().multiplyScalar(0.84 + rnd() * 0.32)]);
  };
  const strokes = (kind, x, y, z, s) => {
    const a = rnd() * Math.PI;
    if (kind === 'carrot' || kind === 'leek') {
      for (const d of [-0.07, 0, 0.07]) seg('plant', x, y, z, x + d * s * Math.cos(a), y + (d ? 0.2 : 0.28) * s, z + d * s * Math.sin(a));
    } else {
      const r = (kind === 'cabbage' ? 0.21 : 0.14) * s, h = 0.1 * s;
      for (let i = 0; i < 2; i++) {
        const cx = Math.cos(a + i * 1.571) * r, cz = Math.sin(a + i * 1.571) * r;
        seg('plant', x, y, z, x + cx, y + h, z + cz);
        seg('plant', x, y, z, x - cx, y + h, z - cz);
      }
    }
  };
  let done = 0;
  for (const bed of beds) {
    if (!bed.kind) continue;
    const kind = KINDS[bed.kind];
    const tones = kind.col.map(hex);
    for (const row of kind.rows) {
      for (let z = bed.z0 + 0.2; z < bed.z1 - 0.1;) {
        const x = bed.x + row;
        const d = Math.hypot(x, z);
        const s = bed.growth * (0.85 + rnd() * 0.3);
        const jx = x + (rnd() - 0.5) * 0.05, jz = z + (rnd() - 0.5) * 0.06;
        const col = tones[(rnd() * 2) | 0];
        if (d < 15.5) {
          put(kind.near, jx, BED_H - 0.015, jz, s, col);
          if (lineSets.plant.length < 6 * 24000) strokes(bed.kind, jx, BED_H + 0.01, jz, s);
          z += kind.step;
        } else if (d < 24) {
          put(kind.mid, jx, BED_H - 0.015, jz, s * 1.15, col);
          z += Math.max(kind.step, 0.3) * 1.35;
        } else {
          // Far away only the middle row, as low clumps
          if (row === kind.rows[1] || kind.rows.length === 2) put('far', bed.x + row * 0.8, BED_H - 0.02, jz, s * 1.25, col);
          z += d < 36 ? 0.75 : 1.3;
        }
      }
      // Crop rows of the middle distance as dashes
      if (row === kind.rows[0] || row === kind.rows[kind.rows.length - 1]) {
        for (let z = bed.z0 + 0.3; z < bed.z1 - 0.5; z += 1.1) {
          const d = Math.hypot(bed.x, z);
          if (d >= 14 && d < 28) seg('plant', bed.x + row, BED_H + 0.08, z, bed.x + row, BED_H + 0.08, z + 0.5);
        }
      }
    }
    if (++done % 14 === 0) yield;
  }
  // Young sowing behind the yard and across the track
  const sprout = hex('#7fa83a');
  for (const [x0, x1, z0, z1] of [[-5, 5.4, -30, -13.5], [-4.8, 11, 12.2, 27]]) {
    for (let x = x0; x <= x1; x += 0.8) {
      for (let z = z0; z < z1; z += 0.42) put('midHead', x + (rnd() - 0.5) * 0.08, 0.005, z + (rnd() - 0.5) * 0.1, 0.45 + rnd() * 0.25, sprout);
      if (z0 < 0 || x < 8) seg('plant', x, 0.04, z0, x, 0.04, z0 < 0 ? -18 : 18);
    }
    yield;
  }

  // ---------- grass tufts and pebbles ----------
  const tuft = plantGeometry((tri) => {
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + rnd(), h = 0.1 + rnd() * 0.12;
      tri(polar(a - 1.5, 0.035, 0), polar(a + 1.5, 0.035, 0), polar(a, 0.05 + rnd() * 0.08, h), 0.55, 0.55, 1.3);
    }
  });
  {
    const grass = ['#647a2e', '#76883a', '#526a28', '#8a8440'].map(hex);
    const clear = (x, z, r = 0.4) => DEVICES.every(([dx, dz]) => Math.hypot(x - dx, z - dz) > r + 0.1);
    const tuftAt = (x, z, s) => {
      if (!clear(x, z) || (Math.abs(x) < 2.2 && Math.abs(z) < 1.9)) return;
      put('tuft', x, groundY(x, z), z, s, grass[(rnd() * 4) | 0]);
    };
    // Crown and verges of the track
    for (let t = -30; t < 30; t += 0.16) {
      if (Math.abs(t - 14) < 1.7) continue;
      tuftAt(t + rnd() * 0.2, 8 + (rnd() - 0.5) * 0.45, 0.45 + rnd() * 0.3);
      tuftAt(t + rnd() * 0.2, (rnd() < 0.5 ? 6.35 : 9.65) + (rnd() - 0.5) * 0.45, 0.6 + rnd() * 0.6);
    }
    for (let t = -26; t < 24; t += 0.2) {
      if (Math.abs(t - 8) < 1.7) continue;
      tuftAt(14 + (rnd() - 0.5) * 0.45, t + rnd() * 0.2, 0.45 + rnd() * 0.3);
      tuftAt((rnd() < 0.5 ? 12.4 : 15.7) + (rnd() - 0.5) * 0.45, t + rnd() * 0.2, 0.6 + rnd() * 0.6);
    }
    // Strips round the yard, thick at its edge
    for (let i = 0; i < 1300; i++) {
      const x = -6.5 + rnd() * 13, z = -12 + rnd() * 18.4;
      const inside = x > YARD.x0 + 0.35 && x < YARD.x1 - 0.35 && z > YARD.z0 + 0.35 && z < YARD.z1 - 0.35;
      if (!inside) tuftAt(x, z, 0.5 + rnd() * 0.8);
    }
    // Loose tufts across the open ground
    for (let i = 0; i < 2600; i++) {
      const a = rnd() * Math.PI * 2, r = 6 + rnd() * 24;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const open = (x > -6.3 && x < 6.8 && z < -5.8 && z > -12.8) || (x > -5.5 && z > 27) || (x > 16 && z > 10);
      if (open) tuftAt(x, z, 0.7 + rnd() * 0.7);
    }
    const stone = new THREE.IcosahedronGeometry(0.05, 0);
    stone.scale(1, 0.55, 1);
    stone.setAttribute('color', new THREE.BufferAttribute(new Float32Array(stone.attributes.position.count * 3).fill(1), 3));
    geo.stone = stone;
    const rock = ['#8d7d66', '#a4947b', '#6c5f4e'].map(hex);
    for (let i = 0; i < 420; i++) {
      const x = -5.7 + rnd() * 11.4, z = -5.2 + rnd() * 10.9;
      if (!clear(x, z, 0.2) || (Math.abs(x) < 2.1 && Math.abs(z) < 1.75)) continue;
      put('stone', x, 0.012, z, 0.4 + rnd() * rnd() * 1.4, rock[(rnd() * 3) | 0]);
    }
    geo.tuft = tuft;
  }
  yield;

  // ---------- hedges on the field borders far out ----------
  {
    const bush = new THREE.IcosahedronGeometry(0.75, 0);
    bush.scale(1, 0.75, 1);
    bush.setAttribute('color', new THREE.BufferAttribute(new Float32Array(bush.attributes.position.count * 3).fill(1), 3));
    geo.bush = bush;
    const green = ['#2f4220', '#3b5226', '#45582a'].map(hex);
    for (const [ax, az, bx, bz] of [[-86, -5, -49, -5], [-47.5, -38, -47.5, 38], [-72, 39.5, 4, 39.5], [5, 41, 5, 72], [41, 40, 41, 70], [50, -32, 50, 30], [52, 7.5, 86, 7.5], [-60, -40, -44, -40], [22, -76, 22, -40], [-22, -84, -22, -64]]) {
      const len = Math.hypot(bx - ax, bz - az);
      for (let t = 0; t < len; t += 1.1) {
        const x = ax + (bx - ax) * t / len + (rnd() - 0.5) * 0.5, z = az + (bz - az) * t / len + (rnd() - 0.5) * 0.5;
        if (Math.hypot(x, z) < WORLD_R - 3) put('bush', x, groundY(x, z) + 0.3, z, 0.6 + rnd() * 0.7, green[(rnd() * 3) | 0]);
      }
    }
  }

  // ---------- instances ----------
  const leafMat = lambert({ vertexColors: true, emissive: 0x0a1204 });
  const solidMat = lambert({ vertexColors: true });
  // Any first part of a shuffled list is spread over the whole farm, so a lower level thins evenly
  const shuffle = (list) => {
    for (let i = list.length - 1; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  };
  const dummy = new THREE.Object3D();
  for (const [key, list] of buckets) {
    const solid = key === 'stone' || key === 'bush';
    const mesh = new THREE.InstancedMesh(geo[key], solid ? solidMat : leafMat, list.length);
    mesh.name = 'crop-' + key;
    shuffle(list);
    // Share of the instances drawn at the high, medium and low level
    mesh.userData.keep = key === 'bush' ? [1, 1, 1] : solid || key === 'tuft' ? [1, 0.7, 0.45] : [1, 0.85, 0.65];
    for (let i = 0; i < list.length; i++) {
      const [x, y, z, s, a, color] = list[i];
      dummy.position.set(x, y, z);
      dummy.rotation.y = a;
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color);
      if (i % 1500 === 1499) yield;
    }
    mesh.computeBoundingSphere();
    mesh.receiveShadow = !solid;
    mesh.userData.role = solid ? ROLE.scenery : ROLE.plant;
    group.add(mesh);
    yield;
  }

  const lines = Object.entries(lineSets).map(([name, all]) => {
    let p = all;
    const geometry = new THREE.BufferGeometry();
    if (name === 'plant') {
      const segments = shuffle(Array.from({ length: p.length / 6 }, (_, i) => p.slice(i * 6, i * 6 + 6)));
      p = segments.flat();
      geometry.userData.keep = [1, 0.7, 0.45];
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
    return { geometry, role: ROLE[name] };
  });
  return { group, lines };
}
