import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  CHECKPOINTS,
  LAKE_CENTER,
  LAKE_RX,
  LAKE_RZ,
  LAKE_Y,
  ROAD_HALF_WIDTH,
  ROAD_SAMPLES,
  WORLD_RADIUS,
  getSpawnTransform,
  sampleWorld,
} from './terrain.js';
import { createCarState, HANDLING_TUNES, stepCarPhysics, SURFACE_PARAMS } from './physics.js';
import { RallyAudio } from './audio.js';

// Weather / lighting presets with real HDRI IBL intensity control
const WEATHER_MODES = [
  {
    id: 'day',
    label: 'ALPINE DAY',
    useHdriBg: true,
    envIntensity: 1.05,
    skyTop: 0x3b6ca8,
    skyBottom: 0xd9e8f6,
    fogColor: 0xcfe0f0,
    fogDensity: 0.0022,
    sunColor: 0xfff5e4,
    sunIntensity: 2.45,
    sunPos: [120, 140, 80],
    hemiSky: 0xdcecff,
    hemiGround: 0x5c7288,
    hemiIntensity: 0.95,
    headlightIntensity: 0.0,
    flareOpacity: 0.0,
    snowCountSpeed: 1.0,
    exposure: 1.02,
  },
  {
    id: 'twilight',
    label: 'BLUE HOUR',
    useHdriBg: false,
    envIntensity: 0.42,
    skyTop: 0x0f2140,
    skyBottom: 0xdc937a,
    fogColor: 0x2b415f,
    fogDensity: 0.0033,
    sunColor: 0xffb182,
    sunIntensity: 1.35,
    sunPos: [-150, 42, -120],
    hemiSky: 0x6f94c4,
    hemiGround: 0x1c2b3e,
    hemiIntensity: 0.58,
    headlightIntensity: 38,
    flareOpacity: 0.68,
    snowCountSpeed: 1.35,
    exposure: 1.12,
  },
  {
    id: 'blizzard',
    label: 'BLIZZARD NIGHT',
    useHdriBg: false,
    envIntensity: 0.22,
    skyTop: 0x050b14,
    skyBottom: 0x16263b,
    fogColor: 0x111d2d,
    fogDensity: 0.0056,
    sunColor: 0x9abbe8,
    sunIntensity: 0.50,
    sunPos: [60, 110, -90],
    hemiSky: 0x354d6e,
    hemiGround: 0x0a111a,
    hemiIntensity: 0.34,
    headlightIntensity: 78,
    flareOpacity: 0.95,
    snowCountSpeed: 2.2,
    exposure: 1.22,
  },
];

const CAMERA_MODES = ['CHASE', 'RALLY', 'HOOD', 'ORBIT'];
const TUNE_KEYS = ['grip', 'rally', 'drift'];
const DASH_KEYS = Object.keys(SNAPPY_DASHES);
const DASH_LABELS = {
  snap_whip_36: 'WHIP 36',
  snap_apex_35: 'APEX 35',
  snap_bolt_40: 'BOLT 40',
  snap_punch_38: 'PUNCH 38',
  snap_drift_37: 'DRIFT 37',
  snap_flow_39: 'FLOW 39',
};

// DOM refs
const canvas = document.getElementById('game-canvas');
const titleOverlay = document.getElementById('title-overlay');
const hud = document.getElementById('hud');
const assetStatus = document.getElementById('asset-status');
const speedEl = document.getElementById('hud-speed');
const gearEl = document.getElementById('hud-gear');
const rpmFill = document.getElementById('rpm-fill');
const boostFill = document.getElementById('boost-fill');
const surfEl = document.getElementById('hud-surface');
const scoreEl = document.getElementById('hud-score');
const bestEl = document.getElementById('hud-best');
const cpEl = document.getElementById('hud-cp');
const driftBanner = document.getElementById('drift-banner');
const driftLiveEl = document.getElementById('drift-live');
const driftMultEl = document.getElementById('drift-mult');
const btnWeather = document.getElementById('btn-weather');
const btnTune = document.getElementById('btn-tune');
const btnDash = document.getElementById('btn-dash');
const btnCamera = document.getElementById('btn-camera');
const btnAudio = document.getElementById('btn-audio');
const btnReset = document.getElementById('btn-reset');
const minimap = document.getElementById('minimap');
const mmCtx = minimap.getContext('2d');

// Game state
let started = false;
let weatherIdx = 0;
let camIdx = 0;
let tuneKey = 'rally';
let dashIdx = 0;
let orbitAngle = 0.65;
const audio = new RallyAudio();

const spawn = getSpawnTransform();
const car = createCarState(spawn);

// WebGL2 Renderer with ACES Filmic tone mapping & PMREM HDRI support
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = WEATHER_MODES[0].exposure;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(WEATHER_MODES[0].fogColor, WEATHER_MODES[0].fogDensity);

const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.2, 1200);
camera.position.set(spawn.x - 10, spawn.y + 4.5, spawn.z - 12);

// Texture loader helpers (with crisp anisotropy & repeat wrapping)
const texLoader = new THREE.TextureLoader();
const maxAniso = Math.min(4, renderer.capabilities.getMaxAnisotropy());
function loadTiledTex(url, rx, ry, isColor = true) {
  const t = texLoader.load(url);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = maxAniso;
  if (isColor) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Poly Haven CC0 PBR snow/asphalt/rock textures
const snowDiff = loadTiledTex('./textures/snow/snow_diff.webp', 36, 36, true);
const snowNor = loadTiledTex('./textures/snow/snow_nor.webp', 36, 36, false);
const snowRough = loadTiledTex('./textures/snow/snow_rough.webp', 36, 36, false);

const roadDiff = loadTiledTex('./textures/snow/asphalt_snow_diff.webp', 1, 1, true);
const roadNor = loadTiledTex('./textures/snow/asphalt_snow_nor.webp', 1, 1, false);
const roadRough = loadTiledTex('./textures/snow/asphalt_snow_rough.webp', 1, 1, false);

const rockDiff = loadTiledTex('./textures/snow/rock_diff.webp', 6, 3, true);
const rockNor = loadTiledTex('./textures/snow/rock_nor.webp', 6, 3, false);

// Poly Haven CC0 real 360° snow-mountain HDRI for razor-sharp car paint & black-ice reflections
let hdriEnvTex = null;
const pmrem = new THREE.PMREMGenerator(renderer);
pmrem.compileEquirectangularShader();
new RGBELoader().load(
  './textures/snow/horn_koppe_snow_1k.hdr',
  (hdr) => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    hdriEnvTex = pmrem.fromEquirectangular(hdr).texture;
    scene.environment = hdriEnvTex;
    applyWeather(weatherIdx);
    hdr.dispose();
  },
  undefined,
  () => {
    // Graceful sky dome fallback if HDR fails
  }
);

