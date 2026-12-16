/**
 * Smart Greenhouse 3D Digital Twin — Architectural Three.js ES Module
 * Exposes window.Greenhouse3D = { init(containerEl), update(state), pulsePacket(deviceId), setCamera(preset), resize() }
 */

const THREE_CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
const ORBIT_CDN = 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';

const COLORS = {
  bg: 0x0e1211,
  frame: 0x2a3532,
  frameDark: 0x1c2422,
  concrete: 0x242d2a,
  slate: 0x19201e,
  planter: 0x1e2724,
  soil: 0x231d19,
  emerald: 0x80d9a3,
  teal: 0x7dd3d8,
  amber: 0xf0c475,
  coral: 0xffb4ab,
  coolTemp: 0x5ec7c2,
  midTemp: 0xb8dec8,
  warmTemp: 0xf0b368,
  hotTemp: 0xff8f82,
};

const CAMERA_PRESETS = {
  iso: { pos: [7.2, 5.1, 7.8], target: [0, 1.9, 0] },
  sensors: { pos: [0.3, 2.55, 5.3], target: [0, 1.25, 0.1] },
  top: { pos: [0.01, 10.6, 2.1], target: [0, 1.2, 0] },
};

/**
 * Lightweight built-in OrbitController fallback used only if CDN OrbitControls
 * cannot resolve bare specifier "three" (e.g. when no importmap is present).
 */
class FallbackOrbitControls {
  constructor(THREE, camera, domElement) {
    this.THREE = THREE;
    this.camera = camera;
    this.domElement = domElement;
    this.target = new THREE.Vector3(0, 1.9, 0);
    this.enableDamping = true;
    this.dampingFactor = 0.06;
    this.autoRotate = true;
    this.autoRotateSpeed = 0.55;
    this.minDistance = 3.2;
    this.maxDistance = 18;
    this.maxPolarAngle = Math.PI * 0.48;
    this.minPolarAngle = 0.14;

    this._spherical = new THREE.Spherical();
    this._sphericalDelta = new THREE.Spherical();
    this._offset = new THREE.Vector3();
    this._dragging = false;
    this._lastX = 0;
    this._lastY = 0;
    this._idleTimer = null;
    this._userInteracting = false;

    this._onPointerDown = (e) => {
      if (e.button !== 0) return;
      this._dragging = true;
      this._userInteracting = true;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      this._pauseAutoRotate();
      domElement.setPointerCapture?.(e.pointerId);
    };
    this._onPointerMove = (e) => {
      if (!this._dragging) return;
      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;
      const w = Math.max(domElement.clientWidth, 1);
      const h = Math.max(domElement.clientHeight, 1);
      this._sphericalDelta.theta -= (2 * Math.PI * dx) / w * 0.85;
      this._sphericalDelta.phi -= (2 * Math.PI * dy) / h * 0.85;
    };
    this._onPointerUp = (e) => {
      this._dragging = false;
      this._userInteracting = false;
      domElement.releasePointerCapture?.(e.pointerId);
      this._scheduleAutoRotateResume();
    };
    this._onWheel = (e) => {
      e.preventDefault();
      this._pauseAutoRotate();
      const factor = e.deltaY > 0 ? 1.08 : 0.92;
      this._offset.copy(this.camera.position).sub(this.target);
      const len = THREE.MathUtils.clamp(this._offset.length() * factor, this.minDistance, this.maxDistance);
      this._offset.setLength(len);
      this.camera.position.copy(this.target).add(this._offset);
      this._scheduleAutoRotateResume();
    };

    domElement.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    domElement.addEventListener('wheel', this._onWheel, { passive: false });
  }

  _pauseAutoRotate() {
    this.autoRotate = false;
    if (this._idleTimer) clearTimeout(this._idleTimer);
  }

  _scheduleAutoRotateResume() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this._idleTimer = setTimeout(() => {
      this.autoRotate = true;
    }, 5200);
  }

  update(dt = 0.016) {
    this._offset.copy(this.camera.position).sub(this.target);
    this._spherical.setFromVector3(this._offset);

    if (this.autoRotate && !this._userInteracting) {
      this._spherical.theta += this.autoRotateSpeed * 0.32 * dt;
    }

    this._spherical.theta += this._sphericalDelta.theta * (this.enableDamping ? 0.22 : 1);
    this._spherical.phi += this._sphericalDelta.phi * (this.enableDamping ? 0.22 : 1);
    this._spherical.phi = this.THREE.MathUtils.clamp(
      this._spherical.phi,
      this.minPolarAngle,
      this.maxPolarAngle
    );
    this._spherical.radius = this.THREE.MathUtils.clamp(
      this._spherical.radius,
      this.minDistance,
      this.maxDistance
    );

    if (this.enableDamping) {
      this._sphericalDelta.theta *= 0.82;
      this._sphericalDelta.phi *= 0.82;
    } else {
      this._sphericalDelta.set(0, 0, 0);
    }

    this._offset.setFromSpherical(this._spherical);
    this.camera.position.copy(this.target).add(this._offset);
    this.camera.lookAt(this.target);
  }

  dispose() {
    if (this._idleTimer) clearTimeout(this._idleTimer);
    this.domElement.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    this.domElement.removeEventListener('wheel', this._onWheel);
  }
}

