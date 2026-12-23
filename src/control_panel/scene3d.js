/**
 * Smart Greenhouse 3D Digital Twin — Realistic Golden-Dusk Botanical Garden World
 * Procedural PBR canvas textures (zero external texture URLs), realistic glasshouse,
 * botanical plants, DHT22/ESP32 sensor nodes, pole-mounted broker and bridge box, and 3D-projected callouts.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MinimalLayer, ROLE, patchMaterial } from '/minimal.js';

const SHADOW_INTERVAL = 1 / 12;
const MAX_PACKETS = 60;
const MAX_FRAGMENTS = 240;
const MAX_RINGS = 10;
const MAX_CHIPS = 8;
const LANES = ['sensor01', 'sensor02b'];
const DENY_LABEL_MS = 1600;
const ALERT_MS = 6000;
const MAX_PIXELS = 3.7e6;
const SLOW_FRAME_MS = 12;
const FRAME_TWEEN = 0.4; // seconds
// What the overview must show from every side of the orbit: glasshouse, sky mast and its label, broker antenna
const OVERVIEW_POINTS = [
  ...[-2.68, 2.68].flatMap((x) => [-1.98, 1.98].flatMap((z) => [[x, 0, z], [x, 2.3, z]])),
  [0, 3.4, -1.9], [0, 3.4, 1.9], [0.15, 3.72, -3.45], [3.21, 2.95, -1.4],
];

const COLORS = {
  bg: 0x0c0c0c,
  sage: 0x8fbf8a,
  emerald: 0x8fbf8a,
  emeraldBright: 0x9fd19a,
  cyan: 0x60a5fa,
  cyanBright: 0x7cb8ff,
  sky: 0x60a5fa,
  amber: 0xff8a3d,
  orange: 0xff8a3d,
  danger: 0xff453a,
  offlineNode: 0x6b3838,
  offlineLed: 0x9e403d,
  slateDim: 0x52524e,
  steel: 0x26292c,
  steelHi: 0x3a3f44,
  warmLed: 0xffe4b5,
  standbyLed: 0x9e9585,
  bollard: 0xffbe6b,
};

const CAMERA_PRESETS = {
  overview: { pos: [6.8, 3.85, 7.5], target: [0.15, 1.4, 0.0] },
  sensor01: { pos: [0.38, 1.85, 1.38], target: [-1.38, 1.38, 0.05] },
  sensor02b: { pos: [-0.38, 1.85, 1.38], target: [1.38, 1.38, 0.05] },
  gateway: { pos: [5.4, 3.15, 2.2], target: [2.6, 2.25, -1.75] },
  platform: { pos: [3.9, 4.15, 2.1], target: [0.9, 2.85, -2.7] },
  external: { pos: [-1.1, 2.35, 3.9], target: [-3.4, 1.25, 1.4] },
};

const OVERLAY_STYLE_ID = 'greenhouse3d-overlay-styles';

function ensureOverlayStyles() {
  if (typeof document === 'undefined' || document.getElementById(OVERLAY_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = OVERLAY_STYLE_ID;
  style.textContent = `
body[data-scene="minimal"] #three-canvas-wrap {
  background: #f2f3f4;
}
#three-labels .sensor-callout {
  position: absolute;
  transform: translate(-50%, -100%);
  pointer-events: auto;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  padding: 5px 9px;
  border-radius: 8px;
  background: rgba(15, 15, 15, 0.9);
  border: 1px solid rgba(255, 255, 255, 0.14);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
  font: 500 12px/1.3 var(--sans);
  color: #f5f5f3;
  text-align: left;
  white-space: nowrap;
  z-index: 4;
  transition: border-color 140ms ease, background 140ms ease;
}
#three-labels .sensor-callout:hover {
  background: rgba(24, 24, 24, 0.94);
  border-color: rgba(255, 255, 255, 0.26);
  z-index: 6;
}
#three-labels .callout-head {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  font-weight: 500;
  line-height: 1.25;
  color: #b8b8b2;
}
#three-labels .callout-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
  background: #92928c;
}
#three-labels .callout-title {
  color: #b8b8b2;
}
#three-labels .callout-val {
  font-family: var(--mono);
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.25;
  color: #f5f5f3;
  letter-spacing: -0.01em;
}
#three-labels .sensor-callout[data-muted="true"] .callout-val {
  color: #b8b8b2;
  font-weight: 500;
}
#three-labels .callout-stem {
  position: absolute;
  left: 50%;
  top: 100%;
  width: 1px;
  height: 12px;
  background: rgba(255, 255, 255, 0.16);
  transform: translateX(-50%);
  pointer-events: none;
  transition: opacity 140ms ease;
}
#three-labels .sensor-callout.event-callout {
  pointer-events: none;
  cursor: default;
  z-index: 7;
}
#three-labels .packet-mult {
  position: absolute;
  left: 0;
  top: 0;
  display: none;
  font: 600 11px/1.3 var(--mono);
  color: #f5f5f3;
  text-shadow: 0 0 3px #0c0c0c, 0 1px 2px #0c0c0c;
  white-space: nowrap;
  pointer-events: none;
}
#three-canvas-wrap[data-view="minimal"] #three-labels .packet-mult {
  color: #16181b;
  text-shadow: 0 0 3px #fff, 0 1px 2px #fff;
}
`;
  document.head.appendChild(style);
}

function parseFiniteNum(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function isTelemetryRecent(entry, maxAgeSec = 30) {
  if (!entry || typeof entry !== 'object') return false;
  if (typeof entry.fresh === 'boolean') return entry.fresh;
  const rawTs = entry.last_seen_ts ?? entry.ts;
  if (rawTs == null) return false;
  let ms = null;
  if (typeof rawTs === 'number' && Number.isFinite(rawTs)) {
    ms = rawTs > 1e12 ? rawTs : rawTs * 1000;
  } else if (typeof rawTs === 'string' && rawTs.trim()) {
    const parsed = Date.parse(rawTs);
    if (Number.isFinite(parsed)) ms = parsed;
  }
  if (ms == null) return false;
  const ageSec = (Date.now() - ms) / 1000;
  return ageSec >= -15 && ageSec <= maxAgeSec;
}

/* ---------- Procedural PBR Canvas Textures ---------- */

function makeCanvasTex(w, h, drawFn, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

function makeSkyTexture() {
  return makeCanvasTex(64, 256, (ctx, w, h) => {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, '#070a14');   // midnight-indigo zenith
    g.addColorStop(0.32, '#101829');  // deep twilight blue
    g.addColorStop(0.50, '#2a222b');  // dusk plum-slate
    g.addColorStop(0.58, '#5a3524');  // warm golden-dusk horizon
    g.addColorStop(0.66, '#1c1512');  // dark horizon band
    g.addColorStop(0.78, '#0c0c0c');  // seamless blend into #0c0c0c
    g.addColorStop(1.0, '#0c0c0c');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  });
}

function makeGrassTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b2b1d';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 2400; i++) {
      const x = Math.random() * w;
      const y = Math.random() * h;
      const shade = Math.random();
      ctx.fillStyle = shade < 0.35 ? '#162417' : shade < 0.72 ? '#233824' : '#2d472c';
      ctx.fillRect(x, y, 2, 4 + Math.random() * 5);
    }
  }, 12, 12);
}

function makeBrickTexture() {
  return makeCanvasTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#383430'; // mortar
    ctx.fillRect(0, 0, w, h);
    const rows = 4;
    const cols = 4;
    const bh = h / rows;
    const bw = w / cols;
    const palette = ['#6d4537', '#7b4e3e', '#5e3c30', '#734a3a', '#664033'];
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (bw * 0.5);
      for (let c = -1; c <= cols; c++) {
        ctx.fillStyle = palette[(r * 3 + c + 7) % palette.length];
        ctx.fillRect(c * bw + offset + 2, r * bh + 2, bw - 4, bh - 4);
      }
    }
  }, 4, 1);
}

function makeCedarTexture() {
  return makeCanvasTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#6e472b';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 160; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(42,24,12,0.22)' : 'rgba(155,105,65,0.16)';
      ctx.fillRect(0, Math.random() * h, w, 1 + Math.random() * 2.5);
    }
    // Plank seams
    ctx.fillStyle = 'rgba(20,12,6,0.55)';
    ctx.fillRect(0, h * 0.33, w, 2);
    ctx.fillRect(0, h * 0.66, w, 2);
  }, 2, 1);
}

function makeSoilTexture() {
  return makeCanvasTex(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#241b15';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 1800; i++) {
      const s = Math.random();
      ctx.fillStyle = s < 0.4 ? '#1b140f' : s < 0.8 ? '#2f231b' : '#3d2e23';
      ctx.fillRect(Math.random() * w, Math.random() * h, 2 + Math.random() * 3, 2 + Math.random() * 3);
    }
  }, 2, 3);
}

function makeFlagstoneTexture() {
  return makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#5c5852';
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 450; i++) {
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,248,235,0.08)' : 'rgba(20,18,16,0.12)';
      ctx.fillRect(Math.random() * w, Math.random() * h, 4, 4);
    }
  }, 1, 1);
}

/* ---------- Main 3D Scene Class ---------- */

/**
 * Packets, fragments and arrival rings for contract events. Everything is allocated once:
 * an event only fills a free slot.
 */
class EventFx {
  constructor(host) {
    this.host = host;
    const { scene, curves, gatewayAnchor, platformAnchor, externalAnchor } = host;
    const v = (x, y, z) => new THREE.Vector3(x, y, z);
    // Denied packets launch from the external client node toward the blocking defense layer
    const deniedArc = (from, via, to) => new THREE.CatmullRomCurve3([from.clone(), via, to.clone()]);
    const path = (curve, speed) => ({ curve, speed, end: curve.getPoint(1) });
    const extOrigin = externalAnchor || v(-3.4, 2.18, 1.4);
    this.paths = {
      sensor01: path(curves.sensor01, 0.8),
      sensor02b: path(curves.sensor02b, 0.8),
      uplink: path(curves.uplink, 0.85),
      downlink: path(new THREE.CatmullRomCurve3([...curves.uplink.points].reverse()), 0.85),
      extBroker: path(deniedArc(extOrigin, v(-0.1, 3.85, 0.1), gatewayAnchor), 0.78),
      extVm: path(deniedArc(extOrigin, v(-1.75, 4.1, -1.05), platformAnchor), 0.78),
    };
    this.bridgePoint = gatewayAnchor.clone().add(v(0, -0.32, 0.06));

    const instanced = (geometry, count, opts = {}) => {
      const mesh = new THREE.InstancedMesh(geometry, patchMaterial(new THREE.MeshBasicMaterial(opts), ROLE.signal), count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      for (let i = 0; i < count; i++) mesh.setColorAt(i, new THREE.Color(0xffffff));
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.frustumCulled = false;
      mesh.userData.role = ROLE.signal;
      scene.add(mesh);
      return mesh;
    };
    this.cores = instanced(new THREE.SphereGeometry(0.068, 12, 12), MAX_PACKETS);
    this.halos = instanced(new THREE.SphereGeometry(0.135, 10, 10), MAX_PACKETS, { transparent: true, opacity: 0.52 });
    this.trails = instanced(new THREE.SphereGeometry(0.036, 8, 8), MAX_PACKETS * 3, { transparent: true, opacity: 0.45 });
    this.frags = instanced(new THREE.TetrahedronGeometry(0.07), MAX_FRAGMENTS);

    const ringGeo = new THREE.RingGeometry(0.12, 0.17, 24);
    this.rings = Array.from({ length: MAX_RINGS }, () => {
      const mesh = new THREE.Mesh(ringGeo, patchMaterial(new THREE.MeshBasicMaterial({ transparent: true, side: THREE.DoubleSide, depthWrite: false }), ROLE.signal));
      mesh.rotation.x = Math.PI / 2;
      mesh.visible = false;
      mesh.userData.role = ROLE.signal;
      scene.add(mesh);
      return { mesh, age: 1 };
    });
    this.glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 20, 14),
      patchMaterial(new THREE.MeshBasicMaterial({ color: COLORS.amber, transparent: true, opacity: 0.4, depthWrite: false }), ROLE.signal)
    );
    this.glow.position.copy(platformAnchor);
    this.glow.visible = false;
    this.glow.userData.role = ROLE.signal;
    scene.add(this.glow);