// Sky gradient dome (visible in Blue Hour / Blizzard Night and HDRI fallback)
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    topColor: { value: new THREE.Color(WEATHER_MODES[0].skyTop) },
    bottomColor: { value: new THREE.Color(WEATHER_MODES[0].skyBottom) },
  },
  vertexShader: `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 bottomColor;
    varying vec3 vWorldPos;
    void main() {
      float h = normalize(vWorldPos).y;
      float t = smoothstep(-0.06, 0.58, h);
      gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
    }
  `,
});
const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(780, 28, 18), skyMat);
scene.add(skyMesh);

// Lighting
const hemiLight = new THREE.HemisphereLight(0xdcecff, 0x5c7288, 0.95);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.45);
sunLight.position.set(120, 140, 80);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 220;
const sBound = 28;
sunLight.shadow.camera.left = -sBound;
sunLight.shadow.camera.right = sBound;
sunLight.shadow.camera.top = sBound;
sunLight.shadow.camera.bottom = -sBound;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.03;
scene.add(sunLight);
scene.add(sunLight.target);

// Shared soft radial glow texture (used for snowflakes, tire spray plumes, and headlight/taillight halos)
function createGlowTex(inner = 'rgba(255,255,255,1)', mid = 'rgba(235,246,255,0.55)') {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const gCtx = c.getContext('2d');
  const g = gCtx.createRadialGradient(32, 32, 1, 32, 32, 31);
  g.addColorStop(0, inner);
  g.addColorStop(0.32, mid);
  g.addColorStop(1, 'rgba(255,255,255,0)');
  gCtx.fillStyle = g;
  gCtx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
const softParticleTex = createGlowTex('rgba(255,255,255,1)', 'rgba(240,248,255,0.68)');
const whiteFlareTex = createGlowTex('rgba(255,255,255,0.95)', 'rgba(195,230,255,0.42)');
const redFlareTex = createGlowTex('rgba(255,90,65,0.92)', 'rgba(235,38,24,0.34)');

// Procedural ice-crack sheen texture for the frozen glacial lake
function createIceTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const g = c.getContext('2d');
  g.fillStyle = '#4e7e9d';
  g.fillRect(0, 0, 512, 512);
  let s = 4201;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 90; i++) {
    const x = rnd() * 512, y = rnd() * 512, r = 18 + rnd() * 68;
    const gr = g.createRadialGradient(x, y, 2, x, y, r);
    gr.addColorStop(0, `rgba(195,232,250,${(0.08 + rnd() * 0.14).toFixed(2)})`);
    gr.addColorStop(1, 'rgba(70,120,152,0)');
    g.fillStyle = gr;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = 'rgba(235,248,255,0.42)';
  for (let i = 0; i < 28; i++) {
    g.lineWidth = 0.6 + rnd() * 1.4;
    let x = rnd() * 512, y = rnd() * 512;
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (rnd() - 0.5) * 90; y += (rnd() - 0.5) * 90; g.lineTo(x, y); }
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 3);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// 1. PBR alpine snow valley terrain with rocky slope vertex tinting
function buildTerrain() {
  const size = WORLD_RADIUS * 2.3;
  const segs = 128;
  const geom = new THREE.PlaneGeometry(size, size, segs, segs);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampleWorld(x, z).height);
  }
  geom.computeVertexNormals();

  // Slope-aware snow-to-granite blending (flat = sparkling snow, steep ridges = cold Rockies rock)
  const norm = geom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const ny = norm.getY(i);
    const rockMix = Math.max(0, Math.min(1, (0.88 - ny) * 4.5 + (y - 24) * 0.025));
    const r = 0.96 * (1 - rockMix) + 0.34 * rockMix;
    const g = 0.98 * (1 - rockMix) + 0.39 * rockMix;
    const b = 1.00 * (1 - rockMix) + 0.46 * rockMix;
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: snowDiff,
    normalMap: snowNor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: snowRough,
    roughness: 0.78,
    metalness: 0.02,
    envMapIntensity: 0.0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// 2. Smooth extruded UV-mapped asphalt ribbon road mesh (kills jagged grid-colored road edges!)
function buildAsphaltRoadRibbon() {
  const n = ROAD_SAMPLES.length;
  const halfW = ROAD_HALF_WIDTH + 0.3;
  const positions = [];
  const uvs = [];
  const indices = [];
  let distAcc = 0;

  for (let i = 0; i <= n; i++) {
    const s = ROAD_SAMPLES[i % n];
    if (i > 0) {
      const prev = ROAD_SAMPLES[(i - 1) % n];
      distAcc += Math.hypot(s.x - prev.x, s.z - prev.z);
    }
    const rx = s.tz;
    const rz = -s.tx;
    // Slight crown + banked shoulder skirt sunk slightly at outer lip
    const rowPts = [
      [-halfW - 2.6, -0.35, 0.0],
      [-halfW, 0.06, 0.14],
      [0.0, 0.12, 0.50],
      [halfW, 0.06, 0.86],
      [halfW + 2.6, -0.35, 1.0],
    ];
    for (const [lat, dy, u] of rowPts) {
      positions.push(s.x + rx * lat, s.y + dy, s.z + rz * lat);
      uvs.push(u * 1.4, distAcc * 0.14);
    }
  }

  const cols = 5;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < cols - 1; j++) {
      const a = i * cols + j;
      const b = a + 1;
      const c = (i + 1) * cols + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const roadMat = new THREE.MeshStandardMaterial({
    map: roadDiff,
    normalMap: roadNor,
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughnessMap: roadRough,
    roughness: 0.56,
    metalness: 0.12,
    envMapIntensity: 1.25,
    color: 0xaab4c0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const roadMesh = new THREE.Mesh(geo, roadMat);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);

  // Subtle dashed alpine center stripe hovering cleanly above the plowed road crown
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe6e4d2, transparent: true, opacity: 0.72, depthWrite: false });
  const stripeGeo = new THREE.PlaneGeometry(0.28, 3.6);
  stripeGeo.rotateX(-Math.PI / 2);
  const dashes = new THREE.InstancedMesh(stripeGeo, stripeMat, Math.floor(n / 2));
  const dum = new THREE.Object3D();
  let di = 0;
  for (let i = 0; i < n && di < dashes.count; i += 2) {
    const s = ROAD_SAMPLES[i];
    dum.position.set(s.x, s.y + 0.145, s.z);
    dum.rotation.set(0, Math.atan2(s.tx, s.tz), 0);
    dum.updateMatrix();
    dashes.setMatrixAt(di++, dum.matrix);
  }
  scene.add(dashes);
}

