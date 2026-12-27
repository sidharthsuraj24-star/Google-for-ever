import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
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

// Weather / lighting presets
const WEATHER_MODES = [
  {
    id: 'day',
    label: 'ALPINE DAY',
    skyTop: 0x3b6ca8,
    skyBottom: 0xd9e8f6,
    fogColor: 0xcfe0f0,
    fogDensity: 0.0029,
    sunColor: 0xfff5e4,
    sunIntensity: 2.35,
    sunPos: [120, 140, 80],
    hemiSky: 0xdcecff,
    hemiGround: 0x5c7288,
    hemiIntensity: 1.05,
    headlightIntensity: 0.0,
    snowCountSpeed: 1.0,
    exposure: 1.05,
  },
  {
    id: 'twilight',
    label: 'BLUE HOUR',
    skyTop: 0x102242,
    skyBottom: 0xe2977e,
    fogColor: 0x2c4261,
    fogDensity: 0.0038,
    sunColor: 0xffb182,
    sunIntensity: 1.25,
    sunPos: [-150, 42, -120],
    hemiSky: 0x6f94c4,
    hemiGround: 0x1e2c3f,
    hemiIntensity: 0.65,
    headlightIntensity: 26,
    snowCountSpeed: 1.35,
    exposure: 1.12,
  },
  {
    id: 'blizzard',
    label: 'BLIZZARD NIGHT',
    skyTop: 0x050b14,
    skyBottom: 0x16263b,
    fogColor: 0x121f30,
    fogDensity: 0.0068,
    sunColor: 0x9abbe8,
    sunIntensity: 0.45,
    sunPos: [60, 110, -90],
    hemiSky: 0x354d6e,
    hemiGround: 0x0b121c,
    hemiIntensity: 0.35,
    headlightIntensity: 55,
    snowCountSpeed: 2.4,
    exposure: 1.18,
  },
];

const CAMERA_MODES = ['CHASE', 'RALLY', 'HOOD', 'ORBIT'];
const TUNE_KEYS = ['grip', 'rally', 'drift'];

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
let orbitAngle = 0.65;
const audio = new RallyAudio();

const spawn = getSpawnTransform();
const car = createCarState(spawn);

// Renderer setup (tuned for crisp visuals with light RAM footprint)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'default' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = WEATHER_MODES[0].exposure;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(WEATHER_MODES[0].fogColor, WEATHER_MODES[0].fogDensity);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.2, 1100);
camera.position.set(spawn.x - 10, spawn.y + 4.5, spawn.z - 12);

