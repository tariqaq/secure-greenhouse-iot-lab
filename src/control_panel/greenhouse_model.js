// The cardboard greenhouse of docs/enclosure as a building of the 3D view
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ROLE } from './minimal.js';

/* Model units are cm (x right, y up, z front), baked to the scene at 1 cm = 0.125 m */
const SCALE = 0.125;
const T = 0.3, BAY = 8, WALL = 18, RISE = 13.6, LIP = 2;
const FLOOR = T + BAY, TOP = FLOOR + T, EAVE = TOP + WALL, ROOF = EAVE + 2;
const RAIL = 3.3, LAYERS = 7, BOARD_Y = RAIL + LAYERS * T, BOARD_Z = 3.3, P = 0.254;
const rowZ = (n) => -4.15 + 0.467 + (n - 1) * P;
const colX = (c) => { const i = 'abcdefghij'.indexOf(c); return i < 5 ? -1.397 + i * P : 0.381 + (i - 5) * P; };
const ESP_X = 0.127, ESP_Z0 = rowZ(9) - 0.15, ESP_LEN = rowZ(30) + 0.25 - ESP_Z0;

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const basis = (x, y, z) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(...x), V(...y), V(...z)));
const Q = {
  flat: basis([1, 0, 0], [0, 0, -1], [0, 1, 0]), flatZ: basis([0, 0, -1], [-1, 0, 0], [0, 1, 0]), front: new THREE.Quaternion(),
  back: basis([-1, 0, 0], [0, 1, 0], [0, 0, -1]), right: basis([0, 0, -1], [0, 1, 0], [1, 0, 0]),
  left: basis([0, 0, 1], [0, 1, 0], [-1, 0, 0]), strip: basis([0, 1, 0], [0, 0, -1], [-1, 0, 0]),
};
const at = (p, q = Q.front, s = [1, 1, 1]) => new THREE.Matrix4().compose(V(...p), q, V(...s));
const euler = (x, y, z) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));

/* Roof slope on side s: d cm down from the ridge, o cm out from the panel */
const ANG = Math.atan2(RISE, 15.3);
function roofSide(s) {
  const u = [-s * Math.cos(ANG), Math.sin(ANG), 0], n = [s * Math.sin(ANG), Math.cos(ANG), 0];
  return { q: basis([0, 0, -s], u, n), p: (d, o, z = 0) => [-u[0] * d + n[0] * o, ROOF + RISE - u[1] * d + n[1] * o, z] };
}

const FLOWERS = [[-1.1, -5.3, 4.6], [1.2, -3.9, 5.8], [-1, -2.1, 6.6], [1.1, -0.4, 5], [-1.2, 1.3, 5.6], [1, 2.9, 6.8], [-0.9, 4.3, 5], [1.2, 5.6, 4.4]];
const PETALS = [[0xe8518a, 0xfff3f7, 0xf28bb0], [0xffc93c, 0xff8a3d, 0xfff6d6]];
const WIRES = [
  [0x7c8084, [['a', 1], [-2.5, 3.05, -3.9], [-5, 1.5, -3.2], [-5.3, 1.2, -1.8], [-2.8, 2.95, -1.6], ['a', 9]]],
  [0x1f7f83, [['a', 2], [-2.7, 3.1, -3.2], [-5.8, 1.1, -1.9], [-5.9, 0.8, -0.3], [-3, 2.9, -0.7], ['a', 12]]],
  [0xd93a3a, [['a', 3], [-2.7, 2.95, -2.7], [-6.4, 0.9, -0.6], [-6.3, 0.5, 2.2], [-3.4, 2.3, 3.5], ['a', 30]]],
  [0xf0792b, [['b', 3], [-0.6, 3.12, -1.9], [1.6, 3.05, -1.5], [4.8, 1.8, -1.3], [5.2, 1.3, -2.8], [3, 2.9, -3.5], ['j', 2]]],
  [0x5b3a26, [['a', 10], [0.2, 3.1, -0.9], [2.6, 2.85, -0.6], [5.3, 1.2, -0.9], [5.6, 0.9, -3], [3.2, 2.75, -4], ['j', 1]]],
  [0xf5cf1b, [['a', 13], [0.3, 2.98, -0.1], [2.8, 2.7, 0.3], [5.8, 0.9, -0.1], [6.1, 0.6, -2], [3.2, 2.8, -2.9], ['j', 3]]],
];

/* Jumper curve in board coordinates: up out of the pin, round the loop, back down */
function wireCurve(path) {
  const H = 2.25;
  /* The loops stay under the floor */
  const q = path.map((v) => (v.length === 2 ? V(colX(v[0]) + (v[0] === 'j' ? 0.02 : 0), H, rowZ(v[1])) : V(v[0], Math.min(v[1], 2.7), v[2])));
  const a = q[0], b = q[q.length - 1];
  return { a, b, curve: new THREE.CatmullRomCurve3([a, a.clone().setY(H + 0.45), ...q.slice(1, -1), b.clone().setY(H + 0.45), b], false, 'centripetal') };
}