// 3. Glossy HDRI-reflective frozen glacial lake with ice cracks
function buildFrozenLakeOverlay() {
  const geo = new THREE.CircleGeometry(1, 56);
  geo.rotateX(-Math.PI / 2);
  geo.scale(LAKE_RX * 0.99, 1, LAKE_RZ * 0.99);
  const iceTex = createIceTexture();
  const mat = new THREE.MeshStandardMaterial({
    map: iceTex,
    color: 0x9cd8f5,
    roughness: 0.08,
    metalness: 0.25,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.86,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(LAKE_CENTER.x, LAKE_Y + 0.10, LAKE_CENTER.z);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// 4. Jagged Canadian Rockies massifs with seamless granite-to-snow elevation blending (no flat cone seams!)
function buildMountainRing() {
  const group = new THREE.Group();
  const peakMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: rockDiff,
    normalMap: rockNor,
    normalScale: new THREE.Vector2(1.2, 1.2),
    roughness: 0.88,
    envMapIntensity: 0.0,
  });

  for (let i = 0; i < 24; i++) {
    const ang = (i / 24) * Math.PI * 2;
    const dist = 340 + Math.sin(i * 3.7) * 44;
    const height = 105 + (Math.sin(i * 2.1) * 0.5 + 0.5) * 115;
    const radius = 105 + (Math.cos(i * 1.7) * 0.5 + 0.5) * 58;

    const geo = new THREE.CylinderGeometry(4 + (i % 3) * 3, radius, height, 14, 6, false);
    const pos = geo.attributes.position;
    const cols = new Float32Array(pos.count * 3);
    for (let v = 0; v < pos.count; v++) {
      let x = pos.getX(v);
      let y = pos.getY(v);
      let z = pos.getZ(v);
      const t = (y + height * 0.5) / height; // 0=base, 1=peak
      const ridgeNoise = 1.0 + Math.sin(Math.atan2(z, x) * 5.0 + i * 1.7) * 0.16 * (1 - t * 0.5) + Math.cos(t * 7.0 + i) * 0.08;
      x *= ridgeNoise;
      z *= ridgeNoise;
      pos.setXYZ(v, x, y, z);

      // Smooth noisy snowline transitioning seamlessly from dark alpine granite -> bright snow
      const snowLine = 0.40 + Math.sin(Math.atan2(z, x) * 4.0 + i * 0.9) * 0.11;
      const snowMix = Math.max(0, Math.min(1, (t - snowLine) / 0.22));
      cols[v * 3] = 0.36 * (1 - snowMix) + 0.94 * snowMix;
      cols[v * 3 + 1] = 0.40 * (1 - snowMix) + 0.96 * snowMix;
      cols[v * 3 + 2] = 0.47 * (1 - snowMix) + 1.00 * snowMix;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
    geo.computeVertexNormals();

    const peak = new THREE.Mesh(geo, peakMat);
    peak.position.set(Math.cos(ang) * dist, height * 0.26 - 18, Math.sin(ang) * dist);
    peak.rotation.y = i * 1.1;
    group.add(peak);
  }
  scene.add(group);
}

// 5. Wooden rally checkpoint arches with glowing beacon lamps
const checkpointRings = [];
function buildCheckpointArches() {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x452b18, roughness: 0.88 });
  const bannerMat = new THREE.MeshStandardMaterial({ color: 0xd93829, emissive: 0x55120c, roughness: 0.45 });
  const activeMat = new THREE.MeshStandardMaterial({ color: 0x38c982, emissive: 0x1a7f4e, emissiveIntensity: 1.8, roughness: 0.25 });

  CHECKPOINTS.forEach((cp, idx) => {
    const g = new THREE.Group();
    g.position.set(cp.x, cp.y, cp.z);
    g.rotation.y = Math.atan2(cp.tx, cp.tz);

    const halfW = ROAD_HALF_WIDTH + 1.4;
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.48, 5.8, 0.48), woodMat);
    leftPost.position.set(-halfW, 2.9, 0);
    leftPost.castShadow = true;
    const rightPost = leftPost.clone();
    rightPost.position.x = halfW;

    const beam = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.9, 0.9, 0.56), idx === car.nextCheckpoint ? activeMat : bannerMat);
    beam.position.set(0, 5.5, 0);
    beam.castShadow = true;

    g.add(leftPost, rightPost, beam);
    scene.add(g);
    checkpointRings.push({ beam, bannerMat, activeMat, id: idx });
  });
}

// 6. Scatter Canada Snow props (uses HQ branching AlpinePine + SnowBoulder + TrailPost GLB)
const propGroup = new THREE.Group();
scene.add(propGroup);

function buildProceduralPine() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.30, 3.2, 6), new THREE.MeshStandardMaterial({ color: 0x3d2618, roughness: 0.92 }));
  trunk.position.y = 1.6;
  trunk.castShadow = true;
  g.add(trunk);
  const needleMat = new THREE.MeshStandardMaterial({ color: 0x133827, roughness: 0.82 });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xe6f0fa, roughness: 0.62 });
  [[2.1, 2.2, 2.7], [3.5, 1.75, 2.3], [4.7, 1.25, 1.9]].forEach(([y, r, h]) => {
    const n = new THREE.Mesh(new THREE.ConeGeometry(r, h, 8), needleMat);
    n.position.y = y + h * 0.5;
    n.castShadow = true;
    g.add(n);
    const s = new THREE.Mesh(new THREE.ConeGeometry(r * 0.62, h * 0.42, 8), snowMat);
    s.position.y = y + h * 0.78;
    g.add(s);
  });
  return g;
}

