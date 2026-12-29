/**
 * Minimal view: a white void that keeps only the devices, message lanes and packets.
 *
 * Every world material is patched with one shared "memory front": a sphere that
 * grows from the greenhouse. Fragments on one side of the front render as the
 * real farm, fragments on the other side as the white construct. The front is
 * broken into triangular cells. The farm breaks away as it passes and stays as
 * a line drawing. The cardboard greenhouse goes; its board and sensors stay.
 */
import * as THREE from 'three';

export const ROLE = { ground: 0, scenery: 1, structure: 2, plant: 3, device: 4, signal: 5, sky: 6, glass: 7 };

const DURATION = 2.1;
const CENTER = new THREE.Vector3(0.4, 1.3, -0.4);
const MAX_R = 150;
const NEAR_R = 8.5;

const shared = {
  uAnS: { value: 0 },          // 0 world, 1 construct, 2 transition
  uAnDir: { value: 1 },        // 1 entering construct, 0 returning to world
  uAnR: { value: 0 },
  uAnC: { value: CENTER },
  uAnT: { value: 0 },
};

const FIELD = /* glsl */ `
uniform float uAnS, uAnDir, uAnR, uAnT;
uniform vec3 uAnC;
float anHash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float anBand(float d){ return 0.55 + d * 0.16; }
// xy: cell id, z: distance to nearest cell edge (0 at the edge)
vec3 anTri(vec3 p, float size){
  vec2 q = vec2(p.x + p.z * 0.62, p.y + p.z * 0.78 - p.x * 0.31) / size;
  vec2 s = vec2(q.x - q.y * 0.57735, q.y * 1.1547);
  vec2 i = floor(s), f = fract(s);
  float up = step(1.0, f.x + f.y);
  vec2 g = mix(f, 1.0 - f, up);
  return vec3(i + up * 0.37, min(min(g.x, g.y), 1.0 - g.x - g.y));
}
`;

const VERT_HEAD = /* glsl */ `
varying vec3 vAnW;
uniform float uAnRole;
` + FIELD;

const VERT_PROJECT = /* glsl */ `
vec4 mvPosition = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  mvPosition = instanceMatrix * mvPosition;
#endif
vec4 anW = modelMatrix * mvPosition;
vAnW = anW.xyz;
if (uAnS > 1.5 && uAnRole < 5.5) {
  float d = distance(anW.xyz, uAnC);
  float k = (d - uAnR) / (0.55 * anBand(d));
  float g = exp(-k * k);
  float slice = floor(anW.y * 6.0) + floor(uAnT * 22.0);
  float j = anHash(vec2(slice, 3.1)) - 0.5;
  float lift = anHash(floor(anW.xz * 2.5) + 7.0);
  anW.y += g * lift * (uAnRole < 0.5 ? 0.22 : 0.42);
  if (uAnRole > 0.5) anW.xz += g * j * vec2(0.34, 0.2);
}
mvPosition = viewMatrix * anW;
gl_Position = projectionMatrix * mvPosition;
`;