/* Out through the door notch, down to the ground and into a flat loop left of the door */
function cableCurve() {
  const x = -0.49, y = BOARD_Y + 1.42;
  const pts = [V(x, y, 9.6), V(x, y, 12.6), V(x - 0.1, 5, 14), V(x - 0.5, 2, 15.1), V(x - 1.4, 0.45, 16.2), V(-3.6, 0.22, 17.6)];
  for (let i = 0; i <= 22; i++) {
    const a = Math.PI / 2 + (i / 14) * Math.PI * 2, r = 3.2 - i * 0.025;
    pts.push(V(-6 + Math.cos(a) * r, 0.22 + i * 0.012, 14.9 + Math.sin(a) * r * 0.85));
  }
  return new THREE.CatmullRomCurve3(pts, false, 'centripetal');
}

/* ---------- Textures ---------- */
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function texture(c, repeat) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); }
  return t;
}

function* kraftTexture() {
  const c = canvas(768, 768), g = c.getContext('2d');
  g.fillStyle = '#bb8c55';
  g.fillRect(0, 0, 768, 768);
  for (let x = 0; x < 768; x += 24) {
    const s = g.createLinearGradient(x, 0, x + 24, 0);
    s.addColorStop(0, '#0000'); s.addColorStop(0.5, '#5a36100d'); s.addColorStop(1, '#0000');
    g.fillStyle = s;
    g.fillRect(x, 0, 24, 768);
  }
  seed = 7;
  for (let i = 0; i < 5200; i++) {
    g.strokeStyle = rnd() > 0.5 ? '#ecca9626' : '#6f461c22';
    g.lineWidth = 0.6 + rnd();
    const x = rnd() * 768, y = rnd() * 768, a = rnd() * 6.3, l = 3 + rnd() * 11;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke();
    if (i % 1300 === 1299) yield;
  }
  return texture(c, [1 / 16, 1 / 16]);
}

/* The corrugated edge: two liners and the wave between them */
function fluteTexture() {
  const w = 140, h = 60, c = canvas(w, h), g = c.getContext('2d');
  g.fillStyle = '#6b4a26'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#d3aa74'; g.fillRect(0, 0, w, 11); g.fillRect(0, h - 11, w, 11);
  g.strokeStyle = '#d3aa74'; g.lineWidth = 9; g.beginPath();
  for (let x = -4; x <= w + 4; x++) g.lineTo(x, h / 2 + Math.cos((x / w) * Math.PI * 2) * (h / 2 - 13));
  g.stroke();
  return texture(c, [1 / 0.7, 1 / T]);
}

function filmTexture() {
  const c = canvas(256, 256), g = c.getContext('2d');
  g.scale(0.5, 0.5);
  g.fillStyle = 'rgba(225,243,250,.07)'; g.fillRect(0, 0, 512, 512);
  g.translate(256, 256); g.rotate(-0.6);
  for (const [x, b, a] of [[-150, 70, 0.2], [-60, 22, 0.26], [130, 110, 0.13]]) {
    const s = g.createLinearGradient(x, 0, x + b, 0);
    s.addColorStop(0, 'rgba(255,255,255,0)'); s.addColorStop(0.5, `rgba(255,255,255,${a})`); s.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = s;
    g.fillRect(x, -512, b, 1024);
  }
  const t = texture(c, [1 / 26, 1 / 26]);
  t.offset.set(0.5, 0.5);
  return t;
}

/* Everything printed shares one 1024 px sheet: [x, y, width, height] */
const PRINT = { bread: [0, 0, 400, 603], esp: [520, 0, 390, 800], shield: [916, 0, 100, 110], dht22: [0, 612, 180, 240], dht11: [190, 612, 180, 240], sign: [0, 860, 1024, 150] };

