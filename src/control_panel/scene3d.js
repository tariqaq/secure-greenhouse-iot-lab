/**
 * Smart Greenhouse 3D Digital Twin — Realistic Golden-Dusk Botanical Garden World
 * Procedural PBR canvas textures (zero external texture URLs), realistic glasshouse,
 * botanical plants, DHT22/ESP32 sensor nodes, pole-mounted gateway, and 3D-projected callouts.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const COLORS = {
  bg: 0x0c0c0c,
  sage: 0x8fbf8a,
  emerald: 0x34d399,
  emeraldBright: 0x4ade80,
  cyan: 0x38bdf8,
  cyanBright: 0x22d3ee,
  sky: 0x60a5fa,
  amber: 0xf59e0b,
  orange: 0xff8a3d,
  danger: 0xff453a,
  offlineNode: 0x7c3d44,
  offlineLed: 0xb94a52,
  slateDim: 0x475569,
  steel: 0x26292c,
  steelHi: 0x3a3f44,
  warmLed: 0xffe4b5,
  standbyLed: 0x9aa4b2,
  bollard: 0xffbe6b,
};

const CAMERA_PRESETS = {
  overview: { pos: [6.8, 3.85, 7.5], target: [0.15, 1.4, 0.0] },
  sensor01: { pos: [0.38, 1.85, 1.38], target: [-1.38, 1.38, 0.05] },
  sensor02b: { pos: [-0.38, 1.85, 1.38], target: [1.38, 1.38, 0.05] },
  inside: { pos: [0.0, 1.62, 1.85], target: [0.0, 1.22, -1.25] },
  gateway: { pos: [5.4, 3.15, 2.2], target: [2.6, 2.25, -1.75] },
  platform: { pos: [3.9, 4.15, 2.1], target: [0.9, 2.85, -2.7] },
};

const OVERLAY_STYLE_ID = 'greenhouse3d-overlay-styles';

function ensureOverlayStyles() {
  if (typeof document === 'undefined' || document.getElementById(OVERLAY_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = OVERLAY_STYLE_ID;
  style.textContent = `
@keyframes gh3dDotPulse {
  0%, 100% { transform: scale(1); opacity: 1; }
  50% { transform: scale(1.38); opacity: 0.72; }
}
#three-labels .scene-hud-pill {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 6;
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 11px;
  border-radius: 999px;
  background: rgba(9, 13, 20, 0.90);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.34);
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.62);
  font: 600 11px/1.25 Inter, system-ui, -apple-system, sans-serif;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #f1f5f9;
  white-space: nowrap;
  max-width: calc(100% - 20px);
  overflow: hidden;
  text-overflow: ellipsis;
  transition: border-color 220ms ease, background 220ms ease, color 220ms ease;
}
#three-labels .scene-hud-pill[data-tone="live"] {
  border-color: rgba(52, 211, 153, 0.62);
  color: #ecfdf5;
}
#three-labels .scene-hud-pill[data-tone="amber"] {
  border-color: rgba(245, 158, 11, 0.68);
  background: rgba(24, 16, 7, 0.92);
  color: #fef3c7;
}
#three-labels .scene-hud-pill[data-tone="standby"] {
  border-color: rgba(148, 163, 184, 0.42);
  background: rgba(13, 17, 24, 0.90);
  color: #e2e8f0;
}
#three-labels .scene-hud-pill[data-tone="danger"] {
  border-color: rgba(255, 69, 58, 0.74);
  background: rgba(30, 10, 12, 0.93);
  color: #fee2e2;
}
#three-labels .scene-hud-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  background: #94a3b8;
}
#three-labels .scene-hud-dot[data-pulse="true"] {
  animation: gh3dDotPulse 1.8s ease-in-out infinite;
}
#three-labels .sensor-callout {
  position: absolute;
  transform: translate(-50%, -100%);
  pointer-events: auto;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 138px;
  max-width: 240px;
  padding: 6px 10px;
  border-radius: 10px;
  background: rgba(10, 14, 21, 0.91);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.36);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.68);
  color: #f8fafc;
  text-align: left;
  white-space: nowrap;
  z-index: 4;
  transition: border-color 180ms ease, background 180ms ease, box-shadow 180ms ease;
}
#three-labels .sensor-callout:hover {
  background: rgba(16, 22, 33, 0.96);
  z-index: 7;
}
#three-labels .sensor-callout[data-tone="live"] {
  border-color: rgba(52, 211, 153, 0.62);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(52, 211, 153, 0.14);
}
#three-labels .sensor-callout[data-tone="uplink"] {
  border-color: rgba(56, 189, 248, 0.62);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.68), 0 0 0 1px rgba(56, 189, 248, 0.14);
}
#three-labels .sensor-callout[data-tone="amber"] {
  border-color: rgba(245, 158, 11, 0.68);
  background: rgba(24, 16, 7, 0.92);
}
#three-labels .sensor-callout[data-tone="offline"] {
  border-color: rgba(185, 74, 82, 0.56);
  background: rgba(19, 13, 17, 0.90);
}
#three-labels .sensor-callout[data-tone="danger"] {
  border-color: rgba(255, 69, 58, 0.78);
  background: rgba(31, 10, 12, 0.93);
}
#three-labels .sensor-callout[data-tone="standby"] {
  border-color: rgba(148, 163, 184, 0.40);
  background: rgba(13, 17, 24, 0.90);
}
#three-labels .callout-head {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.25;
  color: #dce5f2;
}
#three-labels .callout-head-l {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
#three-labels .callout-title {
  color: #e2e8f0;
  overflow: hidden;
  text-overflow: ellipsis;
}
#three-labels .callout-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
  display: inline-block;
  background: #94a3b8;
}
#three-labels .callout-dot[data-pulse="true"] {
  animation: gh3dDotPulse 1.7s ease-in-out infinite;
}
#three-labels .callout-badge {
  font-family: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace;
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  padding: 1px 6px;
  border-radius: 999px;
  flex-shrink: 0;
  color: #e2e8f0;
  background: rgba(100, 116, 139, 0.30);
}
#three-labels .callout-badge[data-tone="live"] {
  color: #6ee7b7;
  background: rgba(16, 185, 129, 0.24);
}
#three-labels .callout-badge[data-tone="uplink"] {
  color: #7dd3fc;
  background: rgba(14, 165, 233, 0.24);
}
#three-labels .callout-badge[data-tone="amber"] {
  color: #fcd34d;
  background: rgba(245, 158, 11, 0.26);
}
#three-labels .callout-badge[data-tone="offline"] {
  color: #fca5a5;
  background: rgba(185, 74, 82, 0.30);
}
#three-labels .callout-badge[data-tone="danger"] {
  color: #ff9494;
  background: rgba(255, 69, 58, 0.30);
}
#three-labels .callout-badge[data-tone="standby"] {
  color: #cbd5e1;
  background: rgba(100, 116, 139, 0.30);
}
#three-labels .callout-val {
  font-family: ui-monospace, "SF Mono", "Cascadia Mono", Consolas, monospace;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
  color: #f8fafc;
  letter-spacing: -0.01em;
}
#three-labels .sensor-callout[data-tone="offline"] .callout-val {
  color: #f1c0c4;
}
#three-labels .sensor-callout[data-tone="amber"] .callout-val {
  color: #fde68a;
}
#three-labels .sensor-callout[data-tone="danger"] .callout-val {
  color: #fecaca;
}
#three-labels .sensor-callout[data-tone="standby"] .callout-val {
  color: #cbd5e1;
}
#three-labels .callout-stem {
  position: absolute;
  left: 50%;
  top: 100%;
  width: 1px;
  height: 12px;
  background: rgba(148, 163, 184, 0.42);
  transform: translateX(-50%);
  pointer-events: none;
  transition: opacity 150ms ease;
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
    this.packets = [];
    this.arrivalRings = [];
    this.sensorNodes = {};
    this.curves = {};
    this.conduits = {};
    this.gatewayAnchor = null;
    this.gatewayLabelWorld = null;
    this.gatewayVisuals = null;
    this.platformAnchor = null;
    this.platformLabelWorld = null;
    this.platformVisuals = null;
    this.hudEl = null;
    this.fireflies = null;
    this.fireflyBase = [];
    this.growLightLeft = null;
    this.growLightRight = null;
    this.growStripMat = null;
    this._growTargetIntensity = 1.65;
    this._growStripTargetColor = new THREE.Color(COLORS.standbyLed);
    this._packetGeos = null;

    this._camLerp = null;
    this._clockLast = 0;
    this._elapsed = 0;
    this._pulseTimers = { sensor01: 0.4, sensor02b: 1.4, uplink: 0.9 };
    this._pendingPreset = null;
    this._idleResumeTimer = null;
    this._projVec = new THREE.Vector3();
    this._tmpColor = new THREE.Color();
  }

  init(containerEl) {
    if (!containerEl) return;
    this.container = containerEl;

    if (!this._hasWebGL()) {
      this._renderFallback('3D Digital Twin unavailable — WebGL is disabled in this browser.');
      return;
    }

    try {
      this.textures = {
        sky: makeSkyTexture(),
        grass: makeGrassTexture(),
        brick: makeBrickTexture(),
        cedar: makeCedarTexture(),
        soil: makeSoilTexture(),
        stone: makeFlagstoneTexture(),
      };

      this._buildRenderer();
      this._buildScene();
      this._buildLighting();
      this._buildGardenEnvironment();
      this._buildGlasshouse();
      this._buildPlantersAndBotanicals();
      this._buildSensorNodes();
      this._buildPoleGateway();
      this._buildPlatformRelay();
      this._buildTrajectoryCurves();
      this._buildPacketGeos();
      this._buildFireflies();
      this._buildControls();
      ensureOverlayStyles();
      this._initCallouts();

      this.resizeObserver = new ResizeObserver(() => {
        this.resize();
        this._checkResumeLoop();
      });
      this.resizeObserver.observe(this.container);
      this._onVisibilityChange = () => this._checkResumeLoop();
      document.addEventListener('visibilitychange', this._onVisibilityChange);
      this.resize();

      this.ready = true;
      this._applyStateVisuals();

      if (this._pendingPreset) {
        this.setCamera(this._pendingPreset);
        this._pendingPreset = null;
      }

      this._startLoop();
      console.info('[Greenhouse3D] initialized');
    } catch (err) {
      console.error('[Greenhouse3D] init error:', err);
      this._renderFallback('3D Digital Twin failed to initialize WebGL context.');
    }
  }

  _hasWebGL() {
    try {
      const c = document.createElement('canvas');
      return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch {
      return false;
    }
  }

  _renderFallback(message) {
    if (!this.container) return;
    const box = document.createElement('div');
    box.style.cssText = 'width:100%;height:100%;min-height:240px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;text-align:center;color:#9a9a95;background:#0c0c0c;font-family:Inter,system-ui,sans-serif;';
    box.innerHTML = `<div style="font-size:14px;font-weight:600;color:#8fbf8a;">Smart Greenhouse 3D Twin</div><div style="font-size:12.5px;max-width:340px;line-height:1.5;color:#5e5e5a;">${message}</div>`;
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
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(COLORS.bg, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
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
      const r = 10.5 + (i % 5) * 3.4;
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
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      const trunkH = 1.6 * scale;
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.06 * scale, 0.12 * scale, trunkH, 7), trunkMat);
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
          foliageMats[(idx + seed) % foliageMats.length]
        );
        puff.position.set(px, py, pz);
        puff.scale.set(1.0, 0.86, 1.0);
        puff.castShadow = true;
        g.add(puff);
      });

      this.scene.add(g);
      this.trees.push({ group: g, phase: seed * 1.3, amp: 0.015 });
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

    // Optional ESP32-CYD display board + dual DHT22 probes (visible in esp32 mode on sensor01)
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
      const tft = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.17, 0.016), esp32TftMat);
      tft.position.set(-0.01, 0, 0.02);
      esp32Group.add(tft);

      for (const dx of [-0.09, 0.09]) {
        const p = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.045), dhtMat);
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

    // Cedar timber utility post beside the greenhouse gable
    const post = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 2.55, 0.18),
      new THREE.MeshStandardMaterial({ map: this.textures.cedar, roughness: 0.82 })
    );
    post.position.y = 1.275;
    post.castShadow = true;
    post.receiveShadow = true;
    g.add(post);

    // Weatherproof NEMA Edge Gateway enclosure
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

  _buildTrajectoryCurves() {
    // Zone A & Zone B sensor -> Edge Gateway optical conduits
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

    // Edge Gateway / Bridge -> Mobius Platform (:8443) uplink optical conduit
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

  _buildPacketGeos() {
    this._packetGeos = {
      core: new THREE.SphereGeometry(0.068, 12, 12),
      halo: new THREE.SphereGeometry(0.135, 10, 10),
      trails: [
        new THREE.SphereGeometry(0.048, 8, 8),
        new THREE.SphereGeometry(0.036, 8, 8),
        new THREE.SphereGeometry(0.025, 8, 8),
      ],
      ring: new THREE.RingGeometry(0.12, 0.17, 24),
    };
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

  _buildControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0.15, 1.35, 0.0);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.75;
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
      this.controls.autoRotateSpeed = 0.75;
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

    // Top-left pinned Pipeline Status HUD Pill
    const hud = document.createElement('div');
    hud.className = 'scene-hud-pill';
    hud.dataset.tone = 'standby';
    hud.innerHTML = '<span class="scene-hud-dot"></span><span class="scene-hud-text">STANDBY / SENSORS OFF</span>';
    this.labelsEl.appendChild(hud);
    this.hudEl = {
      root: hud,
      dot: hud.querySelector('.scene-hud-dot'),
      text: hud.querySelector('.scene-hud-text'),
    };

    const defs = [
      { id: 'sensor01', title: 'Zone A · sensor01', cam: 'sensor01', initBadge: 'OFFLINE', initVal: 'OFFLINE · stopped' },
      { id: 'sensor02b', title: 'Zone B · sensor02b', cam: 'sensor02b', initBadge: 'OFFLINE', initVal: 'OFFLINE · stopped' },
      { id: 'gateway', title: 'Gateway · Mosquitto 8883', cam: 'gateway', initBadge: 'STANDBY', initVal: 'Sensors off' },
      { id: 'platform', title: 'Mobius CSE · VM 8443', cam: 'platform', initBadge: 'STANDBY', initVal: 'Awaiting telemetry' },
    ];
    for (const d of defs) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sensor-callout';
      el.dataset.tone = 'standby';
      el.innerHTML = `
        <div class="callout-head">
          <span class="callout-head-l">
            <span class="callout-dot"></span>
            <span class="callout-title">${d.title}</span>
          </span>
          <span class="callout-badge" data-tone="standby">${d.initBadge}</span>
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
        badge: el.querySelector('.callout-badge'),
        val: el.querySelector('.callout-val'),
        stem: el.querySelector('.callout-stem'),
      };
    }
  }

  _setCalloutStyle(ui, { title, badge, val, tone, dotColor, pulse = false }) {
    if (!ui) return;
    if (ui.root && ui.root.dataset.tone !== tone) ui.root.dataset.tone = tone;
    if (ui.title && title != null && ui.title.textContent !== title) ui.title.textContent = title;
    if (ui.badge) {
      if (ui.badge.textContent !== badge) ui.badge.textContent = badge;
      if (ui.badge.dataset.tone !== tone) ui.badge.dataset.tone = tone;
    }
    if (ui.val && ui.val.textContent !== val) ui.val.textContent = val;
    if (ui.dot) {
      ui.dot.style.background = dotColor;
      ui.dot.style.boxShadow = pulse ? `0 0 8px ${dotColor}` : 'none';
      const pVal = pulse ? 'true' : 'false';
      if (ui.dot.dataset.pulse !== pVal) ui.dot.dataset.pulse = pVal;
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

  _derivePipelineState() {
    const s1 = this.state.sensor01.running;
    const s2 = this.state.sensor02b.running;
    const anySensor = s1 || s2;
    const bothSensors = s1 && s2;
    const br = this.state.bridge.running;
    const broker = this.state.brokerUp;
    const vm = this.state.vmOnline;
    const nginx = this.state.nginxUp;
    const isEsp = this.state.mode === 'esp32';

    if (!broker) {
      return {
        code: 'broker_down',
        tone: 'danger',
        dot: '#ff453a',
        pulse: true,
        hudText: 'BROKER OFFLINE · MOSQUITTO :8883 DOWN',
      };
    }
    if (!vm) {
      return {
        code: 'vm_offline',
        tone: 'danger',
        dot: '#ff453a',
        pulse: true,
        hudText: 'PLATFORM DEGRADED · UBUNTU VM OFFLINE',
      };
    }
    if (!nginx) {
      return {
        code: 'nginx_down',
        tone: 'danger',
        dot: '#ff453a',
        pulse: true,
        hudText: 'PLATFORM DEGRADED · MOBIUS / NGINX :8443 DOWN',
      };
    }
    if (!anySensor) {
      return {
        code: 'standby',
        tone: 'standby',
        dot: '#94a3b8',
        pulse: false,
        hudText: br
          ? 'STANDBY / SENSORS OFF · BRIDGE IDLE'
          : 'STANDBY / SENSORS OFF · BRIDGE PAUSED',
      };
    }
    if (!br) {
      const zoneNote = bothSensors
        ? '2/2 ZONES LOCAL MQTT'
        : s1
          ? (isEsp ? 'ESP32 HW LOCAL MQTT' : 'ZONE A LOCAL MQTT')
          : 'ZONE B LOCAL MQTT';
      return {
        code: 'bridge_paused',
        tone: 'amber',
        dot: '#f59e0b',
        pulse: false,
        hudText: `BRIDGE PAUSED · ${zoneNote} (UPLINK HALTED)`,
      };
    }
    if (!bothSensors) {
      const note = !s1 && isEsp
        ? 'ESP32 HW WAITING · ZONE B → MOBIUS'
        : s1
          ? 'PARTIAL TELEMETRY · ZONE A ONLY → MOBIUS'
          : 'PARTIAL TELEMETRY · ZONE B ONLY → MOBIUS';
      return {
        code: 'partial',
        tone: 'amber',
        dot: '#f59e0b',
        pulse: true,
        hudText: note,
      };
    }
    return {
      code: 'streaming',
      tone: 'live',
      dot: '#34d399',
      pulse: true,
      hudText: isEsp
        ? 'LIVE STREAMING · ESP32 HW + ZONE B → MOBIUS 8443'
        : 'LIVE STREAMING · 2/2 ZONES → MOBIUS 8443',
    };
  }

  _updateCallouts() {
    if (!this.labelsEl || !this.camera || !this._lastW || !this._lastH) return;

    const pipe = this._derivePipelineState();
    const isEsp = this.state.mode === 'esp32';
    const anySensor = this.state.sensor01.running || this.state.sensor02b.running;

    // Update top-left Status HUD Pill
    if (this.hudEl) {
      if (this.hudEl.root.dataset.tone !== pipe.tone) this.hudEl.root.dataset.tone = pipe.tone;
      if (this.hudEl.text.textContent !== pipe.hudText) this.hudEl.text.textContent = pipe.hudText;
      this.hudEl.dot.style.background = pipe.dot;
      this.hudEl.dot.style.boxShadow = pipe.pulse ? `0 0 8px ${pipe.dot}` : 'none';
      this.hudEl.dot.dataset.pulse = pipe.pulse ? 'true' : 'false';
    }

    // Update Zone A & Zone B callout copy/status
    for (const id of ['sensor01', 'sensor02b']) {
      const ui = this.calloutEls[id];
      const info = this.state[id];
      if (!ui || !info) continue;

      const isEspNode = id === 'sensor01' && isEsp;
      const title = isEspNode
        ? 'Zone A · ESP32 HW'
        : id === 'sensor01'
          ? 'Zone A · sensor01'
          : 'Zone B · sensor02b';
      const hasReading = info.temp != null && info.hum != null;
      const readingText = hasReading ? `${info.temp.toFixed(1)}°C · ${info.hum.toFixed(1)}% RH` : null;

      if (info.running) {
        if (!this.state.brokerUp) {
          this._setCalloutStyle(ui, {
            title,
            badge: 'BROKER DOWN',
            val: 'mTLS :8883 offline',
            tone: 'danger',
            dotColor: '#ff453a',
            pulse: true,
          });
        } else if (info.temp != null && info.temp > 60) {
          this._setCalloutStyle(ui, {
            title,
            badge: 'TEMP ALERT',
            val: readingText || 'High temperature',
            tone: 'danger',
            dotColor: '#ff453a',
            pulse: true,
          });
        } else {
          this._setCalloutStyle(ui, {
            title,
            badge: isEspNode ? 'ESP32 LIVE' : 'LIVE',
            val: readingText || 'Live · awaiting reading',
            tone: 'live',
            dotColor: '#34d399',
            pulse: true,
          });
        }
      } else if (isEspNode) {
        this._setCalloutStyle(ui, {
          title,
          badge: 'WAITING HW',
          val: 'Awaiting ESP32 on :8883',
          tone: 'amber',
          dotColor: '#f59e0b',
          pulse: false,
        });
      } else {
        this._setCalloutStyle(ui, {
          title,
          badge: 'OFFLINE',
          val: 'OFFLINE · stopped',
          tone: 'offline',
          dotColor: '#c94a52',
          pulse: false,
        });
      }
    }

    // Update Edge Gateway callout
    const gwUi = this.calloutEls.gateway;
    if (gwUi) {
      const fwd = this.state.bridge.forwarded;
      const fwdSuffix = typeof fwd === 'number' ? ` · ${fwd} fwd` : '';
      if (!this.state.brokerUp) {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'BROKER DOWN',
          val: 'mTLS :8883 unreachable',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: true,
        });
      } else if (!this.state.bridge.running) {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'BRIDGE PAUSED',
          val: anySensor ? `Local MQTT only${fwdSuffix}` : 'Uplink paused · sensors off',
          tone: 'amber',
          dotColor: '#f59e0b',
          pulse: false,
        });
      } else if (!this.state.vmOnline) {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'VM OFFLINE',
          val: 'Uplink halted · VM down',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: true,
        });
      } else if (!this.state.nginxUp) {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'NGINX DOWN',
          val: 'Uplink halted · :8443 down',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: true,
        });
      } else if (!anySensor) {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'STANDBY',
          val: 'Sensors off · bridge idle',
          tone: 'standby',
          dotColor: '#94a3b8',
          pulse: false,
        });
      } else {
        this._setCalloutStyle(gwUi, {
          title: 'Gateway · Mosquitto 8883',
          badge: 'STREAMING',
          val: `→ Mobius 8443${fwdSuffix || ' · mTLS active'}`,
          tone: 'uplink',
          dotColor: '#38bdf8',
          pulse: true,
        });
      }
    }

    // Update Mobius CSE / Ubuntu VM Platform callout
    const platUi = this.calloutEls.platform;
    if (platUi) {
      const fwd = this.state.bridge.forwarded;
      if (!this.state.vmOnline) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'VM OFFLINE',
          val: '192.168.56.10 unreachable',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: true,
        });
      } else if (!this.state.nginxUp) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'NGINX DOWN',
          val: 'HTTPS mTLS :8443 offline',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: true,
        });
      } else if (!this.state.brokerUp) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'NO FEED',
          val: 'Broker :8883 offline',
          tone: 'danger',
          dotColor: '#ff453a',
          pulse: false,
        });
      } else if (!this.state.bridge.running) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'BRIDGE PAUSED',
          val: 'Uplink halted · no ingress',
          tone: 'amber',
          dotColor: '#f59e0b',
          pulse: false,
        });
      } else if (!anySensor) {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'STANDBY',
          val: 'Online · awaiting sensors',
          tone: 'standby',
          dotColor: '#94a3b8',
          pulse: false,
        });
      } else {
        this._setCalloutStyle(platUi, {
          title: 'Mobius CSE · VM 8443',
          badge: 'ONLINE',
          val: typeof fwd === 'number' ? `HTTPS mTLS · ${fwd} stored` : 'HTTPS mTLS :8443 active',
          tone: 'uplink',
          dotColor: '#34d399',
          pulse: true,
        });
      }
    }

    // Project 3D anchors to screen coordinates & resolve overlaps cleanly
    const entries = [
      { id: 'sensor01', world: this.sensorNodes.sensor01?.labelWorld, show: true },
      { id: 'sensor02b', world: this.sensorNodes.sensor02b?.labelWorld, show: true },
      { id: 'gateway', world: this.gatewayLabelWorld, show: true },
      { id: 'platform', world: this.platformLabelWorld, show: this._lastW >= 520 },
    ];

    const W = this._lastW;
    const H = this._lastH;
    const hudRight = this.hudEl ? (this.hudEl.root.offsetWidth || 220) + 18 : 0;
    const hudBottom = this.hudEl ? (this.hudEl.root.offsetHeight || 28) + 18 : 0;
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
      const w = ui.root.offsetWidth || 176;
      const h = ui.root.offsetHeight || 46;
      const rawX = (this._projVec.x * 0.5 + 0.5) * W;
      const rawY = (-this._projVec.y * 0.5 + 0.5) * H;
      const minX = w * 0.5 + 8;
      const maxX = Math.max(minX, W - w * 0.5 - 8);
      const minY = h + 10;
      const maxY = Math.max(minY, H - 14);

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

    // Iterative 2D bounding-box relaxation: zero overlap with HUD pill or peer callouts
    const gap = 8;
    for (let iter = 0; iter < 5; iter++) {
      // Keep clear of top-left HUD pill
      for (const p of placed) {
        const left = p.x - p.w * 0.5;
        const top = p.y - p.h;
        if (left < hudRight && top < hudBottom) {
          const pushDown = hudBottom - top + 4;
          const pushRight = hudRight - left + 4;
          if (p.y + pushDown <= p.maxY && pushDown <= pushRight * 1.4) {
            p.y += pushDown;
          } else {
            p.x = Math.min(p.maxX, p.x + pushRight);
          }
        }
      }

      // Separate any colliding callout pairs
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

    for (const p of placed) {
      p.ui.root.style.left = `${p.x.toFixed(1)}px`;
      p.ui.root.style.top = `${p.y.toFixed(1)}px`;
      if (p.ui.stem) {
        const disp = Math.hypot(p.x - p.rawX, p.y - p.rawY);
        p.ui.stem.style.opacity = disp > 42 ? '0.18' : '0.85';
      }
    }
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

  _purgeLanePackets(lane) {
    for (let i = this.packets.length - 1; i >= 0; i--) {
      if (this.packets[i].lane === lane) {
        this._disposePacketAt(i);
      }
    }
    if (this._pulseTimers[lane] != null) {
      this._pulseTimers[lane] = 0;
    }
  }

  _disposePacketAt(index) {
    const pkt = this.packets[index];
    if (!pkt) return;
    this.scene.remove(pkt.mesh);
    if (pkt.materials) {
      for (const m of pkt.materials) m.dispose();
    }
    if (pkt.trails) {
      for (const tr of pkt.trails) this.scene.remove(tr.mesh);
    }
    this.packets.splice(index, 1);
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

    // Immediately halt & clear in-flight packets on any stopped or faulted lane
    if (!this._isSensorStreamActive('sensor01')) this._purgeLanePackets('sensor01');
    if (!this._isSensorStreamActive('sensor02b')) this._purgeLanePackets('sensor02b');
    if (!uplinkActive) this._purgeLanePackets('uplink');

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

    // Edge Gateway & Bridge -> Mobius Uplink conduit visuals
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

  pulsePacket(deviceId = 'sensor01') {
    if (!this.ready || document.hidden || !this.container?.clientWidth) return;

    const isUplink = deviceId === 'uplink' || deviceId === 'bridge';
    const lane = isUplink ? 'uplink' : (deviceId === 'sensor02b' ? 'sensor02b' : 'sensor01');

    // Strictly gate packets on live state — ZERO ghost particles on stopped or faulted segments!
    if (isUplink) {
      if (!this._isUplinkStreamActive()) return;
      const activeUplink = this.packets.filter((p) => p.lane === 'uplink').length;
      if (activeUplink >= 3) return;
    } else {
      if (!this._isSensorStreamActive(lane)) return;
      const activeLane = this.packets.filter((p) => p.lane === lane).length;
      if (activeLane >= 3) return;
    }

    const curve = this.curves[lane];
    if (!curve || !this._packetGeos) return;

    const sensorTemp = !isUplink ? this.state[lane]?.temp : null;
    const color = isUplink
      ? COLORS.cyanBright
      : sensorTemp != null && sensorTemp > 60
        ? COLORS.danger
        : lane === 'sensor01'
          ? COLORS.cyan
          : COLORS.emeraldBright;

    const materials = [];
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const haloMat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.52 });
    materials.push(coreMat, haloMat);

    const head = new THREE.Group();
    head.add(new THREE.Mesh(this._packetGeos.core, coreMat));
    head.add(new THREE.Mesh(this._packetGeos.halo, haloMat));

    // 3 fading comet trail beads (shared geometries, tracked materials)
    const trails = [];
    for (let k = 0; k < 3; k++) {
      const tMat = new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.72 - (k + 1) * 0.18,
      });
      materials.push(tMat);
      const bead = new THREE.Mesh(this._packetGeos.trails[k], tMat);
      this.scene.add(bead);
      trails.push({ mesh: bead, lag: (k + 1) * 0.034 });
    }

    const startPt = curve.getPoint(0);
    if (startPt && Number.isFinite(startPt.x)) {
      head.position.copy(startPt);
      for (const tr of trails) tr.mesh.position.copy(startPt);
    }
    this.scene.add(head);

    this.packets.push({
      lane,
      mesh: head,
      trails,
      materials,
      curve,
      t: 0,
      speed: isUplink ? 0.78 + Math.random() * 0.12 : 0.74 + Math.random() * 0.14,
      color,
    });
  }

  _spawnArrivalRing(pos, color) {
    if (!pos || !this._packetGeos) return;
    const ring = new THREE.Mesh(
      this._packetGeos.ring,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(pos);
    this.scene.add(ring);
    this.arrivalRings.push({ mesh: ring, age: 0, duration: 0.78 });
  }

  setCamera(preset = 'overview') {
    if (!this.ready) {
      this._pendingPreset = preset;
      return;
    }
    const alias = preset === 'iso' || preset === 'reset' || preset === 'top' ? 'overview' : preset;
    const spec = CAMERA_PRESETS[alias] || CAMERA_PRESETS.overview;
    this._activePreset = alias;

    this._camLerp = {
      pos: new THREE.Vector3(spec.pos[0], spec.pos[1], spec.pos[2]),
      target: new THREE.Vector3(spec.target[0], spec.target[1], spec.target[2]),
    };

    if (this.controls) {
      this.controls.autoRotate = false;
    }
    this._scheduleIdleOrbit();
  }

  resize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    if (!w || !h || w < 10 || h < 10) return;

    this._lastW = w;
    this._lastH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.setSize(w, h, false);
    this._checkResumeLoop();
  }

  _startLoop() {
    if (this.rafId != null || this.disposed) return;
    this._clockLast = performance.now();
    this.rafId = requestAnimationFrame((t) => this._animate(t));
  }

  _checkResumeLoop() {
    if (!this.ready || this.disposed) return;
    if (!document.hidden && this.container && this.container.clientWidth >= 10 && this.container.clientHeight >= 10) {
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

    // Auto-pause rAF when tab is hidden or off-tab (0% GPU burn!)
    if (document.hidden || !this.container || this.container.clientWidth < 10 || this.container.clientHeight < 10) {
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

    // Sway plants & garden trees in the twilight breeze
    for (const p of this.plants) {
      p.group.rotation.z = Math.sin(this._elapsed * p.speed + p.phase) * p.amp;
      p.group.rotation.x = Math.cos(this._elapsed * (p.speed * 0.8) + p.phase) * (p.amp * 0.65);
    }
    for (const tr of this.trees) {
      tr.group.rotation.z = Math.sin(this._elapsed * 0.85 + tr.phase) * tr.amp;
    }

    // Drifting golden fireflies
    if (this.fireflies) {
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

    // Periodic telemetry pulses — STRICTLY ONLY for active running lanes (ZERO idle fake pulses!)
    for (const id of ['sensor01', 'sensor02b']) {
      if (!this._isSensorStreamActive(id)) {
        this._pulseTimers[id] = 0;
        continue;
      }
      this._pulseTimers[id] += dt;
      if (this._pulseTimers[id] >= 2.1) {
        this._pulseTimers[id] = 0;
        this.pulsePacket(id);
      }
    }
    if (this._isUplinkStreamActive()) {
      this._pulseTimers.uplink += dt;
      if (this._pulseTimers.uplink >= 2.6) {
        this._pulseTimers.uplink = 0;
        const hasUplinkInFlight = this.packets.some((p) => p.lane === 'uplink');
        if (!hasUplinkInFlight) {
          this.pulsePacket('uplink');
        }
      }
    } else {
      this._pulseTimers.uplink = 0;
    }

    // Animate comet-like telemetry packets + trail beads
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const pkt = this.packets[i];
      pkt.t += dt * pkt.speed;
      if (!Number.isFinite(pkt.t) || pkt.t >= 1) {
        const dest = pkt.lane === 'uplink' ? this.platformAnchor : this.gatewayAnchor;
        const arrColor = pkt.color;
        const arrivedLane = pkt.lane;
        this._disposePacketAt(i);
        this._spawnArrivalRing(dest, arrColor);
        // Chain Gateway -> Mobius uplink packet on sensor arrival ONLY if bridge & platform are healthy!
        if (arrivedLane !== 'uplink' && this._isUplinkStreamActive()) {
          this.pulsePacket('uplink');
        }
      } else {
        const pt = pkt.curve.getPoint(THREE.MathUtils.clamp(pkt.t, 0, 1));
        if (pt && Number.isFinite(pt.x)) pkt.mesh.position.copy(pt);
        if (pkt.trails) {
          for (const tr of pkt.trails) {
            const tp = pkt.curve.getPoint(THREE.MathUtils.clamp(pkt.t - tr.lag, 0, 1));
            if (tp && Number.isFinite(tp.x)) tr.mesh.position.copy(tp);
          }
        }
      }
    }

    // Animate arrival rings (shared geometry, dispose only per-ring material)
    for (let i = this.arrivalRings.length - 1; i >= 0; i--) {
      const r = this.arrivalRings[i];
      r.age += dt;
      const p = r.age / r.duration;
      if (!Number.isFinite(p) || p >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.material.dispose();
        this.arrivalRings.splice(i, 1);
      } else {
        const sc = 1 + p * 2.2;
        r.mesh.scale.set(sc, sc, 1);
        r.mesh.material.opacity = (1 - p) * 0.85;
      }
    }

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

    if (this.controls) this.controls.update();
    this.renderer.render(this.scene, this.camera);
    this._updateCallouts();
  }
}

const instance = new GreenhouseScene();

window.Greenhouse3D = {
  init(containerEl) {
    return instance.init(containerEl);
  },
  update(state) {
    instance.update(state);
  },
  pulsePacket(deviceId) {
    instance.pulsePacket(deviceId);
  },
  setCamera(preset) {
    instance.setCamera(preset);
  },
  resize() {
    instance.resize();
  },
};

export default window.Greenhouse3D;