class GreenhouseScene {
  constructor() {
    this.THREE = null;
    this.container = null;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
    this.resizeObserver = null;
    this.rafId = null;
    this.ready = false;
    this.disposed = false;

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
    this._autoPulseTimers = { sensor01: 0, sensor02b: 1.6 };
    this._pendingPreset = null;
    this._idleResumeTimer = null;
  }

  async init(containerEl) {
    if (!containerEl) return;
    this.container = containerEl;

    // Check WebGL availability early
    if (!this._hasWebGL()) {
      this._renderFallback('3D Digital Twin unavailable — WebGL is disabled in this browser.');
      return;
    }

    try {
      this.THREE = await import(THREE_CDN);
    } catch (err) {
      console.warn('[Greenhouse3D] Failed to load Three.js from CDN:', err);
      this._renderFallback('3D Digital Twin offline — unable to reach Three.js CDN.');
      return;
    }

    let OrbitControlsCtor = null;
    try {
      const mod = await import(ORBIT_CDN);
      OrbitControlsCtor = mod.OrbitControls || null;
    } catch {
      // Bare specifier "three" in OrbitControls.js without importmap — use built-in fallback
      OrbitControlsCtor = null;
    }

    this._buildRenderer();
    this._buildScene();
    this._buildLighting();
    this._buildEnvironment();
    this._buildGreenhouse();
    this._buildPlantersAndPlants();
    this._buildSensorNodes();
    this._buildGatewayHub();
    this._buildTrajectoryGuides();
    this._buildControls(OrbitControlsCtor);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    this.resize();

    this.ready = true;
    this._applyStateVisuals();

    if (this._pendingPreset) {
      this.setCamera(this._pendingPreset);
      this._pendingPreset = null;
    }

    this._clockLast = performance.now();
    this._animate(this._clockLast);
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
      'min-height:360px',
      'display:flex',
      'flex-direction:column',
      'align-items:center',
      'justify-content:center',
      'gap:10px',
      'padding:24px',
      'text-align:center',
      'color:#b8c7c1',
      'background:radial-gradient(circle at 50% 35%, #192421 0%, #0e1211 75%)',
      'font-family:Roboto, system-ui, sans-serif',
      'border-radius:inherit',
    ].join(';');

    const title = document.createElement('div');
    title.textContent = 'Smart Greenhouse 3D Twin';
    title.style.cssText = 'font-size:15px;font-weight:500;color:#80d9a3;letter-spacing:0.02em;';

    const sub = document.createElement('div');
    sub.textContent = message;
    sub.style.cssText = 'font-size:13px;max-width:340px;line-height:1.5;color:#8fa39b;';