function printTexture() {
  const c = canvas(1024, 1024), g = c.getContext('2d');
  const area = (name, ow, oh, draw) => {
    const [x, y, w, h] = PRINT[name];
    g.save(); g.translate(x, y); g.scale(w / ow, h / oh); g.beginPath(); g.rect(0, 0, ow, oh); g.clip(); draw(ow, oh); g.restore();
  };
  area('bread', 1100, 1660, (w, h) => {
    const s = 200, X = (x) => (x + 2.75) * s, Z = (z) => (z + 4.15) * s;
    g.fillStyle = '#f4f5f2'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#d9dbd7'; g.fillRect(X(-0.13), 0, 0.26 * s, h);
    const hole = (x, z) => { g.fillStyle = '#3a3d3f'; g.fillRect(X(x) - 9, Z(z) - 9, 18, 18); };
    for (let n = 1; n <= 30; n++) for (const k of 'abcdefghij') hole(colX(k), rowZ(n));
    for (let i = 0; i < 25; i++) for (const x of [-2.37, -2.116, 2.116, 2.37]) hole(x, -3.45 + (i + Math.floor(i / 5)) * 0.238);
    for (const [x, k] of [[-2.6, '#d6453b'], [-1.86, '#2f6fde'], [1.86, '#d6453b'], [2.6, '#2f6fde']]) { g.fillStyle = k; g.fillRect(X(x) - 4, 80, 8, h - 160); }
  });
  area('esp', 700, 1430, (w, h) => {
    const L = '3V3 3V3 RST 4 5 6 7 15 16 17 18 8 3 46 9 10 11 12 13 14 5V GND'.split(' ');
    const R = 'GND TX RX 1 2 42 41 40 39 38 37 36 35 0 45 48 47 21 20 19 GND GND'.split(' ');
    g.fillStyle = '#141618'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#e6e8e8'; g.font = '600 27px Arial';
    for (let i = 0; i < 22; i++) {
      const y = ((rowZ(9 + i) - ESP_Z0) / ESP_LEN) * h + 9;
      g.textAlign = 'left'; g.fillText(L[i], 66, y);
      g.textAlign = 'right'; g.fillText(R[i], w - 66, y);
    }
  });
  area('shield', 320, 350, (w, h) => {
    g.fillStyle = '#c3c6c7'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#4d5254'; g.textAlign = 'center';
    g.font = '600 44px Arial'; g.fillText('S3-N16R8', w / 2, 150);
    g.font = '500 30px Arial'; g.fillText('WiFi+BT MODEL', w / 2, 205);
  });
  /* Sensor shells: a moulded rim round a grille of open slots */
  for (const [name, bg, rim, rows, cols] of [['dht22', '#f8f9f7', '#c6cac8', 7, 4], ['dht11', '#2a9ac4', '#1b6f90', 5, 4]]) {
    area(name, 180, 240, (w, h) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.strokeStyle = rim; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12);
      g.fillStyle = '#14181a';
      for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) g.fillRect(24 + (k * 132) / cols, 26 + (r * 188) / rows, 132 / cols - 11, 188 / rows - 11);
    });
  }
  /* The sign uses the page's Google Sans; it is drawn again once that has loaded */
  const sign = () => area('sign', 1024, 150, (w, h) => {
    g.fillStyle = '#fdfdf8'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#1d4d39'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 92px "Google Sans", "Arial Narrow", Arial, sans-serif';
    g.fillText('Smart Greenhouse', w / 2, h / 2 + 5, w - 60);
  });
  sign();
  const map = texture(c);
  document.fonts?.load('700 92px "Google Sans"', 'Smart Greenhouse').then(() => { sign(); map.needsUpdate = true; }).catch(() => {});
  return map;
}

/* ---------- Geometry collected by material ---------- */
function collector() {
  const parts = new Map();
  const colour = new THREE.Color();
  /* key: one material name, or a function (group index, mean local normal z) that picks one per triangle */
  function add(key, geo, matrix, { color, print, group, lift } = {}) {
    const src = geo.index ? geo.toNonIndexed() : geo;
    const pos = src.attributes.position, nor = src.attributes.normal, uv = src.attributes.uv;
    const groups = src.groups.length ? src.groups : [{ start: 0, count: pos.count, materialIndex: 0 }];
    const nm = new THREE.Matrix3().getNormalMatrix(matrix), v = new THREE.Vector3();
    for (const g of groups) {
      if (group !== undefined && g.materialIndex !== group) continue;
      for (let i = g.start; i < g.start + g.count; i += 3) {
        const name = typeof key === 'function' ? key(g.materialIndex, nor.getZ(i)) : key;
        if (!name) continue;
        let out = parts.get(name);
        if (!out) parts.set(name, (out = { position: [], normal: [], uv: [], color: [] }));
        for (let j = i; j < i + 3; j++) {
          v.fromBufferAttribute(pos, j).applyMatrix4(matrix);
          out.position.push(v.x * SCALE, v.y * SCALE, v.z * SCALE);
          v.fromBufferAttribute(nor, j).applyNormalMatrix(nm);
          /* Paper: tip the normals to the sky, or the undersides of the leaves read as black */
          if (lift) v.set(v.x, Math.abs(v.y) + 0.8, v.z + 0.4).normalize();
          out.normal.push(v.x, v.y, v.z);
          let s = uv.getX(j), t = uv.getY(j);
          if (print) {
            const [x, y, w, h] = PRINT[print];
            s = (x + s * w) / 1024; t = 1 - (y + (1 - t) * h) / 1024;
          }
          out.uv.push(s, t);
          if (color !== undefined) { colour.set(color); out.color.push(colour.r, colour.g, colour.b); }
        }
      }
    }
  }
  function take(name) {
    const d = parts.get(name), geo = new THREE.BufferGeometry();
    for (const [attr, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 3]]) {
      if (d[attr].length) geo.setAttribute(attr, new THREE.Float32BufferAttribute(d[attr], size));
    }
    geo.computeBoundingSphere();
    return geo;
  }
  return { add, take };
}

/* ---------- Shapes ---------- */
const poly = (points) => new THREE.Shape(points.map((p) => new THREE.Vector2(...p)));
const rect = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];

/* A flat cardboard sheet, centred, with window cuts. holes: [x, y, w, h] or { cx, cy, r } from the lower left */
function sheetGeometry(w, h, holes = [], outline = rect(0, 0, w, h), flat = false) {
  const shape = poly(outline.map(([x, y]) => [x - w / 2, y - h / 2]));
  for (const q of holes) {
    const hole = new THREE.Path();
    if (q.r) hole.absarc(q.cx - w / 2, q.cy - h / 2, q.r, 0, Math.PI * 2, true);
    else hole.setFromPoints(rect(q[0] - w / 2, q[1] - h / 2, q[2], q[3]).map((p) => new THREE.Vector2(...p)));
    shape.holes.push(hole);
  }
  if (flat) return new THREE.ShapeGeometry(shape);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: T, bevelEnabled: false, curveSegments: 24 });
  /* Side walls: put the two liners on the two faces of the board */
  const uv = geo.attributes.uv, side = geo.groups[1];
  for (let i = side.start; i < side.start + side.count; i++) uv.setY(i, uv.getY(i) - (1 - T));
  return geo.translate(0, 0, -T / 2);
}