function buildProceduralPost() {
  const g = new THREE.Group();
  const wood = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 0.16), new THREE.MeshStandardMaterial({ color: 0x452b18, roughness: 0.86 }));
  wood.position.y = 0.62;
  const ref = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.19), new THREE.MeshStandardMaterial({ color: 0xff5a1f, emissive: 0xff4511, emissiveIntensity: 2.0 }));
  ref.position.y = 1.04;
  g.add(wood, ref);
  return g;
}

function buildInstancedParts(proto, matrices, castShadowFn, receiveShadowFn) {
  if (!proto || matrices.length === 0) return;
  proto.updateMatrixWorld(true);
  const invRoot = new THREE.Matrix4().copy(proto.matrixWorld).invert();
  const buckets = new Map();

  proto.traverse((n) => {
    if (!n.isMesh || !n.geometry) return;
    const isBough = (n.name || '').includes('Bough') || (n.name || '').includes('Tip');
    const g = n.geometry.index ? n.geometry.toNonIndexed() : n.geometry.clone();
    const rel = new THREE.Matrix4().multiplyMatrices(invRoot, n.matrixWorld);
    g.applyMatrix4(rel);
    // Keep position/normal/uv consistently for mergeGeometries
    ['color', 'tangent', 'uv1', 'uv2'].forEach((attr) => {
      if (g.attributes[attr]) g.deleteAttribute(attr);
    });
    const matKey = n.material;
    if (!buckets.has(matKey)) buckets.set(matKey, { geos: [], isBough });
    buckets.get(matKey).geos.push(g);
  });

  for (const [mat, entry] of buckets.entries()) {
    if (!entry.geos.length) continue;
    const merged = mergeGeometries(entry.geos, false);
    entry.geos.forEach((g) => g.dispose());
    if (!merged) continue;
    const inst = new THREE.InstancedMesh(merged, mat, matrices.length);
    for (let i = 0; i < matrices.length; i++) inst.setMatrixAt(i, matrices[i]);
    inst.instanceMatrix.needsUpdate = true;
    inst.castShadow = castShadowFn(entry.isBough);
    inst.receiveShadow = receiveShadowFn(entry.isBough);
    propGroup.add(inst);
  }
}

function populateProps(templates = {}) {
  while (propGroup.children.length) propGroup.remove(propGroup.children[0]);

  const pineProto = templates.AlpinePine || buildProceduralPine();
  const boulderProto = templates.SnowBoulder || null;
  const postProto = templates.TrailPost || buildProceduralPost();

  let seed = 20261227;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const dum = new THREE.Object3D();
  const postMats = [];
  for (let i = 0; i < ROAD_SAMPLES.length; i += 4) {
    const s = ROAD_SAMPLES[i];
    const rx = s.tz;
    const rz = -s.tx;
    for (const side of [-1, 1]) {
      const px = s.x + rx * side * (ROAD_HALF_WIDTH + 2.0);
      const pz = s.z + rz * side * (ROAD_HALF_WIDTH + 2.0);
      if (sampleWorld(px, pz).lake > 0.45 && side < 0) continue;
      dum.position.set(px, sampleWorld(px, pz).height - 0.08, pz);
      dum.rotation.set(0, Math.atan2(s.tx, s.tz), 0);
      dum.scale.setScalar(1);
      dum.updateMatrix();
      postMats.push(dum.matrix.clone());
    }
  }

  const pineMats = [];
  const boulderMats = [];
  let placed = 0;
  for (let attempt = 0; attempt < 1500 && placed < 220; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 24 + Math.pow(rand(), 0.72) * (WORLD_RADIUS - 56);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const w = sampleWorld(x, z);
    if (w.roadDist < ROAD_HALF_WIDTH + 7.2 || w.lake > 0.25) continue;

    if (boulderProto && rand() < 0.16) {
      const sc = 0.85 + rand() * 1.55;
      dum.scale.setScalar(sc);
      dum.position.set(x, w.height - 0.48 * sc, z);
      dum.rotation.set(0, rand() * Math.PI * 2, 0);
      dum.updateMatrix();
      boulderMats.push(dum.matrix.clone());
    } else {
      const sc = 0.92 + rand() * 1.05;
      dum.scale.setScalar(sc);
      dum.position.set(x, w.height - 0.28, z);
      dum.rotation.set(0, rand() * Math.PI * 2, 0);
      dum.updateMatrix();
      pineMats.push(dum.matrix.clone());
    }
    placed++;
  }

  buildInstancedParts(postProto, postMats, () => false, () => false);
  buildInstancedParts(boulderProto, boulderMats, () => true, () => true);
  buildInstancedParts(pineProto, pineMats, (isBough) => !isBough, (isBough) => !isBough);
}

// 7. Car wrapper, baked Cycles contact shadow, headlights & additive glow flares
const carRoot = new THREE.Group();
const carBodyPivot = new THREE.Group();
carRoot.add(carBodyPivot);
scene.add(carRoot);

// Baked Cycles soft contact shadow decal sitting cleanly under car tires (matches ShadowCam ortho_scale=6.2)
const shadowTex = texLoader.load('./assets/northstar_shadow.png');
const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(6.2, 6.2),
  new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, opacity: 0.72, depthWrite: false })
);
contactShadow.rotation.set(-Math.PI / 2, 0, Math.PI);
contactShadow.position.y = 0.035;
carRoot.add(contactShadow);

let wheels = { fl: null, fr: null, rl: null, rr: null };
let tailMaterials = [];
const headFlares = [];
const tailFlares = [];

const headlightL = new THREE.SpotLight(0xedf6ff, 0, 88, Math.PI / 4.8, 0.50, 1.25);
const headlightR = new THREE.SpotLight(0xedf6ff, 0, 88, Math.PI / 4.8, 0.50, 1.25);
headlightL.position.set(0.56, 0.62, 2.08);
headlightR.position.set(-0.56, 0.62, 2.08);
headlightL.target.position.set(0.5, 0.05, 28);
headlightR.target.position.set(-0.5, 0.05, 28);
carBodyPivot.add(headlightL, headlightL.target, headlightR, headlightR.target);

