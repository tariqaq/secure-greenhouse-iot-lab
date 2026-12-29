/**
 * Smart Greenhouse 3D Digital Twin: the cardboard greenhouse of the build guide on a farm at dusk.
 * This file joins the place (greenhouse_model, farm_fields, farm_buildings) with the lab devices
 * (ESP32 with DHT22 and DHT11 backup, virtual sensor of Zone B, broker and bridge pole, Mobius cabinet, external client),
 * the message lanes, the camera and the 3D-projected callouts.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MinimalLayer, ROLE, patchMaterial } from '/minimal.js';
import { buildGreenhouse } from '/greenhouse_model.js';
import { buildFields } from '/farm_fields.js';
import { buildSurroundings } from '/farm_buildings.js';

const MAX_PACKETS = 60;
const MAX_FRAGMENTS = 240;
const MAX_RINGS = 10;
const MAX_CHIPS = 8;
const LANES = ['sensor01', 'sensor02b'];
// Where each lane's data starts in the cardboard model (anchor and status light of greenhouse_model.js);
// side: -1 left, 1 right; route: how its arc leaves the greenhouse on the way to the broker;
// rise, over, bow: its arc in Minimal (heights of the two control points, the second one's step sideways)
const SENSORS = {
  // Zone A: out to the left of the other sensor, through the front window, above the cameras of the close views
  sensor01: { part: 'dht22', side: -1, route: [[-0.17, 1.9, 0.06], [-0.48, 2.42, 0.5], [-0.72, 2.85, 1.45], [-0.3, 3.05, 2.2], [0.65, 3.1, 2.45], [1.9, 3.05, 1.9], [2.65, 2.98, 0.5]], rise: 3.5, over: 3.6, bow: -0.8 },
  // Zone B is a simulator: its own drawn sensor, floating right of the real ones, and out through the right side window
  sensor02b: { part: 'virtual', side: 1, route: [[0.64, 2.18, 0.52], [0.9, 2.55, 0.6], [1.35, 2.82, 0.62], [2.25, 2.9, 0.6]], rise: 1.6, over: 2.4, bow: 0.8 },
};
const RISE = 0.35; // each arc leaves its sensor straight up
// The virtual sensor of Zone B: centre and size, clear of the floor hole, the planter and the flowers
const HOLO_AT = [0.55, 1.38, 0.46];
const HOLO_SIZE = [0.16, 0.3, 0.11];
const BACKUP = 'backup'; // the DHT11: no lane of its own, its values travel in the board's message
// Data arcs keep about one width on screen: at most this many CSS pixels, however close the camera is
const ARC_PIXELS = { world: 8, minimal: 6 };
const PACKET_PIXELS = 26;
const arcCap = { uViewH: { value: 800 }, uArcPx: { value: ARC_PIXELS.world } };

/** A tube along a data arc whose radius shrinks near the camera (the patch of minimal.js keeps this one). */
function arcGeometry(curve, segments, radius, sides) {
  const geometry = new THREE.TubeGeometry(curve, segments, radius, sides, false);
  const { position, normal } = geometry.attributes;
  const axis = position.clone();
  for (let i = 0; i < position.count; i++) {
    axis.setXYZ(i, position.getX(i) - normal.getX(i) * radius, position.getY(i) - normal.getY(i) * radius, position.getZ(i) - normal.getZ(i) * radius);
  }
  geometry.setAttribute('arcAxis', axis);
  return geometry;
}

/** The body of a sensor that does not exist: its edges and grille as thin bars, so both views draw them. */
function holoGeometry([w, h, d], bar = 0.011) {
  const bars = [];
  const add = (sx, sy, sz, x, y, z) => bars.push(new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z));
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      add(w + bar, bar, bar, 0, (a * h) / 2, (b * d) / 2);
      add(bar, h, bar, (a * w) / 2, 0, (b * d) / 2);
      add(bar, bar, d, (a * w) / 2, (b * h) / 2, 0);
    }
  }
  for (const k of [-0.22, 0, 0.22]) add(w * 0.6, bar * 0.7, bar * 0.7, 0, k * h, d / 2);
  const geometry = mergeGeometries(bars);
  bars.forEach((g) => g.dispose());
  return geometry;
}

/** A dashed arch from the top of one sensor to the top of the other. */
function linkGeometry(from, to) {
  const via = from.clone().lerp(to, 0.5);
  via.y = Math.max(from.y, to.y) + 0.12;
  const curve = new THREE.QuadraticBezierCurve3(from, via, to);
  const dashes = [0, 1, 2, 3, 4].map((i) => {
    const [a, b] = [i / 5 + 0.035, i / 5 + 0.165].map((t) => curve.getPoint(t));
    return new THREE.TubeGeometry(new THREE.LineCurve3(a, b), 1, 0.006, 5);
  });
  const geometry = mergeGeometries(dashes);
  dashes.forEach((g) => g.dispose());
  return geometry;
}