const FRAG_HEAD = /* glsl */ `
varying vec3 vAnW;
uniform float uAnRole;
` + FIELD + /* glsl */ `
const vec3 AN_VOID = vec3(0.949, 0.953, 0.957);
float anLine(vec2 p, float w){
  vec2 g = abs(fract(p - 0.5) - 0.5) / fwidth(p);
  return 1.0 - min(min(g.x, g.y) / w, 1.0);
}
vec4 anConstruct(vec4 src){
  float dist = distance(cameraPosition, vAnW);
  float haze = 1.0 - exp(-pow(dist * 0.040, 2.2));
  vec3 n = normalize(cross(dFdx(vAnW), dFdy(vAnW)));
  float lit = 0.5 + 0.5 * dot(n, normalize(vec3(-0.45, 0.8, 0.4)));
  vec4 o;
  if (uAnRole < 0.5) {
    float fine = anLine(vAnW.xz * 2.0, 1.0) * (1.0 - smoothstep(5.0, 15.0, dist));
    float major = anLine(vAnW.xz * 0.4, 1.25) * (1.0 - smoothstep(16.0, 42.0, dist));
    vec3 c = AN_VOID;
    c = mix(c, vec3(0.800, 0.818, 0.835), fine * 0.62);
    c = mix(c, vec3(0.610, 0.640, 0.670), major * 0.80);
    float r = length(vAnW.xz - uAnC.xz);
    float ping = fract(uAnT * 0.10) * 26.0;
    c = mix(c, vec3(0.56, 0.62, 0.68), (1.0 - smoothstep(0.0, 0.30, abs(r - ping))) * 0.28 * (1.0 - ping / 26.0));
    o = vec4(mix(c, AN_VOID, haze), 1.0);
  } else if (uAnRole > 5.5 && uAnRole < 6.5) {
    float h = clamp(vAnW.y / 60.0, 0.0, 1.0);
    o = vec4(mix(AN_VOID, vec3(0.868, 0.884, 0.900), h), 1.0);
  } else if (uAnRole > 4.5 && uAnRole < 5.5) {
    vec3 c = src.rgb;
    float lo = min(c.r, min(c.g, c.b)), hi = max(c.r, max(c.g, c.b));
    if (lo > 0.80) c = vec3(0.086, 0.094, 0.106);
    else c = pow(clamp(mix(vec3(hi), c, 1.75), 0.0, 1.0), vec3(1.55)) * 0.86;
    o = vec4(c, clamp(src.a * 1.75, 0.0, 1.0));
  } else if (uAnRole > 3.5) o = vec4(mix(vec3(0.115, 0.128, 0.145), vec3(0.335, 0.360, 0.390), lit), 1.0);
  else if (uAnRole > 2.5) o = vec4(mix(mix(vec3(0.58, 0.62, 0.62), vec3(0.88, 0.90, 0.89), lit), AN_VOID, haze), 1.0);
  else o = vec4(mix(mix(vec3(0.775, 0.79, 0.805), vec3(0.965, 0.968, 0.972), lit), AN_VOID, haze), 1.0);
  return o;
}
`;

// Once the Minimal view has settled, its flat colours replace the lit result, so skip the lighting.
const FRAG_EARLY = /* glsl */ `
if (uAnS > 0.5 && uAnS < 1.5 && (uAnRole < 4.5 || uAnRole > 5.5)) {
  if ((uAnRole > 0.5 && uAnRole < 3.5) || uAnRole > 6.5) discard;
  gl_FragColor = anConstruct(vec4(0.0, 0.0, 0.0, 1.0));
  return;
}
`;

const FRAG_TAIL = /* glsl */ `
if (uAnS > 0.5) {
  bool ghost = (uAnRole > 0.5 && uAnRole < 3.5) || uAnRole > 6.5;
  if (uAnS < 1.5) {
    if (ghost) discard;
    gl_FragColor = anConstruct(gl_FragColor);
  } else {
    float d = distance(vAnW, uAnC);
    float band = anBand(d);
    vec3 tri = anTri(vAnW, d < 7.0 ? 0.34 : (d < 26.0 ? 1.2 : 7.0));
    float h = anHash(tri.xy);
    float k = (d + (h - 0.5) * band * 1.5 - uAnR) / band;
    float inside = step(k, 0.0);
    float m = mix(1.0 - inside, inside, uAnDir);
    bool solid = uAnRole < 0.5 || (uAnRole > 4.5 && uAnRole < 6.5);
    if (!solid && abs(k) < 0.20 && h > 0.45) discard;
    if (m > 0.5) {
      if (ghost && abs(k) > 0.7 + h * 2.6) discard;
      gl_FragColor = anConstruct(gl_FragColor);
    }
    float glow = exp(-k * k * 7.0);
    float wire = 1.0 - smoothstep(0.0, 0.055, tri.z);
    vec3 ice = mix(vec3(0.80, 0.91, 1.0), vec3(0.38, 0.47, 0.56), m);
    if (uAnRole < 4.5 || uAnRole > 5.5) {
      gl_FragColor.rgb = mix(gl_FragColor.rgb, ice, glow * (wire * 0.95 + 0.20));
      gl_FragColor.a = max(gl_FragColor.a, glow * wire * 0.8);
    }
  }
}
`;