function makeFlare(tex, scale, pos) {
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, opacity: 0.25, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  sp.scale.set(scale, scale, 1);
  sp.position.set(pos[0], pos[1], pos[2]);
  carBodyPivot.add(sp);
  return sp;
}
headFlares.push(makeFlare(whiteFlareTex, 1.35, [0.52, 0.58, 2.15]), makeFlare(whiteFlareTex, 1.35, [-0.52, 0.58, 2.15]));
tailFlares.push(makeFlare(redFlareTex, 1.15, [0.58, 0.72, -2.16]), makeFlare(redFlareTex, 1.15, [-0.58, 0.72, -2.16]));

function preserveCarExtras() {
  carBodyPivot.clear();
  carBodyPivot.add(headlightL, headlightL.target, headlightR, headlightR.target, ...headFlares, ...tailFlares);
}

function attachFallbackCar() {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.65, 4.2),
    new THREE.MeshStandardMaterial({ color: 0xc92222, metalness: 0.65, roughness: 0.22 })
  );
  body.position.y = 0.62;
  body.castShadow = true;
  carBodyPivot.add(body);
}
attachFallbackCar();

// Load HQ Blender 5.2 exported .glb assets
const gltfLoader = new GLTFLoader();
gltfLoader.load(
  './assets/northstar_gt_rally.glb',
  (gltf) => {
    preserveCarExtras();
    const model = gltf.scene;
    model.rotation.y = Math.PI;
    tailMaterials = [];
    model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        const m = node.material;
        if (m) {
          const mname = m.name || '';
          if (mname.includes('Taillight')) tailMaterials.push(m);
          if (mname.includes('Glass')) {
            m.transparent = true;
            m.opacity = 0.42;
            m.roughness = 0.04;
            m.depthWrite = false;
            m.envMapIntensity = 2.1;
          } else if (mname.includes('Crimson') || mname.includes('RallyPaint')) {
            m.envMapIntensity = 1.65;
          } else if (mname.includes('Gold') || mname.includes('Alloy') || mname.includes('Rotor')) {
            m.envMapIntensity = 1.5;
          }
        }
      }
    });

    wheels = {
      fl: model.getObjectByName('Wheel_FL'),
      fr: model.getObjectByName('Wheel_FR'),
      rl: model.getObjectByName('Wheel_RL'),
      rr: model.getObjectByName('Wheel_RR'),
    };
    Object.values(wheels).forEach((w) => {
      if (w) w.rotation.order = 'YXZ';
    });
    carBodyPivot.add(model);
    assetStatus.textContent = 'Blender 5.2 HQ GLB + Poly Haven PBR loaded';
  },
  undefined,
  () => {
    assetStatus.textContent = 'Using fallback car mesh';
  }
);

gltfLoader.load(
  './assets/canada_snow_props.glb',
  (gltf) => {
    const templates = {};
    let sharedBoughMat = null;
    ['AlpinePine', 'SnowBoulder', 'TrailPost'].forEach((name) => {
      const obj = gltf.scene.getObjectByName(name);
      if (obj) {
        obj.traverse((n) => {
          if (n.isMesh) {
            const isBough = (n.name || '').includes('Bough') || (n.name || '').includes('Tip');
            n.castShadow = name !== 'TrailPost' && !isBough;
            n.receiveShadow = !isBough;
            if (n.material && (n.material.name || '').includes('Bough')) {
              if (!sharedBoughMat) {
                sharedBoughMat = new THREE.MeshLambertMaterial({
                  name: n.material.name,
                  map: n.material.map,
                  alphaTest: 0.34,
                  side: THREE.DoubleSide,
                });
              }
              n.material = sharedBoughMat;
            } else if (n.material && 'envMapIntensity' in n.material) {
              n.material.envMapIntensity = 0.0;
            }
          }
        });
        templates[name] = obj;
      }
    });
    populateProps(templates);
  },
  undefined,
  () => {}
);

// Build world immediately
buildTerrain();
buildAsphaltRoadRibbon();
buildFrozenLakeOverlay();
buildMountainRing();
buildCheckpointArches();
populateProps();

// Velocity-aligned continuous tire track ribbons
const MAX_TRACKS = 900;
const trackGeo = new THREE.PlaneGeometry(0.32, 0.92);
trackGeo.rotateX(-Math.PI / 2);
const trackMat = new THREE.MeshBasicMaterial({ color: 0x263547, transparent: true, opacity: 0.44, depthWrite: false });
const trackMesh = new THREE.InstancedMesh(trackGeo, trackMat, MAX_TRACKS);
trackMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
const trackDummy = new THREE.Object3D();
for (let i = 0; i < MAX_TRACKS; i++) {
  trackDummy.position.set(0, -100, 0);
  trackDummy.updateMatrix();
  trackMesh.setMatrixAt(i, trackDummy.matrix);
}
scene.add(trackMesh);
let trackIdx = 0;
const lastWheelPos = [null, null];

function stampTireTrack(wx, wz, wy, travelAngle, lenScale = 1.0) {
  trackDummy.position.set(wx, wy + 0.14, wz);
  trackDummy.rotation.set(0, travelAngle, 0);
  trackDummy.scale.set(1, 1, lenScale);
  trackDummy.updateMatrix();
  trackMesh.setMatrixAt(trackIdx, trackDummy.matrix);
  trackIdx = (trackIdx + 1) % MAX_TRACKS;
  trackMesh.instanceMatrix.needsUpdate = true;
}

// Snow spray roostertails
const SPRAY_COUNT = 260;
const sprayPositions = new Float32Array(SPRAY_COUNT * 3);
const sprayVel = Array.from({ length: SPRAY_COUNT }, () => ({ x: 0, y: -10, z: 0, life: 0 }));
const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
const sprayMat = new THREE.PointsMaterial({
  color: 0xf4faff,
  map: softParticleTex,
  size: 2.2,
  transparent: true,
  opacity: 0.72,
  depthWrite: false,
});
scene.add(new THREE.Points(sprayGeo, sprayMat));
let sprayIdx = 0;