    box.appendChild(title);
    box.appendChild(sub);
    this.container.appendChild(box);
  }

  _buildRenderer() {
    const THREE = this.THREE;
    const width = Math.max(this.container.clientWidth, 300);
    const height = Math.max(this.container.clientHeight, 300);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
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
    const THREE = this.THREE;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(COLORS.bg);
    this.scene.fog = new THREE.FogExp2(COLORS.bg, 0.028);

    const width = Math.max(this.container.clientWidth, 300);
    const height = Math.max(this.container.clientHeight, 300);
    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 80);
    this.camera.position.set(...CAMERA_PRESETS.iso.pos);
  }

  _buildLighting() {
    const THREE = this.THREE;

    const hemi = new THREE.HemisphereLight(0xcfe8df, 0x16201d, 0.72);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xeef6f2, 1.35);
    key.position.set(6.5, 11, 7.5);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.near = 2;
    key.shadow.camera.far = 26;
    const d = 6.5;
    key.shadow.camera.left = -d;
    key.shadow.camera.right = d;
    key.shadow.camera.top = d;
    key.shadow.camera.bottom = -d;
    key.shadow.bias = -0.0005;
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x7dd3d8, 0.45);
    rim.position.set(-7, 5, -6);
    this.scene.add(rim);

    // Climate-reactive interior lights
    this.climateLight = new THREE.PointLight(COLORS.midTemp, 2.2, 9.5, 1.6);
    this.climateLight.position.set(0, 2.65, 0);
    this.scene.add(this.climateLight);

    this.climateFill = new THREE.PointLight(COLORS.coolTemp, 0.85, 7.0, 1.8);
    this.climateFill.position.set(0, 1.15, 0.2);
    this.scene.add(this.climateFill);
  }

  _buildEnvironment() {
    const THREE = this.THREE;

    // Subtle dark studio ground
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(40, 40),
      new THREE.MeshStandardMaterial({
        color: 0x0f1413,
        roughness: 0.94,
        metalness: 0.05,
      })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Architectural drafting grid
    const grid = new THREE.GridHelper(22, 22, 0x22302c, 0x161f1c);
    grid.position.y = -0.01;
    grid.material.opacity = 0.55;
    grid.material.transparent = true;
    this.scene.add(grid);

    // Concrete / slate architectural base deck (two-tier plinth)
    const lowerSlate = new THREE.Mesh(
      new THREE.BoxGeometry(6.4, 0.16, 4.9),
      new THREE.MeshStandardMaterial({ color: COLORS.slate, roughness: 0.88, metalness: 0.1 })
    );
    lowerSlate.position.y = 0.08;
    lowerSlate.receiveShadow = true;
    lowerSlate.castShadow = true;
    this.scene.add(lowerSlate);

    const upperDeck = new THREE.Mesh(
      new THREE.BoxGeometry(5.9, 0.14, 4.4),
      new THREE.MeshStandardMaterial({ color: COLORS.concrete, roughness: 0.8, metalness: 0.08 })
    );
    upperDeck.position.y = 0.23;
    upperDeck.receiveShadow = true;
    upperDeck.castShadow = true;
    this.scene.add(upperDeck);

    // Center walkway accent strip
    const walkway = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.02, 4.1),
      new THREE.MeshStandardMaterial({ color: 0x1a2220, roughness: 0.72, metalness: 0.15 })
    );
    walkway.position.y = 0.305;
    walkway.receiveShadow = true;
    this.scene.add(walkway);
  }

  _buildGreenhouse() {
    const THREE = this.THREE;
    const group = new THREE.Group();

    const W = 5.2;      // width (X)
    const D = 3.8;      // depth (Z)
    const baseY = 0.30; // top of concrete deck
    const wallH = 2.05; // eave height above deck
    const ridgeH = 1.15; // gable rise above eave
    const eaveY = baseY + wallH;
    const ridgeY = eaveY + ridgeH;

    const frameMat = new THREE.MeshStandardMaterial({
      color: COLORS.frame,
      roughness: 0.34,
      metalness: 0.74,
    });

    const addBeam = (x1, y1, z1, x2, y2, z2, thickness = 0.065) => {
      const p1 = new THREE.Vector3(x1, y1, z1);
      const p2 = new THREE.Vector3(x2, y2, z2);
      const dir = new THREE.Vector3().subVectors(p2, p1);
      const len = dir.length();
      const mesh = new THREE.Mesh(
        new THREE.BoxGeometry(thickness, len, thickness),
        frameMat
      );
      mesh.position.copy(p1).add(p2).multiplyScalar(0.5);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    };

    const hx = W / 2;
    const hz = D / 2;

    // Base perimeter sill
    addBeam(-hx, baseY + 0.03, -hz, hx, baseY + 0.03, -hz, 0.08);
    addBeam(-hx, baseY + 0.03, hz, hx, baseY + 0.03, hz, 0.08);
    addBeam(-hx, baseY + 0.03, -hz, -hx, baseY + 0.03, hz, 0.08);
    addBeam(hx, baseY + 0.03, -hz, hx, baseY + 0.03, hz, 0.08);

    // Eave beams & ridge beam (running along Z)
    addBeam(-hx, eaveY, -hz, -hx, eaveY, hz, 0.075);
    addBeam(hx, eaveY, -hz, hx, eaveY, hz, 0.075);
    addBeam(0, ridgeY, -hz, 0, ridgeY, hz, 0.085);

    // Front & back horizontal eave ties
    addBeam(-hx, eaveY, -hz, hx, eaveY, -hz, 0.065);
    addBeam(-hx, eaveY, hz, hx, eaveY, hz, 0.065);

    // Portal frames along Z (4 bays)
    const zStops = [-hz, -hz / 3, hz / 3, hz];
    for (const z of zStops) {
      // Side vertical columns
      addBeam(-hx, baseY, z, -hx, eaveY, z, 0.075);
      addBeam(hx, baseY, z, hx, eaveY, z, 0.075);
      // Pitched rafters
      addBeam(-hx, eaveY, z, 0, ridgeY, z, 0.068);
      addBeam(hx, eaveY, z, 0, ridgeY, z, 0.068);
    }

    // Horizontal mid-rail along side walls
    const midY = baseY + wallH * 0.48;
    addBeam(-hx, midY, -hz, -hx, midY, hz, 0.042);
    addBeam(hx, midY, -hz, hx, midY, hz, 0.042);

    // Front (+Z) architectural doorway mullions & back (-Z) mullions
    addBeam(-0.55, baseY, hz, -0.55, eaveY, hz, 0.055);
    addBeam(0.55, baseY, hz, 0.55, eaveY, hz, 0.055);
    addBeam(-0.55, eaveY - 0.12, hz, 0.55, eaveY - 0.12, hz, 0.05);
    addBeam(0, baseY, -hz, 0, ridgeY, -hz, 0.055);

    // Subtle roof purlins
    const purlinX = hx * 0.5;
    const purlinY = eaveY + ridgeH * 0.5;
    addBeam(-purlinX, purlinY, -hz, -purlinX, purlinY, hz, 0.04);
    addBeam(purlinX, purlinY, -hz, purlinX, purlinY, hz, 0.04);

    // Translucent physical glass material
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xd8efe8,
      transparent: true,
      opacity: 0.18,
      roughness: 0.08,
      metalness: 0.05,
      transmission: 0.25,
      reflectivity: 0.9,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      side: THREE.DoubleSide,
      depthWrite: false,
    });

    // Side glass walls
    const sideGeo = new THREE.PlaneGeometry(D, wallH);
    const leftWall = new THREE.Mesh(sideGeo, glassMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-hx, baseY + wallH / 2, 0);
    group.add(leftWall);

    const rightWall = new THREE.Mesh(sideGeo, glassMat);
    rightWall.rotation.y = Math.PI / 2;
    rightWall.position.set(hx, baseY + wallH / 2, 0);
    group.add(rightWall);

    // Back glass wall
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(W, wallH), glassMat);
    backWall.position.set(0, baseY + wallH / 2, -hz);
    group.add(backWall);

    // Front glass wall (left & right of doorway)
    const frontSideW = (W - 1.1) / 2;
    const frontLeft = new THREE.Mesh(new THREE.PlaneGeometry(frontSideW, wallH), glassMat);
    frontLeft.position.set(-hx + frontSideW / 2, baseY + wallH / 2, hz);
    group.add(frontLeft);

    const frontRight = new THREE.Mesh(new THREE.PlaneGeometry(frontSideW, wallH), glassMat);
    frontRight.position.set(hx - frontSideW / 2, baseY + wallH / 2, hz);
    group.add(frontRight);

    // Gable triangular glass (front & back)
    const gableShape = new THREE.Shape();
    gableShape.moveTo(-hx, 0);
    gableShape.lineTo(hx, 0);
    gableShape.lineTo(0, ridgeH);
    gableShape.closePath();
    const gableGeo = new THREE.ShapeGeometry(gableShape);

    const frontGable = new THREE.Mesh(gableGeo, glassMat);
    frontGable.position.set(0, eaveY, hz);
    group.add(frontGable);

    const backGable = new THREE.Mesh(gableGeo, glassMat);
    backGable.position.set(0, eaveY, -hz);
    group.add(backGable);

    // Pitched glass roof slopes
    const roofSlopeLen = Math.hypot(hx, ridgeH);
    const roofAngle = Math.atan2(ridgeH, hx);
    const roofGeo = new THREE.PlaneGeometry(roofSlopeLen, D);

    const leftRoof = new THREE.Mesh(roofGeo, glassMat);
    leftRoof.position.set(-hx / 2, eaveY + ridgeH / 2, 0);
    leftRoof.rotation.order = 'YXZ';
    leftRoof.rotation.x = -Math.PI / 2;
    leftRoof.rotation.y = -roofAngle;
    group.add(leftRoof);

    const rightRoof = new THREE.Mesh(roofGeo, glassMat);
    rightRoof.position.set(hx / 2, eaveY + ridgeH / 2, 0);
    rightRoof.rotation.order = 'YXZ';
    rightRoof.rotation.x = -Math.PI / 2;
    rightRoof.rotation.y = roofAngle;
    group.add(rightRoof);

    this.scene.add(group);
  }

  _buildPlantersAndPlants() {
    const THREE = this.THREE;
    const planterMat = new THREE.MeshStandardMaterial({
      color: COLORS.planter,
      roughness: 0.72,
      metalness: 0.25,
    });
    const lipMat = new THREE.MeshStandardMaterial({
      color: 0x32403c,
      roughness: 0.42,
      metalness: 0.65,
    });
    const soilMat = new THREE.MeshStandardMaterial({
      color: COLORS.soil,
      roughness: 0.96,
      metalness: 0.02,
    });

    const leafPalette = [0x2d5a42, 0x3b7454, 0x4b8a64, 0x244935];
    const leafMats = leafPalette.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.68, metalness: 0.04, flatShading: true })
    );
    const stemMat = new THREE.MeshStandardMaterial({ color: 0x264232, roughness: 0.8 });

    const createPlant = (x, y, z, scale = 1.0, seed = 0) => {
      const plant = new THREE.Group();
      plant.position.set(x, y, z);

      // Central stem
      const stemH = 0.22 * scale;
      const stem = new THREE.Mesh(
        new THREE.CylinderGeometry(0.014 * scale, 0.022 * scale, stemH, 5),
        stemMat
      );
      stem.position.y = stemH / 2;
      plant.add(stem);

      // Layered low-poly botanical leaves
      const leafCount = 5 + (seed % 3);
      for (let i = 0; i < leafCount; i++) {
        const angle = (i / leafCount) * Math.PI * 2 + seed * 0.7;
        const tier = i % 2;
        const leafLen = (0.24 + tier * 0.08) * scale;
        const leafGeo = new THREE.ConeGeometry(0.085 * scale, leafLen, 4);
        leafGeo.scale(1.0, 1.0, 0.32);
        const leaf = new THREE.Mesh(leafGeo, leafMats[(i + seed) % leafMats.length]);
        leaf.position.set(
          Math.cos(angle) * 0.08 * scale,
          stemH * (0.55 + tier * 0.35),
          Math.sin(angle) * 0.08 * scale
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
        amp: 0.028 + (seed % 3) * 0.01,
      });
    };

    const bedXs = [-1.42, 1.42];
    let seed = 1;

    for (const bx of bedXs) {
      // Planter box
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.44, 3.05), planterMat);
      box.position.set(bx, 0.52, 0);
      box.castShadow = true;
      box.receiveShadow = true;
      this.scene.add(box);

      // Top rim
      const rim = new THREE.Mesh(new THREE.BoxGeometry(1.63, 0.05, 3.13), lipMat);
      rim.position.set(bx, 0.75, 0);
      rim.castShadow = true;
      this.scene.add(rim);

      // Soil bed
      const soil = new THREE.Mesh(new THREE.BoxGeometry(1.43, 0.08, 2.93), soilMat);
      soil.position.set(bx, 0.73, 0);
      soil.receiveShadow = true;
      this.scene.add(soil);

      // Distribute stylized botanical plants (leaving space around z = 0 for the sensor node)
      const zOffsets = [-1.1, -0.58, 0.58, 1.1];
      const xOffsets = [-0.36, 0.36];
      for (const zo of zOffsets) {
        for (const xo of xOffsets) {
          createPlant(
            bx + xo + ((seed % 3) - 1) * 0.05,
            0.76,
            zo + ((seed % 2) - 0.5) * 0.08,
            0.85 + (seed % 4) * 0.14,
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
    const THREE = this.THREE;
    const root = new THREE.Group();
    root.position.set(x, y, z);

    // Slender dark anodized mounting stake
    const stake = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.032, 0.62, 10),
      new THREE.MeshStandardMaterial({ color: 0x2b3633, roughness: 0.35, metalness: 0.78 })
    );
    stake.position.y = 0.31;
    stake.castShadow = true;
    root.add(stake);

    // Status halo ring (base & floating)
    const haloMat = new THREE.MeshBasicMaterial({
      color: COLORS.amber,
      transparent: true,
      opacity: 0.75,
      side: THREE.DoubleSide,
    });
    const haloRing = new THREE.Mesh(new THREE.RingGeometry(0.24, 0.31, 32), haloMat);
    haloRing.rotation.x = -Math.PI / 2;
    haloRing.position.y = 0.04;
    root.add(haloRing);

    // Subtle local point glow for the node
    const nodeLight = new THREE.PointLight(COLORS.amber, 0.7, 2.4, 2.0);
    nodeLight.position.y = 0.78;
    root.add(nodeLight);

    // --- Virtual Telemetry Node assembly ---
    const virtualGroup = new THREE.Group();
    virtualGroup.position.y = 0.74;

    const coreMat = new THREE.MeshStandardMaterial({
      color: COLORS.emerald,
      emissive: COLORS.emerald,
      emissiveIntensity: 0.65,
      roughness: 0.2,
      metalness: 0.3,
    });
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.145, 0), coreMat);
    virtualGroup.add(core);

    const gimbalMat = new THREE.MeshStandardMaterial({
      color: 0x3b4a45,
      roughness: 0.3,
      metalness: 0.85,
    });
    const gimbal = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.016, 10, 28), gimbalMat);
    gimbal.rotation.x = Math.PI / 3;
    virtualGroup.add(gimbal);

    root.add(virtualGroup);

    // --- ESP32-CYD + Dual DHT22 Hardware Module assembly (sensor01 only) ---
    let esp32Group = null;
    if (supportsEsp32) {
      esp32Group = new THREE.Group();
      esp32Group.position.y = 0.72;
      esp32Group.visible = false;

      // Dark green/slate PCB carrier
      const pcb = new THREE.Mesh(
        new THREE.BoxGeometry(0.46, 0.30, 0.04),
        new THREE.MeshStandardMaterial({ color: 0x15352b, roughness: 0.55, metalness: 0.25 })
      );
      pcb.castShadow = true;
      esp32Group.add(pcb);

      // CYD TFT Display screen on front (+Z)
      const screen = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.22, 0.018),
        new THREE.MeshStandardMaterial({
          color: 0x0d2624,
          emissive: COLORS.teal,
          emissiveIntensity: 0.45,
          roughness: 0.15,
          metalness: 0.1,
        })
      );
      screen.position.set(-0.02, 0, 0.026);
      esp32Group.add(screen);

      // Metallic ESP32-WROOM RF shield on back (-Z)
      const shield = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, 0.16, 0.025),
        new THREE.MeshStandardMaterial({ color: 0x8a9994, roughness: 0.25, metalness: 0.88 })
      );
      shield.position.set(0.08, 0.02, -0.028);
      esp32Group.add(shield);

      // Dual DHT22 vented sensor housings mounted on top header pins
      const dhtMat = new THREE.MeshStandardMaterial({
        color: 0xdbe6e3,
        roughness: 0.45,
        metalness: 0.08,
      });
      for (const dx of [-0.11, 0.11]) {
        const pin = new THREE.Mesh(
          new THREE.CylinderGeometry(0.01, 0.01, 0.08, 6),
          gimbalMat
        );
        pin.position.set(dx, 0.18, 0);
        esp32Group.add(pin);

        const dht = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.13, 0.055), dhtMat);
        dht.position.set(dx, 0.26, 0);
        dht.castShadow = true;
        esp32Group.add(dht);
      }

      root.add(esp32Group);
    }

    this.scene.add(root);

    return {
      id,
      root,
      anchorWorld: new THREE.Vector3(x, y + 0.82, z),
      haloRing,
      haloMat,
      nodeLight,
      virtualGroup,
      core,
      coreMat,
      gimbal,
      esp32Group,
      statusColor: COLORS.amber,
      running: false,
    };
  }

  _buildGatewayHub() {
    const THREE = this.THREE;
    const hub = new THREE.Group();
    hub.position.set(0, 4.65, 0);

    // Core anodized hexagonal body
    const body = new THREE.Mesh(
      new THREE.CylinderGeometry(0.46, 0.52, 0.28, 6),
      new THREE.MeshStandardMaterial({
        color: 0x212a28,
        roughness: 0.34,
        metalness: 0.78,
      })
    );
    hub.add(body);

    // Top cap
    const cap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.42, 0.10, 6),
      new THREE.MeshStandardMaterial({
        color: 0x2c3835,
        roughness: 0.3,
        metalness: 0.82,
      })
    );
    cap.position.y = 0.18;
    hub.add(cap);

    // Mosquitto mTLS :8883 luminous ring (emerald)
    const mosqRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.54, 0.022, 10, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.emerald, transparent: true, opacity: 0.85 })
    );
    mosqRing.rotation.x = Math.PI / 2;
    mosqRing.position.y = -0.05;
    hub.add(mosqRing);

    // Mobius HTTPS :8443 luminous ring (steel teal)
    const mobiusRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.48, 0.02, 10, 36),
      new THREE.MeshBasicMaterial({ color: COLORS.teal, transparent: true, opacity: 0.85 })
    );
    mobiusRing.rotation.x = Math.PI / 2;
    mobiusRing.position.y = 0.08;
    hub.add(mobiusRing);

    // Gently rotating orbital telemetry ring
    const orbitRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.76, 0.012, 8, 48),
      new THREE.MeshBasicMaterial({ color: 0x5c8f84, transparent: true, opacity: 0.38 })
    );
    orbitRing.rotation.x = Math.PI / 2.25;
    hub.add(orbitRing);

    const hubLight = new THREE.PointLight(COLORS.teal, 1.1, 4.5, 1.8);
    hubLight.position.y = -0.25;
    hub.add(hubLight);

    this.scene.add(hub);
    this.hub = { group: hub, orbitRing, anchor: new THREE.Vector3(0, 4.55, 0) };
  }

  _buildTrajectoryGuides() {
    const THREE = this.THREE;
    const hubPos = this.hub.anchor;

    for (const id of ['sensor01', 'sensor02b']) {
      const start = this.sensorNodes[id].anchorWorld.clone();
      const mid1 = new THREE.Vector3(start.x * 1.15, 2.75, start.z + 0.15);
      const mid2 = new THREE.Vector3(start.x * 0.55, 4.05, start.z);
      const curve = new THREE.CatmullRomCurve3([start, mid1, mid2, hubPos.clone()]);
      this.curves[id] = curve;

      const pts = curve.getPoints(36);
      const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const lineMat = new THREE.LineBasicMaterial({
        color: id === 'sensor01' ? COLORS.emerald : COLORS.teal,
        transparent: true,
        opacity: 0.16,
      });
      const line = new THREE.Line(lineGeo, lineMat);
      this.scene.add(line);
    }
  }

  _buildControls(OrbitControlsCtor) {
    if (OrbitControlsCtor) {
      this.controls = new OrbitControlsCtor(this.camera, this.renderer.domElement);
      this.controls.target.set(...CAMERA_PRESETS.iso.target);
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.06;
      this.controls.autoRotate = true;
      this.controls.autoRotateSpeed = 0.55;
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
        }, 5200);
      });
      this.controls.update();
    } else {
      this.controls = new FallbackOrbitControls(this.THREE, this.camera, this.renderer.domElement);
      this.controls.target.set(...CAMERA_PRESETS.iso.target);
      this.controls.update(0.016);
    }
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
      temp: typeof s1.temperature === 'number' ? s1.temperature : this.state.sensor01.temp,
      hum: typeof s1.humidity === 'number' ? s1.humidity : this.state.sensor01.hum,
    };
    this.state.sensor02b = {
      running: !!procs.sensor02b?.running,
      temp: typeof s2.temperature === 'number' ? s2.temperature : this.state.sensor02b.temp,
      hum: typeof s2.humidity === 'number' ? s2.humidity : this.state.sensor02b.hum,
    };

    if (this.ready) {
      this._applyStateVisuals();
    }
  }

  _applyStateVisuals() {
    const THREE = this.THREE;
    if (!THREE) return;

    // Update sensor01 geometry mode (virtual vs esp32)
    const n1 = this.sensorNodes.sensor01;
    if (n1 && n1.esp32Group) {
      const isEsp = this.state.mode === 'esp32';
      n1.virtualGroup.visible = !isEsp;
      n1.esp32Group.visible = isEsp;
    }

    // Update sensor status colors
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      const info = this.state[id];
      if (!node || !info) continue;

      let col = COLORS.amber;
      if (info.temp > 60) {
        col = COLORS.coral;
      } else if (info.running) {
        col = COLORS.emerald;
      }

      node.running = info.running;
      node.statusColor = col;
      node.haloMat.color.setHex(col);
      node.nodeLight.color.setHex(col);
      node.coreMat.color.setHex(col);
      node.coreMat.emissive.setHex(col);
      node.coreMat.emissiveIntensity = info.running ? 0.78 : 0.35;
    }

    // Climate-reactive interior lighting (22C cool teal -> 34C warm sunlit amber)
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

    if (this.climateLight) {
      this.climateLight.color.lerp(targetColor, 0.35);
    }
    if (this.climateFill) {
      this.climateFill.color.lerp(targetColor, 0.25);
    }
  }

  pulsePacket(deviceId = 'sensor01') {
    if (!this.ready || !this.THREE) return;
    const id = deviceId === 'sensor02b' ? 'sensor02b' : 'sensor01';
    const curve = this.curves[id];
    if (!curve) return;

    const THREE = this.THREE;
    const color = id === 'sensor01' ? COLORS.emerald : COLORS.teal;

    const group = new THREE.Group();
    const orb = new THREE.Mesh(
      new THREE.SphereGeometry(0.075, 14, 14),
      new THREE.MeshBasicMaterial({ color })
    );
    const glow = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 12, 12),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.32 })
    );
    group.add(orb);
    group.add(glow);

    const start = curve.getPoint(0);
    group.position.copy(start);
    this.scene.add(group);

    this.packets.push({
      mesh: group,
      curve,
      t: 0,
      speed: 0.72 + Math.random() * 0.14,
      color,
    });
  }

  _spawnArrivalRing(color) {
    const THREE = this.THREE;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.45, 0.54, 32),
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
      })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(this.hub.anchor);
    this.scene.add(ring);

    this.arrivalRings.push({ mesh: ring, age: 0, duration: 0.85 });
  }

  setCamera(preset = 'iso') {
    if (!this.ready || !this.THREE) {
      this._pendingPreset = preset;
      return;
    }
    const key = preset === 'reset' ? 'iso' : preset;
    const spec = CAMERA_PRESETS[key] || CAMERA_PRESETS.iso;
    const THREE = this.THREE;

    this._camLerp = {
      pos: new THREE.Vector3(...spec.pos),
      target: new THREE.Vector3(...spec.target),
    };

    if (preset === 'reset' && this.controls) {
      this.controls.autoRotate = true;
    }
  }

  resize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  _animate(now) {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame((t) => this._animate(t));

    const dt = Math.min((now - this._clockLast) / 1000, 0.08);
    this._clockLast = now;
    this._elapsed += dt;

    // Gentle botanical breeze sway
    for (const p of this.plants) {
      p.group.rotation.z = Math.sin(this._elapsed * p.speed + p.phase) * p.amp;
      p.group.rotation.x = Math.cos(this._elapsed * (p.speed * 0.8) + p.phase) * (p.amp * 0.65);
    }

    // Animate sensor nodes & pulsing halos
    for (const id of ['sensor01', 'sensor02b']) {
      const node = this.sensorNodes[id];
      if (!node) continue;

      const pulse = 0.5 + 0.5 * Math.sin(this._elapsed * (node.running ? 3.2 : 1.5));
      node.haloMat.opacity = node.running ? 0.35 + pulse * 0.5 : 0.2 + pulse * 0.25;
      const s = 0.92 + pulse * 0.16;
      node.haloRing.scale.set(s, s, 1);

      if (node.virtualGroup.visible) {
        node.core.rotation.y += dt * (node.running ? 1.3 : 0.45);
        node.gimbal.rotation.z -= dt * (node.running ? 0.9 : 0.3);
        node.virtualGroup.position.y = 0.74 + Math.sin(this._elapsed * 2.1 + (id === 'sensor01' ? 0 : 1.4)) * 0.035;
      }

      // Gentle periodic telemetry pulse while running
      if (node.running) {
        this._autoPulseTimers[id] += dt;
        if (this._autoPulseTimers[id] >= 3.2) {
          this._autoPulseTimers[id] = 0;
          this.pulsePacket(id);
        }
      }
    }

    // Animate Gateway Hub
    if (this.hub) {
      this.hub.group.position.y = 4.65 + Math.sin(this._elapsed * 1.4) * 0.06;
      this.hub.orbitRing.rotation.z += dt * 0.42;
    }

    // Animate in-flight telemetry packets
    for (let i = this.packets.length - 1; i >= 0; i--) {
      const pkt = this.packets[i];
      pkt.t += dt * pkt.speed;
      if (pkt.t >= 1) {
        this.scene.remove(pkt.mesh);
        this._spawnArrivalRing(pkt.color);
        this.packets.splice(i, 1);
      } else {
        const pos = pkt.curve.getPoint(pkt.t);
        pkt.mesh.position.copy(pos);
      }
    }

    // Animate arrival rings
    for (let i = this.arrivalRings.length - 1; i >= 0; i--) {
      const r = this.arrivalRings[i];
      r.age += dt;
      const p = r.age / r.duration;
      if (p >= 1) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mesh.material.dispose();
        this.arrivalRings.splice(i, 1);
      } else {
        const sc = 1 + p * 1.65;
        r.mesh.scale.set(sc, sc, 1);
        r.mesh.material.opacity = (1 - p) * 0.8;
      }
    }

    // Smooth camera preset transition
    if (this._camLerp && this.controls) {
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
      this.controls.update(dt);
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