export function patchMaterial(mat, role) {
  if (!mat || mat.userData.anRole != null) return mat;
  mat.userData.anRole = role;
  const noPoint = mat.userData.noPoint; // far farm surfaces: no point light reaches them
  const own = mat.onBeforeCompile; // the screen-width cap of the data arcs
  mat.onBeforeCompile = (shader) => {
    own.call(mat, shader);
    if (noPoint) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>',
        THREE.ShaderChunk.lights_fragment_begin.replace('( NUM_POINT_LIGHTS > 0 )', '0'));
    }
    Object.assign(shader.uniforms, shared, { uAnRole: { value: role } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_HEAD)
      .replace('#include <project_vertex>', VERT_PROJECT);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + FRAG_EARLY)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + FRAG_TAIL);
  };
  const key = noPoint ? 'minimal-v4-far' : mat.userData.capped ? 'minimal-v4-capped' : 'minimal-v4';
  mat.customProgramCacheKey = () => key;
  mat.needsUpdate = true;
  return mat;
}

// Line drawing of the construct view; "far" sets how soon the lines fade with distance
function edgeMaterial(color, opacity, far) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uCol: { value: new THREE.Color(color) }, uOp: { value: opacity }, uFar: { value: far } },
    transparent: true,
    depthWrite: false,
    vertexShader: 'varying vec3 vAnW;' + FIELD + /* glsl */ `
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        vAnW = w.xyz;
        if (uAnS > 1.5) {
          float d = distance(w.xyz, uAnC);
          float k = (d - uAnR) / (0.7 * anBand(d));
          w.y += exp(-k * k) * anHash(floor(w.xz * 3.0)) * 0.5;
        }
        gl_Position = projectionMatrix * viewMatrix * w;
        gl_Position.z -= 0.0006 * gl_Position.w;
      }`,
    fragmentShader: 'varying vec3 vAnW; uniform vec3 uCol; uniform float uOp, uFar;' + FIELD + /* glsl */ `
      void main(){
        float a = uOp;
        vec3 c = uCol;
        if (uAnS > 1.5) {
          float d = distance(vAnW, uAnC);
          float k = (d - uAnR) / anBand(d);
          float inside = 1.0 - smoothstep(-0.25, 0.35, k);
          float glow = exp(-k * k * 3.0);
          a = max(uOp * mix(1.0 - inside, inside, uAnDir), glow * 0.95);
          c = mix(c, vec3(0.80, 0.91, 1.0), glow * 0.75);
        }
        a *= exp(-pow(distance(cameraPosition, vAnW) * uFar, 3.0));
        if (a < 0.01) discard;
        gl_FragColor = vec4(c, a);
      }`,
  });
}

// The board with the sensors is the main drawing; the farm stays light and fades sooner than its colour suggests
const MODEL_LINES = {
  [ROLE.device]: [0x16181b, 1.0],
};
const FARM_LINES = {
  [ROLE.ground]: [0xc3cad0, 0.5],
  [ROLE.scenery]: [0xa7b0b8, 0.6],
  [ROLE.structure]: [0x8b959e, 0.75],
  [ROLE.plant]: [0xaab5b4, 0.55],
  [ROLE.glass]: [0xb4bec7, 0.5],
};