function emitSpray(x, y, z, vx, vz) {
  const p = sprayVel[sprayIdx];
  sprayPositions[sprayIdx * 3] = x + (Math.random() - 0.5) * 0.45;
  sprayPositions[sprayIdx * 3 + 1] = y + 0.28;
  sprayPositions[sprayIdx * 3 + 2] = z + (Math.random() - 0.5) * 0.45;
  p.x = -vx * 0.20 + (Math.random() - 0.5) * 2.8;
  p.y = 1.8 + Math.random() * 2.8;
  p.z = -vz * 0.20 + (Math.random() - 0.5) * 2.8;
  p.life = 0.65 + Math.random() * 0.40;
  sprayIdx = (sprayIdx + 1) % SPRAY_COUNT;
}

// Falling snow field following the car
const SNOW_COUNT = 1400;
const snowPos = new Float32Array(SNOW_COUNT * 3);
for (let i = 0; i < SNOW_COUNT; i++) {
  snowPos[i * 3] = (Math.random() - 0.5) * 110;
  snowPos[i * 3 + 1] = Math.random() * 44;
  snowPos[i * 3 + 2] = (Math.random() - 0.5) * 110;
}
const snowGeo = new THREE.BufferGeometry();
snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
const snowPoints = new THREE.Points(
  snowGeo,
  new THREE.PointsMaterial({ color: 0xf4f9ff, map: softParticleTex, size: 0.54, transparent: true, opacity: 0.80, depthWrite: false })
);
scene.add(snowPoints);

// Weather updater
function applyWeather(idx) {
  weatherIdx = ((idx % WEATHER_MODES.length) + WEATHER_MODES.length) % WEATHER_MODES.length;
  const w = WEATHER_MODES[weatherIdx];
  skyMat.uniforms.topColor.value.setHex(w.skyTop);
  skyMat.uniforms.bottomColor.value.setHex(w.skyBottom);
  if (hdriEnvTex) {
    scene.environment = hdriEnvTex;
    scene.environmentIntensity = w.envIntensity;
    scene.background = w.useHdriBg ? hdriEnvTex : null;
    skyMesh.visible = !w.useHdriBg;
  } else {
    scene.background = null;
    skyMesh.visible = true;
  }
  scene.fog.color.setHex(w.fogColor);
  scene.fog.density = w.fogDensity;
  sunLight.color.setHex(w.sunColor);
  sunLight.intensity = w.sunIntensity;
  hemiLight.color.setHex(w.hemiSky);
  hemiLight.groundColor.setHex(w.hemiGround);
  hemiLight.intensity = w.hemiIntensity;
  headlightL.intensity = w.headlightIntensity;
  headlightR.intensity = w.headlightIntensity;
  headFlares.forEach((f) => { f.material.opacity = w.flareOpacity; });
  renderer.toneMappingExposure = w.exposure;
  btnWeather.textContent = w.label;
}
applyWeather(0);

// Input handling
const keys = new Set();
const touch = { left: false, right: false, gas: false, brake: false, drift: false, boost: false, jump: false };
let jumpQueued = false;

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
  if (code === 'KeyJ' && !keys.has('KeyJ')) jumpQueued = true;
  keys.add(code);
  if (!started && (code === 'Enter' || code === 'Space')) startGame();
  if (code === 'KeyC') cycleCamera();
  if (code === 'KeyT') applyWeather(weatherIdx + 1);
  if (code === 'KeyH') cycleTune();
  if (code === 'KeyB') cycleDash();
  if (code === 'KeyR') resetCar();
  if (code === 'KeyM') toggleAudio();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

function bindTouchBtn(id, field) {
  const el = document.getElementById(id);
  if (!el) return;
  const on = (e) => {
    e.preventDefault();
    if (field === 'jump' && !touch.jump) jumpQueued = true;
    touch[field] = true;
    el.classList.add('pressed');
  };
  const off = (e) => { e.preventDefault(); touch[field] = false; el.classList.remove('pressed'); };
  el.addEventListener('pointerdown', on);
  el.addEventListener('pointerup', off);
  el.addEventListener('pointercancel', off);
  el.addEventListener('pointerleave', off);
}
bindTouchBtn('t-left', 'left');
bindTouchBtn('t-right', 'right');
bindTouchBtn('t-gas', 'gas');
bindTouchBtn('t-brake', 'brake');
bindTouchBtn('t-drift', 'drift');
bindTouchBtn('t-boost', 'boost');
bindTouchBtn('t-jump', 'jump');

function getInput() {
  const left = keys.has('KeyA') || keys.has('ArrowLeft') || touch.left;
  const right = keys.has('KeyD') || keys.has('ArrowRight') || touch.right;
  const gas = keys.has('KeyW') || keys.has('ArrowUp') || touch.gas;
  const brake = keys.has('KeyS') || keys.has('ArrowDown') || touch.brake;
  const jumpPressed = jumpQueued;
  jumpQueued = false;
  return {
    steer: (left ? 1 : 0) - (right ? 1 : 0),
    throttle: gas ? 1 : 0,
    brake: brake ? 1 : 0,
    handbrake: keys.has('Space') || touch.drift,
    boost: keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost,
    jumpPressed,
    jumpHeld: keys.has('KeyJ') || touch.jump,
  };
}

function cycleCamera() {
  camIdx = (camIdx + 1) % CAMERA_MODES.length;
  btnCamera.textContent = CAMERA_MODES[camIdx];
}

function cycleDash() {
  dashIdx = (dashIdx + 1) % DASH_KEYS.length;
  const key = DASH_KEYS[dashIdx];
  car.dashState.variantId = key;
  car.dashState.active = false;
  car.dashState.elapsed = 0;
  car.dashState.cooldown = 0;
  car.dashState.strength = 0;
  if (btnDash) btnDash.textContent = DASH_LABELS[key] || key.toUpperCase();
}

function cycleTune(specific) {
  tuneKey = specific && HANDLING_TUNES[specific] ? specific : TUNE_KEYS[(TUNE_KEYS.indexOf(tuneKey) + 1) % TUNE_KEYS.length];
  btnTune.textContent = HANDLING_TUNES[tuneKey].label;
  document.querySelectorAll('[data-tune]').forEach((el) => {
    el.classList.toggle('active', el.dataset.tune === tuneKey);
  });
}