function arcMaterial(opacity) {
  const material = new THREE.MeshBasicMaterial({ color: COLORS.slateDim, transparent: true, opacity, depthWrite: false });
  material.userData.capped = true;
  material.userData.fade = { value: 1 }; // the two views' sensor arcs cross-fade during the change
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, arcCap, { uArcFade: material.userData.fade });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uArcFade;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= uArcFade;');
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 arcAxis; uniform float uViewH, uArcPx;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 arcOut = position - arcAxis;
        float arcMax = uArcPx * max(-(modelViewMatrix * vec4(arcAxis, 1.0)).z, 0.0) / (projectionMatrix[1][1] * uViewH);
        transformed = arcAxis + arcOut * min(1.0, arcMax / length(arcOut));`);
  };
  return material;
}
const STATUS_DIM = 0x5b6066;
const DENY_LABEL_MS = 1600;
const LOST_AT = 0.5; // how far along the uplink an undelivered reading gets
// The External Client stands in the scene only while it has something to do
const CLIENT_HOLD_MS = 6000;
const CLIENT_SEEN = 0.7; // its red packets start once it is this far in
const ALERT_MS = 6000;
const MAX_PIXELS = 3.7e6;
// Quality, best first: level and pixel ratio limit. The last step is only for software rendering.
const STEPS = [['high', 1.5], ['high', 1.25], ['medium', 1.25], ['medium', 1], ['low', 1], ['low', 0.85], ['low', 0.7], ['low', 0.5]];
// Per level: shadow map size, seconds between shadow updates (1e9: only once), index into userData.keep
const LEVELS = { high: [1024, 1 / 12, 0], medium: [1024, 1 / 4, 1], low: [512, 1e9, 2] };
const SOFTWARE_GPU = /swiftshader|llvmpipe|basic render/i;
// Integrated and mobile GPUs: these aim for 60 frames a second, others for the display's rate
const SMALL_GPU = /intel|uhd|iris|radeon(\(tm\))? graphics|vega|mali|adreno|apple/i;
const GPU_KEY = 'gh_gpu_step';
// The sign "Smart Greenhouse" over the front window: labels keep off it while the front faces the camera
const SIGN_CORNERS = [-0.84, 0.84].flatMap((x) => [3.37, 3.63].map((y) => new THREE.Vector3(x, y, 1.6)));
// The two sensors in the floor hole and the virtual one beside them, kept free of labels in the overview
const HOLE_CORNERS = [-0.22, HOLO_AT[0] + 0.09].flatMap((x) => [1.06, 1.52].map((y) => new THREE.Vector3(x, y, 0)));
const FRAME_TWEEN = 0.4; // seconds
const FLIGHT = 0.9; // seconds of a camera flight; one round half of the greenhouse takes FLIGHT_TURN more
const FLIGHT_TURN = 0.6;
// What a flight goes round, with 0.3 m to spare: walls, roof, broker pole, Mobius mast and External Client
const KEEP_OUT = [
  [[-2.35, 0, -1.95], [2.35, 4.1, 1.95]],
  [[-0.75, 0, -1.95], [0.75, 5.6, 1.95]],
  [[2.4, 0, -2.05], [3.85, 3.25, -0.7]],
  [[-4.25, 0, -2.4], [-2.75, 5.45, -0.9]],
  [[-4.1, 0, 0.9], [-2.65, 2.55, 2.25]],
].map(([min, max]) => new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)));
const ORBIT_SPEED = 1.5; // one turn in 40 s
const LABEL_PACE = 10; // how fast a label glides to a new place beside its object, per second
const LABEL_IN = 0.2; // seconds of the fades of a label
const LABEL_OUT = 0.15;
// What the overview must show from every side of the orbit: cardboard model, mast, pole and client with their labels
const OVERVIEW_POINTS = [
  ...[-1.9, 1.9].flatMap((x) => [-1.55, 1.55].flatMap((z) => [[x, 0.3, z], [x, 3.7, z]])),
  [0, 5.3, -1.5], [0, 5.3, 1.5], [-3.5, 5.4, -1.84], [3, 3.2, -1.4], [-3.3, 2.5, 1.6],
];

const COLORS = {
  haze: 0x131928, // dusk air, close to the hills of farm_buildings so the ground meets them without an edge
  emerald: 0x8fbf8a,
  emeraldBright: 0x9fd19a,
  cyan: 0x60a5fa,
  cyanBright: 0x7cb8ff,
  amber: 0xff8a3d,
  danger: 0xff453a,
  offlineLed: 0x9e403d,
  slateDim: 0x52524e,
};

const CAMERA_PRESETS = {
  overview: { pos: [6.9, 6.5, 8.25], target: [0, 2.3, 0] }, // looks down by 21 degrees: more farm, less sky
  gateway: { pos: [6.4, 3.4, 1.6], target: [3.0, 2.2, -1.4] },
  platform: { pos: [-7.8, 5.0, 2.4], target: [-3.5, 3.0, -1.7] },
  external: { pos: [-6.3, 2.9, 4.6], target: [-3.3, 1.5, 1.6] },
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
#three-labels .callout-leader {
  position: absolute;
  width: 1px;
  transform-origin: 50% 0;
  background: rgba(255, 255, 255, 0.6);
  pointer-events: none;
}
#three-canvas-wrap[data-view="minimal"] #three-labels .callout-leader {
  background: rgba(22, 24, 27, 0.55);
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

/** A camera place as angle, height and distance round the middle of the greenhouse, then the point it looks at. */
function flightPoint(pos, target) {
  return [Math.atan2(pos.x, pos.z), pos.y, Math.hypot(pos.x, pos.z), target.x, target.y, target.z];
}

const shortTurn = (angle) => angle - 2 * Math.PI * Math.round(angle / (2 * Math.PI));

class EventFx {
  constructor(host) {
    this.host = host;
    const { scene, curves, gatewayAnchor, platformAnchor, externalAnchor } = host;
    const v = (x, y, z) => new THREE.Vector3(x, y, z);
    // Denied packets launch from the external client node toward the blocking defense layer
    const deniedArc = (from, via, to) => new THREE.CatmullRomCurve3([from.clone(), ...via, to.clone()]);
    const path = (curve, speed) => ({ curve, speed, end: curve.getPoint(1) });
    const extOrigin = externalAnchor;
    this.paths = {
      sensor01: path(curves.sensor01, 0.8),
      sensor02b: path(curves.sensor02b, 0.8),
      uplink: path(curves.uplink, 0.85),
      downlink: path(new THREE.CatmullRomCurve3([...curves.uplink.points].reverse()), 0.85),
      extBroker: path(deniedArc(extOrigin, [v(-1.2, 3.4, 3.1), v(2.4, 3.5, 2.2)], gatewayAnchor), 0.78),
      extVm: path(deniedArc(extOrigin, [v(-4.0, 4.3, -0.4)], platformAnchor), 0.78),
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
      amber: new THREE.Color(COLORS.amber),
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
    if (verdict === 'failed') {
      // The reading leaves for the platform and is lost on the way
      if (reduced) {
        this.ring(this.bridgePoint, this.colors.amber);
        this.host._note('undelivered', String(ev.detail || ''), count, DENY_LABEL_MS);
      } else {
        this.spawn('uplink', 'failed', 'undelivered', String(ev.detail || ''), count, this.colors.amber, lane);
      }
      return;
    }
    if (verdict !== 'denied' || !['broker', 'bridge', 'platform', 'host'].includes(stage)) return;
    const atVm = stage === 'platform' || stage === 'host';
    const key = atVm ? 'extVm' : 'extBroker';
    const target = atVm ? 'vm' : stage;
    const reason = String(ev.reason || 'Denied');
    this.host._pulseExternal();
    const lead = this.host._callClient(reduced); // seconds until the client is there
    if (reduced) {
      this.ring(this.paths[key].end, this.colors.danger);
      this.host._noteDenied(target, reason, count);
    } else {
      this.spawn(key, 'denied', target, reason, count, this.colors.danger, ev.detail, lead);
    }
  }

  /** True while a denied packet is waiting or under way. */
  get denying() {
    for (const p of this.packets) if (p.active && p.verdict === 'denied') return true;
    return false;
  }

  spawn(key, verdict, target, reason, count, color, detail, lead = 0) {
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
    let delay = lead;
    if (key === 'uplink') {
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
    slot.curve = null; // taken when it first shows: the arc of the view that is shown then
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

  burst(pos, size, color) {
    for (let i = 0; i < 8; i++) {
      const f = this.fragments[this.nextFragment];
      this.nextFragment = (this.nextFragment + 1) % MAX_FRAGMENTS;
      f.age = 0;
      f.life = 0.5 + Math.random() * 0.35;
      f.pos.copy(pos);
      f.vel.set(Math.random() - 0.5, Math.random() * 0.7 - 0.15, Math.random() - 0.5).multiplyScalar(1.9);
      f.spin = Math.random() * 6;
      f.size = size * (0.6 + Math.random() * 0.8);
      f.color = color;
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
      const failed = p.verdict === 'failed';
      if (p.t >= (failed ? LOST_AT : 1)) {
        p.active = false;
        if (p.verdict !== 'accepted') {
          this.burst(failed ? path.curve.getPoint(p.t) : path.end, 1 + Math.min(Math.log10(p.count), 1.5) * 0.4, p.color);
          if (failed) this.host._note(p.target, p.reason, p.count, DENY_LABEL_MS);
          else this.host._noteDenied(p.target, p.reason, p.count);
        } else {
          this.ring(path.end, p.color);
        }
        continue;
      }
      // A packet stays on its arc; it fades with that arc when the view changes
      const own = this.host.minimalCurves[p.key];
      p.curve ||= (own && this.host.minimal.on && own) || path.curve;
      const fade = !own ? 1 : p.curve === own ? construct : 1 - construct;
      const pos = p.curve.getPoint(p.t, (p.pos ||= new THREE.Vector3()));
      const reach = THREE.MathUtils.smoothstep(camera.position.distanceTo(pos), 2, 7);
      // At most PACKET_PIXELS across (the halo), so a close view of a sensor stays clear
      const most = (PACKET_PIXELS * camera.position.distanceTo(pos)) / (0.135 * camera.projectionMatrix.elements[5] * arcCap.uViewH.value);
      const scale = fade * Math.min(most, (1 + construct * (reach * 0.7 - 0.5)) * (1 + Math.min(Math.log10(p.count), 2) * 0.22));
      p.shown = true;
      this._put(this.cores, n, pos, scale, p.verdict === 'accepted' ? this.colors.white : p.color);
      this._put(this.halos, n, pos, scale, p.color);
      n++;
      for (let k = 1; k <= 3; k++) {
        const at = p.curve.getPoint(Math.max(p.t - k * 0.034, 0), this._p);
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
      this.frags.setColorAt(m++, f.color);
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
      sensor01: { running: false, temp: null, hum: null, check: null, ts: null, fresh: false },
      sensor02b: { running: false, temp: null, hum: null, ts: null, fresh: false },
      bridge: { running: false, forwarded: null, rejected: null },
    };

    this.parts = []; // greenhouse, fields, surroundings
    this.anchors = null;
    this.lamps = []; // lights of the model, with their full strength
    this.fx = null;
    this.eventLabels = {};
    this.chips = [];
    this._alertUntil = 0;
    this._clockSkew = Infinity;
    this._staleSince = 0;
    this._laneLive = {};
    this.sensorNodes = {};
    this.curves = {};
    this.minimalCurves = {}; // the sensor arcs of the Minimal view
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
    this.client = null; // group, materials and fade of the External Client
    this._checkRunning = false;
    this._clientUntil = 0;
    this._clientChipUntil = 0;
    this._clientRing = false;
    this._clientBlocked = false;
    this._lampLevel = 0.55; // full while sensors stream, lower in standby

    this._flight = null; // of the camera to a preset
    this._camAt = null; // the camera of the last frame and its speed, for a flight that starts in motion
    this._camSpeed = [0, 0, 0, 0, 0, 0];
    this._clockLast = 0;
    this._elapsed = 0;
    this._onScreen = true;
    this._shadowAge = Infinity;
    this._pendingPreset = null;
    this._idleResumeTimer = null;
    this._projVec = new THREE.Vector3();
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
    this._step = 0;
    this._wantedStep = null; // taken while the camera moves, so the change is not seen
    this._frames = []; // frame times of the running one-second window
    this._gpuTimes = [];
    this._interval = 1000 / 60; // of the display, measured while loading
    this._gpuMs = null;
    this._gpuQuery = null;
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
    this._measureDisplay();
    await this._nextTask();
    const steps = [
      () => this._buildScene(),
      () => this._buildLighting(),
      () => this._buildPlace(),
      () => this._buildSensorNodes(),
      () => this._buildPoleGateway(),
      () => this._buildPlatformRelay(),
      () => this._buildExternalNode(),
      () => this._mergeByMaterial(this.hardware, () => true),
      () => this._buildTrajectoryCurves(),
      () => { this.fx = new EventFx(this); },
      // Creating the WebGL context can block on a cold browser: by now the GPU process has had time to start
      () => this._buildRenderer(),
      () => this._buildMinimal(),
      () => {
        this._buildControls();
        this._buildPointerRules();
        this._gpuTimer = this.renderer.getContext().getExtension('EXT_disjoint_timer_query_webgl2');
        this._initCallouts();
        this._initQuality();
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
      if (document.hidden) {
        this.fx.clear();
        this._dropClient();
      }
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
      this._fly(Infinity);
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
      const clientLine = this.minimal.edges.find((l) => l.material.uniforms.uOp === this.client.fade);
      for (const object of [...this.minimal.fields, this.minimal.edges[0], clientLine]) this.renderer.compileAsync(object, this.camera, this.scene);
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
    this._lastH = arcCap.uViewH.value = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(COLORS.haze, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.shadowMap.autoUpdate = false; // refreshed in _animate, as often as LEVELS says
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
    this.scene.background = new THREE.Color(COLORS.haze); // the sky of farm_buildings covers it
    this.scene.fog = new THREE.Fog(COLORS.haze, 30, 112);

    const width = Math.max(this.container.clientWidth || 0, 320);
    const height = Math.max(this.container.clientHeight || 0, 240);
    this.camera = new THREE.PerspectiveCamera(40, width / height, 0.2, 400);
    this.camera.position.set(...CAMERA_PRESETS.overview.pos);

    // Static parts of the lab devices, joined into one mesh per material once all are built
    this.hardware = new THREE.Group();
    this.hardware.userData.role = ROLE.device;
    this.scene.add(this.hardware);
    const standard = (color, roughness, metalness) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    this.materials = {
      steel: standard(0x9aa3a9, 0.42, 0.7), // galvanised
      box: standard(0xb9bfbf, 0.55, 0.15), // weatherproof boxes
      dark: standard(0x3a4046, 0.45, 0.35),
      panel: standard(0x17294a, 0.22, 0.5), // solar cells
      concrete: standard(0x77736b, 0.9, 0.05),
    };
  }

  _buildLighting() {
    // Cool sky light over a low sun, only slightly warm: the cardboard has to keep its kraft colour
    this.scene.add(new THREE.HemisphereLight(0xc0c8de, 0x5a554c, 1.45));

    const sun = new THREE.DirectionalLight(0xffeeda, 2.5);
    sun.position.set(-15, 8, 11);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 6;
    sun.shadow.camera.far = 40;
    const d = 8;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.02;
    this.scene.add(sun);
    this.sun = sun;
  }

  /** The cardboard greenhouse and the farm around it, built in the pieces their modules give. */
  *_buildPlace() {
    for (const build of [buildGreenhouse, buildFields, buildSurroundings]) {
      const part = yield* build();
      this.scene.add(part.group);
      this.parts.push(part);
      // Only what a module marks as moving needs its matrix recomputed each frame
      part.group.traverse((o) => {
        if (o.userData.moves) return;
        o.updateMatrix();
        o.matrixAutoUpdate = false;
      });
      yield;
    }
    this.anchors = this.parts[0].anchors;
    // The lamps are turned down and whitened here, so that they do not tint the card orange
    this.lamps = this.parts[0].lights.map((light) => {
      light.color.setHex(0xffe0c0);
      return { light, full: light.intensity * 0.66 };
    });
  }

  /** One static part of a lab device. */
  _part(parent, geometry, material, x, y, z, tiltX = 0) {
    const mesh = new THREE.Mesh(geometry, this.materials[material]);
    mesh.position.set(x, y, z);
    mesh.rotation.x = tiltX;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  }

  /** A small solar panel on a bracket, tilted towards the front of the farm. */
  _solarPanel(x, y, z, width, parent = this.hardware) {
    this._part(parent, new THREE.BoxGeometry(width + 0.04, 0.02, width * 0.66 + 0.04), 'steel', x, y, z, 0.6);
    this._part(parent, new THREE.BoxGeometry(width, 0.012, width * 0.66), 'panel', x, y + 0.016, z + 0.011, 0.6);
  }

  /** Joins meshes that never move on their own into one mesh per material. */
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

  /** The real sensors are those of the model, the virtual one is drawn here; then status, pulse ring and close view. */
  _buildSensorNodes() {
    this.presets = { ...CAMERA_PRESETS };
    const status = this.parts[0].status;
    const holo = this._buildVirtualSensor();
    for (const [id, { part, side }] of Object.entries(SENSORS)) {
      const virtual = part === 'virtual';
      const anchorWorld = virtual ? holo.anchor : this.anchors[part];
      const beaconRingMat = new THREE.MeshBasicMaterial({
        color: COLORS.emerald,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      // On the floor: half a ring round the hole for the real sensor, a small one under the virtual sensor
      const beaconRing = new THREE.Mesh(
        virtual
          ? new THREE.RingGeometry(0.13, 0.155, 40)
          : new THREE.RingGeometry(0.56, 0.6, 48, 1, Math.PI / 2 + 0.1, Math.PI - 0.2),
        beaconRingMat
      );
      beaconRing.rotation.x = -Math.PI / 2;
      beaconRing.position.set(virtual ? HOLO_AT[0] : 0, 1.085, virtual ? HOLO_AT[2] : 0);
      beaconRing.userData.role = ROLE.signal;
      this.scene.add(beaconRing);
      this.sensorNodes[id] = {
        side,
        anchorWorld,
        statusMat: virtual ? holo.frameMat : status[part].material,
        holo: virtual ? holo : null,
        beaconRing,
        beaconRingMat,
        running: false,
        targetColor: new THREE.Color(STATUS_DIM),
        beaconMode: 'offline', // 'live' | 'waiting' | 'alert' | 'offline'
        beaconColor: new THREE.Color(COLORS.offlineLed),
        phaseOffset: 0,
      };
      // Close view: from the front above through the front window, a little from the sensor's own side
      // The virtual one is already off to the right: look a little past it towards the real sensors
      const target = [anchorWorld.x + (virtual ? -0.1 : side * 0.18), anchorWorld.y - 0.12, anchorWorld.z];
      // (and a little lower, so Zone A's arc stays above it)
      const [across, up] = virtual ? [0.3, 1.65] : [side * 0.75, 1.95];
      this.presets[id] = { pos: [target[0] + across, target[1] + up, target[2] + 2.55], target, zoom: 2 };
    }

    // The DHT11 backs up the DHT22: a dashed link between their tops, lit like its status frame
    const linkMat = new THREE.MeshBasicMaterial({ color: STATUS_DIM });
    const link = new THREE.Mesh(linkGeometry(this.anchors.dht22, this.anchors.dht11), linkMat);
    link.userData.role = ROLE.signal;
    this.scene.add(link);
    this.backup = { statusMat: status.dht11.material, linkMat, targetColor: new THREE.Color(STATUS_DIM) };
  }

  /** Zone B has no hardware: a see-through outline of a sensor that floats above the floor. */
  _buildVirtualSensor() {
    const frameMat = new THREE.MeshBasicMaterial({ color: STATUS_DIM, transparent: true });
    const fillMat = new THREE.MeshBasicMaterial({ color: STATUS_DIM, transparent: true, opacity: 0.08, depthWrite: false });
    for (const [geometry, material] of [[holoGeometry(HOLO_SIZE), frameMat], [new THREE.BoxGeometry(...HOLO_SIZE), fillMat]]) {
      const mesh = new THREE.Mesh(geometry, material);
      mesh.position.set(...HOLO_AT);
      mesh.userData.role = ROLE.signal;
      this.scene.add(mesh);
    }
    const anchor = new THREE.Vector3(HOLO_AT[0], HOLO_AT[1] + HOLO_SIZE[1] / 2, HOLO_AT[2]);
    return { frameMat, fillMat, anchor };
  }

  _buildPoleGateway() {
    const at = new THREE.Vector3(3.0, 0, -1.4);
    const g = new THREE.Group();
    g.position.copy(at);
    g.userData.role = ROLE.device;
    const part = (geometry, material, x, y, z) => this._part(this.hardware, geometry, material, at.x + x, y, at.z + z);

    // Galvanised post on a concrete foot, with the weatherproof broker and bridge box
    part(new THREE.CylinderGeometry(0.2, 0.22, 0.12, 12), 'concrete', 0, 0.06, 0);
    part(new THREE.CylinderGeometry(0.06, 0.07, 2.5, 10), 'steel', 0, 1.3, 0);
    part(new THREE.BoxGeometry(0.4, 0.46, 0.22), 'box', -0.04, 1.95, 0.15);
    part(new THREE.BoxGeometry(0.46, 0.025, 0.3), 'steel', -0.04, 2.2, 0.17);
    this._solarPanel(at.x + 0.3, 2.45, at.z, 0.42);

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

    // Vertical dipole antenna + glowing tip
    part(new THREE.CylinderGeometry(0.016, 0.022, 0.68, 8), 'dark', -0.04, 2.51, 0.15);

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
    this.gatewayAnchor = new THREE.Vector3(at.x - 0.04, 2.86, at.z + 0.15);
    this.gatewayLabelWorld = this.gatewayAnchor.clone().setY(3.16);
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
    // Ubuntu VM / Mobius CSE (:8443): a slim field server cabinet with its mast, beside the greenhouse
    const at = new THREE.Vector3(-3.5, 0, -1.6);
    const g = new THREE.Group();
    g.position.copy(at);
    g.userData.role = ROLE.device;
    const part = (geometry, material, x, y, z) => this._part(this.hardware, geometry, material, at.x + x, y, at.z + z);

    part(new THREE.BoxGeometry(0.9, 0.14, 0.7), 'concrete', 0, 0.07, 0);
    part(new THREE.BoxGeometry(0.62, 1.3, 0.42), 'box', 0, 0.82, 0.04);
    part(new THREE.BoxGeometry(0.72, 0.05, 0.54), 'steel', 0, 1.5, 0.06);
    part(new THREE.BoxGeometry(0.44, 0.5, 0.012), 'dark', 0, 1.02, 0.255);
    part(new THREE.CylinderGeometry(0.045, 0.065, 4.75, 10), 'steel', 0, 2.5, -0.24);
    this._solarPanel(at.x, 3.55, at.z - 0.13, 0.55);

    // 3 status strips on the cabinet: the top one has the colour of the orb, the lower two that of the strips
    const ledNginxMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const ledMidMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const ledBotMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const stripMats = [ledNginxMat, ledMidMat, ledBotMat];
    stripMats.forEach((mat, idx) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.022, 0.016), mat);
      bar.position.set(0, 1.18 - idx * 0.15, 0.27);
      g.add(bar);
    });

    // Upper crown collar + glowing Mobius uplink receiver orb
    part(new THREE.CylinderGeometry(0.11, 0.07, 0.12, 12), 'dark', 0, 4.88, -0.24);

    const orbMat = new THREE.MeshBasicMaterial({ color: COLORS.slateDim });
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.088, 14, 14), orbMat);
    orb.position.set(0, 5.04, -0.24);
    g.add(orb);

    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.cyan,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.23, 28), haloMat);
    halo.rotation.x = Math.PI / 2;
    halo.position.copy(orb.position);
    g.add(halo);

    const platformLight = new THREE.PointLight(COLORS.slateDim, 0.3, 4.2, 2.0);
    platformLight.position.set(0, 5.04, -0.14);
    g.add(platformLight);

    this.scene.add(g);
    this.platformAnchor = new THREE.Vector3(at.x, 5.04, at.z - 0.24);
    this.platformLabelWorld = this.platformAnchor.clone().setY(5.44);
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

  *_buildExternalNode() {
    // External client transceiver node outside the greenhouse
    const at = new THREE.Vector3(-3.3, 0, 1.6);
    const g = new THREE.Group();
    g.position.copy(at);
    g.userData.role = ROLE.device;
    const part = (geometry, material, x, y, z) => this._part(g, geometry, material, x, y, z);

    part(new THREE.CylinderGeometry(0.26, 0.3, 0.12, 8), 'concrete', 0, 0.06, 0);
    part(new THREE.CylinderGeometry(0.05, 0.065, 1.1, 8), 'steel', 0, 0.66, 0);
    part(new THREE.BoxGeometry(0.42, 0.36, 0.3), 'dark', 0, 1.32, 0).rotation.y = Math.PI * 0.22;
    this._solarPanel(-0.3, 1.7, 0, 0.36, g);

    // Subtle crimson accent strip across the chassis face
    const stripMat = new THREE.MeshBasicMaterial({ color: 0x5c1f1f });
    const strip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.022, 0.02), stripMat);
    strip.position.set(0.11, 1.36, 0.13);
    strip.rotation.y = Math.PI * 0.22;
    g.add(strip);

    // Directional antenna mast + crimson emitter orb
    part(new THREE.CylinderGeometry(0.015, 0.022, 0.62, 8), 'dark', 0, 1.81, 0);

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

    // Outside the group and dark while the client is away: a change in the number of lights would rebuild every shader
    const extLight = new THREE.PointLight(COLORS.danger, 0, 3.6, 2.0);
    extLight.position.set(at.x, 2.16, at.z);
    this.scene.add(extLight);

    // The client's own materials, blended by one value, so it fades in World and in Minimal without new shaders
    const fade = { value: 0 };
    const own = new Map();
    g.traverse((o) => {
      if (!o.isMesh) return;
      let m = own.get(o.material);
      if (!m) {
        m = Object.values(this.materials).includes(o.material) ? o.material.clone() : o.material;
        m.transparent = true;
        // The ring keeps its own pulsing opacity, which _animate multiplies by the fade
        if (m !== beaconRingMat) {
          Object.assign(m, { blending: THREE.CustomBlending, blendSrc: THREE.ConstantAlphaFactor, blendDst: THREE.OneMinusConstantAlphaFactor, blendAlpha: 0 });
        }
        m.userData.clientFade = fade;
        own.set(o.material, m);
      }
      o.material = m;
    });
    beaconRing.userData.role = ROLE.signal; // like the sensor rings: its opacity counts in Minimal too
    g.visible = false;
    this.scene.add(g);
    yield* this._mergeByMaterial(g, () => true);
    const shadows = [];
    g.traverse((o) => { if (o.isMesh && o.castShadow) shadows.push(o); });
    for (const o of shadows) o.castShadow = false;
    this.client = { group: g, materials: [...own.values()], shadows, fade, level: 0, glow: 0.18 };
    this.externalAnchor = new THREE.Vector3(at.x, 2.16, at.z);
    this.externalLabelWorld = this.externalAnchor.clone().setY(2.52);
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
    // Zone A & Zone B sensor -> broker and bridge optical conduits, from the top of each sensor
    for (const id of LANES) {
      const curve = new THREE.CatmullRomCurve3([
        this.sensorNodes[id].anchorWorld.clone(),
        this.sensorNodes[id].anchorWorld.clone().add(new THREE.Vector3(0, RISE / 2, 0)),
        this.sensorNodes[id].anchorWorld.clone().add(new THREE.Vector3(0, RISE, 0)),
        ...SENSORS[id].route.map((p) => new THREE.Vector3(...p)),
        this.gatewayAnchor.clone(),
      ]);
      this.curves[id] = curve;
      // Minimal has no walls to pass: straight up from the sensor, then one arc to the broker. Zone A
      // runs high and bows to the far side, Zone B low and to the near side: they cross on screen only
      // where one sensor stands right behind the other.
      const from = this.sensorNodes[id].anchorWorld;
      const to = this.gatewayAnchor;
      const { rise, over, bow } = SENSORS[id];
      const sideways = new THREE.Vector3(-to.z, 0, to.x).setLength(bow); // level, at right angles to the way to the broker
      this.minimalCurves[id] = new THREE.CubicBezierCurve3(
        from.clone(),
        new THREE.Vector3(from.x, rise, from.z),
        new THREE.Vector3(to.x * 0.85, over, to.z * 0.85).add(sideways),
        to.clone()
      );

      const mat = arcMaterial(0.14);
      const mesh = new THREE.Mesh(arcGeometry(curve, 160, 0.013, 6), mat);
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
      // Behind the greenhouse, above the eaves
      const curve = new THREE.CatmullRomCurve3([start, new THREE.Vector3(1.6, 4.3, -2.4), new THREE.Vector3(-1.4, 5.2, -2.5), end]);
      this.curves.uplink = curve;

      const mat = arcMaterial(0.16);
      const mesh = new THREE.Mesh(arcGeometry(curve, 96, 0.019, 7), mat);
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

  _roleFor(mesh) {
    for (let o = mesh; o; o = o.parent) {
      if (o.userData.role != null) return o.userData.role;
    }
    return ROLE.scenery;
  }

  *_buildMinimal() {
    const tag = (o, role) => { if (o) o.userData.role = role; };
    // Heavier lanes for the construct view, sharing each conduit's live material
    this._heavyLanes = Object.entries(this.conduits).map(([lane, c]) => {
      tag(c.mesh, ROLE.signal);
      const own = this.minimalCurves[lane];
      const heavy = new THREE.Mesh(arcGeometry(own || this.curves[lane], lane === 'uplink' ? 96 : 160, 0.03, 8), own ? arcMaterial(c.mat.opacity) : c.mat);
      if (own) c.minimal = heavy;
      heavy.visible = false;
      tag(heavy, ROLE.signal);
      this.scene.add(heavy);
      return heavy;
    });
    // Lit indicators keep their live colour in both views
    this.scene.traverse((o) => {
      if (o.isMesh && o.material.isMeshBasicMaterial && this._roleFor(o) === ROLE.device) o.userData.role = ROLE.signal;
    });
    this.minimal = new MinimalLayer(this);
    // The model is the main drawing; the farm around it stays light
    const drawings = this.parts.map((part, i) => ({ group: part.group, lines: part.lines, main: i === 0 }));
    yield* this.minimal.build((m) => this._roleFor(m), drawings);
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
    else {
      this.scene.traverseVisible(add);
      this.client.group.traverse(add); // hidden until a denial: ready before it is needed
    }
    const textures = new Set();
    for (const { material } of objects.values()) {
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
    for (const texture of textures) {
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
    this.controls.target.set(...CAMERA_PRESETS.overview.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = ORBIT_SPEED;
    this.controls.enablePan = false; // the camera stays on its targets: above the ground, out of the buildings
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 16;
    this.controls.minPolarAngle = 0.35;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.14;

    const onUserInteract = () => {
      this.controls.autoRotate = false;
      this._flight = null;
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
      // A close view stays where the user put it
      if (!this.controls || this._flight || this.controls.autoRotate || (this._activePreset || 'overview') !== 'overview') return;
      this.controls.autoRotateSpeed = 0; // _animate brings it up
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
    for (const [id, title] of [['broker', 'Broker denied'], ['bridge', 'Bridge denied'], ['vm', 'VM denied'], ['undelivered', 'Not delivered'], ['alert', 'Alert']]) {
      const root = document.createElement('div');
      root.className = 'sensor-callout event-callout';
      root.style.display = 'none';
      root.innerHTML = '<div class="callout-head"><span class="callout-dot"></span><span class="callout-title"></span></div><div class="callout-val"></div>';
      root.querySelector('.callout-dot').style.background = ['alert', 'undelivered'].includes(id) ? '#ff8a3d' : '#ff453a';
      this.labelsEl.appendChild(root);
      this.eventLabels[id] = {
        root, title, reason: '', count: 0, counts: new Map(), until: 0, dirty: false, wrote: 0, w: 0, h: 0, spot: 0, fade: 0,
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
      { id: 'sensor02b', title: 'Zone B · Virtual sim', cam: 'sensor02b', initVal: 'offline' },
      { id: BACKUP, title: 'DHT11 · Backup check', cam: 'sensor01', initVal: 'no reading' },
      { id: 'gateway', title: 'Broker & Bridge', cam: 'gateway', initVal: 'standby' },
      { id: 'platform', title: 'Mobius', cam: 'platform', initVal: 'standby' },
      { id: 'external', title: 'External Client', cam: 'external', initVal: '' },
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
        document.querySelectorAll('.s-pill[data-cam]').forEach((b) => b.classList.toggle('active', b.dataset.cam === d.cam));
      });
      this.labelsEl.appendChild(el);
      this.calloutEls[d.id] = {
        root: el,
        dot: el.querySelector('.callout-dot'),
        title: el.querySelector('.callout-title'),
        val: el.querySelector('.callout-val'),
        stem: el.querySelector('.callout-stem'),
        fade: 0,
      };
      // Room for the usual texts, so a change of state does not change the width
      const atSensor = SENSORS[d.id] || d.id === BACKUP;
      this.calloutEls[d.id].val.style.minWidth = atSensor ? '17ch' : '14ch';
      // A sensor's label stands off to its side, with a line to the sensor itself
      if (atSensor) {
        const leader = document.createElement('div');
        leader.className = 'callout-leader';
        el.appendChild(leader);
        this.calloutEls[d.id].leader = leader;
        this.calloutEls[d.id].stem.style.display = 'none';
      }
    }
  }

  _setCalloutStyle(ui, { title, val, dotColor, muted = false }) {
    if (!ui) return;
    if (this.state.pipelineStatus === 'panel_offline') {
      val = 'offline';
      dotColor = '#ff453a';
      muted = true;
    }
    // Titles are fixed texts of this file; one of them marks the board name bold
    if (ui.title && title != null && ui.titleText !== title) ui.title.innerHTML = ui.titleText = title;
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

  _updateCallouts(dt = 0) {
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
        ? 'Zone A · <b class="hw">ESP32</b> DHT22'
        : id === 'sensor01'
          ? 'Zone A · Virtual sim'
          : 'Zone B · Virtual sim';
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

    // The DHT11 has a label only while the board runs
    const backupUi = this.calloutEls[BACKUP];
    const showBackup = isEsp && this.state.sensor01.running;
    if (backupUi && showBackup) {
      const check = this.state.sensor01.check;
      this._setCalloutStyle(backupUi, {
        title: 'DHT11 · Backup check',
        val: check ? `${check.temperature.toFixed(1)}°C · ${check.hum.toFixed(1)}% RH` : 'no reading',
        dotColor: check ? '#8fbf8a' : '#ff8a3d',
      });
      const color = check || this.state.pipelineStatus === 'panel_offline' ? '' : '#ff8a3d';
      if (backupUi.color !== color) backupUi.val.style.color = backupUi.color = color;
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
          val: 'bridge stopped',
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
      } else if (this.state.pipelineStatus === 'undelivered') {
        this._setCalloutStyle(gwUi, {
          title: 'Broker & Bridge',
          val: 'not delivered',
          dotColor: '#ff8a3d',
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
          val: this.state.pipelineStatus === 'undelivered' ? 'unreachable' : 'nginx down',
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
          val: 'bridge stopped',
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
    const client = this.client;
    if (extUi && client.level > 0) {
      const firing = performance.now() < this._externalPulseUntil;
      this._setCalloutStyle(extUi, {
        title: 'External Client',
        val: this._clientBlocked ? 'blocked' : this._checkRunning ? 'check running' : 'check done',
        dotColor: firing ? '#ff453a' : '#6e2424',
        muted: !firing,
      });
    }

    // Project 3D anchors to screen coordinates & resolve overlaps cleanly.
    // The construct view moves callouts off the lanes so packets stay in the clear.
    const off = { gateway: [98, 30], platform: [-98, 30], external: [-72, 24] };
    const construct = this.minimal ? this.minimal.amount : 0;
    const closeView = Boolean(SENSORS[this._activePreset]);
    const entries = [
      // In a close view only that zone's sensor has a label
      ...LANES.map((id) => ({ id, world: this.sensorNodes[id].anchorWorld, show: !closeView || this._activePreset === id, side: SENSORS[id].side })),
      // Zone A's close view shows it too; elsewhere it goes where there is room left
      { id: BACKUP, world: this.anchors.dht11, show: showBackup && (!closeView || this._activePreset === 'sensor01'), side: 1, below: !closeView },
      { id: 'gateway', world: this.gatewayLabelWorld, show: true },
      { id: 'platform', world: this.platformLabelWorld, show: this._lastW >= 520 },
      { id: 'external', world: this.externalLabelWorld, show: this._lastW >= 520 && client.level > 0 },
    ];

    const W = this._lastW;
    const H = this._lastH;
    const free = this.frame;
    const placed = []; // the labels that have a place in this view
    const drawn = []; // those and the ones that fade out
    // Minimal has no sign
    for (const rect of [this.minimal?.on ? null : this._frontRect(SIGN_CORNERS), closeView ? null : this._frontRect(HOLE_CORNERS)]) {
      if (rect) placed.push(rect);
    }

    for (const item of entries) {
      const ui = this.calloutEls[item.id];
      if (!ui) continue;
      if (!item.world || (!item.show && !ui.fade) || !this._toScreen(item.world)) {
        this._hideLabel(ui);
        continue;
      }

      const px = this._projVec.x;
      const py = this._projVec.y;
      ui.root.style.display = 'flex';
      const w = ui.root.offsetWidth || 152;
      const h = ui.root.offsetHeight || 40;
      const far = off[item.id] ? construct * THREE.MathUtils.smoothstep(this.camera.position.distanceTo(item.world), 3, 7) : 0;
      const narrow = Math.min(1, free.w / 900);
      let rawX = px + (item.side ? item.side * (w / 2 + (closeView ? 170 : 90) * narrow) : far ? off[item.id][0] * far : 0);
      // In the overview the backup label hangs under the floor, below the two zone labels
      let rawY = py + (item.side ? (closeView ? h / 2 : item.below ? 150 * narrow + h : 120 * narrow) : far ? off[item.id][1] * far : 0);
      const minX = free.x + w * 0.5 + 8;
      const maxX = Math.max(minX, free.x + free.w - w * 0.5 - 8);
      const minY = free.y + h + 10;
      const maxY = Math.max(minY, free.y + free.h - 14);
      // On a narrow screen the edge pushes the backup label onto its sensor: it goes under it instead
      if (closeView && item.id === BACKUP && maxX - w / 2 < px + 24) {
        rawX = px;
        rawY = py + h + 56;
      }

      const label = {
        ui,
        px,
        py,
        sensor: item.side ? { x: px, y: py } : null,
        level: item.id === 'external' ? client.fade.value : 1,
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
        weight: 1,
        optional: item.id === BACKUP && !closeView,
      };
      drawn.push(label);
      // A close view hides what has no place in it, so nothing piles up at the edges or races along them in a flight
      const outside = (closeView || this._flight) && !item.side && (px < free.x || px > free.x + free.w || py < free.y || py > free.y + free.h);
      if (item.show && !outside && !label.optional) placed.push(label);
    }

    this._separate(placed);
    // An optional label moves no other one: it shows only if its place is free. Once shown, it needs less room
    for (const p of drawn) {
      const room = p.ui.fade ? 2 : 10;
      if (p.optional && showBackup && !placed.some((q) => Math.abs(p.x - q.x) < (p.w + q.w) / 2 + room
        && Math.abs(p.y - p.h / 2 - q.y + q.h / 2) < (p.h + q.h) / 2 + room)) placed.push(p);
    }

    // In a low strip (phones) the labels that do not fit are left out rather than stacked
    const low = free.h < 200;
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      if (p.fixed) continue;
      const fits = !this._noRoom && (!low || (p.h + 24 <= free.h && p.w + 16 <= free.w
        && !placed.slice(0, i).some((q) => Math.abs(p.x - q.x) < (p.w + q.w) / 2 && Math.abs(p.y - p.h / 2 - q.y + q.h / 2) < (p.h + q.h) / 2)));
      if (!fits) placed.splice(i--, 1);
    }

    // The place worked out above is where a label glides to, measured from its object, so it never trails behind that
    for (const p of [...drawn]) {
      const shown = placed.includes(p) && !p.ui.stuck;
      if (!this._fadeLabel(p.ui, shown, dt, p.level)) drawn.splice(drawn.indexOf(p), 1);
      else this._glide(p, shown, dt);
      p.weight = p.ui.fade + 0.01;
    }
    this._separate(drawn);

    for (const p of drawn) {
      this._keepPlace(p, dt);
      p.ui.root.style.left = `${p.x.toFixed(1)}px`;
      p.ui.root.style.top = `${p.y.toFixed(1)}px`;
      if (p.sensor) this._drawLeader(p);
      else if (p.ui.stem) {
        const disp = Math.hypot(p.x - p.rawX, p.y - p.rawY);
        p.ui.stem.style.opacity = disp > 42 ? '0.16' : '0.85';
      }
    }

    const taken = [...placed.filter((p) => p.fixed), ...drawn];
    this._placeEventLabels(taken, dt);
    this._placeChips(taken);
  }

  /** Iterative 2D bounding-box relaxation: zero overlap or viewport clipping. */
  _separate(placed) {
    const gap = 8;
    for (let iter = 0; iter < 8; iter++) {
      for (let i = 0; i < placed.length; i++) {
        for (let j = i + 1; j < placed.length; j++) {
          const a = placed[i];
          const b = placed[j];
          if (b.fixed) continue;
          // The sign stays where it is: the label takes the whole shift. Of two labels, the paler one moves more
          const pushB = a.fixed ? 1.04 : (1.04 * a.weight) / (a.weight + b.weight);
          const pushA = 1.04 - pushB;
          const dx = b.x - a.x;
          const aCy = a.y - a.h * 0.5;
          const bCy = b.y - b.h * 0.5;
          const dy = bCy - aCy;
          const overlapX = (a.w + b.w) * 0.5 + gap - Math.abs(dx);
          const overlapY = (a.h + b.h) * 0.5 + gap - Math.abs(dy);
          if (overlapX > 0 && overlapY > 0) {
            if (overlapY <= overlapX * 0.85) {
              const dir = dy >= 0 ? 1 : -1;
              if (!a.fixed) a.y = THREE.MathUtils.clamp(a.y - dir * overlapY * pushA, a.minY, a.maxY);
              b.y = THREE.MathUtils.clamp(b.y + dir * overlapY * pushB, b.minY, b.maxY);
            } else {
              const dir = dx >= 0 ? 1 : -1;
              if (!a.fixed) a.x = THREE.MathUtils.clamp(a.x - dir * overlapX * pushA, a.minX, a.maxX);
              b.x = THREE.MathUtils.clamp(b.x + dir * overlapX * pushB, b.minX, b.maxX);
            }
          }
        }
      }
    }
  }

  _hideLabel(ui) {
    ui.fade = 0;
    ui.off = null;
    ui.stuck = false;
    if (ui.root.style.display !== 'none') ui.root.style.display = 'none';
  }

  /** Fades a label in or out; false once it is gone. */
  _fadeLabel(ui, shown, dt, level = 1) {
    ui.fade = THREE.MathUtils.clamp(ui.fade + dt / (shown ? LABEL_IN : -LABEL_OUT), 0, 1);
    if (!shown && !ui.fade) {
      this._hideLabel(ui);
      return false;
    }
    const opacity = (ui.fade * level).toFixed(2);
    if (ui.root.style.opacity !== opacity) ui.root.style.opacity = opacity;
    return true;
  }

  /** Moves a label towards its place p.x, p.y (a critically damped spring); one that fades out keeps its distance. */
  _glide(p, shown, dt) {
    const { ui } = p;
    const goal = [p.x - p.px, p.y - p.py];
    if (!ui.off || (shown && this.minimal?.reduced?.matches)) ui.off = { at: goal, speed: [0, 0], held: 0 };
    else if (shown) {
      const { at, speed } = ui.off;
      ui.off.goal = goal;
      const left = Math.exp(-LABEL_PACE * dt);
      for (let i = 0; i < 2; i++) {
        const d = at[i] - goal[i];
        const step = (speed[i] + LABEL_PACE * d) * dt;
        at[i] = goal[i] + (d + step) * left;
        speed[i] = (speed[i] - LABEL_PACE * step) * left;
      }
    }
    p.x = THREE.MathUtils.clamp(p.px + ui.off.at[0], p.minX, p.maxX);
    p.y = THREE.MathUtils.clamp(p.py + ui.off.at[1], p.minY, p.maxY);
  }

  /** Where another label or the edge stopped a label, it goes on from there; held up for long, it fades over to its place. */
  _keepPlace({ ui, px, py, x, y }, dt) {
    const { at, speed, goal = at } = ui.off;
    const now = [x - px, y - py];
    const held = Math.hypot(now[0] - at[0], now[1] - at[1]) > 0.05 && Math.hypot(now[0] - goal[0], now[1] - goal[1]) > 40;
    ui.off.held = held ? ui.off.held + dt : 0;
    if (ui.off.held > 0.3) ui.stuck = true;
    for (let i = 0; i < 2; i++) {
      if (Math.abs(now[i] - at[i]) > 0.5) speed[i] = 0;
      at[i] = now[i];
    }
  }

  /** A front detail's rectangle on screen as a label that cannot move, or null while the camera sees the front at a slant. */
  _frontRect(corners) {
    const { position } = this.camera;
    if (position.z - corners[0].z < 0.35 * Math.hypot(position.x, position.z)) return null;
    const xs = [];
    const ys = [];
    for (const corner of corners) {
      if (!this._toScreen(corner)) return null;
      xs.push(this._projVec.x);
      ys.push(this._projVec.y);
    }
    const w = Math.max(...xs) - Math.min(...xs);
    const h = Math.max(...ys) - Math.min(...ys);
    return { fixed: true, x: Math.min(...xs) + w / 2, y: Math.max(...ys), w, h };
  }

  /** The line from a sensor's label (the nearest point of its box) to the sensor. */
  _drawLeader({ ui, x, y, w, h, sensor }) {
    const left = x - w / 2;
    const top = y - h;
    const fromX = THREE.MathUtils.clamp(sensor.x, left, x + w / 2);
    const fromY = THREE.MathUtils.clamp(sensor.y, top, y);
    const dx = sensor.x - fromX;
    const dy = sensor.y - fromY;
    const { style } = ui.leader;
    style.left = `${(fromX - left - 1).toFixed(1)}px`;
    style.top = `${(fromY - top - 1).toFixed(1)}px`;
    style.height = `${Math.hypot(dx, dy).toFixed(1)}px`;
    style.transform = `rotate(${Math.atan2(-dx, dy).toFixed(3)}rad)`;
  }

  _toScreen(world) {
    const v = this._projVec.copy(world).project(this.camera);
    if (!(v.z > -1 && v.z < 1)) return false;
    v.x = (v.x * 0.5 + 0.5) * this._lastW;
    v.y = (-v.y * 0.5 + 0.5) * this._lastH;
    return true;
  }

  /** Event labels take the first spot around their stage that leaves the device callouts clear. */
  _placeEventLabels(placed, dt) {
    const now = performance.now();
    const free = this.frame;
    for (const id in this.eventLabels) {
      const ui = this.eventLabels[id];
      const world = id === 'broker' ? this.gatewayAnchor : id === 'bridge' || id === 'undelivered' ? this.fx.bridgePoint : this.platformAnchor;
      const over = now >= ui.until || this._noRoom;
      if (now >= ui.until) ui.count = 0;
      if ((over && !ui.fade) || !this._toScreen(world)) {
        this._hideLabel(ui);
        continue;
      }
      const shown = ui.root.style.display !== 'none';
      if (!shown) ui.root.style.display = 'flex';
      // Text changes at most five times a second, however fast the events come
      if (ui.dirty && !over && (!shown || now - ui.wrote > 200)) {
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
      const fits = !over && (free.h >= 200 || least < 1e5);
      if (!this._fadeLabel(ui, fits && !ui.stuck, dt)) continue;
      const minX = free.x + w / 2 + 8;
      const minY = free.y + h + 8;
      const p = {
        ui, px: x, py: y, w, h, x: bx, y: by,
        minX, maxX: Math.max(minX, free.x + free.w - w / 2 - 8), minY, maxY: Math.max(minY, free.y + free.h - 8),
      };
      this._glide(p, fits && !ui.stuck, dt);
      this._separate([...placed.map((q) => ({ ...q, fixed: true })), p]);
      this._keepPlace(p, dt);
      placed.push(p);
      ui.root.style.left = `${p.x.toFixed(1)}px`;
      ui.root.style.top = `${p.y.toFixed(1)}px`;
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

  setCheck(running) {
    this._checkRunning = Boolean(running);
  }

  /** A denial starts at the client: bring it in. Returns the seconds until its packet may leave. */
  _callClient(reduced) {
    this._clientUntil = performance.now() + CLIENT_HOLD_MS;
    this._clientRing = true;
    this._clientBlocked = true;
    return reduced ? 0 : Math.max(0, CLIENT_SEEN - this.client.level) * 0.4;
  }

  /** Fades the client in while a check or a denial needs it, and out a while after. */
  _animateClient(dt) {
    const c = this.client;
    const now = performance.now();
    if (this._checkRunning || this.fx.denying || now < this._clientChipUntil) this._clientUntil = now + CLIENT_HOLD_MS;
    const want = this._checkRunning || now < this._clientUntil;
    const short = this.minimal?.reduced?.matches;
    const step = dt / (short ? 0.2 : want ? 0.4 : 0.8);
    this._setClient(THREE.MathUtils.clamp(c.level + (want ? step : -step), 0, 1));
    if (this._clientRing && c.level >= CLIENT_SEEN) {
      this._clientRing = false;
      this.fx.ring(this.externalAnchor, this.fx.colors.danger);
    }
  }

  _setClient(level) {
    const c = this.client;
    if (level === c.level) return;
    const there = level >= 0.5;
    if (there !== c.level >= 0.5) {
      for (const o of c.shadows) o.castShadow = there;
      this._shadowAge = Infinity;
    }
    c.level = level;
    c.fade.value = THREE.MathUtils.smoothstep(level, 0, 1);
    for (const m of c.materials) m.blendAlpha = c.fade.value;
    c.group.visible = level > 0;
    if (level === 0) this._clientBlocked = false;
  }

  /** Nothing is drawn in a hidden tab: what was under way there is over. */
  _dropClient() {
    this._clientUntil = this._clientChipUntil = 0;
    this._clientRing = false;
    if (this._checkRunning) return;
    this._setClient(0);
    this.externalVisuals.extLight.intensity = 0;
  }

  _noteDenied(target, reason, count) {
    this._clientChipUntil = performance.now() + DENY_LABEL_MS;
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
    // Age is measured against the freshest event seen, so a wrong browser clock drops nothing
    const lag = Date.now() / 1000 - Number(ev.ts);
    if (Number.isFinite(lag)) {
      this._clockSkew = Math.min(this._clockSkew, lag);
      if (lag - this._clockSkew > 2) {
        // A short run of old events is a replay; if it lasts, the clock was corrected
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

    // The offline update carries no mode: the labels keep the last one
    const mode = state.mode ? (state.mode === 'esp32' ? 'esp32' : 'virtual') : this.state.mode;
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

    // The DHT11 reading next to the DHT22's, or null
    const check = state.sensor01?.check ?? s1?.check;
    const checkTemp = parseFiniteNum(check?.temperature);
    const checkHum = parseFiniteNum(check?.hum);

    const br = state.bridge || {};
    const bridgeRunning = typeof state.bridgeRunning === 'boolean'
      ? state.bridgeRunning
      : Boolean(procs.bridge?.running ?? br.running);

    const fwd = parseFiniteNum(state.bridgeForwarded ?? br.forwarded);
    const rej = parseFiniteNum(state.bridgeRejected ?? br.rejected);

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
      check: sensor01Running && checkTemp != null && checkHum != null ? { temperature: checkTemp, hum: checkHum } : null,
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
    const isEsp = this.state.mode === 'esp32' && this.state.pipelineStatus !== 'panel_offline';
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
        node.targetColor.setHex(COLORS.danger);
        node.beaconMode = 'alert';
        node.beaconColor.setHex(COLORS.danger);
        if (conduit) {
          conduit.targetColor.setHex(COLORS.danger);
          conduit.targetOpacity = 0.62;
          conduit.pulseMode = 'danger';
        }
      } else if (isAlert) {
        // High-temperature alert while live
        node.targetColor.setHex(COLORS.danger);
        node.beaconMode = 'alert';
        node.beaconColor.setHex(COLORS.danger);
        if (conduit) {
          conduit.targetColor.setHex(COLORS.danger);
          conduit.targetOpacity = 0.58;
          conduit.pulseMode = 'live';
        }
      } else if (info.running) {
        // Running + healthy -> vibrant emerald beacon pulse + active stream
        node.targetColor.setHex(COLORS.emeraldBright);
        node.beaconMode = 'live';
        node.beaconColor.setHex(COLORS.emerald);
        if (conduit) {
          conduit.targetColor.setHex(id === 'sensor01' ? COLORS.cyan : COLORS.emerald);
          conduit.targetOpacity = 0.56;
          conduit.pulseMode = 'live';
        }
      } else if (isEspNode) {
        // ESP32 hardware mode waiting for physical board
        node.targetColor.setHex(COLORS.amber);
        node.beaconMode = 'waiting';
        node.beaconColor.setHex(COLORS.amber);
        if (conduit) {
          conduit.targetColor.setHex(COLORS.slateDim);
          conduit.targetOpacity = 0.14;
          conduit.pulseMode = 'idle';
        }
      } else {
        // Stopped / offline -> muted red-slate, NO green pulse, dim conduit
        node.targetColor.setHex(COLORS.offlineLed);
        node.beaconMode = 'offline';
        node.beaconColor.setHex(COLORS.offlineLed);
        if (conduit) {
          conduit.targetColor.setHex(COLORS.slateDim);
          conduit.targetOpacity = 0.11;
          conduit.pulseMode = 'idle';
        }
      }
    }

    // The DHT11 is lit while the board sends; amber when its own reading is missing
    this.backup.targetColor.setHex(isEsp && s1Run ? (this.state.sensor01.check ? COLORS.emeraldBright : COLORS.amber) : STATUS_DIM);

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
      } else if ((!vmOnline || !nginxUp) && this.state.pipelineStatus !== 'undelivered') {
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

    // The lamps of the model glow fully while readings arrive, softly while all sensors are off
    this._lampLevel = anySensor && brokerUp ? 1 : 0.55;
  }

  setCamera(preset = 'overview') {
    if (!this.ready) {
      this._pendingPreset = preset;
      return;
    }
    const alias = this.presets[preset] ? preset : 'overview';
    const spec = this.presets[alias];
    this._activePreset = alias;

    const pos = new THREE.Vector3(...spec.pos);
    const target = new THREE.Vector3(...spec.target);
    const from = flightPoint(this.camera.position, this.controls.target);
    const to = flightPoint(pos, target);
    to[0] = from[0] + shortTurn(to[0] - from[0]);
    const time = FLIGHT + (FLIGHT_TURN * Math.abs(to[0] - from[0])) / Math.PI;
    this._flight = { pos, target, from, to, speed: this._camSpeed, time, wide: 0, t: 0 };
    while (!this._flightClear() && this._flight.wide < 8) this._flight.wide += 0.5;
    if (this.controls) {
      this.controls.autoRotate = false;
    }
    this._scheduleIdleOrbit();
    this._reframe(false, time);
  }

  /** The place on the flight at t (0 to 1): on from the motion the camera is in, with a soft end. */
  _flightAt(t) {
    const { from, to, speed, time, wide } = this._flight;
    const ease = THREE.MathUtils.smootherstep(t, 0, 1);
    const carry = time * t * (1 - t) ** 3 * (1 + 3 * t); // the speed at the start runs out
    const at = from.map((a, i) => a + (to[i] - a) * ease + speed[i] * carry);
    at[2] += wide * 16 * (t * (1 - t)) ** 2;
    return at;
  }

  /** False if the flight enters one of the objects; one it starts in does not count. */
  _flightClear() {
    const p = new THREE.Vector3();
    const left = KEEP_OUT.map(() => false);
    for (let i = 0; i <= 80; i++) {
      const [angle, y, r] = this._flightAt(i / 80);
      p.set(Math.sin(angle) * r, y, Math.cos(angle) * r);
      for (let k = 0; k < KEEP_OUT.length; k++) {
        if (!KEEP_OUT[k].containsPoint(p)) left[k] = true;
        else if (left[k]) return false;
      }
    }
    return true;
  }

  /** One step of the flight; it ends exactly at the preset. */
  _fly(dt) {
    const f = this._flight;
    if (!f) return;
    f.t = Math.min(1, f.t + dt / f.time);
    if (f.t === 1) {
      this.camera.position.copy(f.pos);
      this.controls.target.copy(f.target);
      this._flight = null;
      this._scheduleIdleOrbit();
      return;
    }
    const [angle, y, r, ...target] = this._flightAt(f.t);
    this.camera.position.set(Math.sin(angle) * r, y, Math.cos(angle) * r);
    this.controls.target.set(...target);
  }

  _trackCamera(dt) {
    const at = flightPoint(this.camera.position, this.controls.target);
    if (this._camAt && dt > 0) {
      this._camSpeed = at.map((a, i) => (i ? a - this._camAt[i] : shortTurn(a - this._camAt[0])) / dt);
    }
    this._camAt = at;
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
    const lens = this.presets?.[this._activePreset]?.zoom || 1; // the close views of the sensors
    return { x, y, w, h, zoom: THREE.MathUtils.clamp(zoom, 0.3, 1.6) * lens };
  }

  _reframe(instant = false, time = FRAME_TWEEN) {
    if (!this.camera || !this._lastW) return;
    const goal = this._frameGoal();
    // Asked again for what is already on the way: let that ease finish
    if (!instant && this._frameTween && Object.keys(goal).every((key) => goal[key] === this._frameTween.goal[key])) return;
    if (instant || !this.frame || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this._frameTween = null;
      this._applyFrame(goal);
    } else {
      this._frameTween = { from: { ...this.frame }, goal, time, t: 0 };
    }
  }

  _stepFrame(dt) {
    const tween = this._frameTween;
    if (!tween) return;
    tween.t = Math.min(1, tween.t + dt / tween.time);
    const k = THREE.MathUtils.smootherstep(tween.t, 0, 1);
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
    this._lastH = arcCap.uViewH.value = h;
    this.camera.aspect = w / h;
    // A lowered ratio stays until the size changes
    const sizeKey = `${w}x${h}@${window.devicePixelRatio}`;
    const resized = sizeKey !== this._sizeKey;
    if (resized) {
      this._sizeKey = sizeKey;
      this._ratio = this._ratioFor(w, h);
      this._frames.length = 0;
      this._reframe(true);
      // Setting the size clears the canvas, so it is only done when the size changes
      this.renderer.setPixelRatio(this._ratio);
      this.renderer.setSize(w, h, false);
      this._shadowAge = Infinity;
    }
    // Cleared, or back from another tab: draw before the next paint
    if (resized || this.rafId == null) {
      this._onScreen = true;
      this._render();
      this._updateCallouts();
    }
    this._checkResumeLoop();
  }

  /** Copies the present World picture into a 2D canvas; false while there is none to show. */
  snapshot(ctx, width, height) {
    if (!this.ready || this.minimal.on) return false;
    // The WebGL buffer is only readable in the task that draws it
    this.renderer.render(this.scene, this.camera);
    ctx.drawImage(this.renderer.domElement, 0, 0, width, height);
    return true;
  }

  _render() {
    const gl = this.renderer.getContext();
    const timer = this._gpuTimer;
    if (this._gpuQuery && gl.getQueryParameter(this._gpuQuery, gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) {
        this._gpuMs = gl.getQueryParameter(this._gpuQuery, gl.QUERY_RESULT) / 1e6;
        this._gpuTimes.push(this._gpuMs);
      }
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
  }

  /** The display's frame interval, from the quickest frames while the page loads. */
  _measureDisplay() {
    const times = [];
    let last = null;
    const tick = (t) => {
      if (last != null) times.push(t - last);
      last = t;
      if (times.length < 40) return requestAnimationFrame(tick);
      this._interval = times.sort((a, b) => a - b)[4];
    };
    requestAnimationFrame(tick);
  }

  /** First step: what this GPU had at this window size last time, else a guess from its name. */
  _initQuality() {
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    this._software = SOFTWARE_GPU.test(name);
    this._smallGpu = SMALL_GPU.test(name);
    this._gpuKey = [name, Math.round(this.container.clientWidth / 200), Math.round(this.container.clientHeight / 200)].join('|');
    this._calmNeeded = this._gpuTimer ? 15 : 60; // calm seconds before a step up; 15 bring the last step back in 90
    this._calm = this._slow = 0;
    this._lastUp = -Infinity;
    this._best = 0; // the best step still worth trying
    // ?gpu=high|medium|low fixes the level, for tests
    const forced = STEPS.findIndex(([level]) => level === new URLSearchParams(location.search).get('gpu'));
    this._forced = forced >= 0;
    if (this._forced) return this._setStep(forced);
    let stored;
    try { stored = JSON.parse(localStorage.getItem(GPU_KEY))?.[this._gpuKey]; } catch {}
    const guess = this._software ? STEPS.length - 1 : this._smallGpu ? 2 : 0;
    this._setStep(!this._software && Number.isInteger(stored) && STEPS[stored] ? stored : guess);
  }

  _ratioFor(w, h) {
    return Math.min(window.devicePixelRatio || 1, STEPS[this._step][1], Math.sqrt(MAX_PIXELS / (w * h)));
  }

  _setStep(step) {
    this._step = step;
    this._wantedStep = null;
    this._frames.length = this._gpuTimes.length = 0;
    const level = STEPS[step][0];
    const [size, , k] = LEVELS[level];
    document.body.dataset.gpu = level;
    if (!this._forced && !this._software) try {
      const all = JSON.parse(localStorage.getItem(GPU_KEY)) || {};
      all[this._gpuKey] = step;
      localStorage.setItem(GPU_KEY, JSON.stringify(all));
    } catch {}
    const { shadow } = this.sun;
    if (shadow.mapSize.x !== size) {
      shadow.mapSize.set(size, size);
      shadow.map?.dispose();
      shadow.map = null;
    }
    this._shadowAge = Infinity;
    this.scene.traverse((o) => {
      const keep = o.userData.keep;
      if (keep) o.count = Math.round(o.instanceMatrix.count * keep[k]);
      const lines = o.geometry?.userData.keep;
      if (lines) o.geometry.setDrawRange(0, 2 * Math.round((o.geometry.attributes.position.count / 2) * lines[k]));
    });
    const ratio = this._ratioFor(this._lastW, this._lastH);
    if (ratio !== this._ratio) {
      this._ratio = ratio;
      this.renderer.setPixelRatio(ratio); // the frame drawn right after covers the cleared canvas
    }
  }

  /**
   * One-second windows of the World view, trimmed so that a single stall counts for nothing.
   * Two slow windows in a row step down; a step up needs a long calm time, and a step that did
   * not hold is not tried again, so the level never goes back and forth.
   */
  _govern(ms, now) {
    if (this._wantedStep != null && (this.controls.autoRotate || this._flight || now - this._wantedAt > 5000)) {
      this._setStep(this._wantedStep);
    }
    // Not the load on a GPU: Minimal, the change to it, warm-up, a capped loop, the first frames after a pause
    if (this._forced || this.minimal.on || this.minimal.trans || this._warming || this._gap || this._wantedStep != null
      || now < this._quietUntil || !(ms > 0 && ms < 1000)) {
      this._frames.length = this._gpuTimes.length = 0;
      return;
    }
    this._frames.push(ms);
    const span = this._frames.reduce((sum, t) => sum + t, 0);
    if (span < 1000 || this._frames.length < 5) return;
    const sorted = (list) => list.sort((a, b) => a - b);
    const frames = sorted(this._frames);
    // The mean without the slowest tenth: a stall counts for nothing, every second frame missed counts
    const kept = frames.slice(0, Math.ceil(frames.length * 0.9));
    const frame = kept.reduce((sum, t) => sum + t, 0) / kept.length;
    const quick = frames[(frames.length / 10) | 0];
    const gpu = this._gpuTimes.length ? sorted(this._gpuTimes)[this._gpuTimes.length >> 1] : null;
    this._frames = [];
    this._gpuTimes = [];
    // A quicker display, or a slower one: even frames while the GPU idles most of the time
    if (quick < this._interval * 0.9 || (gpu != null && quick > this._interval * 1.5 && frame < quick * 1.1 && gpu < quick * 0.4)) {
      this._interval = Math.max(quick, 3);
      return;
    }
    const budget = this._smallGpu ? Math.max(this._interval, 1000 / 60) : this._interval;
    const slow = frame > budget * 1.2 && (gpu == null || gpu > budget * 0.6);
    // Only a slow window starts the calm time again: at light load the card lowers its clock and the
    // GPU time rises, so a window in between just does not count
    const calm = frame < budget * 1.1 && (gpu == null || gpu < budget * 0.8);
    this._slow = slow ? this._slow + 1 : 0;
    if (slow) this._calm = 0;
    else if (calm) this._calm += span / 1000;
    const lowest = STEPS.length - 2;
    let step = this._step;
    if (this._slow >= 2 && step < lowest) {
      step = Math.min(lowest, step + (frame > budget * 2 ? 2 : 1));
      if (now - this._lastUp < 60000) this._best = step;
    } else if (this._calm >= this._calmNeeded && step > this._best) {
      step--;
      this._lastUp = now;
    } else {
      return;
    }
    this._slow = this._calm = 0;
    this._wantedStep = step;
    this._wantedAt = now;
  }

  _startLoop() {
    if (this.rafId != null || this.disposed) return;
    this.fx?.clear(); // nothing left over from before the pause
    this._clockLast = performance.now();
    this._quietUntil = this._clockLast + 3000; // loading and the first frames after a pause are no measure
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
    const still = Boolean(this.minimal?.reduced?.matches); // one steady ring in place of the pulse

    if (mode === 'live') {
      const cycle = still ? 0.5 : ((this._elapsed * 0.85 + phaseOffset) % 1 + 1) % 1;
      const sc = 0.88 + cycle * 1.15;
      ring.scale.set(sc, sc, 1);
      mat.opacity = Math.sin(cycle * Math.PI) * 0.78;
    } else if (mode === 'alert' || mode === 'danger') {
      const cycle = still ? 0.5 : ((this._elapsed * 1.45 + phaseOffset) % 1 + 1) % 1;
      const sc = 0.92 + cycle * 1.25;
      ring.scale.set(sc, sc, 1);
      mat.opacity = Math.sin(cycle * Math.PI) * 0.88;
    } else if (mode === 'waiting' || mode === 'amber') {
      const breath = still ? 0.5 : 0.5 + 0.5 * Math.sin(this._elapsed * 1.6 + phaseOffset);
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
    // Under the page's content sheet or in a window without the focus 30 frames a second are enough; software rendering draws 10
    const gap = this._software ? 100 : window.scrollY > this._lastH * 0.9 || !document.hasFocus() ? 33 : 0;
    if (ts - this._clockLast < gap - 2) return;
    if (this._gap && !gap) this._quietUntil = Math.max(this._quietUntil, ts + 1000); // the GPU's clock rises first
    this._gap = gap;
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
    for (const { light, full } of this.lamps) light.intensity += (full * this._lampLevel - light.intensity) * smooth;

    this.minimal?.update(dt);
    const construct = this.minimal ? this.minimal.amount : 0;
    const world = !this.minimal?.settledOn; // false once only the drawing is left
    arcCap.uArcPx.value = construct > 0.5 ? ARC_PIXELS.minimal : ARC_PIXELS.world;
    for (const m of this._heavyLanes) m.visible = construct > 0.5;
    // Each view has its own sensor arcs: one set fades out as the other fades in
    for (const id of LANES) {
      const c = this.conduits[id];
      if (!c?.minimal) continue;
      c.mesh.visible = construct < 1;
      c.minimal.visible = construct > 0;
      c.mat.userData.fade.value = 1 - construct;
      c.minimal.material.userData.fade.value = construct;
      c.minimal.material.color.copy(c.mat.color); // one state colour and opacity for both arcs
      c.minimal.material.opacity = c.mat.opacity;
    }
    if (world) for (const part of this.parts) part.update?.(dt, this._elapsed);

    // Sensor status lights and pulse rings
    for (const id of LANES) {
      const node = this.sensorNodes[id];
      node.statusMat.color.lerp(node.targetColor, smooth);
      this._animateBeaconRing(node.beaconRing, node.beaconRingMat, node.beaconMode, node.beaconColor, node.phaseOffset, dt);
      // A clean ring of one width: it pulses in brightness only
      node.beaconRing.scale.setScalar(1);
      if (node.beaconMode !== 'offline') node.beaconRingMat.opacity = 0.25 + 0.75 * node.beaconRingMat.opacity;
      // Close to the sensor the ring is large on screen: keep it faint
      if (SENSORS[this._activePreset]) node.beaconRingMat.opacity *= 0.3;
      // The virtual sensor breathes while its simulator sends and stays faint while it is off
      if (node.holo) {
        const still = this.minimal?.reduced?.matches;
        const level = !node.running ? 0.6 : still ? 1 : 0.82 + 0.18 * Math.sin(this._elapsed * 2);
        node.holo.frameMat.opacity = level;
        node.holo.fillMat.opacity = level * 0.28;
        node.holo.fillMat.color.copy(node.statusMat.color);
      }
    }
    this.backup.statusMat.color.lerp(this.backup.targetColor, smooth);
    this.backup.linkMat.color.copy(this.backup.statusMat.color);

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
      this.client.glow += (targetLight - this.client.glow) * smooth;
      ext.extLight.intensity = this.client.glow * this.client.fade.value;
      this._animateBeaconRing(
        ext.beaconRing,
        ext.beaconRingMat,
        firing ? 'danger' : 'standby',
        ext.activeColor,
        0.35,
        dt
      );
      ext.beaconRingMat.opacity *= this.client.fade.value;
    }

    // Smooth optical conduit transitions
    for (const key of ['sensor01', 'sensor02b', 'uplink']) {
      const c = this.conduits[key];
      if (!c) continue;
      c.mat.color.lerp(c.targetColor, smooth);
      let mod = 0;
      if (this.minimal?.reduced?.matches) {
        // Reduced motion: the link keeps one brightness
      } else if (c.pulseMode === 'live') {
        mod = 0.08 * Math.sin(this._elapsed * 3.0 + (key === 'uplink' ? 1.5 : 0));
      } else if (c.pulseMode === 'danger') {
        mod = 0.16 * Math.sin(this._elapsed * 5.8);
      }
      const targetOp = THREE.MathUtils.clamp(c.targetOpacity + mod, 0.06, 0.92);
      c.mat.opacity += (targetOp - c.mat.opacity) * smooth;
    }

    this._animateClient(dt);
    this.fx.update(dt, construct, this.camera);
    this._animateAlert();

    this._fly(dt);
    if (this.minimal?.reduced?.matches) this.controls.autoRotate = false; // no orbit
    if (this.controls.autoRotate) this.controls.autoRotateSpeed += (ORBIT_SPEED - this.controls.autoRotateSpeed) * (1 - Math.exp(-2.5 * dt));
    this.controls.update(dt); // same speed at any refresh rate
    this._trackCamera(dt);
    // Shadows change slowly, and the Minimal view has none
    this._shadowAge += dt;
    if (world && this._shadowAge >= LEVELS[STEPS[this._step][0]][1]) {
      this.renderer.shadowMap.needsUpdate = true;
      this._shadowAge = 0;
    }
    this._stepFrame(dt);
    this._govern(rawDt * 1000, ts);
    if (world) this._worldDrawn = true;
    if (this._warmObject) this._drawWarmObject();
    this._render();
    this._updateCallouts(dt);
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
  setCheck(running) {
    instance.setCheck(running);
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
  snapshot(ctx, width, height) {
    return instance.snapshot(ctx, width, height);
  },
};

export default window.Greenhouse3D;