/* A box with its texture in cm on every face */
function cardBox(w, h, d) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv;
  [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]].forEach(([u, v], f) => {
    for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * u, uv.getY(i) * v);
  });
  return g;
}

/* ---------- Line drawing for the Minimal view ---------- */
function pen() {
  const out = new Map();
  const v = new THREE.Vector3();
  function path(role, points, matrix, closed = false) {
    if (!out.has(role)) out.set(role, []);
    const list = out.get(role);
    const n = closed ? points.length : points.length - 1;
    for (let i = 0; i < n; i++) {
      for (const p of [points[i], points[(i + 1) % points.length]]) {
        v.set(p[0], p[1], p[2] || 0);
        if (matrix) v.applyMatrix4(matrix);
        list.push(v.x * SCALE, v.y * SCALE, v.z * SCALE);
      }
    }
  }
  const flatRect = (role, x0, x1, z0, z1, y) => path(role, [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]], null, true);
  function cube(role, w, h, d, [x, y, z]) {
    const a = x - w / 2, b = x + w / 2, c = z - d / 2, e = z + d / 2;
    flatRect(role, a, b, c, e, y - h / 2);
    flatRect(role, a, b, c, e, y + h / 2);
    for (const [px, pz] of [[a, c], [b, c], [b, e], [a, e]]) path(role, [[px, y - h / 2, pz], [px, y + h / 2, pz]]);
  }
  const circle = (role, r, matrix, n = 32) => path(role, Array.from({ length: n }, (_, i) => [Math.cos((i / n) * Math.PI * 2) * r, Math.sin((i / n) * Math.PI * 2) * r]), matrix, true);
  const done = () => [...out].map(([role, list]) => ({ geometry: new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(list, 3)), role }));
  return { path, flatRect, cube, circle, done };
}