function toggleAudio() {
  audio.setEnabled(!audio.enabled);
  btnAudio.textContent = audio.enabled ? 'SFX ON' : 'SFX OFF';
}

function resetCar() {
  const s = ROAD_SAMPLES[0];
  car.x = s.x; car.y = s.y; car.z = s.z;
  car.vx = 0; car.vy = 0; car.vz = 0; car.yawRate = 0;
  car.heading = Math.atan2(s.tx, s.tz);
  car.driftLive = 0; car.driftTimer = 0;
  car.grounded = true;
  car.dashActive = false;
  if (car.jumpState) {
    car.jumpState.y = s.y;
    car.jumpState.vy = 0;
    car.jumpState.grounded = true;
    car.jumpState.airtime = 0;
    car.jumpState.bufferTimer = 0;
    car.jumpState.coyoteTimer = 0.12;
    car.jumpState.suspensionDip = 0;
  }
  if (car.dashState) {
    car.dashState.active = false;
    car.dashState.elapsed = 0;
    car.dashState.cooldown = 0;
    car.dashState.strength = 0;
  }
  jumpQueued = false;
  lastWheelPos[0] = null; lastWheelPos[1] = null;
}

function startGame() {
  started = true;
  titleOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  audio.start();
}

document.getElementById('btn-drive').addEventListener('click', startGame);
document.querySelectorAll('[data-tune]').forEach((btn) => btn.addEventListener('click', () => cycleTune(btn.dataset.tune)));
btnWeather.addEventListener('click', () => applyWeather(weatherIdx + 1));
btnTune.addEventListener('click', () => cycleTune());
if (btnDash) btnDash.addEventListener('click', cycleDash);
btnCamera.addEventListener('click', cycleCamera);
btnAudio.addEventListener('click', toggleAudio);
btnReset.addEventListener('click', resetCar);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function drawMinimap() {
  const w = minimap.width, h = minimap.height;
  mmCtx.clearRect(0, 0, w, h);
  mmCtx.fillStyle = 'rgba(12, 24, 38, 0.85)';
  mmCtx.fillRect(0, 0, w, h);
  const scale = 0.34, cx = w / 2, cy = h / 2;
  const mapX = (x) => cx + x * scale;
  const mapY = (z) => cy + z * scale;

  mmCtx.fillStyle = 'rgba(127, 212, 245, 0.35)';
  mmCtx.beginPath();
  mmCtx.ellipse(mapX(LAKE_CENTER.x), mapY(LAKE_CENTER.z), LAKE_RX * scale, LAKE_RZ * scale, 0, 0, Math.PI * 2);
  mmCtx.fill();

  mmCtx.strokeStyle = 'rgba(232, 241, 251, 0.72)';
  mmCtx.lineWidth = 4.5;
  mmCtx.beginPath();
  ROAD_SAMPLES.forEach((p, idx) => (idx === 0 ? mmCtx.moveTo(mapX(p.x), mapY(p.z)) : mmCtx.lineTo(mapX(p.x), mapY(p.z))));
  mmCtx.closePath();
  mmCtx.stroke();

  const cp = CHECKPOINTS[car.nextCheckpoint];
  if (cp) {
    mmCtx.fillStyle = '#38c982';
    mmCtx.beginPath();
    mmCtx.arc(mapX(cp.x), mapY(cp.z), 4.5, 0, Math.PI * 2);
    mmCtx.fill();
  }

  mmCtx.save();
  mmCtx.translate(mapX(car.x), mapY(car.z));
  mmCtx.rotate(-car.heading + Math.PI);
  mmCtx.fillStyle = '#ff4b3a';
  mmCtx.beginPath();
  mmCtx.moveTo(0, -6.5);
  mmCtx.lineTo(4.5, 5);
  mmCtx.lineTo(-4.5, 5);
  mmCtx.closePath();
  mmCtx.fill();
  mmCtx.restore();
}

const camPosTarget = new THREE.Vector3();
const camLookTarget = new THREE.Vector3();
function updateCamera(dt) {
  if (!started) {
    orbitAngle += dt * 0.20;
    camPosTarget.set(car.x + Math.sin(orbitAngle) * 6.8, car.y + 2.35, car.z + Math.cos(orbitAngle) * 6.8);
    camLookTarget.set(car.x, car.y + 0.88, car.z);
    camera.position.lerp(camPosTarget, 1 - Math.exp(-5 * dt));
    camera.lookAt(camLookTarget);
    return;
  }

  const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
  const mode = CAMERA_MODES[camIdx];
  if (mode === 'CHASE') {
    const dist = 7.8 + Math.min(2.2, car.speed * 0.04);
    camPosTarget.set(car.x - fx * dist, car.y + 3.1, car.z - fz * dist);
    camLookTarget.set(car.x + fx * 6.5, car.y + 1.2, car.z + fz * 6.5);
  } else if (mode === 'RALLY') {
    camPosTarget.set(car.x - fx * 5.6, car.y + 2.15, car.z - fz * 5.6);
    camLookTarget.set(car.x + fx * 7.5, car.y + 1.0, car.z + fz * 7.5);
  } else if (mode === 'HOOD') {
    camPosTarget.set(car.x + fx * 0.92, car.y + 1.46 + car.heave * 0.5, car.z + fz * 0.92);
    camLookTarget.set(car.x + fx * 18.0, car.y + 1.18, car.z + fz * 18.0);
  } else {
    orbitAngle += dt * 0.35;
    camPosTarget.set(car.x + Math.sin(orbitAngle) * 8.4, car.y + 3.1, car.z + Math.cos(orbitAngle) * 8.4);
    camLookTarget.set(car.x, car.y + 0.95, car.z);
  }
  const smooth = mode === 'HOOD' ? 1 - Math.exp(-24 * dt) : 1 - Math.exp(-7.5 * dt);
  camera.position.lerp(camPosTarget, smooth);
  camera.lookAt(camLookTarget);
  const targetFov = 58 + Math.min(18, car.speed * 0.32) + (car.boosting ? 8 : 0);
  camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
  camera.updateProjectionMatrix();
}