// Sky gradient dome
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
      float t = smoothstep(-0.08, 0.62, h);
      gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.0);
    }
  `,
});
scene.add(new THREE.Mesh(new THREE.SphereGeometry(720, 24, 16), skyMat));

// Lighting
const hemiLight = new THREE.HemisphereLight(0xdcecff, 0x5c7288, 1.05);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff5e4, 2.35);
sunLight.position.set(120, 140, 80);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(1024, 1024);
sunLight.shadow.camera.near = 10;
sunLight.shadow.camera.far = 220;
const sBound = 46;
sunLight.shadow.camera.left = -sBound;
sunLight.shadow.camera.right = sBound;
sunLight.shadow.camera.top = sBound;
sunLight.shadow.camera.bottom = -sBound;
sunLight.shadow.bias = -0.0008;
scene.add(sunLight);
scene.add(sunLight.target);

// Build vertex-colored Canada Snow terrain mesh
function buildTerrain() {
  const size = WORLD_RADIUS * 2.25;
  const segs = 168;
  const geom = new THREE.PlaneGeometry(size, size, segs, segs);
  geom.rotateX(-Math.PI / 2);

  const pos = geom.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const w = sampleWorld(x, z);
    pos.setY(i, w.height);

    const nNoise = Math.sin(x * 0.25) * Math.cos(z * 0.22) * 0.03;
    if (w.surface === 'tarmac') {
      // Cold plowed alpine asphalt with faint frost variation
      c.setRGB(0.14 + nNoise * 0.3, 0.16 + nNoise * 0.3, 0.20 + nNoise * 0.3);
      if (w.roadDist < 0.35) {
        c.setRGB(0.72, 0.72, 0.62); // Faint center line marker
      }
    } else if (w.surface === 'snow') {
      // Slushy packed snow shoulder transitioning into bright powder
      c.setRGB(0.72 + nNoise, 0.78 + nNoise, 0.86 + nNoise);
    } else if (w.surface === 'ice') {
      // Crystalline glacial black-ice lake
      c.setRGB(0.36 + nNoise * 0.5, 0.57 + nNoise * 0.5, 0.72 + nNoise * 0.5);
    } else {
      // Deep sunlit Canadian powder, slightly darker granite on steep mountain slopes
      const rockMix = Math.max(0, Math.min(1, (w.height - 16) / 26));
      c.setRGB(
        0.86 * (1 - rockMix) + 0.32 * rockMix + nNoise,
        0.91 * (1 - rockMix) + 0.36 * rockMix + nNoise,
        0.97 * (1 - rockMix) + 0.43 * rockMix + nNoise
      );
    }
    colors[i * 3] = Math.max(0, Math.min(1, c.r));
    colors[i * 3 + 1] = Math.max(0, Math.min(1, c.g));
    colors[i * 3 + 2] = Math.max(0, Math.min(1, c.b));
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geom.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.04,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// Glossy overlay sheet for the frozen glacial lake
function buildFrozenLakeOverlay() {
  const geo = new THREE.CircleGeometry(1, 48);
  geo.rotateX(-Math.PI / 2);
  geo.scale(LAKE_RX * 0.98, 1, LAKE_RZ * 0.98);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x8fd2f0,
    roughness: 0.11,
    metalness: 0.25,
    transparent: true,
    opacity: 0.46,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(LAKE_CENTER.x, LAKE_Y + 0.06, LAKE_CENTER.z);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// Distant snow-capped Canadian Rockies silhouette ring
function buildMountainRing() {
  const group = new THREE.Group();
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x3f4c5e, roughness: 0.9, flatShading: true });
  const capMat = new THREE.MeshStandardMaterial({ color: 0xe6eff9, roughness: 0.65, flatShading: true });

  for (let i = 0; i < 28; i++) {
    const ang = (i / 28) * Math.PI * 2;
    const dist = 345 + Math.sin(i * 3.7) * 48;
    const height = 92 + (Math.sin(i * 2.1) * 0.5 + 0.5) * 105;
    const radius = 84 + (Math.cos(i * 1.7) * 0.5 + 0.5) * 52;

    const peak = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 7), rockMat);
    peak.position.set(Math.cos(ang) * dist, height * 0.28 - 14, Math.sin(ang) * dist);
    peak.rotation.y = i * 1.3;
    group.add(peak);

    const capFrac = 0.44;
    const cap = new THREE.Mesh(new THREE.ConeGeometry(radius * (capFrac + 0.008), height * capFrac, 7), capMat);
    cap.position.set(peak.position.x, peak.position.y + height * (0.5 - capFrac * 0.5) + 0.35, peak.position.z);
    cap.rotation.y = peak.rotation.y;
    group.add(cap);
  }
  scene.add(group);
}

// Build wooden rally checkpoint gates around the alpine pass
const checkpointRings = [];
function buildCheckpointArches() {
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x4a2f1d, roughness: 0.85 });
  const bannerMat = new THREE.MeshStandardMaterial({ color: 0xd93829, emissive: 0x55120c, roughness: 0.55 });
  const activeMat = new THREE.MeshStandardMaterial({ color: 0x38c982, emissive: 0x1a7f4e, emissiveIntensity: 1.4, roughness: 0.3 });

  CHECKPOINTS.forEach((cp, idx) => {
    const g = new THREE.Group();
    g.position.set(cp.x, cp.y, cp.z);
    g.rotation.y = Math.atan2(cp.tx, cp.tz);

    const halfW = ROAD_HALF_WIDTH + 1.1;
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.45, 5.4, 0.45), woodMat);
    leftPost.position.set(-halfW, 2.7, 0);
    leftPost.castShadow = true;
    const rightPost = leftPost.clone();
    rightPost.position.x = halfW;

    const beam = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.8, 0.85, 0.55), idx === car.nextCheckpoint ? activeMat : bannerMat);
    beam.position.set(0, 5.2, 0);
    beam.castShadow = true;

    g.add(leftPost, rightPost, beam);
    scene.add(g);
    checkpointRings.push({ beam, bannerMat, activeMat, id: idx });
  });
}

// Place Canada Snow props (uses Blender GLB template when loaded, procedural fallback otherwise)
const propGroup = new THREE.Group();
scene.add(propGroup);

function buildProceduralPine() {
  const g = new THREE.Group();
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.28, 2.6, 6), new THREE.MeshStandardMaterial({ color: 0x3d2618, roughness: 0.92 }));
  trunk.position.y = 1.3;
  trunk.castShadow = true;
  g.add(trunk);
  const needleMat = new THREE.MeshStandardMaterial({ color: 0x133827, roughness: 0.82, flatShading: true });
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xe6f0fa, roughness: 0.62, flatShading: true });
  [
    [2.1, 2.2, 2.7],
    [3.5, 1.75, 2.3],
    [4.7, 1.25, 1.9],
  ].forEach(([y, r, h]) => {
    const n = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7), needleMat);
    n.position.y = y + h * 0.5;
    n.castShadow = true;
    g.add(n);
    const s = new THREE.Mesh(new THREE.ConeGeometry(r * 0.86, h * 0.42, 7), snowMat);
    s.position.y = y + h * 0.78;
    g.add(s);
  });
  return g;
}

function buildProceduralPost() {
  const g = new THREE.Group();
  const wood = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.25, 0.16), new THREE.MeshStandardMaterial({ color: 0x452b18, roughness: 0.86 }));
  wood.position.y = 0.62;
  const ref = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.19), new THREE.MeshStandardMaterial({ color: 0xff5a1f, emissive: 0xff4511, emissiveIntensity: 1.5 }));
  ref.position.y = 1.04;
  g.add(wood, ref);
  return g;
}

function populateProps(templates = {}) {
  while (propGroup.children.length) propGroup.remove(propGroup.children[0]);

  const pineProto = templates.AlpinePine || buildProceduralPine();
  const boulderProto = templates.SnowBoulder || null;
  const postProto = templates.TrailPost || buildProceduralPost();

  // Deterministic pseudo-random generator
  let seed = 20261227;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  // Trail posts lining the alpine loop outside edges
  for (let i = 0; i < ROAD_SAMPLES.length; i += 5) {
    const s = ROAD_SAMPLES[i];
    const rx = s.tz;
    const rz = -s.tx;
    for (const side of [-1, 1]) {
      const px = s.x + rx * side * (ROAD_HALF_WIDTH + 1.5);
      const pz = s.z + rz * side * (ROAD_HALF_WIDTH + 1.5);
      if (sampleWorld(px, pz).lake > 0.45 && side < 0) continue;
      const post = postProto.clone();
      post.position.set(px, sampleWorld(px, pz).height, pz);
      post.rotation.y = Math.atan2(s.tx, s.tz);
      propGroup.add(post);
    }
  }

  // Dense frosted pine forest + boulders scattered safely outside road & frozen lake
  let placed = 0;
  for (let attempt = 0; attempt < 1600 && placed < 340; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 24 + Math.pow(rand(), 0.72) * (WORLD_RADIUS - 56);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const w = sampleWorld(x, z);
    if (w.roadDist < ROAD_HALF_WIDTH + 6.5 || w.lake > 0.25) continue;

    if (boulderProto && rand() < 0.16) {
      const b = boulderProto.clone();
      const sc = 0.85 + rand() * 1.55;
      b.scale.setScalar(sc);
      b.position.set(x, w.height - 0.36 * sc, z);
      b.rotation.y = rand() * Math.PI * 2;
      propGroup.add(b);
    } else {
      const t = pineProto.clone();
      const sc = 0.92 + rand() * 1.05;
      t.scale.setScalar(sc);
      t.position.set(x, w.height - 0.26, z);
      t.rotation.y = rand() * Math.PI * 2;
      propGroup.add(t);
    }
    placed++;
  }
}

// Car wrapper & animated parts
const carRoot = new THREE.Group();
const carBodyPivot = new THREE.Group();
carRoot.add(carBodyPivot);
scene.add(carRoot);

let wheels = { fl: null, fr: null, rl: null, rr: null };
let tailMaterials = [];

// Dynamic twin headlights for twilight/blizzard night
const headlightL = new THREE.SpotLight(0xedf6ff, 0, 72, Math.PI / 5.2, 0.45, 1.3);
const headlightR = new THREE.SpotLight(0xedf6ff, 0, 72, Math.PI / 5.2, 0.45, 1.3);
headlightL.position.set(0.62, 0.72, 2.0);
headlightR.position.set(-0.62, 0.72, 2.0);
headlightL.target.position.set(0.6, 0.1, 24);
headlightR.target.position.set(-0.6, 0.1, 24);
carBodyPivot.add(headlightL, headlightL.target, headlightR, headlightR.target);

function attachFallbackCar() {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.65, 4.2),
    new THREE.MeshStandardMaterial({ color: 0xc92222, metalness: 0.55, roughness: 0.25 })
  );
  body.position.y = 0.62;
  body.castShadow = true;
  const cab = new THREE.Mesh(
    new THREE.BoxGeometry(1.45, 0.52, 2.0),
    new THREE.MeshStandardMaterial({ color: 0x132030, metalness: 0.3, roughness: 0.12 })
  );
  cab.position.set(0, 1.12, -0.15);
  carBodyPivot.add(body, cab);

  const wheelGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.28, 16);
  wheelGeo.rotateZ(Math.PI / 2);
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.85 });
  const positions = [
    ['fl', 0.92, 0.37, 1.38],
    ['fr', -0.92, 0.37, 1.38],
    ['rl', 0.94, 0.37, -1.34],
    ['rr', -0.94, 0.37, -1.34],
  ];
  positions.forEach(([k, x, y, z]) => {
    const w = new THREE.Mesh(wheelGeo, wheelMat);
    w.position.set(x, y, z);
    w.castShadow = true;
    carBodyPivot.add(w);
    wheels[k] = w;
  });
}

attachFallbackCar();

// Load our Blender 5.2 exported .glb assets
const gltfLoader = new GLTFLoader();
gltfLoader.load(
  './assets/northstar_gt_rally.glb',
  (gltf) => {
    // Clear fallback car while preserving dynamic headlight spotlights
    carBodyPivot.clear();
    carBodyPivot.add(headlightL, headlightL.target, headlightR, headlightR.target);

    const model = gltf.scene;
    // Blender +Y forward -> glTF -Z forward; rotate PI around Y so car faces +Z
    model.rotation.y = Math.PI;
    tailMaterials = [];
    model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if (node.material && node.material.name && node.material.name.includes('Taillight')) {
          tailMaterials.push(node.material);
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
    assetStatus.textContent = 'Blender 5.2 GLB: Northstar GT Rally loaded';
  },
  undefined,
  () => {
    assetStatus.textContent = 'Using lightweight fallback car mesh';
  }
);

gltfLoader.load(
  './assets/canada_snow_props.glb',
  (gltf) => {
    const templates = {};
    ['AlpinePine', 'SnowBoulder', 'TrailPost'].forEach((name) => {
      const obj = gltf.scene.getObjectByName(name);
      if (obj) {
        obj.traverse((n) => { if (n.isMesh) n.castShadow = name !== 'TrailPost'; });
        templates[name] = obj;
      }
    });
    populateProps(templates);
  },
  undefined,
  () => {
    // Procedural props already placed
  }
);

// Build world immediately
buildTerrain();
buildFrozenLakeOverlay();
buildMountainRing();
buildCheckpointArches();
populateProps();

// Soft radial gradient texture (zero external files) for fluffy snow & spray plumes
function createSoftParticleTexture() {
  const c = document.createElement('canvas');
  c.width = 32;
  c.height = 32;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(16, 16, 1, 16, 16, 15);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(240,248,255,0.75)');
  g.addColorStop(1, 'rgba(220,238,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}
const softParticleTex = createSoftParticleTexture();

// Fading tire track marks via InstancedMesh ring buffer (velocity-aligned continuous ribbons)
const MAX_TRACKS = 900;
const trackGeo = new THREE.PlaneGeometry(0.32, 0.92);
trackGeo.rotateX(-Math.PI / 2);
const trackMat = new THREE.MeshBasicMaterial({ color: 0x304156, transparent: true, opacity: 0.42, depthWrite: false });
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
  trackDummy.position.set(wx, wy + 0.045, wz);
  trackDummy.rotation.set(0, travelAngle, 0);
  trackDummy.scale.set(1, 1, lenScale);
  trackDummy.updateMatrix();
  trackMesh.setMatrixAt(trackIdx, trackDummy.matrix);
  trackIdx = (trackIdx + 1) % MAX_TRACKS;
  trackMesh.instanceMatrix.needsUpdate = true;
}

// Snow spray roostertails from wheels
const SPRAY_COUNT = 260;
const sprayPositions = new Float32Array(SPRAY_COUNT * 3);
const sprayVel = Array.from({ length: SPRAY_COUNT }, () => ({ x: 0, y: -10, z: 0, life: 0 }));
const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
const sprayMat = new THREE.PointsMaterial({
  color: 0xf4faff,
  map: softParticleTex,
  size: 2.1,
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
  new THREE.PointsMaterial({
    color: 0xf4f9ff,
    map: softParticleTex,
    size: 0.52,
    transparent: true,
    opacity: 0.80,
    depthWrite: false,
  })
);
scene.add(snowPoints);

// Weather updater
function applyWeather(idx) {
  weatherIdx = ((idx % WEATHER_MODES.length) + WEATHER_MODES.length) % WEATHER_MODES.length;
  const w = WEATHER_MODES[weatherIdx];
  skyMat.uniforms.topColor.value.setHex(w.skyTop);
  skyMat.uniforms.bottomColor.value.setHex(w.skyBottom);
  scene.fog.color.setHex(w.fogColor);
  scene.fog.density = w.fogDensity;
  sunLight.color.setHex(w.sunColor);
  sunLight.intensity = w.sunIntensity;
  hemiLight.color.setHex(w.hemiSky);
  hemiLight.groundColor.setHex(w.hemiGround);
  hemiLight.intensity = w.hemiIntensity;
  headlightL.intensity = w.headlightIntensity;
  headlightR.intensity = w.headlightIntensity;
  renderer.toneMappingExposure = w.exposure;
  btnWeather.textContent = w.label;
}
applyWeather(0);

// Input state (keyboard + touch)
const keys = new Set();
const touch = { left: false, right: false, gas: false, brake: false, drift: false, boost: false };

window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) e.preventDefault();
  keys.add(code);
  if (!started && (code === 'Enter' || code === 'Space')) startGame();
  if (code === 'KeyC') cycleCamera();
  if (code === 'KeyT') applyWeather(weatherIdx + 1);
  if (code === 'KeyH') cycleTune();
  if (code === 'KeyR') resetCar();
  if (code === 'KeyM') toggleAudio();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));

function bindTouchBtn(id, field) {
  const el = document.getElementById(id);
  if (!el) return;
  const on = (e) => { e.preventDefault(); touch[field] = true; el.classList.add('pressed'); };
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

function getInput() {
  const left = keys.has('KeyA') || keys.has('ArrowLeft') || touch.left;
  const right = keys.has('KeyD') || keys.has('ArrowRight') || touch.right;
  const gas = keys.has('KeyW') || keys.has('ArrowUp') || touch.gas;
  const brake = keys.has('KeyS') || keys.has('ArrowDown') || touch.brake;
  return {
    steer: (left ? 1 : 0) - (right ? 1 : 0),
    throttle: gas ? 1 : 0,
    brake: brake ? 1 : 0,
    handbrake: keys.has('Space') || touch.drift,
    boost: keys.has('ShiftLeft') || keys.has('ShiftRight') || touch.boost,
  };
}

function cycleCamera() {
  camIdx = (camIdx + 1) % CAMERA_MODES.length;
  btnCamera.textContent = CAMERA_MODES[camIdx];
}

function cycleTune(specific) {
  if (specific && HANDLING_TUNES[specific]) {
    tuneKey = specific;
  } else {
    tuneKey = TUNE_KEYS[(TUNE_KEYS.indexOf(tuneKey) + 1) % TUNE_KEYS.length];
  }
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
  car.x = s.x;
  car.y = s.y;
  car.z = s.z;
  car.vx = 0;
  car.vz = 0;
  car.yawRate = 0;
  car.heading = Math.atan2(s.tx, s.tz);
  car.driftLive = 0;
  car.driftTimer = 0;
  lastWheelPos[0] = null;
  lastWheelPos[1] = null;
}

function startGame() {
  started = true;
  titleOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  audio.start();
}

document.getElementById('btn-drive').addEventListener('click', startGame);
document.querySelectorAll('[data-tune]').forEach((btn) => {
  btn.addEventListener('click', () => cycleTune(btn.dataset.tune));
});
btnWeather.addEventListener('click', () => applyWeather(weatherIdx + 1));
btnTune.addEventListener('click', () => cycleTune());
btnCamera.addEventListener('click', cycleCamera);
btnAudio.addEventListener('click', toggleAudio);
btnReset.addEventListener('click', resetCar);

// Resize handler
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// Mini-map draw
function drawMinimap() {
  const w = minimap.width;
  const h = minimap.height;
  mmCtx.clearRect(0, 0, w, h);
  mmCtx.fillStyle = 'rgba(12, 24, 38, 0.85)';
  mmCtx.fillRect(0, 0, w, h);

  const scale = 0.34;
  const cx = w / 2;
  const cy = h / 2;
  const mapX = (x) => cx + x * scale;
  const mapY = (z) => cy + z * scale;

  // Frozen glacial lake
  mmCtx.fillStyle = 'rgba(127, 212, 245, 0.35)';
  mmCtx.beginPath();
  mmCtx.ellipse(mapX(LAKE_CENTER.x), mapY(LAKE_CENTER.z), LAKE_RX * scale, LAKE_RZ * scale, 0, 0, Math.PI * 2);
  mmCtx.fill();

  // Road loop
  mmCtx.strokeStyle = 'rgba(232, 241, 251, 0.72)';
  mmCtx.lineWidth = 4.5;
  mmCtx.beginPath();
  ROAD_SAMPLES.forEach((p, idx) => {
    if (idx === 0) mmCtx.moveTo(mapX(p.x), mapY(p.z));
    else mmCtx.lineTo(mapX(p.x), mapY(p.z));
  });
  mmCtx.closePath();
  mmCtx.stroke();

  // Next checkpoint ping
  const cp = CHECKPOINTS[car.nextCheckpoint];
  if (cp) {
    mmCtx.fillStyle = '#38c982';
    mmCtx.beginPath();
    mmCtx.arc(mapX(cp.x), mapY(cp.z), 4.5, 0, Math.PI * 2);
    mmCtx.fill();
  }

  // Player car arrow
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

// Camera update helper
const camPosTarget = new THREE.Vector3();
const camLookTarget = new THREE.Vector3();
function updateCamera(dt) {
  if (!started) {
    orbitAngle += dt * 0.22;
    camPosTarget.set(car.x + Math.sin(orbitAngle) * 7.6, car.y + 2.75, car.z + Math.cos(orbitAngle) * 7.6);
    camLookTarget.set(car.x, car.y + 0.95, car.z);
    camera.position.lerp(camPosTarget, 1 - Math.exp(-5 * dt));
    camera.lookAt(camLookTarget);
    return;
  }

  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const mode = CAMERA_MODES[camIdx];

  if (mode === 'CHASE') {
    const dist = 8.4 + Math.min(2.2, car.speed * 0.04);
    camPosTarget.set(car.x - fx * dist, car.y + 3.4, car.z - fz * dist);
    camLookTarget.set(car.x + fx * 6.0, car.y + 1.25, car.z + fz * 6.0);
  } else if (mode === 'RALLY') {
    camPosTarget.set(car.x - fx * 6.0, car.y + 2.35, car.z - fz * 6.0);
    camLookTarget.set(car.x + fx * 7.5, car.y + 1.05, car.z + fz * 7.5);
  } else if (mode === 'HOOD') {
    camPosTarget.set(car.x + fx * 0.95, car.y + 1.48 + car.heave * 0.5, car.z + fz * 0.95);
    camLookTarget.set(car.x + fx * 18.0, car.y + 1.2, car.z + fz * 18.0);
  } else {
    orbitAngle += dt * 0.35;
    camPosTarget.set(car.x + Math.sin(orbitAngle) * 9.5, car.y + 3.8, car.z + Math.cos(orbitAngle) * 9.5);
    camLookTarget.set(car.x, car.y + 1.0, car.z);
  }

  const smooth = mode === 'HOOD' ? 1 - Math.exp(-24 * dt) : 1 - Math.exp(-7.5 * dt);
  camera.position.lerp(camPosTarget, smooth);
  camera.lookAt(camLookTarget);
  const targetFov = 60 + Math.min(18, car.speed * 0.32) + (car.boosting ? 8 : 0);
  camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
  camera.updateProjectionMatrix();
}

// Main fixed-step simulation loop
let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  if (started) {
    stepCarPhysics(car, getInput(), dt, tuneKey);
    audio.update(car);
  }

  // Update car transform + suspension + wheel animations
  carRoot.position.set(car.x, car.y, car.z);
  carRoot.rotation.set(0, car.heading, 0);

  carBodyPivot.position.y = car.heave;
  carBodyPivot.rotation.set(car.pitch, 0, car.roll);

  // Rotate & steer Blender-pivoted wheels (YXZ order prevents steering wobble)
  if (wheels.fl) { wheels.fl.rotation.y = car.steer * 0.52; wheels.fl.rotation.x = -car.wheelSpin; }
  if (wheels.fr) { wheels.fr.rotation.y = car.steer * 0.52; wheels.fr.rotation.x = -car.wheelSpin; }
  if (wheels.rl) wheels.rl.rotation.x = -car.wheelSpin;
  if (wheels.rr) wheels.rr.rotation.x = -car.wheelSpin;

  // Taillight brake glow
  for (const mat of tailMaterials) {
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = car.braking ? 3.8 : 1.1;
  }

  // Sun shadow frustum follows car
  const wMode = WEATHER_MODES[weatherIdx];
  sunLight.position.set(car.x + wMode.sunPos[0] * 0.6, car.y + wMode.sunPos[1] * 0.6, car.z + wMode.sunPos[2] * 0.6);
  sunLight.target.position.set(car.x, car.y, car.z);
  sunLight.target.updateMatrixWorld();

  // Checkpoint arch active highlight
  for (const c of checkpointRings) {
    c.beam.material = c.id === car.nextCheckpoint ? c.activeMat : c.bannerMat;
  }

  // Velocity-aligned continuous tire tracks + soft snow spray plumes
  if (started && car.speed > 4) {
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const rx = Math.cos(car.heading);
    const rz = -Math.sin(car.heading);
    const shouldMark = car.surface !== 'tarmac' || car.drifting;

    [-0.92, 0.92].forEach((side, wIdx) => {
      const bx = car.x - fx * 1.34 + rx * side;
      const bz = car.z - fz * 1.34 + rz * side;
      if (shouldMark) {
        const prev = lastWheelPos[wIdx];
        if (!prev) {
          lastWheelPos[wIdx] = { x: bx, z: bz };
        } else {
          const dx = bx - prev.x;
          const dz = bz - prev.z;
          const dist = Math.hypot(dx, dz);
          if (dist >= 0.36 && dist < 4.5) {
            const ang = Math.atan2(dx, dz);
            stampTireTrack(prev.x + dx * 0.5, prev.z + dz * 0.5, car.y, ang, (dist + 0.14) / 0.92);
            lastWheelPos[wIdx] = { x: bx, z: bz };
          } else if (dist >= 4.5) {
            lastWheelPos[wIdx] = { x: bx, z: bz };
          }
        }
      } else {
        lastWheelPos[wIdx] = null;
      }
    });

    if (car.drifting || car.surface === 'powder' || (car.surface === 'snow' && car.speed > 12)) {
      const count = car.drifting || car.surface === 'powder' ? 2 : 1;
      for (const side of [-0.92, 0.92]) {
        for (let k = 0; k < count; k++) {
          emitSpray(car.x - fx * 1.55 + rx * side, car.y, car.z - fz * 1.55 + rz * side, car.vx, car.vz);
        }
      }
    }
  } else {
    lastWheelPos[0] = null;
    lastWheelPos[1] = null;
  }

  // Update snow spray particles
  for (let i = 0; i < SPRAY_COUNT; i++) {
    const p = sprayVel[i];
    if (p.life > 0) {
      p.life -= dt;
      p.y -= 5.2 * dt;
      sprayPositions[i * 3] += p.x * dt;
      sprayPositions[i * 3 + 1] += p.y * dt;
      sprayPositions[i * 3 + 2] += p.z * dt;
    } else {
      sprayPositions[i * 3 + 1] = -200;
    }
  }
  sprayGeo.attributes.position.needsUpdate = true;

  // Update falling snow around camera/car
  const sArr = snowGeo.attributes.position.array;
  const fallSpeed = 6.5 * wMode.snowCountSpeed;
  for (let i = 0; i < SNOW_COUNT; i++) {
    let x = sArr[i * 3];
    let y = sArr[i * 3 + 1] - fallSpeed * dt;
    let z = sArr[i * 3 + 2] + 2.2 * wMode.snowCountSpeed * dt;
    if (y < car.y - 2) {
      x = car.x + (Math.random() - 0.5) * 110;
      y = car.y + 32 + Math.random() * 14;
      z = car.z + (Math.random() - 0.5) * 110;
    }
    sArr[i * 3] = x;
    sArr[i * 3 + 1] = y;
    sArr[i * 3 + 2] = z;
  }
  snowGeo.attributes.position.needsUpdate = true;

  updateCamera(dt);

  // Update HUD
  if (started) {
    speedEl.textContent = String(car.speedKmh);
    gearEl.textContent = car.gear === -1 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    rpmFill.style.width = `${Math.round(car.rpm * 100)}%`;
    boostFill.style.width = `${Math.round(car.boost)}%`;

    const surf = SURFACE_PARAMS[car.surface];
    surfEl.textContent = surf.label;
    surfEl.className = `surface-badge surface-${car.surface}`;

    scoreEl.textContent = String(car.score);
    bestEl.textContent = String(car.bestScore);
    cpEl.textContent = `${car.checkpointsHit} / ${CHECKPOINTS.length}`;

    if (car.driftLive > 15) {
      driftBanner.classList.remove('hidden');
      driftLiveEl.textContent = String(Math.round(car.driftLive));
      driftMultEl.textContent = `×${car.driftMult}`;
    } else {
      driftBanner.classList.add('hidden');
    }

    drawMinimap();
  }

  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
