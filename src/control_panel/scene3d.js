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
  sky: 0x60a5fa,
  orange: 0xff8a3d,
  danger: 0xff453a,
  steel: 0x26292c,
  steelHi: 0x3a3f44,
  warmLed: 0xffe4b5,
  bollard: 0xffbe6b,
};

const CAMERA_PRESETS = {
  overview: { pos: [6.8, 3.85, 7.5], target: [0.15, 1.4, 0.0] },
  sensor01: { pos: [0.38, 1.85, 1.38], target: [-1.38, 1.38, 0.05] },
  sensor02b: { pos: [-0.38, 1.85, 1.38], target: [1.38, 1.38, 0.05] },
  inside: { pos: [0.0, 1.62, 1.85], target: [0.0, 1.22, -1.25] },
};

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
      mode: 'virtual',
      sensor01: { running: false, temp: null, hum: null },
      sensor02b: { running: false, temp: null, hum: null },
      bridge: { running: false, forwarded: null },
    };

    this.plants = [];
    this.trees = [];
    this.packets = [];
    this.arrivalRings = [];
    this.sensorNodes = {};
    this.curves = {};
    this.gatewayAnchor = null;
    this.fireflies = null;
    this.fireflyBase = [];
    this.growLightLeft = null;
    this.growLightRight = null;

    this._camLerp = null;
    this._clockLast = 0;
    this._elapsed = 0;
    this._pulseTimers = { sensor01: 0.5, sensor02b: 1.8 };
    this._pendingPreset = null;
    this._idleResumeTimer = null;
    this._projVec = new THREE.Vector3();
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
      this._buildTrajectoryCurves();
      this._buildFireflies();
      this._buildControls();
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

      this.pulsePacket('sensor01');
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
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x2b2e31, roughness: 0.45, metalness: 0.35 });
    const enc = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.11), boxMat);
    enc.position.y = 0.64;
    enc.castShadow = true;
    root.add(enc);

    // Status LED on enclosure front
    const ledMat = new THREE.MeshBasicMaterial({ color: COLORS.orange });
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 10), ledMat);
    led.position.set(0, 0.69, 0.06);
    root.add(led);

    const nodeLight = new THREE.PointLight(COLORS.orange, 0.9, 2.2, 2.0);
    nodeLight.position.set(0, 0.72, 0.12);
    root.add(nodeLight);

    // Standard white DHT22 sensor grille mounted on top
    const dhtMat = new THREE.MeshStandardMaterial({ color: 0xf0f2f0, roughness: 0.42, metalness: 0.05 });
    const stdDht = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.06), dhtMat);
    stdDht.position.set(0, 0.82, 0);
    stdDht.castShadow = true;
    root.add(stdDht);

    // Optional ESP32-CYD display board + dual DHT22 probes (visible in esp32 mode on sensor01)
    let esp32Group = null;
    if (supportsEsp32) {
      esp32Group = new THREE.Group();
      esp32Group.position.set(0, 0.68, 0.08);
      esp32Group.visible = false;

      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.24, 0.03),
        new THREE.MeshStandardMaterial({ color: 0x164a32, roughness: 0.5 })
      );
      esp32Group.add(pcb);

      const tft = new THREE.Mesh(
        new THREE.BoxGeometry(0.26, 0.17, 0.016),
        new THREE.MeshStandardMaterial({ color: 0x0f2a38, emissive: COLORS.sky, emissiveIntensity: 0.65 })
      );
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
        id === 'sensor01' ? -1.68 : 1.68,
        y + (id === 'sensor01' ? 1.26 : 1.06),
        z
      ),
      ledMat,
      nodeLight,
      stdDht,
      esp32Group,
      running: false,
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

    // Dual status LEDs (Mosquitto mTLS sage + Mobius sky)
    const led1 = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), new THREE.MeshBasicMaterial({ color: COLORS.sage }));
    led1.position.set(-0.1, 2.08, 0.27);
    g.add(led1);

    const led2 = new THREE.Mesh(new THREE.SphereGeometry(0.022, 8, 8), new THREE.MeshBasicMaterial({ color: COLORS.sky }));
    led2.position.set(0.02, 2.08, 0.27);
    g.add(led2);

    // Vertical black dipole antenna + glowing tip
    const ant = new THREE.Mesh(
      new THREE.CylinderGeometry(0.016, 0.022, 0.68, 8),
      new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.35, metalness: 0.6 })
    );
    ant.position.set(-0.04, 2.51, 0.15);
    g.add(ant);

    const tip = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 10, 10),
      new THREE.MeshBasicMaterial({ color: COLORS.sky })
    );
    tip.position.set(-0.04, 2.86, 0.15);
    g.add(tip);

    const gwLight = new THREE.PointLight(COLORS.sky, 0.9, 3.0, 2.0);
    gwLight.position.set(-0.04, 2.86, 0.15);
    g.add(gwLight);

    this.scene.add(g);
    this.gatewayAnchor = new THREE.Vector3(3.21, 2.86, -1.40);
    this.gatewayLabelWorld = new THREE.Vector3(3.21, 3.18, -1.40);
  }

  _buildTrajectoryCurves() {
    for (const id of ['sensor01', 'sensor02b']) {
      const start = this.sensorNodes[id].anchorWorld.clone();
      const end = this.gatewayAnchor.clone();
      const mid = new THREE.Vector3(
        (start.x + end.x) * 0.5,
        3.55,
        (start.z + end.z) * 0.5
      );
      const curve = new THREE.CatmullRomCurve3([start, mid, end]);
      this.curves[id] = curve;

      const pts = curve.getPoints(36);
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(pts),
        new THREE.LineBasicMaterial({
          color: id === 'sensor01' ? COLORS.sky : COLORS.sage,
          transparent: true,
          opacity: 0.34,
        })
      );
      this.scene.add(line);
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

    const defs = [
      { id: 'sensor01', title: 'Zone A · sensor01', cam: 'sensor01', initVal: 'standby' },
      { id: 'sensor02b', title: 'Zone B · sensor02b', cam: 'sensor02b', initVal: 'standby' },
      { id: 'gateway', title: 'Gateway · Mosquitto 8883', cam: 'overview', initVal: '→ Mobius 8443 · mTLS active' },
    ];
    for (const d of defs) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'sensor-callout';
      el.innerHTML = `
        <div class="callout-head"><span class="callout-dot"></span><span>${d.title}</span></div>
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
        val: el.querySelector('.callout-val'),
      };
    }
  }

  _updateCallouts() {
    if (!this.labelsEl || !this.camera || !this._lastW || !this._lastH) return;

    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      const ui = this.calloutEls[id];
      const info = this.state[id];
      if (!node || !ui) continue;

      this._projVec.copy(node.labelWorld).project(this.camera);
      if (this._projVec.z > 1 || !Number.isFinite(this._projVec.x)) {
        ui.root.style.display = 'none';
        continue;
      }

      const rawSx = (this._projVec.x * 0.5 + 0.5) * this._lastW;
      const rawSy = (-this._projVec.y * 0.5 + 0.5) * this._lastH;
      const sx = Math.max(105, Math.min(this._lastW - 105, rawSx));
      const sy = Math.max(66, Math.min(this._lastH - 18, rawSy));
      ui.root.style.display = 'block';
      ui.root.style.left = `${sx.toFixed(1)}px`;
      ui.root.style.top = `${sy.toFixed(1)}px`;

      const dotCol = info.temp != null && info.temp > 60
        ? '#ff453a'
        : info.running ? '#8fbf8a' : '#ff8a3d';
      if (ui.dot) ui.dot.style.background = dotCol;

      if (ui.val) {
        if (info.temp != null && info.hum != null) {
          ui.val.textContent = `${info.temp.toFixed(1)}°C · ${info.hum.toFixed(1)}% RH`;
        } else {
          ui.val.textContent = info.running ? 'live · awaiting' : 'standby';
        }
      }
    }

    // 3rd callout: pole-mounted Edge Gateway destination
    const gwUi = this.calloutEls.gateway;
    if (gwUi && this.gatewayLabelWorld) {
      this._projVec.copy(this.gatewayLabelWorld).project(this.camera);
      if (this._projVec.z > 1 || !Number.isFinite(this._projVec.x)) {
        gwUi.root.style.display = 'none';
      } else {
        const rawSx = (this._projVec.x * 0.5 + 0.5) * this._lastW;
        const rawSy = (-this._projVec.y * 0.5 + 0.5) * this._lastH;
        const sx = Math.max(105, Math.min(this._lastW - 105, rawSx));
        const sy = Math.max(66, Math.min(this._lastH - 18, rawSy));
        gwUi.root.style.display = 'block';
        gwUi.root.style.left = `${sx.toFixed(1)}px`;
        gwUi.root.style.top = `${sy.toFixed(1)}px`;
        if (gwUi.dot) gwUi.dot.style.background = '#60a5fa';
        if (gwUi.val) {
          const fwd = this.state.bridge?.forwarded;
          gwUi.val.textContent = typeof fwd === 'number'
            ? `→ Mobius 8443 · ${fwd} fwd`
            : '→ Mobius 8443 · mTLS active';
        }
      }
    }
  }

  update(state) {
    if (!state || typeof state !== 'object') return;

    const mode = state.mode === 'esp32' ? 'esp32' : 'virtual';
    const procs = state.processes || {};
    const tel = state.telemetry || {};
    const s1 = tel.sensor01 || {};
    const s2 = tel.sensor02b || {};
    const t1 = s1.temp ?? s1.temperature;
    const h1 = s1.hum ?? s1.humidity;
    const t2 = s2.temp ?? s2.temperature;
    const h2 = s2.hum ?? s2.humidity;

    this.state.mode = mode;
    this.state.sensor01 = {
      running: !!(procs.sensor01?.running ?? (mode === 'esp32' && t1 != null)),
      temp: typeof t1 === 'number' && Number.isFinite(t1) ? t1 : this.state.sensor01.temp,
      hum: typeof h1 === 'number' && Number.isFinite(h1) ? h1 : this.state.sensor01.hum,
    };
    this.state.sensor02b = {
      running: !!procs.sensor02b?.running,
      temp: typeof t2 === 'number' && Number.isFinite(t2) ? t2 : this.state.sensor02b.temp,
      hum: typeof h2 === 'number' && Number.isFinite(h2) ? h2 : this.state.sensor02b.hum,
    };

    const br = state.bridge || {};
    const fwd = br.forwarded_count ?? br.forwarded ?? br.count ?? null;
    this.state.bridge = {
      running: !!(procs.bridge?.running ?? br.running),
      forwarded: typeof fwd === 'number' && Number.isFinite(fwd) ? fwd : this.state.bridge.forwarded,
    };

    if (this.ready) {
      this._applyStateVisuals();
    }
  }

  _applyStateVisuals() {
    const n1 = this.sensorNodes.sensor01;
    if (n1 && n1.esp32Group) {
      const isEsp = this.state.mode === 'esp32';
      n1.esp32Group.visible = isEsp;
      n1.stdDht.visible = !isEsp;
    }

    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      const info = this.state[id];
      if (!node || !info) continue;

      let col = COLORS.orange;
      if (info.temp != null && info.temp > 60) {
        col = COLORS.danger;
      } else if (info.running) {
        col = COLORS.sage;
      }
      node.running = info.running;
      node.ledMat.color.setHex(col);
      node.nodeLight.color.setHex(col);
    }
  }

  pulsePacket(deviceId = 'sensor01') {
    if (!this.ready || document.hidden || !this.container?.clientWidth) return;
    const id = deviceId === 'sensor02b' ? 'sensor02b' : 'sensor01';
    const curve = this.curves[id];
    if (!curve) return;

    const color = id === 'sensor01' ? COLORS.sky : COLORS.sage;
    const head = new THREE.Group();
    head.add(new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 12), new THREE.MeshBasicMaterial({ color: 0xffffff })));
    head.add(new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 10, 10),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.48 })
    ));

    // 3 fading comet trail beads
    const trails = [];
    for (let k = 1; k <= 3; k++) {
      const bead = new THREE.Mesh(
        new THREE.SphereGeometry(0.056 - k * 0.011, 8, 8),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.72 - k * 0.18 })
      );
      this.scene.add(bead);
      trails.push({ mesh: bead, lag: k * 0.032 });
    }

    const startPt = curve.getPoint(0);
    if (startPt && Number.isFinite(startPt.x)) {
      head.position.copy(startPt);
      for (const tr of trails) tr.mesh.position.copy(startPt);
    }
    this.scene.add(head);

    this.packets.push({ mesh: head, trails, curve, t: 0, speed: 0.72 + Math.random() * 0.14, color });
  }

  _spawnArrivalRing(color) {
    if (!this.gatewayAnchor) return;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.12, 0.17, 24),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(this.gatewayAnchor);
    this.scene.add(ring);
    this.arrivalRings.push({ mesh: ring, age: 0, duration: 0.8 });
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

    // Periodic telemetry pulses (active sensors pulse faster; gentle idle pulse keeps world alive)
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      if (!node) continue;
      const interval = node.running ? 2.0 : 3.2;
      this._pulseTimers[id] += dt;
      if (this._pulseTimers[id] >= interval) {
        this._pulseTimers[id] = 0;
        this.pulsePacket(id);
      }
    }

    // Animate comet-like telemetry packets + trail beads
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const pkt = this.packets[i];
      pkt.t += dt * pkt.speed;
      if (!Number.isFinite(pkt.t) || pkt.t >= 1) {
        this.scene.remove(pkt.mesh);
        if (pkt.trails) {
          for (const tr of pkt.trails) this.scene.remove(tr.mesh);
        }
        this._spawnArrivalRing(pkt.color);
        this.packets.splice(i, 1);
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

    // Animate arrival rings
    for (let i = this.arrivalRings.length - 1; i >= 0; i--) {
      const r = this.arrivalRings[i];
      r.age += dt;
      const p = r.age / r.duration;
      if (!Number.isFinite(p) || p >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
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