let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (started) {
    stepCarPhysics(car, getInput(), dt, tuneKey);
    audio.update(car);
  }

  // Ride slightly above the crowned road ribbon (y + 0.11 on tarmac) so tires sit flush
  const yLift = car.surface === 'tarmac' ? 0.11 : 0.0;
  const groundY = sampleWorld(car.x, car.z).height;
  const airH = Math.max(0, car.y - groundY);
  const landDip = car.jumpState ? car.jumpState.suspensionDip : 0;
  carRoot.position.set(car.x, car.y + yLift, car.z);
  carRoot.rotation.set(0, car.heading, 0);
  carBodyPivot.position.y = car.heave - landDip * 0.55;
  carBodyPivot.rotation.set(car.pitch, 0, car.roll);

  contactShadow.position.y = 0.035 - airH;
  contactShadow.scale.setScalar(1 + Math.min(0.45, airH * 0.18));
  contactShadow.material.opacity = Math.max(0.18, 0.72 - airH * 0.18);

  if (wheels.fl) { wheels.fl.rotation.y = car.steer * 0.52; wheels.fl.rotation.x = -car.wheelSpin; }
  if (wheels.fr) { wheels.fr.rotation.y = car.steer * 0.52; wheels.fr.rotation.x = -car.wheelSpin; }
  if (wheels.rl) wheels.rl.rotation.x = -car.wheelSpin;
  if (wheels.rr) wheels.rr.rotation.x = -car.wheelSpin;

  const tailEm = car.braking ? 5.5 : 1.5;
  for (const mat of tailMaterials) {
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = tailEm;
  }
  const tailFlareOp = car.braking ? 0.85 : 0.28;
  tailFlares.forEach((f) => { f.material.opacity = tailFlareOp; });

  const wMode = WEATHER_MODES[weatherIdx];
  sunLight.position.set(car.x + wMode.sunPos[0] * 0.55, car.y + wMode.sunPos[1] * 0.55, car.z + wMode.sunPos[2] * 0.55);
  sunLight.target.position.set(car.x, car.y, car.z);
  sunLight.target.updateMatrixWorld();

  for (const c of checkpointRings) {
    c.beam.material = c.id === car.nextCheckpoint ? c.activeMat : c.bannerMat;
  }

  if (started && car.speed > 4 && car.grounded) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const rx = Math.cos(car.heading), rz = -Math.sin(car.heading);
    const shouldMark = car.surface !== 'tarmac' || car.drifting;

    [-0.96, 0.96].forEach((side, wIdx) => {
      const bx = car.x - fx * 1.34 + rx * side;
      const bz = car.z - fz * 1.34 + rz * side;
      if (shouldMark) {
        const prev = lastWheelPos[wIdx];
        if (!prev) {
          lastWheelPos[wIdx] = { x: bx, z: bz };
        } else {
          const dx = bx - prev.x, dz = bz - prev.z;
          const dist = Math.hypot(dx, dz);
          if (dist >= 0.36 && dist < 4.5) {
            stampTireTrack(prev.x + dx * 0.5, prev.z + dz * 0.5, car.y, Math.atan2(dx, dz), (dist + 0.14) / 0.92);
            lastWheelPos[wIdx] = { x: bx, z: bz };
          } else if (dist >= 4.5) lastWheelPos[wIdx] = { x: bx, z: bz };
        }
      } else lastWheelPos[wIdx] = null;
    });

    if (car.drifting || car.surface === 'powder' || (car.surface === 'snow' && car.speed > 12)) {
      const count = car.drifting || car.surface === 'powder' ? 2 : 1;
      for (const side of [-0.96, 0.96]) {
        for (let k = 0; k < count; k++) {
          emitSpray(car.x - fx * 1.55 + rx * side, car.y + yLift, car.z - fz * 1.55 + rz * side, car.vx, car.vz);
        }
      }
    }
  } else {
    lastWheelPos[0] = null;
    lastWheelPos[1] = null;
  }

  for (let i = 0; i < SPRAY_COUNT; i++) {
    const p = sprayVel[i];
    if (p.life > 0) {
      p.life -= dt;
      p.y -= 5.2 * dt;
      sprayPositions[i * 3] += p.x * dt;
      sprayPositions[i * 3 + 1] += p.y * dt;
      sprayPositions[i * 3 + 2] += p.z * dt;
    } else sprayPositions[i * 3 + 1] = -200;
  }
  sprayGeo.attributes.position.needsUpdate = true;

  const sArr = snowGeo.attributes.position.array;
  const fallSpeed = 6.5 * wMode.snowCountSpeed;
  for (let i = 0; i < SNOW_COUNT; i++) {
    let x = sArr[i * 3], y = sArr[i * 3 + 1] - fallSpeed * dt, z = sArr[i * 3 + 2] + 2.2 * wMode.snowCountSpeed * dt;
    if (y < car.y - 2) {
      x = car.x + (Math.random() - 0.5) * 110;
      y = car.y + 32 + Math.random() * 14;
      z = car.z + (Math.random() - 0.5) * 110;
    }
    sArr[i * 3] = x; sArr[i * 3 + 1] = y; sArr[i * 3 + 2] = z;
  }
  snowGeo.attributes.position.needsUpdate = true;

  updateCamera(dt);

  if (started) {
    speedEl.textContent = String(car.speedKmh);
    gearEl.textContent = car.gear === -1 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    rpmFill.style.width = `${Math.round(car.rpm * 100)}%`;
    boostFill.style.width = `${Math.round(car.boost)}%`;
    boostFill.style.background = car.dashActive ? '#ffffff' : '';
    const surf = SURFACE_PARAMS[car.surface];
    if (!car.grounded && airH > 0.12) {
      surfEl.textContent = `AIRTIME ${airH.toFixed(1)}m`;
      surfEl.className = 'surface-badge surface-ice';
    } else {
      surfEl.textContent = car.dashActive ? 'SNAPPY DASH' : surf.label;
      surfEl.className = `surface-badge surface-${car.dashActive ? 'ice' : car.surface}`;
    }
    scoreEl.textContent = String(car.score);
    bestEl.textContent = String(car.bestScore);
    cpEl.textContent = `${car.checkpointsHit} / ${CHECKPOINTS.length}`;
    if (car.driftLive > 15) {
      driftBanner.classList.remove('hidden');
      driftLiveEl.textContent = String(Math.round(car.driftLive));
      driftMultEl.textContent = `×${car.driftMult}`;
    } else driftBanner.classList.add('hidden');
    drawMinimap();
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