    this.packets = Array.from({ length: MAX_PACKETS }, () => ({ active: false }));
    this.fragments = Array.from({ length: MAX_FRAGMENTS }, () => ({ age: 1, life: 0, pos: v(0, 0, 0), vel: v(0, 0, 0), spin: 0, size: 1, color: null }));
    this.nextFragment = 0;
    this.nextRing = 0;
    this.bridgeSign = 0;
    this.colors = {
      white: new THREE.Color(0xffffff),
      danger: new THREE.Color(COLORS.danger),
      sensor01: new THREE.Color(COLORS.cyan),
      sensor02b: new THREE.Color(COLORS.emeraldBright),
      uplink: new THREE.Color(COLORS.cyanBright),
    };
    this._m = new THREE.Matrix4();
    this._p = new THREE.Vector3();
    this._o = new THREE.Object3D();
  }

  event(ev, reduced) {
    const { stage, verdict, lane } = ev;
    const count = Math.max(1, Math.floor(Number(ev.count)) || 1);
    const sensor = LANES.includes(lane);
    if (verdict === 'accepted') {
      if (stage === 'bridge') {
        const now = performance.now();
        if (now - this.bridgeSign > 400) {
          this.bridgeSign = now;
          this.ring(this.bridgePoint, this.colors.uplink);
        }
        return;
      }
      const key = stage === 'platform' ? 'uplink' : stage === 'broker' && sensor ? lane : null;
      if (!key) return;
      const hot = sensor && this.host.state[lane].temp > 60;
      const color = hot ? this.colors.danger : this.colors[key];
      if (reduced) this.ring(this.paths[key].end, color);
      else this.spawn(key, 'accepted', stage, '', count, color, ev.detail);
      return;
    }
    if (verdict !== 'denied' || !['broker', 'bridge', 'platform', 'host'].includes(stage)) return;
    const atVm = stage === 'platform' || stage === 'host';
    const key = atVm ? 'extVm' : 'extBroker';
    const target = atVm ? 'vm' : stage;
    const reason = String(ev.reason || 'Denied');
    this.host._pulseExternal();
    if (this.host.externalAnchor) this.ring(this.host.externalAnchor, this.colors.danger);
    if (reduced) {
      this.ring(this.paths[key].end, this.colors.danger);
      this.host._noteDenied(target, reason, count);
    } else {
      this.spawn(key, 'denied', target, reason, count, this.colors.danger, ev.detail);
    }
  }

  spawn(key, verdict, target, reason, count, color, detail) {
    let free = null;
    let twin = null;
    let samePath = null;
    let oldest = null;
    for (const p of this.packets) {
      if (!p.active) {
        free ||= p;
        continue;
      }
      if (p.key === key && p.verdict === verdict && p.target === target && p.reason === reason) {
        if (p.delay > 0 || p.t < 0.1) twin = p;
        if (!samePath || p.t < samePath.t) samePath = p;
      }
      if (p.verdict === 'accepted' && (!oldest || p.t > oldest.t)) oldest = p;
    }
    const into = twin || (!free && samePath);
    if (into) {
      into.count += count;
      return;
    }
    const slot = free || oldest;
    if (!slot) return; // full of other denials; the counters keep the exact number
    // The uplink leaves when the reading it carries has reached the gateway
    let delay = 0;
    if (key === 'uplink' && verdict === 'accepted') {
      for (const p of this.packets) {
        if (p.active && p.verdict === 'accepted' && LANES.includes(p.key) && (!LANES.includes(detail) || detail === p.key)) {
          delay = Math.max(delay, p.delay + (1 - p.t) / p.speed);
        }
      }
    }
    slot.active = true;
    slot.key = key;
    slot.verdict = verdict;
    slot.target = target;
    slot.reason = reason;
    slot.count = count;
    slot.color = color;
    slot.delay = delay;
    slot.t = 0;
    slot.speed = this.paths[key].speed * (0.94 + Math.random() * 0.12);
  }

  ring(pos, color) {
    for (const r of this.rings) if (r.mesh.visible && r.age < 0.15 && r.mesh.position.equals(pos)) return;
    const r = this.rings[this.nextRing];
    this.nextRing = (this.nextRing + 1) % MAX_RINGS;
    r.age = 0;
    r.mesh.position.copy(pos);
    r.mesh.material.color.copy(color);
    r.mesh.visible = true;
  }

  burst(pos, size) {
    for (let i = 0; i < 8; i++) {
      const f = this.fragments[this.nextFragment];
      this.nextFragment = (this.nextFragment + 1) % MAX_FRAGMENTS;
      f.age = 0;
      f.life = 0.5 + Math.random() * 0.35;
      f.pos.copy(pos);
      f.vel.set(Math.random() - 0.5, Math.random() * 0.7 - 0.15, Math.random() - 0.5).multiplyScalar(1.9);
      f.spin = Math.random() * 6;
      f.size = size * (0.6 + Math.random() * 0.8);
    }
  }

  /** Removes accepted packets from a lane that just went down. */
  purge(lane) {
    for (const p of this.packets) if (p.key === lane && p.verdict === 'accepted') p.active = false;
  }

  clear() {
    for (const p of this.packets) p.active = false;
    for (const f of this.fragments) f.life = 0;
    for (const r of this.rings) r.mesh.visible = false;
    this.cores.count = this.halos.count = this.trails.count = this.frags.count = 0;
  }

  _put(mesh, i, pos, scale, color) {
    mesh.setMatrixAt(i, this._m.makeScale(scale, scale, scale).setPosition(pos));
    mesh.setColorAt(i, color);
  }

  _flush(mesh, count) {
    mesh.count = count;
    mesh.visible = count > 0;
    if (!count) return;
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.needsUpdate = true;
  }

  update(dt, construct, camera) {
    let n = 0;
    let trail = 0;
    for (const p of this.packets) {
      p.shown = false;
      if (!p.active) continue;
      if (p.delay > 0) {
        p.delay -= dt;
        continue;
      }
      const path = this.paths[p.key];
      p.t += dt * p.speed;
      if (p.t >= 1) {
        p.active = false;
        if (p.verdict === 'denied') {
          this.burst(path.end, 1 + Math.min(Math.log10(p.count), 1.5) * 0.4);
          this.host._noteDenied(p.target, p.reason, p.count);
        } else {
          this.ring(path.end, p.color);
        }
        continue;
      }
      const pos = path.curve.getPoint(p.t, (p.pos ||= new THREE.Vector3()));
      const reach = THREE.MathUtils.smoothstep(camera.position.distanceTo(pos), 2, 7);
      const scale = (1 + construct * (reach * 0.7 - 0.5)) * (1 + Math.min(Math.log10(p.count), 2) * 0.22);
      p.shown = true;
      this._put(this.cores, n, pos, scale, p.verdict === 'denied' ? p.color : this.colors.white);
      this._put(this.halos, n, pos, scale, p.color);
      n++;
      for (let k = 1; k <= 3; k++) {
        const at = path.curve.getPoint(Math.max(p.t - k * 0.034, 0), this._p);
        this._put(this.trails, trail++, at, scale * (1.6 - k * 0.3), p.color);
      }
    }
    this._flush(this.cores, n);
    this._flush(this.halos, n);
    this._flush(this.trails, trail);

    let m = 0;
    const o = this._o;
    for (const f of this.fragments) {
      if (f.age >= f.life) continue;
      f.age += dt;
      f.vel.y -= 2.6 * dt;
      f.pos.addScaledVector(f.vel, dt);
      o.position.copy(f.pos);
      o.rotation.set(f.spin + f.age * 7, f.spin * 2 + f.age * 5, 0);
      o.scale.setScalar(Math.max(0, f.size * (1 - f.age / f.life)));
      o.updateMatrix();
      this.frags.setMatrixAt(m, o.matrix);
      this.frags.setColorAt(m++, this.colors.danger);
    }
    this._flush(this.frags, m);

    for (const r of this.rings) {
      if (!r.mesh.visible) continue;
      r.age += dt;
      const k = r.age / 0.78;
      if (k >= 1) {
        r.mesh.visible = false;
        continue;
      }
      r.mesh.scale.set(1 + k * 2.2, 1 + k * 2.2, 1);
      r.mesh.material.opacity = (1 - k) * 0.85;
    }
  }
}

class GreenhouseScene {
  constructor() {
    this.container = null;
    this.labelsEl = null;
    this.calloutEls = {};
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.resizeObserver = null;
    this.rafId = null;
    this.ready = false;
    this.disposed = false;
    this._lastW = 0;
    this._lastH = 0;

    this.state = {
      initialized: false,
      mode: 'virtual',
      brokerUp: true,
      vmOnline: true,
      nginxUp: true,
      pipelineStatus: 'standby',
      sensor01: { running: false, temp: null, hum: null, ts: null, fresh: false },
      sensor02b: { running: false, temp: null, hum: null, ts: null, fresh: false },
      bridge: { running: false, forwarded: null, rejected: null },
    };

    this.plants = [];
    this.trees = [];
    this.fx = null;
    this.eventLabels = {};
    this.chips = [];
    this._alertUntil = 0;
    this._clockSkew = Infinity;
    this._staleSince = 0;
    this._laneLive = {};
    this.sensorNodes = {};
    this.curves = {};
    this.conduits = {};
    this.gatewayAnchor = null;
    this.gatewayLabelWorld = null;
    this.gatewayVisuals = null;
    this.platformAnchor = null;
    this.platformLabelWorld = null;
    this.platformVisuals = null;
    this.externalAnchor = null;
    this.externalLabelWorld = null;
    this.externalVisuals = null;
    this._externalPulseUntil = 0;
    this.fireflies = null;
    this.fireflyBase = [];
    this.growLightLeft = null;
    this.growLightRight = null;
    this.growStripMat = null;
    this._growTargetIntensity = 1.65;
    this._growStripTargetColor = new THREE.Color(COLORS.standbyLed);

    this._camLerp = null;
    this._clockLast = 0;
    this._elapsed = 0;
    this._onScreen = true;
    this._shadowAge = Infinity;
    this._pendingPreset = null;
    this._idleResumeTimer = null;
    this._projVec = new THREE.Vector3();
    this._tmpColor = new THREE.Color();
    this.minimal = null;
    this._pendingView = null;
    this._worldDrawn = false;
    this._warming = false;
    this._warmObject = null;
    this._warmShadows = false;
    this._queued = null;
    this._pendingEvents = [];
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this._noRoom = false;
    this.frame = null; // free area of the canvas in CSS pixels, plus the camera zoom
    this._frameTween = null;
    this._sizeKey = '';
    this._ratio = 1;
    this._slowFor = 0;
    this._gpuMs = null;
    this._gpuQuery = null;
    this._minInterval = Infinity;
  }

  init(containerEl) {
    if (!containerEl || this.container) return;
    this.container = containerEl;
    ensureOverlayStyles();
    this._load().catch((err) => {
      console.error('[Greenhouse3D] init error:', err);
      this._renderFallback(this.renderer ? 'WebGL initialization failed.' : 'WebGL unavailable.');
    });
  }

  /** Builds, compiles and uploads the scene in small steps, so the page stays usable; the canvas fades in when a frame is complete. */
  async _load() {
    await this._nextTask();
    const textures = {
      sky: makeSkyTexture,
      grass: makeGrassTexture,
      brick: makeBrickTexture,
      cedar: makeCedarTexture,
      soil: makeSoilTexture,
      stone: makeFlagstoneTexture,
    };
    const steps = [
      ...Object.entries(textures).map(([name, make]) => () => { (this.textures ||= {})[name] = make(); }),
      () => this._buildRenderer(),
      () => this._buildScene(),
      () => this._buildLighting(),
      () => this._buildGardenEnvironment(),
      () => this._buildGlasshouse(),
      () => this._buildPlantersAndBotanicals(),
      () => this._mergeStaticMeshes(),
      () => this._buildSensorNodes(),
      () => this._buildPoleGateway(),
      () => this._buildPlatformRelay(),
      () => this._buildExternalNode(),
      () => this._buildTrajectoryCurves(),
      () => { this.fx = new EventFx(this); },
      () => this._buildFireflies(),
      () => this._buildMinimal(),
      () => {
        this._buildControls();
        this._buildPointerRules();
        this._gpuTimer = this.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2');
        this._initCallouts();
        this._hideUntilReady();
      },
    ];
    let start = performance.now();
    const rest = async () => {
      if (performance.now() - start <= 8) return;
      await this._nextTask();
      start = performance.now();
    };
    for (const step of steps) {
      const parts = step(); // the long steps are generators that stop between their pieces
      if (parts?.next) while (!parts.next().done) await rest();
      await rest();
    }

    // Prepare the view the page asks for, again if the switch was used meanwhile
    let view;
    do {
      view = this._pendingView || 'world';
      this.minimal.set(view === 'minimal', { instant: true });
      await this._prepare(view !== 'minimal');
    } while (view !== (this._pendingView || 'world'));
    this._worldDrawn = view !== 'minimal';

    this.resizeObserver = new ResizeObserver(() => {
      this.resize();
      this._checkResumeLoop();
    });
    this.resizeObserver.observe(this.container);
    this._onVisibilityChange = () => {
      if (document.hidden) this.fx.clear();
      this._checkResumeLoop();
    };
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    // Stop drawing while the canvas is scrolled out of view
    this.intersectionObserver = new IntersectionObserver((entries) => {
      this._onScreen = entries[entries.length - 1].isIntersecting;
      this._checkResumeLoop();
    });
    this.intersectionObserver.observe(this.container);

    this.ready = true;
    this._applyStateVisuals();
    if (this._pendingPreset) {
      this.setCamera(this._pendingPreset);
      this._pendingPreset = null;
      // Nothing is on screen yet: start there, without a flight
      this.camera.position.copy(this._camLerp.pos);
      this.controls.target.copy(this._camLerp.target);
      this._camLerp = null;
    }
    this.resize();
    this._reframe(true);
    this._startLoop();
    for (const ev of this._pendingEvents.splice(0)) this.event(ev);
    await this._nextFrame();
    await this._nextFrame();
    this.renderer.domElement.style.opacity = '1';
    if (this.labelsEl) Object.assign(this.labelsEl.style, { opacity: '1', visibility: 'visible' });
    console.info('[Greenhouse3D] initialized');

    if (this.minimal.settledOn) {
      this._warmWorld(); // loaded in Minimal: nothing of the World has been compiled or uploaded yet
    } else {
      // Have the shaders that only the switch to Minimal uses ready too
      for (const object of [...this.minimal.fields, this.minimal.edges[0]]) this.renderer.compileAsync(object, this.camera, this.scene);
    }
  }

