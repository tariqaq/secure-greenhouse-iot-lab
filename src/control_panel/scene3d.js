/**
 * Smart Greenhouse 3D Digital Twin — Carbon #0c0c0c Architectural Three.js Module
 * Uses importmap ("three" and "three/addons/") and exposes window.Greenhouse3D.
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const COLORS = {
  bg: 0x0c0c0c,
  gridCenter: 0x2f3b4a,
  gridLines: 0x1b1b1b,
  slate: 0x151515,
  concrete: 0x222220,
  frame: 0x4a4a47,
  edgeLight: 0xf5f5f3,
  edgeSky: 0x60a5fa,
  planter: 0x1d1d1c,
  soil: 0x26201b,
  sage: 0x8fbf8a,
  sky: 0x60a5fa,
  orange: 0xff8a3d,
  danger: 0xff453a,
  coolTemp: 0x60a5fa,
  midTemp: 0x8fbf8a,
  warmTemp: 0xff8a3d,
  hotTemp: 0xff453a,
};

const CAMERA_PRESETS = {
  iso: { pos: [6.8, 4.8, 7.2], target: [0, 1.85, 0] },
  sensors: { pos: [0.25, 2.5, 5.1], target: [0, 1.25, 0.1] },
  top: { pos: [0.01, 10.2, 2.0], target: [0, 1.2, 0] },
};

class GreenhouseScene {
  constructor() {
    this.container = null;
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
      sensor01: { running: false, temp: 25.0, hum: 62.0 },
      sensor02b: { running: false, temp: 25.5, hum: 60.0 },
    };

    this.plants = [];
    this.packets = [];
    this.arrivalRings = [];
    this.sensorNodes = {};
    this.curves = {};
    this.hub = null;
    this.climateLight = null;
    this.climateFill = null;

    this._camLerp = null;
    this._clockLast = 0;
    this._elapsed = 0;
    this._pulseTimers = { sensor01: 0.4, sensor02b: 1.65 };
    this._pendingPreset = null;
    this._idleResumeTimer = null;
  }

  init(containerEl) {
    if (!containerEl) return;
    this.container = containerEl;

    if (!this._hasWebGL()) {
      this._renderFallback('3D Digital Twin unavailable — WebGL is disabled in this browser.');
      return;
    }

    try {
      this._buildRenderer();
      this._buildScene();
      this._buildLighting();
      this._buildEnvironment();
      this._buildGreenhouse();
      this._buildPlantersAndPlants();
      this._buildSensorNodes();
      this._buildGatewayHub();
      this._buildTrajectoryGuides();
      this._buildControls();

      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
      this.resize();

      this.ready = true;
      this._applyStateVisuals();

      if (this._pendingPreset) {
        this.setCamera(this._pendingPreset);
        this._pendingPreset = null;
      }

      this.pulsePacket('sensor01');

      this._clockLast = performance.now();
      this._animate(this._clockLast);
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
    this.container.innerHTML = '';
    const box = document.createElement('div');
    box.style.cssText = [
      'width:100%',
      'height:100%',
      'min-height:220px',
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'justify-content:center',
      'gap:8px',
      'padding:24px',
      'text-align:center',
      'color:#9a9a95',
      'background:#0c0c0c',
      'font-family:Inter, system-ui, sans-serif',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'Smart Greenhouse 3D Twin';
    title.style.cssText = 'font-size:14px;font-weight:600;color:#8fbf8a;';

    const sub = document.createElement('div');
    sub.textContent = message;
    sub.style.cssText = 'font-size:12.5px;max-width:340px;line-height:1.5;color:#5e5e5a;';

    box.appendChild(title);
    box.appendChild(sub);
    this.container.appendChild(box);
  }

  _buildRenderer() {
    const width = Math.max(this.container.clientWidth || 0, 320);
    const height = Math.max(this.container.clientHeight || 0, 220);
    this._lastW = width;
    this._lastH = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(COLORS.bg, 1);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.22;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.outline = 'none';

    this.container.innerHTML = '';
    this.container.appendChild(this.renderer.domElement);
  }

  _buildScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.FogExp2(COLORS.bg, 0.017);

    const width = Math.max(this.container.clientWidth || 0, 320);
    const height = Math.max(this.container.clientHeight || 0, 220);
    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 80);
    this.camera.position.set(...CAMERA_PRESETS.iso.pos);
  }

  _buildLighting() {
    const hemi = new THREE.HemisphereLight(0xf5f5f3, 0x1a1a18, 1.15);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xfafaf8, 1.6);
    key.position.set(7, 12, 8);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 28;
    const d = 6.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x60a5fa, 0.75);
    rim.position.set(-7, 6, -6);
    this.scene.add(rim);

    this.climateLight = new THREE.PointLight(COLORS.midTemp, 2.8, 11.0, 1.45);
    this.climateLight.position.set(0, 2.75, 0);
    this.scene.add(this.climateLight);

    this.climateFill = new THREE.PointLight(COLORS.sky, 1.15, 8.0, 1.6);
    this.climateFill.position.set(0, 1.2, 0.3);
    this.scene.add(this.climateFill);
  }

  _buildEnvironment() {
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(44, 44),
      new THREE.MeshStandardMaterial({
        color: 0x0e0e0e,
        roughness: 0.92,
        metalness: 0.06,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    this.scene.add(floor);

    const grid = new THREE.GridHelper(24, 24, COLORS.gridCenter, COLORS.gridLines);
    grid.position.y = -0.005;
    grid.material.opacity = 0.8;
    grid.material.transparent = true;
    this.scene.add(grid);

    const lowerSlate = new THREE.Mesh(
      new THREE.BoxGeometry(6.4, 0.16, 4.9),
      new THREE.MeshStandardMaterial({ color: COLORS.slate, roughness: 0.8, metalness: 0.15 })
    );
    lowerSlate.position.y = 0.08;
    lowerSlate.receiveShadow = true;
    lowerSlate.castShadow = true;
    this.scene.add(lowerSlate);

    const upperDeck = new THREE.Mesh(
      new THREE.BoxGeometry(5.9, 0.14, 4.4),
      new THREE.MeshStandardMaterial({ color: COLORS.concrete, roughness: 0.74, metalness: 0.14 })
    );
    upperDeck.position.y = 0.23;
    upperDeck.receiveShadow = true;
    upperDeck.castShadow = true;
    this.scene.add(upperDeck);

    const deckEdges = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(5.92, 0.15, 4.42)),
      new THREE.LineBasicMaterial({ color: COLORS.edgeLight, transparent: true, opacity: 0.22 })
    );
    deckEdges.position.y = 0.23;
    this.scene.add(deckEdges);

    const walkway = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.02, 4.1),
      new THREE.MeshStandardMaterial({ color: 0x161615, roughness: 0.68, metalness: 0.18 })
    );
    walkway.position.y = 0.305;
    walkway.receiveShadow = true;
    this.scene.add(walkway);
  }

  _buildGreenhouse() {
    const group = new THREE.Group();

    const W = 5.2;
    const D = 3.8;
    const baseY = 0.30;
    const wallH = 2.05;
    const ridgeH = 1.15;
    const eaveY = baseY + wallH;
    const ridgeY = eaveY + ridgeH;

    const frameMat = new THREE.MeshStandardMaterial({
      color: COLORS.frame,
      roughness: 0.34,
      metalness: 0.62,
    });

    const upAxis = new THREE.Vector3(0, 1, 0);
    const addBeam = (x1, y1, z1, x2, y2, z2, thickness = 0.07) => {
      const p1 = new THREE.Vector3(x1, y1, z1);
      const p2 = new THREE.Vector3(x2, y2, z2);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      if (len < 1e-4) return;
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(thickness, len, thickness),
        frameMat
      );
      mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(upAxis, dir.normalize());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    const hx = W / 2;
    const hz = D / 2;

    addBeam(-hx, baseY + 0.035, -hz, hx, baseY + 0.035, -hz, 0.085);
    addBeam(-hx, baseY + 0.035, hz, hx, baseY + 0.035, hz, 0.085);
    addBeam(-hx, baseY + 0.035, -hz, -hx, baseY + 0.035, hz, 0.085);
    addBeam(hx, baseY + 0.035, -hz, hx, baseY + 0.035, hz, 0.085);

    addBeam(-hx, eaveY, -hz, -hx, eaveY, hz, 0.08);
    addBeam(hx, eaveY, -hz, hx, eaveY, hz, 0.08);
    addBeam(0, ridgeY, -hz, 0, ridgeY, hz, 0.09);

    addBeam(-hx, eaveY, -hz, hx, eaveY, -hz, 0.07);
    addBeam(-hx, eaveY, hz, hx, eaveY, hz, 0.07);

    const zStops = [-hz, -hz / 3, hz / 3, hz];
    for (const z of zStops) {
      addBeam(-hx, baseY, z, -hx, eaveY, z, 0.08);
      addBeam(hx, baseY, z, hx, eaveY, z, 0.08);
      addBeam(-hx, eaveY, z, 0, ridgeY, z, 0.072);
      addBeam(hx, eaveY, z, 0, ridgeY, z, 0.072);
    }

    const midY = baseY + wallH * 0.48;
    addBeam(-hx, midY, -hz, -hx, midY, hz, 0.046);
    addBeam(hx, midY, -hz, hx, midY, hz, 0.046);

    addBeam(-0.55, baseY, hz, -0.55, eaveY, hz, 0.06);
    addBeam(0.55, baseY, hz, 0.55, eaveY, hz, 0.06);
    addBeam(-0.55, eaveY - 0.12, hz, 0.55, eaveY - 0.12, hz, 0.055);
    addBeam(0, baseY, -hz, 0, ridgeY, -hz, 0.06);

    const purlinX = hx * 0.5;
    const purlinY = eaveY + ridgeH * 0.5;
    addBeam(-purlinX, purlinY, -hz, -purlinX, purlinY, hz, 0.045);
    addBeam(purlinX, purlinY, -hz, purlinX, purlinY, hz, 0.045);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xe8f1f8,
      transparent: true,
      opacity: 0.19,
      roughness: 0.08,
      metalness: 0.06,
      reflectivity: 0.92,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    const edgeWarmMat = new THREE.LineBasicMaterial({
      color: COLORS.edgeLight,
      transparent: true,
      opacity: 0.34,
    });
    const edgeSkyMat = new THREE.LineBasicMaterial({
      color: COLORS.edgeSky,
      transparent: true,
      opacity: 0.42,
    });

    const addGlassPanel = (geo, pos, rot, edgeMat = edgeWarmMat) => {
      const mesh = new THREE.Mesh(geo, glassMat);
      mesh.position.set(pos[0], pos[1], pos[2]);
      if (rot) {
        if (rot.order) mesh.rotation.order = rot.order;
        mesh.rotation.set(rot.x || 0, rot.y || 0, rot.z || 0);
      }
      group.add(mesh);

      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
      edges.position.copy(mesh.position);
      edges.rotation.copy(mesh.rotation);
      group.add(edges);
    };

    const sideGeo = new THREE.PlaneGeometry(D, wallH);
    addGlassPanel(sideGeo, [-hx, baseY + wallH / 2, 0], { y: Math.PI / 2 }, edgeWarmMat);
    addGlassPanel(sideGeo, [hx, baseY + wallH / 2, 0], { y: Math.PI / 2 }, edgeWarmMat);
    addGlassPanel(new THREE.PlaneGeometry(W, wallH), [0, baseY + wallH / 2, -hz], null, edgeWarmMat);

    const frontSideW = (W - 1.1) / 2;
    addGlassPanel(new THREE.PlaneGeometry(frontSideW, wallH), [-hx + frontSideW / 2, baseY + wallH / 2, hz], null, edgeWarmMat);
    addGlassPanel(new THREE.PlaneGeometry(frontSideW, wallH), [hx - frontSideW / 2, baseY + wallH / 2, hz], null, edgeWarmMat);

    const gableShape = new THREE.Shape();
    gableShape.moveTo(-hx, 0);
    gableShape.lineTo(hx, 0);
    gableShape.lineTo(0, ridgeH);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);
    addGlassPanel(gableGeo, [0, eaveY, hz], null, edgeSkyMat);
    addGlassPanel(gableGeo, [0, eaveY, -hz], null, edgeSkyMat);

    const roofSlopeLen = Math.hypot(hx, ridgeH);
    const roofAngle = Math.atan2(ridgeH, hx);
    const roofGeo = new THREE.PlaneGeometry(roofSlopeLen, D);
    addGlassPanel(
      roofGeo,
      [-hx / 2, eaveY + ridgeH / 2, 0],
      { order: 'YXZ', x: -Math.PI / 2, y: -roofAngle },
      edgeSkyMat
    );
    addGlassPanel(
      roofGeo,
      [hx / 2, eaveY + ridgeH / 2, 0],
      { order: 'YXZ', x: -Math.PI / 2, y: roofAngle },
      edgeSkyMat
    );

    this.scene.add(group);
  }

  _buildPlantersAndPlants() {
    const planterMat = new THREE.MeshStandardMaterial({
      color: COLORS.planter,
      roughness: 0.68,
      metalness: 0.25,
    });
    const lipMat = new THREE.MeshStandardMaterial({
      color: 0x3b3b38,
      roughness: 0.4,
      metalness: 0.6,
    });
    const soilMat = new THREE.MeshStandardMaterial({
      color: COLORS.soil,
      roughness: 0.94,
      metalness: 0.02,
    });

    // Calm botanical sage/emerald palette matching netbug --ok (#8fbf8a)
    const leafPalette = [0x8fbf8a, 0x5f9662, 0x3d7247, 0x2e5838];
    const leafMats = leafPalette.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6, metalness: 0.04, flatShading: true })
    );
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x2f4d35, roughness: 0.76 });

    const createPlant = (x, y, z, scale = 1.0, seed = 0) => {
      const plant = new THREE.Group();
      plant.position.set(x, y, z);

      const stemH = 0.24 * scale;
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015 * scale, 0.024 * scale, stemH, 5),
        stemMat
      );
      stem.position.y = stemH / 2;
      plant.add(stem);

      const leafCount = 5 + (seed % 3);
      for (let i = 0; i < leafCount; i++) {
        const angle = (i / leafCount) * Math.PI * 2 + seed * 0.7;
        const tier = i % 2;
        const leafLen = (0.26 + tier * 0.09) * scale;
        const leafGeo = new THREE.ConeGeometry(0.09 * scale, leafLen, 4);
        leafGeo.scale(1.0, 1.0, 0.34);
        const leaf = new THREE.Mesh(leafGeo, leafMats[(i + seed) % leafMats.length]);
        leaf.position.set(
          Math.cos(angle) * 0.085 * scale,
          stemH * (0.55 + tier * 0.35),
          Math.sin(angle) * 0.085 * scale
        );
        leaf.rotation.y = -angle + Math.PI / 2;
        leaf.rotation.z = 0.55 + tier * 0.28;
        leaf.castShadow = true;
        plant.add(leaf);
      }

      this.scene.add(plant);
      this.plants.push({
        group: plant,
        phase: seed * 1.13,
        speed: 1.15 + (seed % 4) * 0.18,
        amp: 0.03 + (seed % 3) * 0.01,
      });
    };

    const bedXs = [-1.42, 1.42];
    let seed = 1;

    for (const bx of bedXs) {
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.44, 3.05), planterMat);
      box.position.set(bx, 0.52, 0);
      box.castShadow = true;
      box.receiveShadow = true;
      this.scene.add(box);

      const rim = new THREE.Mesh(new THREE.BoxGeometry(1.63, 0.055, 3.13), lipMat);
      rim.position.set(bx, 0.75, 0);
      rim.castShadow = true;
      this.scene.add(rim);

      const soil = new THREE.Mesh(new THREE.BoxGeometry(1.43, 0.08, 2.93), soilMat);
      soil.position.set(bx, 0.73, 0);
      soil.receiveShadow = true;
      this.scene.add(soil);

      const zOffsets = [-1.1, -0.58, 0.58, 1.1];
      const xOffsets = [-0.36, 0.36];
      for (const zo of zOffsets) {
        for (const xo of xOffsets) {
          createPlant(
            bx + xo + ((seed % 3) - 1) * 0.05,
            0.76,
            zo + ((seed % 2) - 0.5) * 0.08,
            0.88 + (seed % 4) * 0.14,
            seed++
          );
        }
      }
    }
  }

  _buildSensorNodes() {
    this.sensorNodes.sensor01 = this._createSensorNode('sensor01', -1.42, 0.77, 0.0, true);
    this.sensorNodes.sensor02b = this._createSensorNode('sensor02b', 1.42, 0.77, 0.0, false);
  }

  _createSensorNode(id, x, y, z, supportsEsp32) {
    const root = new THREE.Group();
    root.position.set(x, y, z);

    const stake = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.036, 0.64, 10),
      new THREE.MeshStandardMaterial({ color: 0x4a4a47, roughness: 0.34, metalness: 0.75 })
    );
    stake.position.y = 0.32;
    stake.castShadow = true;
    root.add(stake);

    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.orange,
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });
    const haloRing = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.33, 32), haloMat);
    haloRing.rotation.x = -Math.PI / 2;
    haloRing.position.y = 0.05;
    root.add(haloRing);

    const nodeLight = new THREE.PointLight(COLORS.orange, 1.35, 3.2, 1.8);
    nodeLight.position.y = 0.82;
    root.add(nodeLight);

    // Virtual Hologram Cube
    const virtualGroup = new THREE.Group();
    virtualGroup.position.y = 0.78;

    const coreMat = new THREE.MeshStandardMaterial({
      color: COLORS.sage,
      emissive: COLORS.sage,
      emissiveIntensity: 0.85,
      roughness: 0.2,
      metalness: 0.22,
      transparent: true,
      opacity: 0.9,
    });
    const cubeGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    const core = new THREE.Mesh(cubeGeo, coreMat);
    virtualGroup.add(core);

    const coreWire = new THREE.LineSegments(
      new THREE.EdgesGeometry(cubeGeo),
      new THREE.LineBasicMaterial({ color: COLORS.edgeLight, transparent: true, opacity: 0.72 })
    );
    core.add(coreWire);

    const gimbal = new THREE.Mesh(
      new THREE.TorusGeometry(0.26, 0.018, 10, 32),
      new THREE.MeshStandardMaterial({ color: 0x7a7a75, roughness: 0.3, metalness: 0.82 })
    );
    gimbal.rotation.x = Math.PI / 3;
    virtualGroup.add(gimbal);

    root.add(virtualGroup);

    // ESP32-CYD + Dual DHT22 Hardware Module (sensor01 only)
    let esp32Group = null;
    if (supportsEsp32) {
      esp32Group = new THREE.Group();
      esp32Group.position.y = 0.76;
      esp32Group.visible = false;

      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(0.48, 0.32, 0.045),
        new THREE.MeshStandardMaterial({ color: 0x2a241e, roughness: 0.5, metalness: 0.25 })
      );
      pcb.castShadow = true;
      esp32Group.add(pcb);

      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 0.23, 0.02),
        new THREE.MeshStandardMaterial({
          color: 0x3b2414,
          emissive: COLORS.orange,
          emissiveIntensity: 0.72,
          roughness: 0.16,
        })
      );
      screen.position.set(-0.02, 0, 0.03);
      esp32Group.add(screen);

      const shield = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.16, 0.025),
        new THREE.MeshStandardMaterial({ color: 0xd4d4d0, roughness: 0.22, metalness: 0.88 })
      );
      shield.position.set(0.08, 0.02, -0.03);
      esp32Group.add(shield);

      const dhtMat = new THREE.MeshStandardMaterial({ color: COLORS.edgeLight, roughness: 0.4, metalness: 0.08 });
      const pinMat = new THREE.MeshStandardMaterial({ color: 0x9a9a95, metalness: 0.85, roughness: 0.3 });
      for (const dx of [-0.12, 0.12]) {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.08, 6), pinMat);
        pin.position.set(dx, 0.19, 0);
        esp32Group.add(pin);

        const dht = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.06), dhtMat);
        dht.position.set(dx, 0.27, 0);
        dht.castShadow = true;
        esp32Group.add(dht);
      }

      root.add(esp32Group);
    }

    this.scene.add(root);

    return {
      id,
      root,
      anchorWorld: new THREE.Vector3(x, y + 0.85, z),
      haloRing,
      haloMat,
      nodeLight,
      virtualGroup,
      core,
      coreMat,
      gimbal,
      esp32Group,
      statusColor: COLORS.orange,
      running: false,
    };
  }

  _buildGatewayHub() {
    const hub = new THREE.Group();
    hub.position.set(0, 4.6, 0);

    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.52, 0.28, 6),
      new THREE.MeshStandardMaterial({ color: 0x222220, roughness: 0.34, metalness: 0.75 })
    );
    hub.add(body);

    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.42, 0.11, 6),
      new THREE.MeshStandardMaterial({ color: 0x353532, roughness: 0.3, metalness: 0.8 })
    );
    cap.position.y = 0.18;
    hub.add(cap);

    // Mosquitto mTLS :8883 sage ring
    const mosqRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.55, 0.026, 10, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.sage })
    );
    mosqRing.rotation.x = Math.PI / 2;
    mosqRing.position.y = -0.05;
    hub.add(mosqRing);

    // Mobius HTTPS :8443 sky ring
    const mobiusRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.49, 0.022, 10, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.sky })
    );
    mobiusRing.rotation.x = Math.PI / 2;
    mobiusRing.position.y = 0.08;
    hub.add(mobiusRing);

    const orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.78, 0.014, 8, 48),
      new THREE.MeshBasicMaterial({ color: COLORS.edgeLight, transparent: true, opacity: 0.32 })
    );
    orbitRing.rotation.x = Math.PI / 2.25;
    hub.add(orbitRing);

    const hubLight = new THREE.PointLight(COLORS.sky, 1.5, 5.5, 1.6);
    hubLight.position.y = -0.2;
    hub.add(hubLight);

    this.scene.add(hub);
    this.hub = { group: hub, orbitRing, anchor: new THREE.Vector3(0, 4.5, 0) };
  }

  _buildTrajectoryGuides() {
    const hubPos = this.hub.anchor;

    for (const id of ['sensor01', 'sensor02b']) {
      const start = this.sensorNodes[id].anchorWorld.clone();
      const mid1 = new THREE.Vector3(start.x * 1.15, 2.75, start.z + 0.15);
      const mid2 = new THREE.Vector3(start.x * 0.55, 4.0, start.z);
      const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, hubPos.clone()]);
      this.curves[id] = curve;

      const pts = curve.getPoints(36);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineBasicMaterial({
        color: id === 'sensor01' ? COLORS.sage : COLORS.sky,
        transparent: true,
        opacity: 0.26,
      });
      this.scene.add(new THREE.Line(lineGeo, lineMat));
    }
  }

  _buildControls() {
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(...CAMERA_PRESETS.iso.target);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 0.6;
    this.controls.minDistance = 3.2;
    this.controls.maxDistance = 18;
    this.controls.maxPolarAngle = Math.PI * 0.48;
    this.controls.minPolarAngle = 0.14;

    this.controls.addEventListener('start', () => {
      this.controls.autoRotate = false;
      this._camLerp = null;
      if (this._idleResumeTimer) clearTimeout(this._idleResumeTimer);
    });
    this.controls.addEventListener('end', () => {
      if (this._idleResumeTimer) clearTimeout(this._idleResumeTimer);
      this._idleResumeTimer = setTimeout(() => {
        if (this.controls) this.controls.autoRotate = true;
      }, 5000);
    });
    this.controls.update();
  }

  update(state) {
    if (!state || typeof state !== 'object') return;

    const mode = state.mode === 'esp32' ? 'esp32' : 'virtual';
    const procs = state.processes || {};
    const tel = state.telemetry || {};
    const s1 = tel.sensor01 || {};
    const s2 = tel.sensor02b || {};

    this.state.mode = mode;
    this.state.sensor01 = {
      running: !!(procs.sensor01?.running ?? (mode === 'esp32' && s1.temperature != null)),
      temp: typeof s1.temperature === 'number' && Number.isFinite(s1.temperature) ? s1.temperature : this.state.sensor01.temp,
      hum: typeof s1.humidity === 'number' && Number.isFinite(s1.humidity) ? s1.humidity : this.state.sensor01.hum,
    };
    this.state.sensor02b = {
      running: !!procs.sensor02b?.running,
      temp: typeof s2.temperature === 'number' && Number.isFinite(s2.temperature) ? s2.temperature : this.state.sensor02b.temp,
      hum: typeof s2.humidity === 'number' && Number.isFinite(s2.humidity) ? s2.humidity : this.state.sensor02b.hum,
    };

    if (this.ready) {
      this._applyStateVisuals();
    }
  }

  _applyStateVisuals() {
    const n1 = this.sensorNodes.sensor01;
    if (n1 && n1.esp32Group) {
      const isEsp = this.state.mode === 'esp32';
      n1.virtualGroup.visible = !isEsp;
      n1.esp32Group.visible = isEsp;
    }

    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      const info = this.state[id];
      if (!node || !info) continue;

      let col = COLORS.orange;
      if (info.temp > 60) {
        col = COLORS.danger;
      } else if (info.running) {
        col = COLORS.sage;
      }

      node.running = info.running;
      node.statusColor = col;
      node.haloMat.color.setHex(col);
      node.nodeLight.color.setHex(col);
      node.coreMat.color.setHex(col);
      node.coreMat.emissive.setHex(col);
      node.coreMat.emissiveIntensity = info.running ? 0.95 : 0.5;
    }

    const avgTemp = (this.state.sensor01.temp + this.state.sensor02b.temp) / 2;
    const cCool = new THREE.Color(COLORS.coolTemp);
    const cMid = new THREE.Color(COLORS.midTemp);
    const cWarm = new THREE.Color(COLORS.warmTemp);
    const cHot = new THREE.Color(COLORS.hotTemp);

    const targetColor = new THREE.Color();
    if (avgTemp > 60) {
      targetColor.copy(cHot);
    } else if (avgTemp <= 28) {
      const t = THREE.MathUtils.clamp((avgTemp - 22) / 6, 0, 1);
      targetColor.lerpColors(cCool, cMid, t);
    } else {
      const t = THREE.MathUtils.clamp((avgTemp - 28) / 6, 0, 1);
      targetColor.lerpColors(cMid, cWarm, t);
    }

    if (this.climateLight) this.climateLight.color.lerp(targetColor, 0.35);
    if (this.climateFill) this.climateFill.color.lerp(targetColor, 0.25);
  }

  pulsePacket(deviceId = 'sensor01') {
    if (!this.ready) return;
    const id = deviceId === 'sensor02b' ? 'sensor02b' : 'sensor01';
    const curve = this.curves[id];
    if (!curve) return;

    const color = id === 'sensor01' ? COLORS.sky : COLORS.sage;

    const group = new THREE.Group();
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.082, 14, 14),
      new THREE.MeshBasicMaterial({ color })
    );
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 12, 12),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.36 })
    );
    group.add(orb);
    group.add(glow);

    const startPt = curve.getPoint(0);
    if (startPt && Number.isFinite(startPt.x)) {
      group.position.copy(startPt);
    }
    this.scene.add(group);

    this.packets.push({
      mesh: group,
      curve,
      t: 0,
      speed: 0.78 + Math.random() * 0.14,
      color,
    });
  }

  _spawnArrivalRing(color) {
    if (!this.hub || !this.hub.anchor) return;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.46, 0.56, 32),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.88,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(this.hub.anchor);
    this.scene.add(ring);

    this.arrivalRings.push({ mesh: ring, age: 0, duration: 0.85 });
  }

  setCamera(preset = 'iso') {
    if (!this.ready) {
      this._pendingPreset = preset;
      return;
    }
    const key = preset === 'reset' ? 'iso' : preset;
    const spec = CAMERA_PRESETS[key] || CAMERA_PRESETS.iso;

    this._camLerp = {
      pos: new THREE.Vector3(spec.pos[0], spec.pos[1], spec.pos[2]),
      target: new THREE.Vector3(spec.target[0], spec.target[1], spec.target[2]),
    };

    if (preset === 'reset' && this.controls) {
      this.controls.autoRotate = true;
    }
  }

  resize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    // Skip resize while hidden (e.g., on another tab or mid-layout collapse)
    if (!w || !h || w < 10 || h < 10) return;

    this._lastW = w;
    this._lastH = h;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
  }

  _animate(now) {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame((t) => this._animate(t));

    const ts = typeof now === 'number' && Number.isFinite(now) ? now : performance.now();
    const rawDt = (ts - this._clockLast) / 1000;
    const dt = Number.isFinite(rawDt) ? Math.min(Math.max(rawDt, 0), 0.08) : 0.016;
    this._clockLast = ts;
    this._elapsed += dt;

    // Auto-recover sizing if container became visible again after tab switch / viewport resize
    if (this.container) {
      const cw = this.container.clientWidth;
      const ch = this.container.clientHeight;
      if (cw >= 10 && ch >= 10 && (cw !== this._lastW || ch !== this._lastH)) {
        this.resize();
      }
      if (!cw || !ch) return;
    }

    // Gentle botanical breeze sway
    for (const p of this.plants) {
      p.group.rotation.z = Math.sin(this._elapsed * p.speed + p.phase) * p.amp;
      p.group.rotation.x = Math.cos(this._elapsed * (p.speed * 0.8) + p.phase) * (p.amp * 0.65);
    }

    // Animate sensor beacons + periodic telemetry pulses
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      if (!node) continue;

      const pulse = 0.5 + 0.5 * Math.sin(this._elapsed * (node.running ? 3.2 : 1.7));
      node.haloMat.opacity = node.running ? 0.45 + pulse * 0.48 : 0.28 + pulse * 0.32;
      const s = 0.92 + pulse * 0.16;
      node.haloRing.scale.set(s, s, 1);

      if (node.virtualGroup.visible) {
        node.core.rotation.y += dt * (node.running ? 1.35 : 0.55);
        node.core.rotation.x += dt * (node.running ? 0.5 : 0.22);
        node.gimbal.rotation.z -= dt * (node.running ? 0.95 : 0.38);
        node.virtualGroup.position.y = 0.78 + Math.sin(this._elapsed * 2.1 + (id === 'sensor01' ? 0 : 1.5)) * 0.038;
      }

      const interval = node.running ? 1.85 : 2.6;
      this._pulseTimers[id] += dt;
      if (this._pulseTimers[id] >= interval) {
        this._pulseTimers[id] = 0;
        this.pulsePacket(id);
      }
    }

    // Animate Gateway Hub
    if (this.hub) {
      this.hub.group.position.y = 4.6 + Math.sin(this._elapsed * 1.45) * 0.055;
      this.hub.orbitRing.rotation.z += dt * 0.45;
    }

    // Animate in-flight telemetry packets safely
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const pkt = this.packets[i];
      pkt.t += dt * pkt.speed;
      if (!Number.isFinite(pkt.t) || pkt.t >= 1) {
        this.scene.remove(pkt.mesh);
        this._spawnArrivalRing(pkt.color);
        this.packets.splice(i, 1);
      } else {
        const clampedT = THREE.MathUtils.clamp(pkt.t, 0, 1);
        const pt = pkt.curve.getPoint(clampedT);
        if (pt && Number.isFinite(pt.x)) {
          pkt.mesh.position.copy(pt);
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
        const sc = 1 + p * 1.7;
        r.mesh.scale.set(sc, sc, 1);
        r.mesh.material.opacity = (1 - p) * 0.82;
      }
    }

    // Smooth camera preset transition
    if (this._camLerp && this._camLerp.pos && this._camLerp.target && this.controls) {
      const alpha = 1 - Math.exp(-5.5 * dt);
      this.camera.position.lerp(this._camLerp.pos, alpha);
      this.controls.target.lerp(this._camLerp.target, alpha);
      if (
        this.camera.position.distanceTo(this._camLerp.pos) < 0.03 &&
        this.controls.target.distanceTo(this._camLerp.target) < 0.03
      ) {
        this._camLerp = null;
      }
    }

    if (this.controls) {
      this.controls.update();
    }

    this.renderer.render(this.scene, this.camera);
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