function fragmentField(count, geometry, { spread, size, rise, streak }) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = geometry.index;
  geo.setAttribute('position', geometry.attributes.position);
  const base = new Float32Array(count * 3);
  const rnd = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r = 0.6 + Math.pow(Math.random(), 0.75) * spread;
    const a = Math.random() * Math.PI * 2;
    base[i * 3] = CENTER.x + Math.cos(a) * r;
    base[i * 3 + 1] = Math.random() * Math.random() * (streak ? 0.4 : 4.4);
    base[i * 3 + 2] = CENTER.z + Math.sin(a) * r;
    for (let c = 0; c < 4; c++) rnd[i * 4 + c] = Math.random();
  }
  geo.setAttribute('aBase', new THREE.InstancedBufferAttribute(base, 3));
  geo.setAttribute('aRnd', new THREE.InstancedBufferAttribute(rnd, 4));
  geo.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSize: { value: size }, uRise: { value: rise }, uStreak: { value: streak ? 1 : 0 } },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aBase; attribute vec4 aRnd;
      uniform float uSize, uRise, uStreak;
      varying float vA; varying float vTone; varying float vSide;
      ` + FIELD + /* glsl */ `
      mat3 rot(vec3 a){
        vec3 s = sin(a), c = cos(a);
        return mat3(c.y*c.z, c.y*s.z, -s.y, s.x*s.y*c.z-c.x*s.z, s.x*s.y*s.z+c.x*c.z, s.x*c.y, c.x*s.y*c.z+s.x*s.z, c.x*s.y*s.z-s.x*c.z, c.x*c.y);
      }
      void main(){
        float d = distance(aBase, uAnC);
        float life = 0.0; vec3 p = position; vec3 w = aBase;
        if (uAnS > 1.5) {
          float k = (uAnR - d + (aRnd.x - 0.5) * 1.6) / (1.5 + d * 0.30);
          float ph = clamp(k * 0.5 + 0.5, 0.0, 1.0);
          life = sin(ph * 3.14159);
          float travel = mix(1.0 - ph, ph, uAnDir);
          w.y += travel * uRise * (0.35 + aRnd.y);
          w.xz += normalize(aBase.xz - uAnC.xz + 1e-3) * travel * (0.5 - uStreak * 0.5) * aRnd.z;
        }        if (uStreak > 0.5) {
          p = vec3(position.x * uSize, (position.y + 0.5) * (0.7 + aRnd.y * 2.6) * life, 0.0);
          vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
          w += right * p.x + vec3(0.0, p.y, 0.0);
        } else {
          p = rot(aRnd.xyz * 6.28 + uAnT * (aRnd.zxy - 0.5) * (uAnS > 1.5 ? 4.2 : 0.35)) * position * uSize * (0.35 + aRnd.w) * life;
          w += p;
        }
        vA = life; vTone = aRnd.z;
        vSide = uAnS > 1.5 ? mix(step(uAnR, d), step(d, uAnR), uAnDir) : 1.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      varying float vA; varying float vTone; varying float vSide; uniform float uStreak;
      void main(){
        if (vA < 0.02) discard;
        vec3 onDark = mix(vec3(0.72, 0.84, 0.95), vec3(1.0), vTone);
        vec3 onLight = mix(vec3(0.46, 0.52, 0.58), vec3(0.86, 0.885, 0.91), vTone);
        gl_FragColor = vec4(mix(onDark, onLight, vSide), vA * (uStreak > 0.5 ? 0.62 : 0.90));
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return mesh;
}

export class MinimalLayer {
  constructor(host) {
    this.host = host;
    this.on = false;
    this.edges = [];
    this.fields = [];
    this.ghosts = [];
    this.trans = null;
    this.baseFov = host.camera.fov;
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  }

  /**
   * drawings: [{ group, lines, main }] come with their own line segments; every other device gets the edges of its meshes.
   */
  *build(roleOf, drawings) {
    const deviceLine = edgeMaterial(0x16181b, 1.0, 0.03);
    const drawn = new Set();
    for (const { group } of drawings) group.traverse((o) => drawn.add(o));
    const cache = new Map();
    let fadeLine = null; // lines of a device that fades in and out (the External Client)
    const meshes = [];
    this.host.scene.traverse((o) => { if (o.isMesh) meshes.push(o); });
    for (const mesh of meshes) {
      const role = roleOf(mesh);
      patchMaterial(mesh.material, role);
      if ([ROLE.scenery, ROLE.structure, ROLE.plant, ROLE.glass].includes(role)) this.ghosts.push(mesh);
      if (role !== ROLE.device || mesh.isInstancedMesh || drawn.has(mesh)) continue;
      let geo = cache.get(mesh.geometry.uuid);
      if (!geo) {
        geo = new THREE.EdgesGeometry(mesh.geometry, 24);
        cache.set(mesh.geometry.uuid, geo);
      }
      const fade = mesh.material.userData.clientFade;
      if (fade && !fadeLine) {
        fadeLine = edgeMaterial(0x16181b, 1.0, 0.03);
        fadeLine.uniforms.uOp = fade;
      }
      this._addLines(mesh, geo, fade ? fadeLine : deviceLine);
      yield;
    }
    const shades = new Map();
    for (const { group, lines, main } of drawings) {
      for (const { geometry, role } of lines) {
        const table = main ? MODEL_LINES : FARM_LINES;
        const [color, opacity] = table[role];
        const key = [color, opacity].join();
        if (!shades.has(key)) shades.set(key, edgeMaterial(color, opacity, main ? 0.02 : 0.026));
        this._addLines(group, geometry, shades.get(key));
        yield;
      }
    }
    const tri = new THREE.BufferGeometry();
    tri.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.29, 0, 0.5, -0.29, 0, 0, 0.58, 0]), 3));
    this.fields.push(
      fragmentField(1500, tri, { spread: 15, size: 0.24, rise: 2.2, streak: false }),
      fragmentField(260, new THREE.PlaneGeometry(1, 1), { spread: 13, size: 0.014, rise: 3.0, streak: true }),
    );
    for (const f of this.fields) { f.visible = false; this.host.scene.add(f); }

    this.flash = document.createElement('div');
    this.flash.className = 'minimal-flash';
    this.host.container.appendChild(this.flash);
  }

  _addLines(parent, geometry, material) {
    const line = new THREE.LineSegments(geometry, material);
    line.visible = false;
    line.renderOrder = 4;
    line.matrixAutoUpdate = false;
    parent.add(line);
    this.edges.push(line);
  }

  set(on, { instant = false } = {}) {
    on = Boolean(on);
    if (this.trans) {
      if (on !== this.on) { this.trans.v *= -1; this.on = on; this._tag(); }
      return;
    }
    if (on === this.on) return;
    this.on = on;
    this._tag();
    if (instant) { this._settle(); return; }
    this.trans = { p: 0, v: 1 / (this.reduced?.matches ? 0.5 : DURATION), startOn: !on };
    shared.uAnDir.value = on ? 1 : 0;
    shared.uAnS.value = 2;
    this._show(true);
  }

  _tag() { this.host.container.dataset.view = this.on ? 'minimal' : 'world'; }

  _show(v) {
    for (const l of this.edges) l.visible = v;
    for (const f of this.fields) f.visible = v && Boolean(this.trans);
    for (const g of this.ghosts) g.visible = !this.settledOn;
  }

  _settle() {
    this.trans = null;
    shared.uAnS.value = this.on ? 1 : 0;
    this._show(this.on);
    this.flash.style.opacity = '0';
    this.host.camera.fov = this.baseFov;
    this.host.camera.updateProjectionMatrix();
  }

  /** True once the Minimal view is fully in place. */
  get settledOn() { return this.on && !this.trans; }

  /** Construct amount at the glasshouse, 0..1. */
  get amount() {
    if (!this.trans) return this.on ? 1 : 0;
    const a = THREE.MathUtils.smoothstep(this.trans.p, 0.05, 0.42);
    return shared.uAnDir.value ? a : 1 - a;
  }

  update(dt) {
    shared.uAnT.value += dt;
    const t = this.trans;
    if (!t) return;
    t.p += t.v * dt;
    if (t.p >= 1 || t.p <= 0) { this._settle(); return; }
    const split = 0.62;
    shared.uAnR.value = t.p < split
      ? NEAR_R * Math.pow(t.p / split, 1.35)
      : NEAR_R * Math.exp(((t.p - split) / (1 - split)) * Math.log(MAX_R / NEAR_R));
    const kick = Math.sin(Math.PI * Math.min(1, t.p * 1.1));
    this.host.camera.fov = this.baseFov + 5.5 * kick * kick;
    this.host.camera.updateProjectionMatrix();
    const pass = (t.p - 0.66) / 0.10;
    this.flash.style.opacity = (0.42 * Math.exp(-pass * pass)).toFixed(3);
  }
}