export function* buildGreenhouse() {
  const kraftMap = yield* kraftTexture();
  yield;
  const printMap = printTexture();
  yield;
  const fluteMap = fluteTexture(), filmMap = filmTexture();
  const { add, take } = collector();
  const line = pen();
  const { structure, plant, device } = ROLE;

  /* Sheets: the face turned inwards is a little warmer than the rest */
  const card = (q, p, w, h, holes, outline, inside = false) => {
    add((g, nz) => (g === 1 ? 'flute' : inside || nz < -0.5 ? 'inner' : 'kraft'), sheetGeometry(w, h, holes, outline), at(p, q));
  };
  const block = (key, w, h, d, p, opts, q) => add(key, cardBox(w, h, d), at(p, q), opts);

  /* Base, lower posts, compartment, rails and slab */
  card(Q.flat, [0, T / 2, 0], 30, 24);
  for (const x of [-14, 14]) for (const z of [11, -11]) block('kraft', 2, BAY, 2, [x, T + BAY / 2, z]);
  card(Q.back, [0, T + BAY / 2, -11.85], 26, 8);
  for (const s of [-1, 1]) {
    const q = s < 0 ? Q.left : Q.right;
    card(q, [s * 14.85, T + BAY / 2, 0], 20, 8);
    card(q, [s * 2.15, T + 1.35, 3.75], 10.3, 2.7);
    card(Q.flatZ, [s * 2.5, RAIL - T / 2, 3.75], 10.3, 1);
    card(q, [s * 3.15, T + 2.45, 3.75], 10.3, 4.9);
  }
  card(Q.front, [0, RAIL + 0.95, -1.25], 6, 1.9);
  for (let i = 0; i < LAYERS; i++) card(Q.flat, [0, RAIL + T / 2 + i * T, 3.95], 5.8, 9.6);

  /* Closed door with its tape */
  const doorOutline = [[0, 0], [25.8, 0], [25.8, 7.8], [13.2, 7.8], [13.2, 5.2], [11.7, 5.2], [11.7, 7.8], [0, 7.8]];
  card(Q.front, [0, T + 3.95, 12 - T / 2], 25.8, 7.8, [], doorOutline);
  block('tape', 25.8, 1.1, 0.03, [0, T + 0.6, 12.02]);
  for (const s of [-1, 1]) for (const j of [-1, 0, 1]) card(Q.strip, [s * 2.5 + j * T, T + 4, 12 - 1.65], 7.2, 2.7);
  yield;

  /* Floor with the hole, planters and soil */
  card(Q.flat, [0, FLOOR + T / 2, 0], 30, 24, [[12, 9, 6, 6]], undefined, true);
  for (const x of [-9, 9]) {
    card(Q.flat, [x, TOP + T / 2, 0], 5.4, 13.4, [], undefined, true);
    card(Q.left, [x - 2.85, TOP + 2, 0], 14, 4, [], undefined, true);
    card(Q.right, [x + 2.85, TOP + 2, 0], 14, 4, [], undefined, true);
    card(Q.front, [x, TOP + 2, 6.85], 5.4, 4, [], undefined, true);
    card(Q.back, [x, TOP + 2, -6.85], 5.4, 4, [], undefined, true);
    block('soil', 5.38, 0.3, 13.38, [x, TOP + 3.3, 0]);
  }

  /* Upper posts and top frame */
  for (const x of [-14, 14]) for (const z of [11, -11]) block('inner', 2, WALL, 2, [x, TOP + WALL / 2, z]);
  for (const z of [11, -11]) block('inner', 30, 2, 2, [0, EAVE + 1, z]);
  for (const x of [-14, 14]) block('inner', 2, 2, 20, [x, EAVE + 1, 0]);

  /* Walls with their windows and one clear sheet behind each */
  const WY = TOP + 10, GY = TOP + 9.3;
  const frontHoles = [[3.3, 1.8, 24, 15]], backHoles = [[3.3, 3, 11, 13.5], [16.3, 3, 11, 13.5]], sideHoles = [[3, 3, 8, 13.5], [13, 3, 8, 13.5]];
  card(Q.front, [0, WY, 12.15], 30.6, 20, frontHoles);
  card(Q.back, [0, WY, -12.15], 30.6, 20, backHoles);
  card(Q.left, [-15.15, WY, 0], 24, 20, sideHoles);
  card(Q.right, [15.15, WY, 0], 24, 20, sideHoles);
  const film = (q, p, w, h) => add('film', sheetGeometry(w, h, [], undefined, true), at(p, q));
  film(Q.front, [0, GY, 11.97], 25.6, 16.6);
  film(Q.back, [0, GY, -11.97], 25.6, 16.6);
  film(Q.left, [-14.97, GY, 0], 19.8, 16.6);
  film(Q.right, [14.97, GY, 0], 19.8, 16.6);
  yield;

  /* Roof: gables with vents, rims, panels with windows, ridge tape and the sign */
  const gable = [[0, 0], [31.4, 0], [31.4, 1.64], [15.7, 15.6], [0, 1.64]], vent = [{ cx: 15.7, cy: 7, r: 2.2 }];
  card(Q.front, [0, ROOF - LIP + 7.8, 12.55], 31.4, 15.6, vent, gable);
  card(Q.back, [0, ROOF - LIP + 7.8, -12.55], 31.4, 15.6, vent, gable);
  card(Q.left, [-15.55, ROOF - 1.2, 0], 24.8, 1.6);
  card(Q.right, [15.55, ROOF - 1.2, 0], 24.8, 1.6);
  const roofHoles = [[3.4, 4, 8.4, 13], [14.2, 4, 8.4, 13]];
  for (const s of [-1, 1]) {
    const r = roofSide(s);
    card(r.q, r.p(10.75, T / 2), 26, 21.5, roofHoles);
    film(r.q, r.p(11, -0.03), 20.8, 14.6);
    block('tape', 26, 1.4, 0.03, r.p(0.72, T + 0.02), {}, r.q);
  }
  const sign = cardBox(13.4, 1.96, 0.05);
  const signUv = sign.attributes.uv;
  for (let i = 16; i < 20; i++) signUv.setXY(i, signUv.getX(i) / 13.4, signUv.getY(i) / 1.96);
  add('print', sign, at([0, ROOF - 0.6, 12.74]), { print: 'sign', group: 4 });
  add((g) => (g === 4 ? null : 'plastic'), sign, at([0, ROOF - 0.6, 12.74]), { color: 0xf3f4f1 });
  yield;

  /* Breadboard and ESP32-S3; board coordinates start at the board's place on the slab */
  const B = (x, y, z) => [x, BOARD_Y + y, BOARD_Z + z];
  const part = (w, h, d, color, p, q) => add('plastic', new THREE.BoxGeometry(w, h, d), at(B(...p), q), { color });
  const metal = (geo, p, q) => add('metal', geo, at(B(...p), q), { color: 0xc9cdd0 });
  /* One printed face on a box, the other five plain */
  const printed = (w, h, d, face, name, color, p, q) => {
    const g = new THREE.BoxGeometry(w, h, d), m = at(B(...p), q);
    add('print', g, m, { print: name, group: face });
    add((i) => (i === face ? null : 'plastic'), g, m, { color });
  };
  const WHITE = 0xf3f4f1, BLACK = 0x17191b;
  printed(5.5, 0.85, 8.3, 2, 'bread', WHITE, [0, 0.425, 0]);
  for (const z of [-2.6, 2.6]) part(0.2, 0.45, 0.4, WHITE, [-2.82, 0.3, z]);
  const py = 1.18, cz = ESP_Z0 + ESP_LEN / 2;
  printed(2.79, 0.16, ESP_LEN, 2, 'esp', BLACK, [ESP_X, py, cz]);
  const pin = new THREE.CylinderGeometry(0.03, 0.06, 0.2, 6);
  [colX('b'), colX('j')].forEach((x) => {
    part(0.25, 0.25, 5.59, 0xf0c419, [x, 0.975, rowZ(19.5)]);
    for (let i = 0; i < 22; i++) metal(pin, [x, 1.35, rowZ(9 + i)]);
  });
  part(1.8, 0.08, 2.55, BLACK, [ESP_X, 1.3, ESP_Z0 + 0.7]);
  printed(1.58, 0.24, 1.75, 2, 'shield', 0xaeb3b6, [ESP_X, 1.46, ESP_Z0 + 1.07]);
  const z1 = ESP_Z0 + ESP_LEN;
  for (const x of [-0.62, 0.62]) {
    metal(new THREE.BoxGeometry(0.9, 0.32, 0.73), [ESP_X + x, 1.42, z1 - 0.31]);
    part(0.72, 0.17, 0.02, BLACK, [ESP_X + x, 1.42, z1 + 0.057]);
  }
  part(0.5, 0.1, 0.5, BLACK, [ESP_X + 0.42, 1.31, 2.3]);
  part(0.65, 0.16, 0.35, BLACK, [ESP_X - 0.45, 1.34, 1.25]);
  part(0.33, 0.15, 0.18, 0xe0a11f, [ESP_X - 0.45, 1.34, 0.85]);
  for (const z of [1, 1.5]) metal(new THREE.BoxGeometry(0.42, 0.15, 0.35), [ESP_X + 0.45, 1.33, z]);

  /* DHT22 (white) and DHT11 (blue), standing up out of the hole in the floor. Slots on the face, the front and the top */
  const SZ = -3.3;
  const shell = (w, h, d, faces, name, color, m) => {
    const g = new THREE.BoxGeometry(w, h, d);
    for (const face of faces) add('print', g, m, { print: name, group: face });
    add((i) => (faces.includes(i) ? null : 'plastic'), g, m, { color });
  };
  const m22 = at(B(-0.64, 3.14, SZ));
  shell(0.77, 2.08, 1.51, [1, 2, 4], 'dht22', 0xf6f7f5, m22);
  const ear = poly([[-0.55, 0], [0.55, 0], [0.32, 0.42], [-0.32, 0.42]]);
  const eye = new THREE.Path();
  eye.absarc(0, 0.2, 0.12, 0, Math.PI * 2, true);
  ear.holes.push(eye);
  add('plastic', new THREE.ExtrudeGeometry(ear, { depth: 0.2, bevelEnabled: false }), at(B(-0.25, 4.18, SZ), euler(0, -Math.PI / 2, 0)), { color: 0xf6f7f5 });
  part(0.16, 2.85, 1.5, BLACK, [-0.15, 2.5, SZ]);
  const tilt = at(B(0.05, 0, 0), euler(0, 0, -0.06));
  const m11 = tilt.clone().multiply(at([0.62, 3.42, SZ]));
  shell(0.55, 1.55, 1.2, [0, 2, 4], 'dht11', 0x2a9ac4, m11);
  add('plastic', new THREE.BoxGeometry(0.16, 2.9, 1.35), tilt.clone().multiply(at([0.24, 2.5, SZ])), { color: BLACK });
  /* Three header pins each, in a black strip on the breadboard */
  for (const x of [-0.2, 0.34]) {
    part(0.22, 0.25, 0.8, BLACK, [x, 1, rowZ(3)]);
    for (const n of [2, 3, 4]) metal(new THREE.BoxGeometry(0.07, 0.5, 0.07), [x, 1, rowZ(n)]);
  }
  /* Status lights: a frame round the foot of each shell (high enough to be seen over the floor) and the RGB LED */
  const frame = (w, d, m) => mergeGeometries([[w, 0.14, 0, d / 2], [w, 0.14, 0, -d / 2], [0.14, d, w / 2, 0], [0.14, d, -w / 2, 0]]
    .map(([a, b, x, z]) => new THREE.BoxGeometry(a, 0.24, b).translate(x, 0, z))).applyMatrix4(m).scale(SCALE, SCALE, SCALE);
  const statusGeometry = {
    dht22: frame(1.14, 1.74, at(B(-0.55, 2.15, SZ))),
    dht11: frame(0.93, 1.46, tilt.clone().multiply(at([0.52, 2.72, SZ]))),
    board: new THREE.BoxGeometry(0.5, 0.2, 0.5).applyMatrix4(at(B(ESP_X - 0.42, 1.36, 2.35))).scale(SCALE, SCALE, SCALE),
  };
  const top = (m, h) => V(0, h / 2, 0).applyMatrix4(m).multiplyScalar(SCALE);
  const anchors = {
    dht22: top(m22, 2.08),
    dht11: top(m11, 1.55),
    board: V(...B(ESP_X, 1.18, ESP_Z0 + ESP_LEN / 2)).multiplyScalar(SCALE),
  };
  yield;

  /* Jumper wires and the USB cable */
  const origin = at(B(0, 0, 0));
  for (const [color, path] of WIRES) {
    const { a, b, curve } = wireCurve(path);
    for (const p of [a, b]) part(0.25, 1.4, 0.25, BLACK, [p.x, p.y - 0.7, p.z]);
    add('plastic', new THREE.TubeGeometry(curve, 72, 0.068, 7), origin, { color });
    line.path(device, curve.getPoints(36).map((p) => p.toArray()), origin);
    yield;
  }
  const USB = -0.49;
  metal(new THREE.BoxGeometry(0.8, 0.24, 0.5), [USB, 1.42, 4.15]);
  part(1.1, 0.62, 2, 0x2b3035, [USB, 1.42, 5.35]);
  const cable = cableCurve();
  add('plastic', new THREE.TubeGeometry(cable, 220, 0.2, 8), new THREE.Matrix4(), { color: 0x2b3035 });
  line.path(device, cable.getPoints(100).map((p) => p.toArray()));
  yield;

  /* Paper flowers, one set for each planter so that it can sway about its soil */
  const greens = [0x3f8f3a, 0x5aa845, 0x2f7a3d];
  const leaf = new THREE.SphereGeometry(1, 10, 6), petal = new THREE.SphereGeometry(1, 8, 6);
  seed = 11;
  for (const [n, x] of [[0, -9], [1, 9]]) {
    const key = 'paper' + n;
    FLOWERS.forEach(([fx, fz, h], i) => {
      const stem = at([x + fx, TOP + 3.3, fz], euler(0, rnd() * 6.3, 0));
      const green = greens[(rnd() * 3) | 0];
      add(key, new THREE.CylinderGeometry(0.07, 0.09, h, 6), stem.clone().multiply(at([0, h / 2, 0])), { color: green });
      line.path(plant, [[0, 0, 0], [0, h, 0]], stem);
      for (let j = 0; j < 5; j++) {
        const a = j * 2.4, y = h * (0.18 + j * 0.13);
        const m = stem.clone().multiply(at([Math.cos(a) * 0.7, y, Math.sin(a) * 0.7], euler(0, -a, 0.45), [0.85, 0.07, 0.36]));
        add(key, leaf, m, { color: green, lift: true });
        line.path(plant, [[0, y - 0.3, 0], [Math.cos(a) * 1.4, y + 0.35, Math.sin(a) * 1.4]], stem);
      }
      if (i === 3) return;
      const head = stem.clone().multiply(at([0, h, 0], euler(0.35, 0, 0.15)));
      for (let k = 0; k < 6; k++) {
        const a = (k * Math.PI) / 3;
        add(key, petal, head.clone().multiply(at([Math.cos(a) * 0.62, 0, Math.sin(a) * 0.62], euler(0, -a, 0), [0.5, 0.13, 0.33])), { color: PETALS[n][i % 3], lift: true });
      }
      add(key, petal, head.clone().multiply(at([0, 0.08, 0], Q.front, [0.32, 0.2, 0.32])), { color: 0xf2b51d, lift: true });
      line.path(plant, Array.from({ length: 12 }, (_, k) => {
        const a = (k * Math.PI) / 6, r = k % 2 ? 0.55 : 1.1;
        return [Math.cos(a) * r, 0, Math.sin(a) * r];
      }), head, true);
    });
    yield;
  }

  /* Lines of the card: one line for each edge, not one for each face of the 3 mm board */
  line.flatRect(structure, -15, 15, -12, 12, 0);
  for (const x of [-15, -13, 13, 15]) for (const z of [-12, -10, 10, 12]) if (Math.abs(x) === 15 || Math.abs(z) === 12) line.path(structure, [[x, 0, z], [x, FLOOR, z]]);
  line.path(structure, [[-12.6, 0.9], [12.6, 0.9], [12.6, 8], [0.3, 8], [0.3, 5.5], [-1.2, 5.5], [-1.2, 8], [-12.6, 8]], at([0, 0, 12]), true);
  const eave = ROOF - LIP;
  line.flatRect(structure, -15.3, 15.3, -12.3, 12.3, TOP);
  for (const x of [-15.3, 15.3]) for (const z of [-12.3, 12.3]) line.path(structure, [[x, TOP, z], [x, eave, z]]);
  for (const x of [-15.7, 15.7]) line.path(structure, [[x, eave, -12.55], [x, eave, 12.55]]);
  const windows = (q, p, w, h, holes) => {
    for (const [x, y, hw, hh] of holes) line.path(structure, rect(x - w / 2, y - h / 2, hw, hh), at(p, q), true);
  };
  windows(Q.front, [0, WY, 12.3], 30.6, 20, frontHoles);
  windows(Q.back, [0, WY, -12.3], 30.6, 20, backHoles);
  windows(Q.left, [-15.3, WY, 0], 24, 20, sideHoles);
  windows(Q.right, [15.3, WY, 0], 24, 20, sideHoles);
  for (const x of [-14, 14]) for (const z of [-11, 11]) {
    const ix = x - Math.sign(x), iz = z - Math.sign(z);
    line.path(structure, [[ix, TOP, iz], [ix, EAVE, iz]]);
  }
  for (const z of [-12.7, 12.7]) {
    line.path(structure, [[-15.7, eave], [15.7, eave]], at([0, 0, z]), true);
    for (const x of [-15.7, 15.7]) line.path(structure, [[x, eave, z], [x, eave + 1.64, z]]);
    line.circle(structure, 2.2, at([0, eave + 7, z]));
  }
  for (const s of [-1, 1]) {
    const r = roofSide(s);
    line.path(structure, [r.p(0, T, -13), r.p(21.5, T, -13), r.p(21.5, T, 13), r.p(0, T, 13)]);
    windows(r.q, r.p(10.75, T), 26, 21.5, roofHoles);
  }
  line.path(structure, [[0, ROOF + RISE + 0.4, -13], [0, ROOF + RISE + 0.4, 13]]);
  line.path(structure, rect(-6.7, ROOF - 1.58, 13.4, 1.96), at([0, 0, 12.8]), true);
  for (const x of [-9, 9]) line.cube(structure, 6, 4, 14, [x, TOP + 2, 0]);
  line.flatRect(structure, -3, 3, -3, 3, TOP);
  line.cube(device, 5.5, 0.85, 8.3, B(0, 0.425, 0));
  line.flatRect(device, ESP_X - 1.4, ESP_X + 1.4, BOARD_Z + ESP_Z0, BOARD_Z + z1, BOARD_Y + 1.26);
  line.flatRect(device, ESP_X - 0.79, ESP_X + 0.79, BOARD_Z + ESP_Z0 + 0.2, BOARD_Z + ESP_Z0 + 1.95, BOARD_Y + 1.58);
  line.cube(device, 0.77, 2.08, 1.51, B(-0.64, 3.14, SZ));
  line.cube(device, 0.55, 1.55, 1.2, B(0.87, 3.4, SZ));
  /* Grille slats on the faces turned to the front and outwards, and the pins */
  for (const [x, w, y, h, d] of [[-0.64, 0.77, 3.14, 2.08, 1.51], [0.87, 0.55, 3.4, 1.55, 1.2]]) {
    const face = x < 0 ? x - w / 2 : x + w / 2;
    for (let k = 1; k < 5; k++) {
      const yy = y - h / 2 + (h * k) / 5;
      line.path(device, [B(face, yy, SZ - d * 0.35), B(face, yy, SZ + d * 0.35)]);
      line.path(device, [B(x - w * 0.3, yy, SZ + d / 2), B(x + w * 0.3, yy, SZ + d / 2)]);
    }
  }
  for (const x of [-0.2, 0.34]) for (const n of [2, 3, 4]) line.path(device, [B(x, 0.85, rowZ(n)), B(x, x < 0 ? 2.1 : 2.65, rowZ(n))]);
  yield;

  /* One mesh per material */
  const std = (o) => new THREE.MeshStandardMaterial({ roughness: 0.8, ...o });
  const glow = (map, strength, o) => std({ map, emissiveMap: map, emissive: 0xffe6c8, emissiveIntensity: strength, ...o });
  const paper = () => std({ vertexColors: true, roughness: 0.75, emissive: 0x1c160c });
  /* Lighter and less orange than the texture, so the card stays kraft under the sunset light */
  const tan = new THREE.Color().setRGB(1.1, 1.38, 1.85);
  const meshes = [
    ['kraft', glow(kraftMap, 0.15, { color: tan, roughness: 0.93 }), structure],
    ['inner', glow(kraftMap, 0.24, { color: tan, roughness: 0.93 }), structure],
    ['flute', glow(fluteMap, 0.17, { color: tan, roughness: 0.95 }), structure],
    ['tape', std({ color: 0xcfae78, roughness: 0.45, emissive: 0x1a1308 }), structure],
    ['soil', std({ color: 0x4a3222, roughness: 1 }), structure],
    ['print', glow(printMap, 0.3, { roughness: 0.55 }), structure],
    ['plastic', std({ vertexColors: true, roughness: 0.5, emissive: 0x161618 }), device],
    ['metal', std({ vertexColors: true, metalness: 0.45, roughness: 0.32 }), device],
    ['paper0', paper(), plant],
    ['paper1', paper(), plant],
    ['film', std({ map: filmMap, transparent: true, depthWrite: false, roughness: 0.08, side: THREE.DoubleSide, forceSinglePass: true, emissive: 0x0d1012 }), ROLE.glass],
  ];
  const group = new THREE.Group();
  group.name = 'greenhouse';
  const made = {};
  for (const [name, material, role] of meshes) {
    const mesh = new THREE.Mesh(take(name), material);
    mesh.name = 'greenhouse-' + name;
    mesh.userData.role = role;
    mesh.castShadow = name !== 'film';
    mesh.receiveShadow = true;
    group.add(mesh);
    made[name] = mesh;
    yield;
  }

  const status = {};
  for (const [name, geometry] of Object.entries(statusGeometry)) {
    const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: 0x5b6066 }));
    mesh.name = 'greenhouse-status-' + name;
    mesh.userData.role = ROLE.signal;
    group.add(mesh);
    status[name] = mesh;
  }

  /* Each flower set turns about the middle of its own soil */
  const soilY = (TOP + 3.3) * SCALE;
  const sets = [['paper0', -9 * SCALE], ['paper1', 9 * SCALE]].map(([name, x]) => {
    const mesh = made[name];
    mesh.geometry.translate(-x, -soilY, 0);
    mesh.geometry.computeBoundingSphere();
    mesh.position.set(x, soilY, 0);
    mesh.userData.moves = true;
    return mesh;
  });

  /* Warm light inside: it shows the plants, and the sensors through the hole */
  const lights = [-1, 1].map((s) => {
    const light = new THREE.PointLight(0xffbe73, 2.4, 4.6, 1.6);
    light.position.set(s * 0.75, 3.15, 0.35);
    group.add(light);
    return light;
  });

  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const update = (dt, time) => {
    sets.forEach((set, i) => {
      if (still?.matches) set.rotation.set(0, 0, 0);
      else set.rotation.set(Math.sin(time * 0.9 + i * 2.1) * 0.008, 0, Math.sin(time * 1.3 + i * 1.3) * 0.022);
    });
  };

  return {
    group,
    lines: line.done(),
    update,
    anchors: { ...anchors, soilLeft: V(-9 * SCALE, soilY, 0), soilRight: V(9 * SCALE, soilY, 0) },
    status,
    lights,
  };
}