  _nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(resolve));
  }

  /** Lets the page paint and handle input before the next piece of work. */
  _nextTask() {
    return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));
  }

  _hideUntilReady() {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    for (const el of [this.renderer.domElement, this.labelsEl]) {
      if (!el) continue;
      el.style.opacity = '0';
      if (!reduced) el.style.transition = 'opacity 600ms ease';
    }
    if (this.labelsEl) this.labelsEl.style.visibility = 'hidden';
  }

  _renderFallback(message) {
    if (!this.container) return;
    const box = document.createElement('div');
    box.style.cssText = 'width:100%;height:100%;min-height:240px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:24px;text-align:center;color:var(--ink-2,#b8b8b2);background:var(--bg,#0c0c0c);font-family:var(--sans);';
    box.innerHTML = `<div style="font-size:13px;font-weight:600;color:var(--ink,#f5f5f3);">3D Greenhouse</div><div style="font-size:12px;">${message}</div>`;
    this.container.prepend(box);
  }

  _buildRenderer() {
    const width = Math.max(this.container.clientWidth || 0, 320);
    const height = Math.max(this.container.clientHeight || 0, 240);
    this._lastW = width;
    this._lastH = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(COLORS.bg, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // refreshed in _animate at SHADOW_INTERVAL
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.outline = 'none';

    // Preserve #three-labels if already present in DOM
    const existingLabels = this.container.querySelector('#three-labels');
    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
    if (existingLabels) {
      this.container.appendChild(existingLabels);
      this.labelsEl = existingLabels;
    }
  }

  _buildScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.FogExp2(COLORS.bg, 0.036);

    // Procedural twilight sky dome
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(92, 32, 20),
      new THREE.MeshBasicMaterial({ map: this.textures.sky, side: THREE.BackSide, fog: false })
    );
    sky.userData.role = ROLE.sky;
    this.scene.add(sky);

    const width = Math.max(this.container.clientWidth || 0, 320);
    const height = Math.max(this.container.clientHeight || 0, 240);
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 160);
    this.camera.position.set(...CAMERA_PRESETS.overview.pos);
  }

  _buildLighting() {
    // Twilight sky hemisphere
    const hemi = new THREE.HemisphereLight(0x88a2cc, 0x1e261c, 0.95);
    this.scene.add(hemi);

    // Warm golden-dusk low sun key light
    const sun = new THREE.DirectionalLight(0xffcf96, 1.45);
    sun.position.set(-9, 8.5, 7);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 32;
    const d = 8.5;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0006;
    this.scene.add(sun);

    // Cool twilight rim light from opposite horizon
    const moonRim = new THREE.DirectionalLight(0x6090d8, 0.55);
    moonRim.position.set(8, 6, -9);
    this.scene.add(moonRim);

    // Overhead full-spectrum interior grow lights
    this.growLightLeft = new THREE.PointLight(COLORS.warmLed, 2.8, 9.5, 1.5);
    this.growLightLeft.position.set(-1.35, 2.32, 0);
    this.scene.add(this.growLightLeft);

    this.growLightRight = new THREE.PointLight(COLORS.warmLed, 2.8, 9.5, 1.5);
    this.growLightRight.position.set(1.35, 2.32, 0);
    this.scene.add(this.growLightRight);
  }

  _buildGardenEnvironment() {
    // Endless 180x180 rolling grass meadow with smooth outer falloff into #0c0c0c fog
    this.textures.grass.repeat.set(36, 36);
    const groundGeo = new THREE.PlaneGeometry(180, 180, 64, 64);
    groundGeo.rotateX(-Math.PI / 2);
    const pos = groundGeo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.hypot(x * 0.85, z * 0.85);
      const flatMask = THREE.MathUtils.smoothstep(dist, 3.8, 9.5);
      const outerFade = 1.0 - THREE.MathUtils.smoothstep(dist, 28, 72);
      const hill = (Math.sin(x * 0.22) * Math.cos(z * 0.2) * 0.72 + Math.sin(x * 0.11 + z * 0.14) * 0.5) * flatMask * outerFade;
      pos.setY(i, hill - 0.02);
    }
    groundGeo.computeVertexNormals();

    const meadow = new THREE.Mesh(
      groundGeo,
      new THREE.MeshStandardMaterial({ map: this.textures.grass, roughness: 0.94, metalness: 0.02 })
    );
    meadow.receiveShadow = true;
    meadow.userData.role = ROLE.ground;
    this.scene.add(meadow);

    // Instanced grass tufts scattered across the twilight meadow (1 draw call)
    const tuftGeo = new THREE.ConeGeometry(0.06, 0.22, 4);
    tuftGeo.translate(0, 0.11, 0);
    const tuftMat = new THREE.MeshStandardMaterial({ color: 0x263f27, roughness: 0.9, flatShading: true });
    const tuftCount = 220;
    const tuftMesh = new THREE.InstancedMesh(tuftGeo, tuftMat, tuftCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < tuftCount; i++) {
      const a = (i * 2.39996) % (Math.PI * 2);
      const r = 3.8 + ((i * 73) % 100) / 100 * 18.0;
      const gx = Math.cos(a) * r;
      const gz = Math.sin(a) * r;
      if (Math.abs(gx) < 3.4 && Math.abs(gz) < 3.2) {
        dummy.scale.set(0, 0, 0);
      } else {
        dummy.position.set(gx, -0.02, gz);
        dummy.rotation.set(0, a, (i % 3 - 1) * 0.12);
        const s = 0.7 + ((i * 19) % 10) * 0.08;
        dummy.scale.set(s, s * 1.15, s);
      }
      dummy.updateMatrix();
      tuftMesh.setMatrixAt(i, dummy.matrix);
    }
    tuftMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(tuftMesh);

    // Instanced distant pine/birch tree silhouettes ringing the horizon (2 draw calls total)
    const farCount = 28;
    const farTrunkMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.08, 0.15, 2.2, 6),
      new THREE.MeshStandardMaterial({ color: 0x2f251e, roughness: 0.92 }),
      farCount
    );
    const farCrownMesh = new THREE.InstancedMesh(
      new THREE.IcosahedronGeometry(1.15, 1),
      new THREE.MeshStandardMaterial({ color: 0x192b1d, roughness: 0.88, flatShading: true }),
      farCount
    );
    for (let i = 0; i < farCount; i++) {
      const a = (i / farCount) * Math.PI * 2 + (i % 2) * 0.12;
      const r = 14 + (i % 5) * 2.6; // outside the orbit of the overview camera
      const tx = Math.cos(a) * r;
      const tz = Math.sin(a) * r;
      const sc = 0.95 + (i % 4) * 0.35;
      dummy.position.set(tx, 1.1 * sc, tz);
      dummy.rotation.set(0, a, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      farTrunkMesh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(tx, 2.65 * sc, tz);
      dummy.scale.set(sc * 1.05, sc * 1.35, sc * 1.05);
      dummy.updateMatrix();
      farCrownMesh.setMatrixAt(i, dummy.matrix);
    }
    farTrunkMesh.instanceMatrix.needsUpdate = true;
    farCrownMesh.instanceMatrix.needsUpdate = true;
    this.scene.add(farTrunkMesh);
    this.scene.add(farCrownMesh);

    // Warm distant garden lanterns for twilight depth
    const farLanternMat = new THREE.MeshBasicMaterial({ color: COLORS.bollard });
    for (const [lx, lz] of [[-7.2, -5.8], [7.8, -5.2], [-6.8, 5.4]]) {
      const orb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 8, 8), farLanternMat);
      orb.position.set(lx, 0.95, lz);
      this.scene.add(orb);
    }

    // Warm flagstone stepping path leading to the greenhouse door
    const stoneMat = new THREE.MeshStandardMaterial({ map: this.textures.stone, roughness: 0.85, metalness: 0.04 });
    const stones = [
      [0.0, 2.35, 1.05, 0.62, 0.04],
      [-0.12, 3.12, 0.88, 0.56, -0.06],
      [0.14, 3.85, 0.94, 0.58, 0.08],
      [-0.08, 4.62, 0.86, 0.54, -0.05],
      [0.06, 5.38, 0.9, 0.52, 0.03],
    ];
    for (const [sx, sz, sw, sd, rot] of stones) {
      const slab = new THREE.Mesh(new THREE.BoxGeometry(sw, 0.06, sd), stoneMat);
      slab.position.set(sx, 0.015, sz);
      slab.rotation.y = rot;
      slab.receiveShadow = true;
      slab.castShadow = true;
      this.scene.add(slab);
    }

    // Warm garden path bollard lights casting golden pools on the grass
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x242220, roughness: 0.4, metalness: 0.7 });
    const lanternMat = new THREE.MeshBasicMaterial({ color: COLORS.bollard });
    const bollardCoords = [
      [-0.95, 2.75],
      [0.95, 2.75],
      [-1.02, 4.35],
      [1.02, 4.35],
    ];
    for (const [bx, bz] of bollardCoords) {
      const b = new THREE.Group();
      b.position.set(bx, 0, bz);
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.52, 8), bollardMat);
      post.position.y = 0.26;
      post.castShadow = true;
      b.add(post);

      const glow = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.11, 8), lanternMat);
      glow.position.y = 0.46;
      b.add(glow);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.03, 8), bollardMat);
      cap.position.y = 0.53;
      b.add(cap);

      const pool = new THREE.PointLight(COLORS.bollard, 0.9, 3.6, 2.0);
      pool.position.y = 0.46;
      b.add(pool);

      this.scene.add(b);
    }

    // Swaying garden birch/cypress trees & shrubs framing the greenhouse
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4b3a2e, roughness: 0.9 });
    const foliageMats = [
      new THREE.MeshStandardMaterial({ color: 0x1f3a24, roughness: 0.82, flatShading: true }),
      new THREE.MeshStandardMaterial({ color: 0x2a4d2f, roughness: 0.8, flatShading: true }),
      new THREE.MeshStandardMaterial({ color: 0x355c37, roughness: 0.78, flatShading: true }),
    ];

    const addTree = (x, z, scale = 1.0, seed = 1) => {
      // Own materials, so this tree can fade when the orbit brings it in front
      const own = new Map();
      const mine = (mat) => {
        if (!own.has(mat)) {
          const clone = mat.clone();
          clone.userData.fade = { value: 1 };
          own.set(mat, clone);
        }
        return own.get(mat);
      };
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const trunkH = 1.6 * scale;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * scale, 0.12 * scale, trunkH, 7), mine(trunkMat));
      trunk.position.y = trunkH / 2;
      trunk.castShadow = true;
      g.add(trunk);

      // Organic layered foliage puffs (no spiky cones)
      const puffs = [
        [0, trunkH + 0.55 * scale, 0, 0.75 * scale],
        [-0.38 * scale, trunkH + 0.28 * scale, 0.2 * scale, 0.55 * scale],
        [0.36 * scale, trunkH + 0.34 * scale, -0.18 * scale, 0.58 * scale],
        [0.05 * scale, trunkH + 1.15 * scale, 0.05 * scale, 0.52 * scale],
      ];
      puffs.forEach(([px, py, pz, r], idx) => {
        const puff = new THREE.Mesh(
          new THREE.IcosahedronGeometry(r, 1),
          mine(foliageMats[(idx + seed) % foliageMats.length])
        );
        puff.position.set(px, py, pz);
        puff.scale.set(1.0, 0.86, 1.0);
        puff.castShadow = true;
        g.add(puff);
      });

      this.scene.add(g);
      this.trees.push({ group: g, phase: seed * 1.3, amp: 0.015, mats: [...own.values()] });
    };

    addTree(-5.2, -3.4, 1.35, 1);
    addTree(-4.6, 1.4, 1.05, 2);
    addTree(5.4, -3.2, 1.25, 3);
    addTree(5.1, 1.9, 0.95, 4);
    addTree(-1.8, -5.2, 1.4, 5);
    addTree(2.4, -5.0, 1.15, 6);

    // Rounded garden shrubs hugging the brick knee wall corners
    const shrubCoords = [
      [-3.15, 1.95, 0.45], [-3.25, 1.35, 0.36],
      [3.15, 1.95, 0.42], [3.2, 1.35, 0.34],
      [-3.15, -1.9, 0.48], [3.15, -2.0, 0.44],
    ];
    shrubCoords.forEach(([sx, sz, r], i) => {
      const shrub = new THREE.Mesh(
        new THREE.IcosahedronGeometry(r, 1),
        foliageMats[i % foliageMats.length]
      );
      shrub.position.set(sx, r * 0.62, sz);
      shrub.scale.set(1.15, 0.78, 1.05);
      shrub.castShadow = true;
      shrub.receiveShadow = true;
      this.scene.add(shrub);
    });
  }

  _buildGlasshouse() {
    const group = new THREE.Group();
    group.userData.role = ROLE.structure;

    const W = 5.2;
    const D = 3.8;
    const hx = W / 2;
    const hz = D / 2;
    const kneeH = 0.44;
    const wallH = 1.82;
    const ridgeH = 1.12;
    const eaveY = kneeH + wallH;
    const ridgeY = eaveY + ridgeH;

    // Interior flagstone floor & central walkway
    const floorBase = new THREE.Mesh(
      new THREE.BoxGeometry(W + 0.16, 0.08, D + 0.16),
      new THREE.MeshStandardMaterial({ map: this.textures.stone, roughness: 0.88 })
    );
    floorBase.position.y = 0.04;
    floorBase.receiveShadow = true;
    group.add(floorBase);

    // Textured brick knee wall (0.44m tall) around perimeter, open at front doorway
    const brickMat = new THREE.MeshStandardMaterial({ map: this.textures.brick, roughness: 0.88, metalness: 0.04 });
    const sillMat = new THREE.MeshStandardMaterial({ color: 0x6f6960, roughness: 0.75 });
    const wt = 0.16;

    const addKneeWall = (x, z, lenX, lenZ) => {
      const wall = new THREE.Mesh(new THREE.BoxGeometry(lenX, kneeH, lenZ), brickMat);
      wall.position.set(x, kneeH / 2, z);
      wall.castShadow = true;
      wall.receiveShadow = true;
      group.add(wall);

      const sill = new THREE.Mesh(new THREE.BoxGeometry(lenX + 0.04, 0.045, lenZ + 0.04), sillMat);
      sill.position.set(x, kneeH + 0.02, z);
      sill.castShadow = true;
      group.add(sill);
    };

    addKneeWall(-hx, 0, wt, D + wt);
    addKneeWall(hx, 0, wt, D + wt);
    addKneeWall(0, -hz, W + wt, wt);
    const frontWallW = (W - 1.15) / 2;
    addKneeWall(-hx + frontWallW / 2, hz, frontWallW, wt);
    addKneeWall(hx - frontWallW / 2, hz, frontWallW, wt);

    // Detailed dark powder-coated steel frame
    const steelMat = new THREE.MeshStandardMaterial({
      color: COLORS.steel,
      roughness: 0.36,
      metalness: 0.65,
    });
    const up = new THREE.Vector3(0, 1, 0);
    const addBeam = (x1, y1, z1, x2, y2, z2, th = 0.062) => {
      const p1 = new THREE.Vector3(x1, y1, z1);
      const p2 = new THREE.Vector3(x2, y2, z2);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      if (len < 1e-4) return;
      const m = new THREE.Mesh(new THREE.BoxGeometry(th, len, th), steelMat);
      m.position.copy(p1).add(p2).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(up, dir.normalize());
      m.castShadow = true;
      group.add(m);
    };

    // Eaves, ridge & gutter channels
    addBeam(-hx, eaveY, -hz, -hx, eaveY, hz, 0.075);
    addBeam(hx, eaveY, -hz, hx, eaveY, hz, 0.075);
    addBeam(0, ridgeY, -hz, 0, ridgeY, hz, 0.085);
    addBeam(-hx, eaveY, -hz, hx, eaveY, -hz, 0.065);
    addBeam(-hx, eaveY, hz, hx, eaveY, hz, 0.065);

    // Portal mullions & rafters
    const zStops = [-hz, -hz / 3, hz / 3, hz];
    for (const z of zStops) {
      addBeam(-hx, kneeH, z, -hx, eaveY, z, 0.068);
      addBeam(hx, kneeH, z, hx, eaveY, z, 0.068);
      addBeam(-hx, eaveY, z, 0, ridgeY, z, 0.062);
      addBeam(hx, eaveY, z, 0, ridgeY, z, 0.062);
    }

    // Front sliding glass door frame + brushed handle
    addBeam(-0.58, 0.06, hz, -0.58, eaveY, hz, 0.06);
    addBeam(0.58, 0.06, hz, 0.58, eaveY, hz, 0.06);
    addBeam(-0.58, eaveY - 0.08, hz, 0.58, eaveY - 0.08, hz, 0.055);
    addBeam(0, kneeH, -hz, 0, ridgeY, -hz, 0.055);

    // Slightly ajar sliding door leaf on front +Z
    const doorHandle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.014, 0.014, 0.32, 8),
      new THREE.MeshStandardMaterial({ color: 0xc4c4be, roughness: 0.25, metalness: 0.85 })
    );
    doorHandle.position.set(0.42, 1.15, hz + 0.06);
    group.add(doorHandle);

    // Overhead suspended LED grow-light bars inside the glasshouse
    const barMat = new THREE.MeshStandardMaterial({ color: 0x1c1e20, roughness: 0.4, metalness: 0.7 });
    const stripMat = new THREE.MeshBasicMaterial({ color: COLORS.warmLed });
    this.growStripMat = stripMat;
    for (const lx of [-1.38, 1.38]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.045, 2.7), barMat);
      bar.position.set(lx, 2.46, 0);
      group.add(bar);

      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.015, 2.6), stripMat);
      strip.position.set(lx, 2.435, 0);
      group.add(strip);

      // Suspension cables
      for (const cz of [-1.0, 1.0]) {
        const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.55, 6), steelMat);
        cable.position.set(lx, 2.74, cz);
        group.add(cable);
      }
    }

    // Physically reflective glass panes
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xdff0f8,
      transparent: true,
      opacity: 0.22,
      roughness: 0.08,
      metalness: 0.06,
      reflectivity: 0.95,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      depthWrite: false,
    });

    const sideGeo = new THREE.PlaneGeometry(D, wallH);
    const leftGlass = new THREE.Mesh(sideGeo, glassMat);
    leftGlass.rotation.y = Math.PI / 2;
    leftGlass.position.set(-hx, kneeH + wallH / 2, 0);
    group.add(leftGlass);

    const rightGlass = new THREE.Mesh(sideGeo, glassMat);
    rightGlass.rotation.y = Math.PI / 2;
    rightGlass.position.set(hx, kneeH + wallH / 2, 0);
    group.add(rightGlass);

    const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(W, wallH), glassMat);
    backGlass.position.set(0, kneeH + wallH / 2, -hz);
    group.add(backGlass);

    const frontLeftGlass = new THREE.Mesh(new THREE.PlaneGeometry(frontWallW, wallH), glassMat);
    frontLeftGlass.position.set(-hx + frontWallW / 2, kneeH + wallH / 2, hz);
    group.add(frontLeftGlass);

    const frontRightGlass = new THREE.Mesh(new THREE.PlaneGeometry(frontWallW, wallH), glassMat);
    frontRightGlass.position.set(hx - frontWallW / 2, kneeH + wallH / 2, hz);
    group.add(frontRightGlass);

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-hx, 0);
    gableShape.lineTo(hx, 0);
    gableShape.lineTo(0, ridgeH);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);

    const fGable = new THREE.Mesh(gableGeo, glassMat);
    fGable.position.set(0, eaveY, hz);
    group.add(fGable);

    const bGable = new THREE.Mesh(gableGeo, glassMat);
    bGable.position.set(0, eaveY, -hz);
    group.add(bGable);

    const roofLen = Math.hypot(hx, ridgeH);
    const roofAngle = Math.atan2(ridgeH, hx);
    const roofGeo = new THREE.PlaneGeometry(roofLen, D);

    const lRoof = new THREE.Mesh(roofGeo, glassMat);
    lRoof.position.set(-hx / 2, eaveY + ridgeH / 2, 0);
    lRoof.rotation.order = 'YXZ';
    lRoof.rotation.x = -Math.PI / 2;
    lRoof.rotation.y = -roofAngle;
    group.add(lRoof);

    const rRoof = new THREE.Mesh(roofGeo, glassMat);
    rRoof.position.set(hx / 2, eaveY + ridgeH / 2, 0);
    rRoof.rotation.order = 'YXZ';
    rRoof.rotation.x = -Math.PI / 2;
    rRoof.rotation.y = roofAngle;
    group.add(rRoof);

    for (const m of group.children) if (m.material === glassMat) m.userData.role = ROLE.glass;
    this.scene.add(group);
  }

  _buildPlantersAndBotanicals() {
    const cedarMat = new THREE.MeshStandardMaterial({ map: this.textures.cedar, roughness: 0.78, metalness: 0.04 });
    const bracketMat = new THREE.MeshStandardMaterial({ color: 0x222426, roughness: 0.4, metalness: 0.75 });
    const soilMat = new THREE.MeshStandardMaterial({ map: this.textures.soil, roughness: 0.96, metalness: 0.02 });
    const dripMat = new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 0.6 });

    const leafPalette = [0x2d5e37, 0x3e7a48, 0x4f8f54, 0x224a2b];
    const leafMats = leafPalette.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.58, metalness: 0.04 })
    );
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x2c4e2c, roughness: 0.75 });
    const tomatoMat = new THREE.MeshStandardMaterial({ color: 0xe0483e, roughness: 0.3, metalness: 0.05 });
    const blossomMat = new THREE.MeshStandardMaterial({ color: 0xf7f2df, roughness: 0.6 });

    // Shared curved botanical leaf geometry (organic flattened ellipsoid, NOT spiky cone)
    const leafGeo = new THREE.SphereGeometry(0.11, 7, 5);
    leafGeo.scale(1.45, 0.22, 0.72);
    const tomatoGeo = new THREE.SphereGeometry(0.032, 8, 8);
    const blossomGeo = new THREE.SphereGeometry(0.022, 6, 6);

    const createBotanicalPlant = (x, y, z, scale = 1.0, seed = 1) => {
      const plant = new THREE.Group();
      plant.position.set(x, y, z);

      // Multi-stem branching herb/tomato plant
      const stemCount = 3 + (seed % 2);
      for (let s = 0; s < stemCount; s++) {
        const angle = (s / stemCount) * Math.PI * 2 + seed * 0.9;
        const h = (0.34 + (s % 2) * 0.14) * scale;
        const stem = new THREE.Mesh(
          new THREE.CylinderGeometry(0.01 * scale, 0.018 * scale, h, 5),
          stemMat
        );
        stem.position.set(Math.cos(angle) * 0.04 * scale, h / 2, Math.sin(angle) * 0.04 * scale);
        stem.rotation.z = -Math.cos(angle) * 0.18;
        stem.rotation.x = Math.sin(angle) * 0.18;
        plant.add(stem);

        // Layered arched leaves along each stem
        for (let l = 0; l < 4; l++) {
          const la = angle + l * 1.45;
          const ly = h * (0.42 + l * 0.18);
          const leaf = new THREE.Mesh(leafGeo, leafMats[(l + s + seed) % leafMats.length]);
          leaf.scale.multiplyScalar((0.75 + (l % 2) * 0.28) * scale);
          leaf.position.set(
            Math.cos(la) * 0.12 * scale,
            ly,
            Math.sin(la) * 0.12 * scale
          );
          leaf.rotation.y = -la;
          leaf.rotation.z = -0.32 - (l % 2) * 0.16;
          leaf.castShadow = true;
          plant.add(leaf);
        }

        // Occasional ripe cherry tomatoes or subtle white blossoms
        if ((seed + s) % 3 === 0) {
          const fruit = new THREE.Mesh(tomatoGeo, tomatoMat);
          fruit.position.set(Math.cos(angle + 0.5) * 0.11 * scale, h * 0.72, Math.sin(angle + 0.5) * 0.11 * scale);
          plant.add(fruit);
        } else if ((seed + s) % 4 === 1) {
          const fl = new THREE.Mesh(blossomGeo, blossomMat);
          fl.position.set(Math.cos(angle - 0.4) * 0.1 * scale, h * 0.85, Math.sin(angle - 0.4) * 0.1 * scale);
          plant.add(fl);
        }
      }

      this.scene.add(plant);
      this.plants.push({
        group: plant,
        phase: seed * 1.17,
        speed: 1.1 + (seed % 4) * 0.16,
        amp: 0.032 + (seed % 3) * 0.008,
      });
    };

    let seed = 1;
    for (const bx of [-1.42, 1.42]) {
      // Warm cedar wood raised planter bed
      const bed = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.52, 3.05), cedarMat);
      bed.position.set(bx, 0.34, 0);
      bed.castShadow = true;
      bed.receiveShadow = true;
      bed.userData.role = ROLE.structure;
      this.scene.add(bed);

      // Corner steel brackets
      for (const cx of [-0.76, 0.76]) {
        for (const cz of [-1.52, 1.52]) {
          const br = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.53, 0.05), bracketMat);
          br.position.set(bx + cx, 0.34, cz);
          this.scene.add(br);
        }
      }

      // Rich dark soil
      const soil = new THREE.Mesh(new THREE.BoxGeometry(1.40, 0.08, 2.92), soilMat);
      soil.position.set(bx, 0.58, 0);
      soil.receiveShadow = true;
      soil.userData.role = ROLE.structure;
      this.scene.add(soil);

      // Black drip-irrigation tubing running down each planter bed
      for (const dx of [-0.32, 0.32]) {
        const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 2.82, 6), dripMat);
        tube.rotation.x = Math.PI / 2;
        tube.position.set(bx + dx, 0.625, 0);
        this.scene.add(tube);
      }

      // Distribute realistic botanical plants (leaving center clear for sensor stake)
      const zOffsets = [-1.12, -0.58, 0.58, 1.12];
      const xOffsets = [-0.36, 0.36];
      for (const zo of zOffsets) {
        for (const xo of xOffsets) {
          createBotanicalPlant(
            bx + xo + ((seed % 3) - 1) * 0.04,
            0.61,
            zo + ((seed % 2) - 0.5) * 0.06,
            0.9 + (seed % 4) * 0.12,
            seed++
          );
        }
      }
    }
  }

  /**
   * Joins meshes that never move on their own into one mesh per material.
   * Each plant and tree keeps its own group so it can still sway.
   */
  *_mergeStaticMeshes() {
    const swaying = [...this.plants, ...this.trees].map((p) => p.group);
    const inSwaying = (o) => { for (; o; o = o.parent) if (swaying.includes(o)) return true; return false; };
    for (const group of swaying) yield* this._mergeByMaterial(group, () => true);
    yield* this._mergeByMaterial(this.scene, (o) => !inSwaying(o));
  }

  *_mergeByMaterial(root, accept) {
    root.updateWorldMatrix(true, true);
    const toRoot = root.matrixWorld.clone().invert();
    const buckets = new Map();
    root.traverse((o) => {
      if (!o.isMesh || o.isInstancedMesh || o.children.length || !accept(o)) return;
      const role = this._roleFor(o);
      if (role === ROLE.sky || role === ROLE.ground || role === ROLE.glass) return;
      const key = [o.material.uuid, role, o.castShadow, o.receiveShadow].join();
      if (!buckets.has(key)) buckets.set(key, { role, meshes: [] });
      buckets.get(key).meshes.push(o);
    });
    for (const { role, meshes } of buckets.values()) {
      if (meshes.length < 2) continue;
      const indexed = meshes.every((m) => m.geometry.index);
      const parts = meshes.map((m) => {
        const g = indexed || !m.geometry.index ? m.geometry.clone() : m.geometry.toNonIndexed();
        return g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(toRoot, m.matrixWorld));
      });
      const geometry = mergeGeometries(parts);
      parts.forEach((g) => g.dispose());
      if (!geometry) continue;
      const merged = new THREE.Mesh(geometry, meshes[0].material);
      merged.castShadow = meshes[0].castShadow;
      merged.receiveShadow = meshes[0].receiveShadow;
      merged.userData.role = role;
      for (const m of meshes) m.removeFromParent();
      root.add(merged);
      yield;
    }
  }

  _buildSensorNodes() {
    this.sensorNodes.sensor01 = this._createSensorAssembly('sensor01', -1.38, 0.62, 0.05, true);
    this.sensorNodes.sensor02b = this._createSensorAssembly('sensor02b', 1.38, 0.62, 0.05, false);
  }

  _createSensorAssembly(id, x, y, z, supportsEsp32) {
    const root = new THREE.Group();
    root.position.set(x, y, z);

    // Brushed aluminum mounting stake
    const alumMat = new THREE.MeshStandardMaterial({ color: 0x9ea4a8, roughness: 0.3, metalness: 0.82 });
    const stake = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.64, 10), alumMat);
    stake.position.y = 0.32;
    stake.castShadow = true;
    root.add(stake);

    // Compact weatherproof enclosure
    const boxMat = new THREE.MeshStandardMaterial({
      color: 0x2b2e31,
      emissive: 0x000000,
      emissiveIntensity: 0.25,
      roughness: 0.45,
      metalness: 0.35,
    });
    const enc = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.11), boxMat);
    enc.position.y = 0.64;
    enc.castShadow = true;
    root.add(enc);

    // Illuminated status collar around enclosure top shoulder
    const collarMat = new THREE.MeshBasicMaterial({ color: COLORS.offlineNode });
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.092, 0.011, 8, 24), collarMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.752;
    root.add(collar);

    // Status LED on enclosure front
    const ledMat = new THREE.MeshBasicMaterial({ color: COLORS.offlineLed });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.025, 10, 10), ledMat);
    led.position.set(0, 0.69, 0.062);
    root.add(led);

    const nodeLight = new THREE.PointLight(COLORS.offlineLed, 0.12, 2.4, 2.0);
    nodeLight.position.set(0, 0.75, 0.12);
    root.add(nodeLight);

    // Animated horizontal beacon pulse ring (emerald pulse when live, hidden when offline)
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: COLORS.emerald,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beaconRing = new THREE.Mesh(new THREE.RingGeometry(0.105, 0.145, 28), beaconRingMat);
    beaconRing.rotation.x = Math.PI / 2;
    beaconRing.position.set(0, 0.85, 0);
    root.add(beaconRing);

    // Standard white DHT22 sensor grille mounted on top
    const dhtMat = new THREE.MeshStandardMaterial({ color: 0xf0f2f0, roughness: 0.42, metalness: 0.05 });
    const stdDht = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.06), dhtMat);
    stdDht.position.set(0, 0.82, 0);
    stdDht.castShadow = true;
    root.add(stdDht);

    // ESP32-S3 board with a status light, a white DHT22 and a blue DHT11 (visible in esp32 mode on sensor01)
    let esp32Group = null;
    let esp32TftMat = null;
    if (supportsEsp32) {
      esp32Group = new THREE.Group();
      esp32Group.position.set(0, 0.68, 0.08);
      esp32Group.visible = false;

      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.24, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x164a32, roughness: 0.5 })
      );
      esp32Group.add(pcb);

      esp32TftMat = new THREE.MeshStandardMaterial({
        color: 0x0f2a38,
        emissive: COLORS.amber,
        emissiveIntensity: 0.35,
      });
      const tft = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.016), esp32TftMat);
      tft.position.set(-0.01, 0, 0.02);
      esp32Group.add(tft);

      const dht11Mat = new THREE.MeshStandardMaterial({ color: 0x2a9ac4, roughness: 0.45 });
      for (const [dx, mat] of [[-0.09, dhtMat], [0.09, dht11Mat]]) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.045), mat);
        p.position.set(dx, 0.18, -0.02);
        esp32Group.add(p);
      }
      root.add(esp32Group);
    }

    this.scene.add(root);

    return {
      id,
      root,
      anchorWorld: new THREE.Vector3(x, y + 0.88, z),
      labelWorld: new THREE.Vector3(
        id === 'sensor01' ? -1.62 : 1.62,
        y + (id === 'sensor01' ? 1.28 : 1.12),
        z
      ),
      boxMat,
      collarMat,
      ledMat,
      nodeLight,
      beaconRing,
      beaconRingMat,
      stdDht,
      esp32Group,
      esp32TftMat,
      running: false,
      targetLedColor: new THREE.Color(COLORS.offlineLed),
      targetCollarColor: new THREE.Color(COLORS.offlineNode),
      targetEmissiveColor: new THREE.Color(0x14080a),
      targetLightIntensity: 0.1,
      targetTftColor: new THREE.Color(COLORS.amber),
      targetTftIntensity: 0.3,
      beaconMode: 'offline', // 'live' | 'waiting' | 'alert' | 'offline'
      beaconColor: new THREE.Color(COLORS.offlineLed),
      phaseOffset: id === 'sensor01' ? 0 : 1.4,
    };
  }

  _buildPoleGateway() {
    const g = new THREE.Group();
    g.position.set(3.25, 0, -1.55);
    g.userData.role = ROLE.device;

    // Cedar timber utility post beside the greenhouse gable
    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 2.55, 0.18),
      new THREE.MeshStandardMaterial({ map: this.textures.cedar, roughness: 0.82 })
    );
    post.position.y = 1.275;
    post.castShadow = true;
    post.receiveShadow = true;
    g.add(post);

    // Weatherproof NEMA enclosure for the broker and bridge
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.44, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x34383c, roughness: 0.45, metalness: 0.4 })
    );
    box.position.set(-0.04, 1.95, 0.15);
    box.castShadow = true;
    g.add(box);

    // Dual status LEDs: LED 1 = Mosquitto mTLS (:8883), LED 2 = Bridge Uplink (:8443)
    const ledBrokerMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const led1 = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), ledBrokerMat);
    led1.position.set(-0.1, 2.08, 0.27);
    g.add(led1);

    const ledBridgeMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const led2 = new THREE.Mesh(new THREE.SphereGeometry(0.024, 8, 8), ledBridgeMat);
    led2.position.set(0.02, 2.08, 0.27);
    g.add(led2);

    // Slim horizontal gateway status light bar on front of NEMA box
    const stripMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.014), stripMat);
    strip.position.set(-0.04, 1.95, 0.265);
    g.add(strip);

    // Vertical black dipole antenna + glowing tip
    const ant = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.022, 0.68, 8),
      new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.6 })
    );
    ant.position.set(-0.04, 2.51, 0.15);
    g.add(ant);

    const tipMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 10), tipMat);
    tip.position.set(-0.04, 2.86, 0.15);
    g.add(tip);

    // Gateway beacon ring around antenna tip
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: COLORS.cyan,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beaconRing = new THREE.Mesh(new THREE.RingGeometry(0.11, 0.16, 28), beaconRingMat);
    beaconRing.rotation.x = Math.PI / 2;
    beaconRing.position.set(-0.04, 2.86, 0.15);
    g.add(beaconRing);

    const gwLight = new THREE.PointLight(COLORS.slateDim, 0.35, 3.4, 2.0);
    gwLight.position.set(-0.04, 2.86, 0.15);
    g.add(gwLight);

    this.scene.add(g);
    this.gatewayAnchor = new THREE.Vector3(3.21, 2.86, -1.40);
    this.gatewayLabelWorld = new THREE.Vector3(3.21, 3.16, -1.40);
    this.gatewayVisuals = {
      ledBrokerMat,
      ledBridgeMat,
      stripMat,
      tipMat,
      beaconRing,
      beaconRingMat,
      gwLight,
      targetBrokerColor: new THREE.Color(COLORS.slateDim),
      targetBridgeColor: new THREE.Color(COLORS.slateDim),
      targetTipColor: new THREE.Color(COLORS.slateDim),
      targetLightIntensity: 0.3,
      beaconMode: 'standby', // 'live' | 'amber' | 'danger' | 'standby'
      beaconColor: new THREE.Color(COLORS.slateDim),
    };
  }

  _buildPlatformRelay() {
    // Architectural Ubuntu VM / Mobius CSE (:8443) Uplink Relay Mast behind the glasshouse
    const g = new THREE.Group();
    g.position.set(0.15, 0, -3.45);
    g.userData.role = ROLE.device;

    const plinth = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.14, 0.56),
      new THREE.MeshStandardMaterial({ map: this.textures.stone, roughness: 0.85, metalness: 0.06 })
    );
    plinth.position.y = 0.07;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const steelMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.38, metalness: 0.72 });
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.062, 3.05, 10), steelMat);
    mast.position.y = 1.62;
    mast.castShadow = true;
    g.add(mast);

    // Compact server/CSE relay enclosure mounted on mast
    const cab = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.58, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x1d2228, roughness: 0.42, metalness: 0.5 })
    );
    cab.position.set(0, 2.02, 0.04);
    cab.castShadow = true;
    g.add(cab);

    // 3 status strips on relay cabinet (Nginx/Mobius, InfluxDB, Grafana/Node-RED)
    const ledNginxMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const ledMidMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const ledBotMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const stripMats = [ledNginxMat, ledMidMat, ledBotMat];
    stripMats.forEach((mat, idx) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.022, 0.016), mat);
      bar.position.set(0, 2.18 - idx * 0.11, 0.165);
      g.add(bar);
    });

    // Upper crown collar + glowing Mobius uplink receiver orb
    const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.07, 0.12, 12), steelMat);
    crown.position.y = 3.16;
    g.add(crown);

    const orbMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 14), orbMat);
    orb.position.y = 3.32;
    g.add(orb);

    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.cyan,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.14, 0.20, 28), haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.y = 3.32;
    g.add(halo);

    const platformLight = new THREE.PointLight(COLORS.slateDim, 0.3, 4.2, 2.0);
    platformLight.position.set(0, 3.32, 0.1);
    g.add(platformLight);

    this.scene.add(g);
    this.platformAnchor = new THREE.Vector3(0.15, 3.32, -3.45);
    this.platformLabelWorld = new THREE.Vector3(0.15, 3.72, -3.45);
    this.platformVisuals = {
      ledNginxMat,
      ledMidMat,
      ledBotMat,
      orbMat,
      halo,
      haloMat,
      platformLight,
      targetOrbColor: new THREE.Color(COLORS.slateDim),
      targetStripColor: new THREE.Color(COLORS.slateDim),
      targetLightIntensity: 0.3,
      beaconMode: 'standby', // 'live' | 'amber' | 'danger' | 'standby'
      beaconColor: new THREE.Color(COLORS.slateDim),
    };
  }

  _buildExternalNode() {
    // External client transceiver node positioned outside the greenhouse perimeter
    const g = new THREE.Group();
    g.position.set(-3.4, 0, 1.4);
    g.userData.role = ROLE.device;

    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.32, 0.38, 0.14, 6),
      new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.72, metalness: 0.25 })
    );
    plinth.position.y = 0.07;
    plinth.castShadow = true;
    plinth.receiveShadow = true;
    g.add(plinth);

    const chassisMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.44, metalness: 0.62 });
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.075, 1.08, 8), chassisMat);
    ped.position.y = 0.66;
    ped.castShadow = true;
    g.add(ped);

    // Compact dark charcoal hexagonal/beveled external client transceiver body
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.36, 0.30), chassisMat);
    body.position.set(0, 1.32, 0);
    body.rotation.y = Math.PI * 0.22;
    body.castShadow = true;
    g.add(body);

    // Subtle crimson accent strip across the chassis face
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x5c1f1f });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.022, 0.02), stripMat);
    strip.position.set(0.11, 1.36, 0.13);
    strip.rotation.y = Math.PI * 0.22;
    g.add(strip);

    // Directional antenna mast + crimson emitter orb
    const ant = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.022, 0.62, 8),
      new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.35, metalness: 0.7 })
    );
    ant.position.set(0, 1.81, 0);
    g.add(ant);

    const tipMat = new THREE.MeshBasicMaterial({ color: 0x6e2424 });
    const tip = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 12), tipMat);
    tip.position.set(0, 2.16, 0);
    g.add(tip);

    // Pulse beacon ring around the emitter tip (idles dim, flashes brightly on denied traffic)
    const beaconRingMat = new THREE.MeshBasicMaterial({
      color: COLORS.danger,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beaconRing = new THREE.Mesh(new THREE.RingGeometry(0.12, 0.18, 24), beaconRingMat);
    beaconRing.rotation.x = Math.PI / 2;
    beaconRing.position.set(0, 2.16, 0);
    g.add(beaconRing);

    const extLight = new THREE.PointLight(COLORS.danger, 0.2, 3.6, 2.0);
    extLight.position.set(0, 2.16, 0);
    g.add(extLight);

    this.scene.add(g);
    this.externalAnchor = new THREE.Vector3(-3.4, 2.16, 1.4);
    this.externalLabelWorld = new THREE.Vector3(-3.4, 2.52, 1.4);
    this.externalVisuals = {
      stripMat,
      tipMat,
      beaconRing,
      beaconRingMat,
      extLight,
      idleColor: new THREE.Color(0x6e2424),
      activeColor: new THREE.Color(COLORS.danger),
    };
  }

  _buildTrajectoryCurves() {
    // Zone A & Zone B sensor -> broker and bridge optical conduits
    for (const id of ['sensor01', 'sensor02b']) {
      const start = this.sensorNodes[id].anchorWorld.clone();
      const end = this.gatewayAnchor.clone();
      const mid = new THREE.Vector3(
        (start.x + end.x) * 0.5,
        id === 'sensor01' ? 3.48 : 3.32,
        (start.z + end.z) * 0.5
      );
      const curve = new THREE.CatmullRomCurve3([start, mid, end]);
      this.curves[id] = curve;

      const mat = new THREE.MeshBasicMaterial({
        color: COLORS.slateDim,
        transparent: true,
        opacity: 0.14,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 32, 0.013, 6, false), mat);
      this.scene.add(mesh);
      this.conduits[id] = {
        mesh,
        mat,
        targetColor: new THREE.Color(COLORS.slateDim),
        targetOpacity: 0.14,
        pulseMode: 'idle', // 'live' | 'amber' | 'danger' | 'idle'
      };
    }

    // Broker and bridge -> Mobius Platform (:8443) uplink optical conduit
    if (this.gatewayAnchor && this.platformAnchor) {
      const start = this.gatewayAnchor.clone();
      const end = this.platformAnchor.clone();
      const mid = new THREE.Vector3(1.72, 3.92, -2.52);
      const curve = new THREE.CatmullRomCurve3([start, mid, end]);
      this.curves.uplink = curve;

      const mat = new THREE.MeshBasicMaterial({
        color: COLORS.slateDim,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, 0.019, 7, false), mat);
      this.scene.add(mesh);
      this.conduits.uplink = {
        mesh,
        mat,
        targetColor: new THREE.Color(COLORS.slateDim),
        targetOpacity: 0.16,
        pulseMode: 'idle',
      };
    }
  }

  _buildFireflies() {
    const count = 52;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = 3.2 + Math.random() * 5.8;
      const x = Math.cos(a) * r;
      const y = 0.55 + Math.random() * 2.6;
      const z = Math.sin(a) * r;
      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;
      this.fireflyBase.push({ x, y, z, phase: Math.random() * Math.PI * 2, speed: 0.6 + Math.random() * 0.8 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffd580,
      size: 0.085,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.fireflies = new THREE.Points(geo, mat);
    this.scene.add(this.fireflies);
  }

  _roleFor(mesh) {
    for (let o = mesh; o; o = o.parent) {
      if (o.userData.role != null) return o.userData.role;
    }
    return ROLE.scenery;
  }

  *_buildMinimal() {
    const tag = (o, role) => { if (o) o.userData.role = role; };
    for (const p of this.plants) tag(p.group, ROLE.plant);
    for (const id of ['sensor01', 'sensor02b']) tag(this.sensorNodes[id]?.root, ROLE.device);
    // Heavier lanes for the construct view, sharing each conduit's live material
    this._heavyLanes = Object.entries(this.conduits).map(([lane, c]) => {
      tag(c.mesh, ROLE.signal);
      const heavy = new THREE.Mesh(new THREE.TubeGeometry(this.curves[lane], 48, 0.03, 8, false), c.mat);
      heavy.visible = false;
      tag(heavy, ROLE.signal);
      this.scene.add(heavy);
      return heavy;
    });
    // The planting beds vanish in the construct view, so each sensor gets a stand
    const standMat = new THREE.MeshStandardMaterial({ color: 0x2a2e33 });
    const at = new THREE.Vector3();
    for (const id of ['sensor01', 'sensor02b']) {
      this.sensorNodes[id].root.getWorldPosition(at);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, at.y + 0.02, 10), standMat);
      pole.position.set(at.x, (at.y + 0.02) / 2, at.z);
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.05, 0.3), standMat);
      foot.position.set(at.x, 0.03, at.z);
      for (const m of [pole, foot]) {
        m.visible = false;
        tag(m, ROLE.device);
        this.scene.add(m);
        this._heavyLanes.push(m);
      }
    }
    // Lit indicators keep their live colour in both views
    this.scene.traverse((o) => {
      if (o.isMesh && o.material.isMeshBasicMaterial && this._roleFor(o) === ROLE.device) o.userData.role = ROLE.signal;
    });
    this.minimal = new MinimalLayer(this);
    yield* this.minimal.build((m) => this._roleFor(m));
    this._fireflyOpacity = this.fireflies.material.opacity;
  }

  /**
   * Resolves with true at the moment the switch starts: at once, except while the World is still being
   * prepared behind the Minimal view. Resolves with false if a later call replaced this one.
   */
  setView(view, opts = {}) {
    if (!this.ready) {
      this._pendingView = view;
      return Promise.resolve(true);
    }
    if (this._warming) {
      this._queued?.resolve(false);
      this._queued = null;
      if (view === 'minimal') return Promise.resolve(true); // still showing it
      return new Promise((resolve) => { this._queued = { view, opts, resolve }; });
    }
    this.minimal.set(view === 'minimal', opts);
    if ((this._activePreset || 'overview') === 'overview') this.setCamera('overview');
    if (this.minimal.settledOn && !this._worldDrawn) this._warmWorld();
    return Promise.resolve(true);
  }

  /** Compiles and uploads the World and the transition in small steps, so the first switch does not freeze. */
  async _warmWorld() {
    this._warming = true;
    try {
      await this._nextFrame(); // let the Minimal view appear first
      await this._nextFrame();
      await this._prepare(true);
    } catch (err) {
      console.warn('[Greenhouse3D] warm-up failed:', err);
    }
    this._warming = false;
    this._worldDrawn = true;
    const queued = this._queued;
    this._queued = null;
    if (!queued) return;
    this.setView(queued.view, queued.opts);
    queued.resolve(true);
  }

  /** Uploads the textures, compiles the shaders and draws each material once: all of the World, or only what shows now. */
  async _prepare(all) {
    const objects = new Map();
    const add = (o) => { if (o.material) objects.set([o.material.uuid, o.castShadow, o.isInstancedMesh].join(), o); };
    if (all) this.scene.traverse(add);
    else this.scene.traverseVisible(add);
    for (const texture of Object.values(this.textures)) {
      await this._nextFrame();
      this.renderer.initTexture(texture);
    }
    const compiled = [];
    let start = 0;
    for (const object of objects.values()) {
      if (performance.now() - start > 8) {
        await this._nextFrame();
        start = performance.now();
      }
      compiled.push(this.renderer.compileAsync(object, this.camera, this.scene));
    }
    await Promise.all(compiled);
    // The shadow pass and the driver finish their shaders only when something is drawn
    this._warmShadows = all;
    start = 0;
    for (const object of objects.values()) {
      // Before the first frame several fit in one task; later the loop draws one just before its own frame covers it
      if (this.rafId != null || performance.now() - start > 8) {
        await this._nextFrame();
        start = performance.now();
      }
      this._warmObject = object;
      if (this.rafId == null) this._drawWarmObject();
      while (this._warmObject) await this._nextFrame();
    }
  }

  /** Draws one object into a single pixel; the frame rendered right after covers it. */
  _drawWarmObject() {
    const object = this._warmObject;
    this._warmObject = null;
    const restore = [];
    const set = (target, key, value) => {
      restore.push([target, key, target[key]]);
      target[key] = value;
    };
    this.scene.traverse((o) => { if (o.material && o.material !== object.material) set(o.material, 'visible', false); });
    for (let o = object; o; o = o.parent) set(o, 'visible', true);
    set(object, 'frustumCulled', false);
    this.renderer.setScissor(0, 0, 1, 1);
    this.renderer.setScissorTest(true);
    this.renderer.shadowMap.needsUpdate = this._warmShadows;
    this.renderer.render(this.scene, this.camera);
    this.renderer.setScissorTest(false);
    for (let i = restore.length - 1; i >= 0; i--) restore[i][0][restore[i][1]] = restore[i][2];
  }

  _buildControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0.15, 1.35, 0.0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 1.5; // one turn in 40 s
    this.controls.minDistance = 1.4;
    this.controls.maxDistance = 16;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.14;

    const onUserInteract = () => {
      this.controls.autoRotate = false;
      this._camLerp = null;
      this._scheduleIdleOrbit();
    };

    this.controls.addEventListener('start', onUserInteract);
    this.controls.addEventListener('end', () => this._scheduleIdleOrbit());
    this.renderer.domElement.addEventListener('pointerdown', onUserInteract, { passive: true });
    this.renderer.domElement.addEventListener('wheel', onUserInteract, { passive: true });
    this.renderer.domElement.addEventListener('touchstart', onUserInteract, { passive: true });
    this.controls.update();
  }

  _scheduleIdleOrbit() {
    if (this._idleResumeTimer) clearTimeout(this._idleResumeTimer);
    this._idleResumeTimer = setTimeout(() => {
      if (!this.controls || this._camLerp) return;
      this.controls.autoRotateSpeed = 1.5; // one turn in 40 s
      this.controls.autoRotate = true;
    }, 4000);
  }

  _initCallouts() {
    if (!this.labelsEl && this.container) {
      this.labelsEl = this.container.querySelector('#three-labels');
      if (!this.labelsEl) {
        this.labelsEl = document.createElement('div');
        this.labelsEl.id = 'three-labels';
        this.labelsEl.className = 'three-labels';
        this.container.appendChild(this.labelsEl);
      }
    }
    if (!this.labelsEl) return;
    this.labelsEl.innerHTML = '';
    for (const [id, title] of [['broker', 'Broker denied'], ['bridge', 'Bridge denied'], ['vm', 'VM denied'], ['alert', 'Alert']]) {
      const root = document.createElement('div');
      root.className = 'sensor-callout event-callout';
      root.style.display = 'none';
      root.innerHTML = '<div class="callout-head"><span class="callout-dot"></span><span class="callout-title"></span></div><div class="callout-val"></div>';
      root.querySelector('.callout-dot').style.background = id === 'alert' ? '#ff8a3d' : '#ff453a';
      this.labelsEl.appendChild(root);
      this.eventLabels[id] = {
        root, title, reason: '', count: 0, counts: new Map(), until: 0, dirty: false, wrote: 0, w: 0, h: 0, spot: 0,
        head: root.querySelector('.callout-title'),
        val: root.querySelector('.callout-val'),
      };
    }
    this.chips = Array.from({ length: MAX_CHIPS }, () => {
      const el = document.createElement('div');
      el.className = 'packet-mult';
      this.labelsEl.appendChild(el);
      return { el, count: 0, x: 0, y: 0 };
    });

    const defs = [
      { id: 'sensor01', title: 'Zone A', cam: 'sensor01', initVal: 'offline' },
      { id: 'sensor02b', title: 'Zone B', cam: 'sensor02b', initVal: 'offline' },
      { id: 'gateway', title: 'Broker & Bridge', cam: 'gateway', initVal: 'standby' },
      { id: 'platform', title: 'Mobius', cam: 'platform', initVal: 'standby' },
      { id: 'external', title: 'External Client', cam: 'external', initVal: 'idle' },
    ];
    for (const d of defs) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sensor-callout';
      el.innerHTML = `
        <div class="callout-head">
          <span class="callout-dot"></span>
          <span class="callout-title">${d.title}</span>
        </div>
        <div class="callout-val">${d.initVal}</div>
        <div class="callout-stem"></div>
      `;
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setCamera(d.cam);
      });
      this.labelsEl.appendChild(el);
      this.calloutEls[d.id] = {
        root: el,
        dot: el.querySelector('.callout-dot'),
        title: el.querySelector('.callout-title'),
        val: el.querySelector('.callout-val'),
        stem: el.querySelector('.callout-stem'),
      };
    }
  }

  _setCalloutStyle(ui, { title, val, dotColor, muted = false }) {
    if (!ui) return;
    if (ui.title && title != null && ui.title.textContent !== title) ui.title.textContent = title;
    if (ui.val && ui.val.textContent !== val) ui.val.textContent = val;
    if (ui.dot && ui.dot.style.background !== dotColor) ui.dot.style.background = dotColor;
    if (ui.root) {
      const mVal = muted ? 'true' : 'false';
      if (ui.root.dataset.muted !== mVal) ui.root.dataset.muted = mVal;
    }
  }

  _isSensorStreamActive(id) {
    const info = this.state[id];
    return Boolean(info && info.running && this.state.brokerUp);
  }

  _isUplinkStreamActive() {
    const anySensor = Boolean(this.state.sensor01.running || this.state.sensor02b.running);
    return Boolean(
      this.state.bridge.running &&
      this.state.brokerUp &&
      this.state.vmOnline &&
      this.state.nginxUp &&
      anySensor
    );
  }

  _updateCallouts() {
    if (!this.labelsEl || !this.camera || !this._lastW || !this._lastH) return;

    const isEsp = this.state.mode === 'esp32';
    const anySensor = this.state.sensor01.running || this.state.sensor02b.running;

    // Zone A & Zone B callouts (compact, understated Carbon Minimal)
    for (const id of ['sensor01', 'sensor02b']) {
      const ui = this.calloutEls[id];
      const info = this.state[id];
      if (!ui || !info) continue;

      const isEspNode = id === 'sensor01' && isEsp;
      const title = isEspNode
        ? 'Zone A · ESP32'
        : id === 'sensor01'
          ? 'Zone A'
          : 'Zone B';
      const hasReading = info.temp != null && info.hum != null;
      const readingText = hasReading ? `${info.temp.toFixed(1)}°C · ${info.hum.toFixed(1)}% RH` : null;

      if (info.running) {
        if (!this.state.brokerUp) {
          this._setCalloutStyle(ui, {
            title,
            val: 'broker down',
            dotColor: '#ff453a',
            muted: false,
          });
        } else if (info.temp != null && info.temp > 60) {
          this._setCalloutStyle(ui, {
            title,
            val: readingText ? `${readingText} · alert` : 'temp alert',
            dotColor: '#ff453a',
            muted: false,
          });
        } else {
          this._setCalloutStyle(ui, {
            title,
            val: readingText || 'awaiting',
            dotColor: '#8fbf8a',
            muted: false,
          });
        }
      } else if (isEspNode) {
        this._setCalloutStyle(ui, {
          title,
          val: 'awaiting',
          dotColor: '#ff8a3d',
          muted: true,
        });
      } else {
        this._setCalloutStyle(ui, {
          title,
          val: 'offline',
          dotColor: '#ff453a',
          muted: true,
        });
      }
    }

    // Broker & Bridge callout
    const gwUi = this.calloutEls.gateway;
    if (gwUi) {
      const fwd = this.state.bridge.forwarded;
      if (!this.state.brokerUp) {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'broker down',
          dotColor: '#ff453a',
          muted: false,
        });
      } else if (!this.state.bridge.running) {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'bridge paused',
          dotColor: '#ff8a3d',
          muted: false,
        });
      } else if (!this.state.vmOnline) {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'vm down',
          dotColor: '#ff453a',
          muted: false,
        });
      } else if (!this.state.nginxUp) {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'nginx down',
          dotColor: '#ff453a',
          muted: false,
        });
      } else if (!anySensor) {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'standby',
          dotColor: '#92928c',
          muted: true,
        });
      } else {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: typeof fwd === 'number' ? `${fwd} forwarded` : 'online',
          dotColor: '#8fbf8a',
          muted: false,
        });
      }
    }

    // Mobius CSE / VM Platform callout
    const platUi = this.calloutEls.platform;
    if (platUi) {
      const fwd = this.state.bridge.forwarded;
      if (!this.state.vmOnline) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: 'vm down',
          dotColor: '#ff453a',
          muted: false,
        });
      } else if (!this.state.nginxUp) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: 'nginx down',
          dotColor: '#ff453a',
          muted: false,
        });
      } else if (!this.state.brokerUp) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: 'broker down',
          dotColor: '#ff453a',
          muted: true,
        });
      } else if (!this.state.bridge.running) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: 'bridge paused',
          dotColor: '#ff8a3d',
          muted: true,
        });
      } else if (!anySensor) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: 'standby',
          dotColor: '#92928c',
          muted: true,
        });
      } else {
        this._setCalloutStyle(platUi, {
          title: 'Mobius',
          val: typeof fwd === 'number' ? `${fwd} forwarded` : 'online',
          dotColor: '#8fbf8a',
          muted: false,
        });
      }
    }

    // External Client callout (quiet when idle, active red badge briefly when blocked traffic fires)
    const extUi = this.calloutEls.external;
    if (extUi) {
      const firing = performance.now() < this._externalPulseUntil;
      this._setCalloutStyle(extUi, {
        title: 'External Client',
        val: firing ? 'blocked' : 'idle',
        dotColor: firing ? '#ff453a' : '#6e2424',
        muted: !firing,
      });
    }

    // Project 3D anchors to screen coordinates & resolve overlaps cleanly.
    // The construct view moves callouts off the lanes so packets stay in the clear.
    const off = this.minimal?.on ? { sensor01: [-6, 118], sensor02b: [6, 118], gateway: [98, 30], platform: [-98, 30], external: [-72, 24] } : null;
    const entries = [
      { id: 'sensor01', world: this.sensorNodes.sensor01?.labelWorld, show: true },
      { id: 'sensor02b', world: this.sensorNodes.sensor02b?.labelWorld, show: true },
      { id: 'gateway', world: this.gatewayLabelWorld, show: true },
      { id: 'platform', world: this.platformLabelWorld, show: this._lastW >= 520 },
      { id: 'external', world: this.externalLabelWorld, show: this._lastW >= 520 },
    ];

    const W = this._lastW;
    const H = this._lastH;
    const free = this.frame;
    const placed = [];

    for (const item of entries) {
      const ui = this.calloutEls[item.id];
      if (!ui || !item.world || !item.show) {
        if (ui) ui.root.style.display = 'none';
        continue;
      }

      this._projVec.copy(item.world).project(this.camera);
      if (this._projVec.z > 1 || this._projVec.z < -1 || !Number.isFinite(this._projVec.x) || !Number.isFinite(this._projVec.y)) {
        ui.root.style.display = 'none';
        continue;
      }

      ui.root.style.display = 'flex';
      const w = ui.root.offsetWidth || 152;
      const h = ui.root.offsetHeight || 40;
      const far = off ? THREE.MathUtils.smoothstep(this.camera.position.distanceTo(item.world), 3, 7) : 0;
      const rawX = (this._projVec.x * 0.5 + 0.5) * W + (off ? off[item.id][0] * far : 0);
      const rawY = (-this._projVec.y * 0.5 + 0.5) * H + (off ? off[item.id][1] * far : 0);
      const minX = free.x + w * 0.5 + 8;
      const maxX = Math.max(minX, free.x + free.w - w * 0.5 - 8);
      const minY = free.y + h + 10;
      const maxY = Math.max(minY, free.y + free.h - 14);

      placed.push({
        ui,
        w,
        h,
        rawX,
        rawY,
        x: THREE.MathUtils.clamp(rawX, minX, maxX),
        y: THREE.MathUtils.clamp(rawY, minY, maxY),
        minX,
        maxX,
        minY,
        maxY,
      });
    }

    // Iterative 2D bounding-box relaxation: zero overlap or viewport clipping
    const gap = 8;
    for (let iter = 0; iter < 5; iter++) {
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i];
          const b = placed[j];
          const dx = b.x - a.x;
          const aCy = a.y - a.h * 0.5;
          const bCy = b.y - b.h * 0.5;
          const dy = bCy - aCy;
          const overlapX = (a.w + b.w) * 0.5 + gap - Math.abs(dx);
          const overlapY = (a.h + b.h) * 0.5 + gap - Math.abs(dy);
          if (overlapX > 0 && overlapY > 0) {
            if (overlapY <= overlapX * 0.85) {
              const dir = dy >= 0 ? 1 : -1;
              const shift = overlapY * 0.52;
              a.y = THREE.MathUtils.clamp(a.y - dir * shift, a.minY, a.maxY);
              b.y = THREE.MathUtils.clamp(b.y + dir * shift, b.minY, b.maxY);
            } else {
              const dir = dx >= 0 ? 1 : -1;
              const shift = overlapX * 0.52;
              a.x = THREE.MathUtils.clamp(a.x - dir * shift, a.minX, a.maxX);
              b.x = THREE.MathUtils.clamp(b.x + dir * shift, b.minX, b.maxX);
            }
          }
        }
      }
    }

    // In a low strip (phones) the labels that do not fit are left out rather than stacked
    const low = free.h < 200;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const fits = !this._noRoom && (!low || (p.h + 24 <= free.h && p.w + 16 <= free.w
        && !placed.slice(0, i).some((q) => Math.abs(p.x - q.x) < (p.w + q.w) / 2 && Math.abs(p.y - p.h / 2 - q.y + q.h / 2) < (p.h + q.h) / 2)));
      if (fits) continue;
      p.ui.root.style.display = 'none';
      placed.splice(i--, 1);
    }

    for (const p of placed) {
      p.ui.root.style.left = `${p.x.toFixed(1)}px`;
      p.ui.root.style.top = `${p.y.toFixed(1)}px`;
      if (p.ui.stem) {
        const disp = Math.hypot(p.x - p.rawX, p.y - p.rawY);
        p.ui.stem.style.opacity = disp > 42 ? '0.16' : '0.85';
      }
    }

    this._placeEventLabels(placed);
    this._placeChips(placed);
  }

  _toScreen(world) {
    const v = this._projVec.copy(world).project(this.camera);
    if (!(v.z > -1 && v.z < 1)) return false;
    v.x = (v.x * 0.5 + 0.5) * this._lastW;
    v.y = (-v.y * 0.5 + 0.5) * this._lastH;
    return true;
  }

  /** Event labels take the first spot around their stage that leaves the device callouts clear. */
  _placeEventLabels(placed) {
    const now = performance.now();
    const free = this.frame;
    for (const id in this.eventLabels) {
      const ui = this.eventLabels[id];
      const world = id === 'broker' ? this.gatewayAnchor : id === 'bridge' ? this.fx.bridgePoint : this.platformAnchor;
      if (now >= ui.until || this._noRoom || !this._toScreen(world)) {
        if (ui.root.style.display !== 'none') ui.root.style.display = 'none';
        if (now >= ui.until) ui.count = 0;
        continue;
      }
      const shown = ui.root.style.display !== 'none';
      if (!shown) ui.root.style.display = 'flex';
      // Text changes at most five times a second, however fast the events come
      if (ui.dirty && (!shown || now - ui.wrote > 200)) {
        ui.head.textContent = ui.count > 1 ? `${ui.title} ×${ui.count}` : ui.title;
        ui.val.textContent = ui.reason;
        ui.dirty = false;
        ui.wrote = now;
        ui.w = ui.root.offsetWidth;
        ui.h = ui.root.offsetHeight;
      }
      const { w, h } = ui;
      const x = this._projVec.x;
      const y = this._projVec.y;
      const side = w / 2 + 28;
      let bx = 0;
      let by = 0;
      let least = Infinity;
      const last = ui.spot;
      // The nearest free spot; the previous one gets a bonus, so a label does not hop while the camera turns
      for (let i = 0; i < 33; i++) {
        // Eight spots around the stage, then a 5 x 5 grid over the whole view for crowded screens
        const dx = i === 1 || i === 5 ? -side : i === 2 || i === 6 ? side : 0;
        const minX = free.x + w / 2 + 8;
        const minY = free.y + h + 8;
        const rawX = i < 8 ? x + dx : minX + ((i - 8) % 5) * (free.w - w - 16) / 4;
        const rawY = i < 8 ? y + [h + 16, h / 2, h / 2, -62, 2 * h + 34, h + 40, h + 40, -62 - h - 8][i] : minY + Math.floor((i - 8) / 5) * (free.h - h - 16) / 4;
        const cx = THREE.MathUtils.clamp(rawX, minX, Math.max(minX, free.x + free.w - w / 2 - 8));
        const cy = THREE.MathUtils.clamp(rawY, minY, Math.max(minY, free.y + free.h - 8));
        let cover = 0;
        for (const p of placed) {
          const ox = (w + p.w) / 2 + 6 - Math.abs(cx - p.x);
          const oy = (h + p.h) / 2 + 6 - Math.abs(cy - h / 2 - (p.y - p.h / 2));
          if (ox > 0 && oy > 0) cover += ox * oy;
        }
        const cost = (cover > 0 ? 1e6 + cover : Math.hypot(cx - x, cy - h / 2 - y)) - (i === last ? 60 : 0);
        if (cost < least) {
          least = cost;
          bx = cx;
          by = cy;
          ui.spot = i;
        }
      }
      if (free.h < 200 && least >= 1e5) {
        ui.root.style.display = 'none';
        continue;
      }
      placed.push({ x: bx, y: by, w, h });
      ui.root.style.left = `${bx.toFixed(1)}px`;
      ui.root.style.top = `${by.toFixed(1)}px`;
    }
  }

  /** Multipliers that follow joined packets; ones that would cover a label or each other are skipped. */
  _placeChips(placed) {
    let used = 0;
    for (const p of this.fx.packets) {
      if (used >= this.chips.length) break;
      if (!p.shown || !p.active || p.count < 2 || !this._toScreen(p.pos)) continue;
      const x = this._projVec.x + 9;
      const y = this._projVec.y - 18;
      const free = this.frame;
      if (x < free.x || y < free.y || x > free.x + free.w - 34 || y > free.y + free.h - 14) continue;
      let blocked = false;
      for (let i = 0; i < used && !blocked; i++) blocked = Math.abs(x - this.chips[i].x) < 34 && Math.abs(y - this.chips[i].y) < 14;
      for (const l of placed) blocked ||= x + 30 > l.x - l.w / 2 && x < l.x + l.w / 2 && y + 14 > l.y - l.h && y < l.y;
      if (blocked) continue;
      const chip = this.chips[used++];
      chip.x = x;
      chip.y = y;
      if (chip.count !== p.count) {
        chip.count = p.count;
        chip.el.textContent = `×${p.count}`;
      }
      chip.el.style.display = 'block';
      chip.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    for (let i = used; i < this.chips.length; i++) {
      if (this.chips[i].el.style.display !== 'none') this.chips[i].el.style.display = 'none';
    }
  }

  _noteDenied(target, reason, count) {
    this._note(target, reason, count, DENY_LABEL_MS);
  }

  _note(id, reason, count, ms) {
    const ui = this.eventLabels[id];
    if (!ui) return;
    const now = performance.now();
    if (now >= ui.until) ui.counts.clear();
    ui.count = (ui.counts.get(reason) || 0) + count; // only events with the same reason add up
    ui.counts.set(reason, ui.count);
    ui.reason = reason;
    ui.until = now + ms;
    ui.dirty = true;
  }

  event(ev) {
    if (!ev) return;
    if (!this.ready) {
      // Kept until the scene is there
      this._pendingEvents.push(ev);
      if (this._pendingEvents.length > MAX_PACKETS) this._pendingEvents.shift();
      return;
    }
    // Age is measured against the freshest event seen, so a viewer's wrong clock drops nothing
    const lag = Date.now() / 1000 - Number(ev.ts);
    if (Number.isFinite(lag)) {
      this._clockSkew = Math.min(this._clockSkew, lag);
      if (lag - this._clockSkew > 2) {
        // A short run of old events is a replay; if it lasts, the viewer's clock was corrected
        const now = performance.now();
        this._staleSince ||= now;
        if (now - this._staleSince < 3000) return;
        this._clockSkew = lag;
      }
      this._staleSince = 0;
    }
    if (ev.verdict === 'alert') {
      this._alertUntil = performance.now() + ALERT_MS;
      this._note('alert', String(ev.reason || 'Alert'), Math.max(1, Number(ev.count) || 1), ALERT_MS);
      return;
    }
    if (document.hidden || !this._onScreen || !this.container?.clientWidth) return;
    this.fx.event(ev, Boolean(this.minimal?.reduced?.matches));
  }

  _pulseExternal() {
    this._externalPulseUntil = performance.now() + 1400;
  }

  /** The VM lights up while an alert is showing; its state colours return afterwards. */
  _animateAlert() {
    const on = performance.now() < this._alertUntil;
    this.fx.glow.visible = on;
    const plat = this.platformVisuals;
    if (!on || !plat) return;
    const beat = this.minimal?.reduced?.matches ? 0 : Math.sin(this._elapsed * 6);
    this.fx.glow.material.opacity = 0.42 + 0.16 * beat;
    this.fx.glow.scale.setScalar(1 + 0.12 * beat);
    for (const m of [plat.orbMat, plat.ledNginxMat, plat.ledMidMat, plat.ledBotMat]) m.color.setHex(COLORS.amber);
    plat.platformLight.color.setHex(COLORS.amber);
    plat.platformLight.intensity = 3.2;
  }

  update(state) {
    if (!state || typeof state !== 'object') return;

    const mode = state.mode === 'esp32' ? 'esp32' : 'virtual';
    const procs = state.processes || {};
    const tel = state.telemetry || {};
    const s1 = tel.sensor01 || null;
    const s2 = tel.sensor02b || null;

    // Optional probe map fallback for backwards compatibility with raw /api/state
    const probeMap = {};
    if (Array.isArray(state.probes)) {
      for (const p of state.probes) {
        if (p && p.id) probeMap[p.id] = p;
      }
    }

    const brokerUp = typeof state.brokerUp === 'boolean'
      ? state.brokerUp
      : probeMap.mosquitto_8883
        ? Boolean(probeMap.mosquitto_8883.up)
        : typeof state.host_stats?.mosquitto_service === 'string'
          ? state.host_stats.mosquitto_service.toLowerCase() === 'running'
          : this.state.brokerUp;

    const vmOnline = typeof state.vmOnline === 'boolean'
      ? state.vmOnline
      : typeof state.vm_stats?.online === 'boolean'
        ? state.vm_stats.online
        : probeMap.vm_ssh
          ? Boolean(probeMap.vm_ssh.up)
          : this.state.vmOnline;

    const nginxUp = typeof state.nginxUp === 'boolean'
      ? state.nginxUp
      : probeMap.nginx_8443
        ? Boolean(probeMap.nginx_8443.up)
        : state.vm_stats?.services?.nginx != null
          ? state.vm_stats.services.nginx === 'active'
          : vmOnline;

    const t1 = parseFiniteNum(s1?.temperature ?? s1?.temp);
    const h1 = parseFiniteNum(s1?.hum ?? s1?.humidity);
    const t2 = parseFiniteNum(s2?.temperature ?? s2?.temp);
    const h2 = parseFiniteNum(s2?.hum ?? s2?.humidity);
    const s1Fresh = isTelemetryRecent(s1);
    const s2Fresh = isTelemetryRecent(s2);

    const sensor01Running = typeof state.sensor01Running === 'boolean'
      ? state.sensor01Running
      : mode === 'esp32'
        ? Boolean(s1Fresh && t1 != null)
        : Boolean(procs.sensor01?.running);

    const sensor02bRunning = typeof state.sensor02bRunning === 'boolean'
      ? state.sensor02bRunning
      : Boolean(procs.sensor02b?.running);

    const br = state.bridge || {};
    const bridgeRunning = typeof state.bridgeRunning === 'boolean'
      ? state.bridgeRunning
      : Boolean(procs.bridge?.running ?? br.running);

    const fwd = parseFiniteNum(state.bridgeForwarded ?? br.forwarded_count ?? br.forwarded ?? br.count);
    const rej = parseFiniteNum(state.bridgeRejected ?? br.rejected_count ?? br.rejected);

    this.state.initialized = true;
    this.state.mode = mode;
    this.state.brokerUp = brokerUp;
    this.state.vmOnline = vmOnline;
    this.state.nginxUp = nginxUp;
    if (typeof state.pipelineStatus === 'string' && state.pipelineStatus.trim()) {
      this.state.pipelineStatus = state.pipelineStatus.trim();
    }

    this.state.sensor01 = {
      running: sensor01Running,
      temp: sensor01Running ? (t1 ?? this.state.sensor01.temp) : null,
      hum: sensor01Running ? (h1 ?? this.state.sensor01.hum) : null,
      ts: s1?.ts ?? null,
      fresh: s1Fresh,
    };
    this.state.sensor02b = {
      running: sensor02bRunning,
      temp: sensor02bRunning ? (t2 ?? this.state.sensor02b.temp) : null,
      hum: sensor02bRunning ? (h2 ?? this.state.sensor02b.hum) : null,
      ts: s2?.ts ?? null,
      fresh: s2Fresh,
    };
    this.state.bridge = {
      running: bridgeRunning,
      forwarded: fwd != null ? fwd : this.state.bridge.forwarded,
      rejected: rej != null ? rej : this.state.bridge.rejected,
    };

    if (this.ready) {
      this._applyStateVisuals();
    }
  }

  _applyStateVisuals() {
    const isEsp = this.state.mode === 'esp32';
    const brokerUp = this.state.brokerUp;
    const vmOnline = this.state.vmOnline;
    const nginxUp = this.state.nginxUp;
    const bridgeRunning = this.state.bridge.running;
    const s1Run = this.state.sensor01.running;
    const s2Run = this.state.sensor02b.running;
    const anySensor = s1Run || s2Run;
    const uplinkActive = this._isUplinkStreamActive();

    // Clear accepted packets still in flight on a lane that just went down
    for (const [lane, live] of [['sensor01', this._isSensorStreamActive('sensor01')], ['sensor02b', this._isSensorStreamActive('sensor02b')], ['uplink', uplinkActive]]) {
      if (this._laneLive[lane] && !live) this.fx.purge(lane);
      this._laneLive[lane] = live;
    }

    // Toggle ESP32 hardware mesh on Zone A
    const n1 = this.sensorNodes.sensor01;
    if (n1 && n1.esp32Group) {
      n1.esp32Group.visible = isEsp;
      n1.stdDht.visible = !isEsp;
    }

    // Independent Zone A & Zone B sensor node & sensor->gateway conduit visuals
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      const info = this.state[id];
      const conduit = this.conduits[id];
      if (!node || !info) continue;

      const isEspNode = id === 'sensor01' && isEsp;
      const isAlert = info.running && info.temp != null && info.temp > 60;
      node.running = info.running;

      if (info.running && !brokerUp) {
        // Sensor running, but Mosquitto 8883 broker is DOWN -> fault red
        node.targetLedColor.setHex(COLORS.danger);
        node.targetCollarColor.setHex(COLORS.danger);
        node.targetEmissiveColor.setHex(0x2a0808);
        node.targetLightIntensity = 0.85;
        node.beaconMode = 'alert';
        node.beaconColor.setHex(COLORS.danger);
        if (isEspNode) {
          node.targetTftColor.setHex(COLORS.danger);
          node.targetTftIntensity = 0.55;
        }
        if (conduit) {
          conduit.targetColor.setHex(COLORS.danger);
          conduit.targetOpacity = 0.62;
          conduit.pulseMode = 'danger';
        }
      } else if (isAlert) {
        // High-temperature alert while live
        node.targetLedColor.setHex(COLORS.danger);
        node.targetCollarColor.setHex(COLORS.danger);
        node.targetEmissiveColor.setHex(0x300a0a);
        node.targetLightIntensity = 1.25;
        node.beaconMode = 'alert';
        node.beaconColor.setHex(COLORS.danger);
        if (isEspNode) {
          node.targetTftColor.setHex(COLORS.danger);
          node.targetTftIntensity = 0.75;
        }
        if (conduit) {
          conduit.targetColor.setHex(COLORS.danger);
          conduit.targetOpacity = 0.58;
          conduit.pulseMode = 'live';
        }
      } else if (info.running) {
        // Running + healthy -> vibrant emerald beacon pulse + active stream
        node.targetLedColor.setHex(COLORS.emeraldBright);
        node.targetCollarColor.setHex(COLORS.emerald);
        node.targetEmissiveColor.setHex(0x0a2e1f);
        node.targetLightIntensity = 1.15;
        node.beaconMode = 'live';
        node.beaconColor.setHex(COLORS.emerald);
        if (isEspNode) {
          node.targetTftColor.setHex(COLORS.emerald);
          node.targetTftIntensity = 0.72;
        }
        if (conduit) {
          conduit.targetColor.setHex(id === 'sensor01' ? COLORS.cyan : COLORS.emerald);
          conduit.targetOpacity = 0.56;
          conduit.pulseMode = 'live';
        }
      } else if (isEspNode) {
        // ESP32 hardware mode waiting for physical board
        node.targetLedColor.setHex(COLORS.amber);
        node.targetCollarColor.setHex(0x785016);
        node.targetEmissiveColor.setHex(0x1f1404);
        node.targetLightIntensity = 0.32;
        node.beaconMode = 'waiting';
        node.beaconColor.setHex(COLORS.amber);
        node.targetTftColor.setHex(COLORS.amber);
        node.targetTftIntensity = 0.28;
        if (conduit) {
          conduit.targetColor.setHex(COLORS.slateDim);
          conduit.targetOpacity = 0.14;
          conduit.pulseMode = 'idle';
        }
      } else {
        // Stopped / offline -> muted red-slate, NO green pulse, dim conduit
        node.targetLedColor.setHex(COLORS.offlineLed);
        node.targetCollarColor.setHex(COLORS.offlineNode);
        node.targetEmissiveColor.setHex(0x12090b);
        node.targetLightIntensity = 0.1;
        node.beaconMode = 'offline';
        node.beaconColor.setHex(COLORS.offlineLed);
        if (conduit) {
          conduit.targetColor.setHex(COLORS.slateDim);
          conduit.targetOpacity = 0.11;
          conduit.pulseMode = 'idle';
        }
      }
    }

    // Broker and bridge -> Mobius Uplink conduit visuals
    const gw = this.gatewayVisuals;
    const uplink = this.conduits.uplink;
    const plat = this.platformVisuals;

    if (gw) {
      if (!brokerUp) {
        gw.targetBrokerColor.setHex(COLORS.danger);
        gw.targetBridgeColor.setHex(COLORS.danger);
        gw.targetTipColor.setHex(COLORS.danger);
        gw.targetLightIntensity = 0.95;
        gw.beaconMode = 'danger';
        gw.beaconColor.setHex(COLORS.danger);
      } else if (!bridgeRunning) {
        // Bridge stopped -> amber/dimmed gateway indicator (never full streaming!)
        gw.targetBrokerColor.setHex(anySensor ? COLORS.emerald : COLORS.slateDim);
        gw.targetBridgeColor.setHex(COLORS.amber);
        gw.targetTipColor.setHex(COLORS.amber);
        gw.targetLightIntensity = 0.42;
        gw.beaconMode = 'amber';
        gw.beaconColor.setHex(COLORS.amber);
      } else if (!vmOnline || !nginxUp) {
        gw.targetBrokerColor.setHex(anySensor ? COLORS.emerald : COLORS.slateDim);
        gw.targetBridgeColor.setHex(COLORS.danger);
        gw.targetTipColor.setHex(COLORS.danger);
        gw.targetLightIntensity = 0.9;
        gw.beaconMode = 'danger';
        gw.beaconColor.setHex(COLORS.danger);
      } else if (!anySensor) {
        // All sensors stopped -> standby slate
        gw.targetBrokerColor.setHex(COLORS.slateDim);
        gw.targetBridgeColor.setHex(COLORS.slateDim);
        gw.targetTipColor.setHex(COLORS.slateDim);
        gw.targetLightIntensity = 0.22;
        gw.beaconMode = 'standby';
        gw.beaconColor.setHex(COLORS.slateDim);
      } else {
        // Bridge running + broker & platform healthy + active sensors -> vibrant cyan/emerald!
        gw.targetBrokerColor.setHex(COLORS.emeraldBright);
        gw.targetBridgeColor.setHex(COLORS.cyanBright);
        gw.targetTipColor.setHex(COLORS.cyan);
        gw.targetLightIntensity = 1.1;
        gw.beaconMode = 'live';
        gw.beaconColor.setHex(COLORS.cyan);
      }
    }

    if (uplink) {
      if (!vmOnline || !nginxUp || !brokerUp) {
        uplink.targetColor.setHex(COLORS.danger);
        uplink.targetOpacity = 0.62;
        uplink.pulseMode = 'danger';
      } else if (!bridgeRunning) {
        // Bridge paused -> amber/dimmed conduit, zero uplink particles!
        uplink.targetColor.setHex(COLORS.amber);
        uplink.targetOpacity = 0.28;
        uplink.pulseMode = 'amber';
      } else if (!anySensor) {
        // All sensors off -> calm standby slate
        uplink.targetColor.setHex(COLORS.slateDim);
        uplink.targetOpacity = 0.14;
        uplink.pulseMode = 'idle';
      } else {
        // Active cyan/emerald uplink stream!
        uplink.targetColor.setHex(COLORS.cyanBright);
        uplink.targetOpacity = 0.66;
        uplink.pulseMode = 'live';
      }
    }

    if (plat) {
      if (!vmOnline || !nginxUp) {
        plat.targetOrbColor.setHex(COLORS.danger);
        plat.targetStripColor.setHex(COLORS.danger);
        plat.targetLightIntensity = 0.95;
        plat.beaconMode = 'danger';
        plat.beaconColor.setHex(COLORS.danger);
      } else if (!brokerUp) {
        plat.targetOrbColor.setHex(COLORS.danger);
        plat.targetStripColor.setHex(COLORS.amber);
        plat.targetLightIntensity = 0.45;
        plat.beaconMode = 'danger';
        plat.beaconColor.setHex(COLORS.danger);
      } else if (!bridgeRunning) {
        plat.targetOrbColor.setHex(COLORS.amber);
        plat.targetStripColor.setHex(COLORS.amber);
        plat.targetLightIntensity = 0.32;
        plat.beaconMode = 'amber';
        plat.beaconColor.setHex(COLORS.amber);
      } else if (!anySensor) {
        plat.targetOrbColor.setHex(COLORS.slateDim);
        plat.targetStripColor.setHex(COLORS.slateDim);
        plat.targetLightIntensity = 0.22;
        plat.beaconMode = 'standby';
        plat.beaconColor.setHex(COLORS.slateDim);
      } else {
        plat.targetOrbColor.setHex(COLORS.emeraldBright);
        plat.targetStripColor.setHex(COLORS.cyan);
        plat.targetLightIntensity = 1.05;
        plat.beaconMode = 'live';
        plat.beaconColor.setHex(COLORS.emerald);
      }
    }

    // Dim interior active streaming grow-light glow softly to standby slate when all sensors are off
    if (anySensor && brokerUp) {
      this._growTargetIntensity = 2.85;
      this._growStripTargetColor.setHex(COLORS.warmLed);
    } else {
      this._growTargetIntensity = 1.45;
      this._growStripTargetColor.setHex(COLORS.standbyLed);
    }
  }

  setCamera(preset = 'overview') {
    if (!this.ready) {
      this._pendingPreset = preset;
      return;
    }
    const alias = CAMERA_PRESETS[preset] ? preset : 'overview';
    const spec = CAMERA_PRESETS[alias];
    this._activePreset = alias;

    this._camLerp = {
      pos: new THREE.Vector3(spec.pos[0], spec.pos[1], spec.pos[2]),
      target: new THREE.Vector3(spec.target[0], spec.target[1], spec.target[2]),
    };
    if (this.controls) {
      this.controls.autoRotate = false;
    }
    this._scheduleIdleOrbit();
    this._reframe();
  }

  setInsets(insets = {}) {
    for (const side of ['top', 'right', 'bottom', 'left']) this.insets[side] = Math.max(0, Number(insets[side]) || 0);
    this._reframe();
  }

  /** The part of the canvas that the interface leaves free, and the zoom that fits the active preset in it. */
  _frameGoal() {
    const W = this._lastW;
    const H = this._lastH;
    const { top, right, bottom, left } = this.insets;
    let x = left;
    let y = top;
    let w = W - left - right;
    let h = H - top - bottom;
    // Too little room: the whole window frames the scene, and no label goes over the interface
    this._noRoom = w < 280 || h < 100;
    if (this._noRoom) {
      x = y = 0;
      w = W;
      h = H;
    }
    // Half extents of the free area at distance 1, before zoom
    const tv = Math.tan(THREE.MathUtils.degToRad(this.minimal?.baseFov ?? this.camera.fov) / 2);
    const tx = tv * w / H;
    const ty = tv * h / H;
    let zoom = Math.min(h / H, tx / 0.36);
    if ((this._activePreset || 'overview') === 'overview') {
      const { pos, target } = CAMERA_PRESETS.overview;
      const offset = new THREE.Vector3(...pos).sub(new THREE.Vector3(...target));
      const dist = offset.length();
      const sin = offset.y / dist;
      const cos = Math.sqrt(1 - sin * sin);
      const fill = this.minimal?.on ? 1 : 0.95; // Minimal has no walls, so it may sit closer
      zoom = Infinity;
      for (let i = 0; i < 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        for (const [px, py, pz] of OVERVIEW_POINTS) {
          const qx = px - target[0];
          const qy = py - target[1];
          const qz = pz - target[2];
          const along = qx * Math.sin(a) + qz * Math.cos(a);
          const depth = dist - along * cos - qy * sin;
          const across = Math.abs(qx * Math.cos(a) - qz * Math.sin(a));
          const up = Math.abs(qy * cos - along * sin);
          zoom = Math.min(zoom, depth * tx * fill / across, depth * ty * fill / up);
        }
      }
    }
    return { x, y, w, h, zoom: THREE.MathUtils.clamp(zoom, 0.3, 1.6) };
  }

  _reframe(instant = false) {
    if (!this.camera || !this._lastW) return;
    const goal = this._frameGoal();
    // Asked again for what is already on the way: let that ease finish
    if (!instant && this._frameTween && Object.keys(goal).every((key) => goal[key] === this._frameTween.goal[key])) return;
    if (instant || !this.frame || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this._frameTween = null;
      this._applyFrame(goal);
    } else {
      this._frameTween = { from: { ...this.frame }, goal, t: 0 };
    }
  }

  _stepFrame(dt) {
    const tween = this._frameTween;
    if (!tween) return;
    tween.t = Math.min(1, tween.t + dt / FRAME_TWEEN);
    const k = THREE.MathUtils.smoothstep(tween.t, 0, 1);
    const frame = {};
    for (const key in tween.goal) frame[key] = THREE.MathUtils.lerp(tween.from[key], tween.goal[key], k);
    if (tween.t === 1) this._frameTween = null;
    this._applyFrame(frame);
  }

  /** Moves the centre of the projection to the centre of the free area; picking, labels and orbit follow it. */
  _applyFrame(frame) {
    this.frame = frame;
    const W = this._lastW;
    const H = this._lastH;
    this.camera.zoom = frame.zoom;
    this.camera.setViewOffset(W, H, W / 2 - (frame.x + frame.w / 2), H / 2 - (frame.y + frame.h / 2), W, H);
  }

  /** The canvas lies behind the whole page: the wheel and a vertical swipe belong to the page. */
  _buildPointerRules() {
    const canvas = this.renderer.domElement;
    canvas.style.touchAction = 'pan-y'; // OrbitControls sets none
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
    this.container.addEventListener('wheel', (e) => {
      // A plain wheel never reaches OrbitControls, so the browser scrolls
      if (!e.ctrlKey) {
        e.stopPropagation();
        return;
      }
      e.preventDefault(); // Ctrl or trackpad pinch: zoom the scene, not the browser
      if (e.target !== canvas) {
        e.stopPropagation();
        canvas.dispatchEvent(new WheelEvent('wheel', e));
      }
    }, { capture: true, passive: false });
  }

  resize() {
    if (!this.ready || !this.container) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h || w < 10 || h < 10) return;

    this._lastW = w;
    this._lastH = h;
    this.camera.aspect = w / h;
    // A lowered ratio stays until the size changes
    const sizeKey = `${w}x${h}@${window.devicePixelRatio}`;
    const resized = sizeKey !== this._sizeKey;
    if (resized) {
      this._sizeKey = sizeKey;
      this._ratio = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(MAX_PIXELS / (w * h)));
      this._slowFor = 0;
      this._reframe(true);
      // Setting the size clears the canvas, so it is only done when the size changes
      this.renderer.setPixelRatio(this._ratio);
      this.renderer.setSize(w, h, false);
      this._shadowAge = Infinity;
    }
    // Cleared, or back from another tab: draw before the next paint
    if (resized || this.rafId == null) {
      this._onScreen = true;
      this._render(0);
      this._updateCallouts();
    }
    this._checkResumeLoop();
  }

  /** Seen from outside the glasshouse, trees on the camera's side would fill the front of the picture. */
  _fadeFrontTrees() {
    const { target } = this.controls;
    const x = this.camera.position.x - target.x;
    const z = this.camera.position.z - target.z;
    const dist = Math.hypot(x, z);
    for (const tree of this.trees) {
      const { position } = tree.group;
      const along = dist > 4 ? ((position.x - target.x) * x + (position.z - target.z) * z) / dist : 0;
      const opacity = 1 - THREE.MathUtils.smoothstep(along, 0.5, 2.8);
      tree.group.visible = opacity > 0.02;
      for (const mat of tree.mats) mat.userData.fade.value = opacity;
    }
  }

  /** Renders one frame and lowers the pixel ratio when frames stay slow. */
  _render(dt) {
    const gl = this.renderer.getContext();
    const timer = this._gpuTimer;
    if (this._gpuQuery && gl.getQueryParameter(this._gpuQuery, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) this._gpuMs = gl.getQueryParameter(this._gpuQuery, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(this._gpuQuery);
      this._gpuQuery = null;
    }
    const measure = timer && !this._gpuQuery;
    if (measure) {
      this._gpuQuery = gl.createQuery();
      gl.beginQuery(timer.TIME_ELAPSED_EXT, this._gpuQuery);
    }
    this.renderer.render(this.scene, this.camera);
    if (measure) gl.endQuery(timer.TIME_ELAPSED_EXT);

    // Without a GPU timer, a slow frame is one that misses the display's own rate
    const ms = dt * 1000;
    if (ms > 2) this._minInterval = Math.min(this._minInterval, ms);
    const slow = this._gpuMs != null ? this._gpuMs > SLOW_FRAME_MS : ms > Math.max(SLOW_FRAME_MS, this._minInterval * 1.4);
    this._slowFor = slow ? this._slowFor + dt : 0;
    if (this._slowFor >= 2 && this._ratio > 1) {
      this._ratio = Math.max(1, this._ratio - 0.25);
      this._slowFor = 0;
      this.renderer.setPixelRatio(this._ratio);
      this.renderer.render(this.scene, this.camera); // the new size cleared the canvas
    }
  }

  _startLoop() {
    if (this.rafId != null || this.disposed) return;
    this.fx?.clear(); // nothing left over from before the pause
    this._clockLast = performance.now();
    this.rafId = requestAnimationFrame((t) => this._animate(t));
  }

  _checkResumeLoop() {
    if (!this.ready || this.disposed) return;
    if (!document.hidden && this._onScreen && this.container && this.container.clientWidth >= 10 && this.container.clientHeight >= 10) {
      this._startLoop();
    }
  }

  _animateBeaconRing(ring, mat, mode, color, phaseOffset, dt) {
    if (!ring || !mat) return;
    const lerpAlpha = 1 - Math.exp(-7.0 * dt);
    mat.color.lerp(color, lerpAlpha);

    if (mode === 'live') {
      const cycle = ((this._elapsed * 0.85 + phaseOffset) % 1 + 1) % 1;
      const sc = 0.88 + cycle * 1.15;
      ring.scale.set(sc, sc, 1);
      mat.opacity = Math.sin(cycle * Math.PI) * 0.78;
    } else if (mode === 'alert' || mode === 'danger') {
      const cycle = ((this._elapsed * 1.45 + phaseOffset) % 1 + 1) % 1;
      const sc = 0.92 + cycle * 1.25;
      ring.scale.set(sc, sc, 1);
      mat.opacity = Math.sin(cycle * Math.PI) * 0.88;
    } else if (mode === 'waiting' || mode === 'amber') {
      const breath = 0.5 + 0.5 * Math.sin(this._elapsed * 1.6 + phaseOffset);
      ring.scale.set(1.0 + breath * 0.14, 1.0 + breath * 0.14, 1);
      mat.opacity = 0.18 + breath * 0.18;
    } else {
      // offline / standby -> fade out completely (zero green pulse!)
      ring.scale.set(0.85, 0.85, 1);
      mat.opacity += (0 - mat.opacity) * lerpAlpha;
    }
  }

  _animate(now) {
    if (this.disposed) {
      this.rafId = null;
      return;
    }

    // Pause while the page is hidden, on another tab or scrolled out of view
    if (document.hidden || !this._onScreen || !this.container || this.container.clientWidth < 10 || this.container.clientHeight < 10) {
      this.rafId = null;
      return;
    }

    this.rafId = requestAnimationFrame((t) => this._animate(t));

    const ts = typeof now === 'number' && Number.isFinite(now) ? now : performance.now();
    const rawDt = (ts - this._clockLast) / 1000;
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(rawDt, 0), 0.08) : 0.016;
    this._clockLast = ts;
    this._elapsed += dt;

    if (this.container) {
      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      if (cw >= 10 && ch >= 10 && (cw !== this._lastW || ch !== this._lastH)) {
        this.resize();
      }
      if (!cw || !ch) return;
    }

    const smooth = 1 - Math.exp(-6.5 * dt);

    this.minimal?.update(dt);
    const construct = this.minimal ? this.minimal.amount : 0;
    const garden = !this.minimal?.settledOn; // false once only the devices are left
    if (this.fireflies) {
      this.fireflies.visible = garden;
      this.fireflies.material.opacity = this._fireflyOpacity * (1 - construct);
    }
    for (const m of this._heavyLanes) m.visible = construct > 0.5;

    // Sway plants & garden trees in the twilight breeze
    if (garden) for (const p of this.plants) {
      p.group.rotation.z = Math.sin(this._elapsed * p.speed + p.phase) * p.amp;
      p.group.rotation.x = Math.cos(this._elapsed * (p.speed * 0.8) + p.phase) * (p.amp * 0.65);
    }
    if (garden) for (const tr of this.trees) {
      tr.group.rotation.z = Math.sin(this._elapsed * 0.85 + tr.phase) * tr.amp;
    }

    // Drifting golden fireflies
    if (this.fireflies && garden) {
      const attr = this.fireflies.geometry.attributes.position;
      for (let i = 0; i < this.fireflyBase.length; i++) {
        const b = this.fireflyBase[i];
        attr.setXYZ(
          i,
          b.x + Math.sin(this._elapsed * b.speed + b.phase) * 0.35,
          b.y + Math.cos(this._elapsed * (b.speed * 0.8) + b.phase) * 0.22,
          b.z + Math.cos(this._elapsed * (b.speed * 0.6) + b.phase) * 0.35
        );
      }
      attr.needsUpdate = true;
    }

    // Smooth interior grow-light transition (vibrant warm active vs calm standby)
    if (this.growLightLeft) {
      this.growLightLeft.intensity += (this._growTargetIntensity - this.growLightLeft.intensity) * smooth;
    }
    if (this.growLightRight) {
      this.growLightRight.intensity += (this._growTargetIntensity - this.growLightRight.intensity) * smooth;
    }
    if (this.growStripMat) {
      this.growStripMat.color.lerp(this._growStripTargetColor, smooth);
    }

    // Smooth sensor node & beacon animations
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      if (!node) continue;
      node.ledMat.color.lerp(node.targetLedColor, smooth);
      node.collarMat.color.lerp(node.targetCollarColor, smooth);
      node.boxMat.emissive.lerp(node.targetEmissiveColor, smooth);
      node.nodeLight.color.lerp(node.targetLedColor, smooth);
      const pulseBoost = node.beaconMode === 'live'
        ? 0.22 * Math.sin(this._elapsed * 3.2 + node.phaseOffset)
        : node.beaconMode === 'alert'
          ? 0.35 * Math.sin(this._elapsed * 6.0 + node.phaseOffset)
          : 0;
      const targetInt = Math.max(0.05, node.targetLightIntensity + pulseBoost);
      node.nodeLight.intensity += (targetInt - node.nodeLight.intensity) * smooth;
      if (node.esp32TftMat) {
        node.esp32TftMat.emissive.lerp(node.targetTftColor, smooth);
        node.esp32TftMat.emissiveIntensity += (node.targetTftIntensity - node.esp32TftMat.emissiveIntensity) * smooth;
      }
      this._animateBeaconRing(node.beaconRing, node.beaconRingMat, node.beaconMode, node.beaconColor, node.phaseOffset, dt);
    }

    // Smooth gateway visuals
    const gw = this.gatewayVisuals;
    if (gw) {
      gw.ledBrokerMat.color.lerp(gw.targetBrokerColor, smooth);
      gw.ledBridgeMat.color.lerp(gw.targetBridgeColor, smooth);
      gw.stripMat.color.lerp(gw.targetTipColor, smooth);
      gw.tipMat.color.lerp(gw.targetTipColor, smooth);
      gw.gwLight.color.lerp(gw.targetTipColor, smooth);
      gw.gwLight.intensity += (gw.targetLightIntensity - gw.gwLight.intensity) * smooth;
      this._animateBeaconRing(gw.beaconRing, gw.beaconRingMat, gw.beaconMode, gw.beaconColor, 0.7, dt);
    }

    // Smooth Mobius Platform Relay visuals
    const plat = this.platformVisuals;
    if (plat) {
      plat.orbMat.color.lerp(plat.targetOrbColor, smooth);
      plat.ledNginxMat.color.lerp(plat.targetOrbColor, smooth);
      plat.ledMidMat.color.lerp(plat.targetStripColor, smooth);
      plat.ledBotMat.color.lerp(plat.targetStripColor, smooth);
      plat.platformLight.color.lerp(plat.targetOrbColor, smooth);
      plat.platformLight.intensity += (plat.targetLightIntensity - plat.platformLight.intensity) * smooth;
      this._animateBeaconRing(plat.halo, plat.haloMat, plat.beaconMode, plat.beaconColor, 2.1, dt);
    }

    // Smooth External Client node beacon pulse (dim idle, bright crimson burst when blocked traffic fires)
    const ext = this.externalVisuals;
    if (ext) {
      const firing = performance.now() < this._externalPulseUntil;
      const targetCol = firing ? ext.activeColor : ext.idleColor;
      ext.tipMat.color.lerp(targetCol, smooth);
      ext.stripMat.color.lerp(targetCol, smooth);
      const targetLight = firing ? 2.4 : 0.18;
      ext.extLight.intensity += (targetLight - ext.extLight.intensity) * smooth;
      this._animateBeaconRing(
        ext.beaconRing,
        ext.beaconRingMat,
        firing ? 'danger' : 'standby',
        ext.activeColor,
        0.35,
        dt
      );
    }

    // Smooth optical conduit transitions
    for (const key of ['sensor01', 'sensor02b', 'uplink']) {
      const c = this.conduits[key];
      if (!c) continue;
      c.mat.color.lerp(c.targetColor, smooth);
      let mod = 0;
      if (c.pulseMode === 'live') {
        mod = 0.08 * Math.sin(this._elapsed * 3.0 + (key === 'uplink' ? 1.5 : 0));
      } else if (c.pulseMode === 'danger') {
        mod = 0.16 * Math.sin(this._elapsed * 5.8);
      }
      const targetOp = THREE.MathUtils.clamp(c.targetOpacity + mod, 0.06, 0.92);
      c.mat.opacity += (targetOp - c.mat.opacity) * smooth;
    }

    this.fx.update(dt, construct, this.camera);
    this._animateAlert();

    // Smooth camera preset flight (autoRotate stays off during flight, resumes 4s after arrival)
    if (this._camLerp && this._camLerp.pos && this._camLerp.target && this.controls) {
      this.controls.autoRotate = false;
      const alpha = 1 - Math.exp(-5.0 * dt);
      this.camera.position.lerp(this._camLerp.pos, alpha);
      this.controls.target.lerp(this._camLerp.target, alpha);
      if (
        this.camera.position.distanceTo(this._camLerp.pos) < 0.03 &&
        this.controls.target.distanceTo(this._camLerp.target) < 0.03
      ) {
        this._camLerp = null;
        this._scheduleIdleOrbit();
      }
    }

    if (this.controls) this.controls.update(dt); // same speed at any refresh rate
    // Shadows only change with the slow sway, and the Minimal view has none
    this._shadowAge += dt;
    if (garden && this._shadowAge >= SHADOW_INTERVAL) {
      this.renderer.shadowMap.needsUpdate = true;
      this._shadowAge = 0;
    }
    this._stepFrame(dt);
    if (garden) {
      this._fadeFrontTrees();
      this._worldDrawn = true;
    }
    if (this._warmObject) this._drawWarmObject();
    this._render(dt);
    this._updateCallouts();
  }
}

const instance = new GreenhouseScene();
ensureOverlayStyles(); // the wrapper has the view's colour before the scene exists

window.Greenhouse3D = {
  init(containerEl) {
    return instance.init(containerEl);
  },
  update(state) {
    instance.update(state);
  },
  event(ev) {
    instance.event(ev);
  },
  setCamera(preset) {
    instance.setCamera(preset);
  },
  setView(view, opts) {
    return instance.setView(view, opts);
  },
  resize() {
    instance.resize();
  },
  setInsets(insets) {
    instance.setInsets(insets);
  },
};

export default window.Greenhouse3D;
