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
  getWorldObstacles,
  sampleRoadCrownLift,
  sampleWorld,
} from './terrain.js';
import { createCarState, HANDLING_TUNES, stepCarPhysics, SURFACE_PARAMS } from './physics.js';
import { SNAPPY_DASHES } from './dash.js';
import { RallyAudio } from './audio.js';

// 4 dynamic solar/lunar snow atmospheres: NOON, SUNSET, MOONLIGHT, WHITEOUT
const WEATHER_MODES = [
  {
    id: 'noon',
    label: 'NOON',
    useHdriBg: false,
    envIntensity: 1.15,
    skyTop: 0x4c82c7,
    skyMid: 0x90b6e2,
    skyBottom: 0xdde9f6,
    fogColor: 0xd6e5f5,
    fogDensity: 0.00118,
    sunColor: 0xfff6e8,
    sunIntensity: 3.75,
    sunPos: [82, 62, 148],
    hemiSky: 0x4c82db,
    hemiGround: 0x1e4792,
    hemiIntensity: 0.72,
    headlightIntensity: 0.0,
    flareOpacity: 0.0,
    snowOpacity: 0.42,
    snowSize: 0.24,
    snowCountSpeed: 0.72,
    exposure: 0.96,
    cloudTint: 0xfafcff,
    sssColor: 0x82dcff,
    sssStrength: 0.82,
    glintStrength: 2.35,
    haloStrength: 0.42,
    haloTint: 0xfff7ec,
    starStrength: 0.0,
    spindriftOpacity: 0.34,
    spindriftSpeed: 7.5,
    refillRate: 0.022,
    powderTint: 0xf6faff,
    lampHaloOpacity: 0.0,
    kitTint: 0xf6faff,
    snowAccum: 0.85,
  },
  {
    id: 'sunset',
    label: 'SUNSET',
    useHdriBg: false,
    envIntensity: 0.62,
    skyTop: 0x1b2d68,
    skyMid: 0x9c5b82,
    skyBottom: 0xf59e6d,
    fogColor: 0xc28a8c,
    fogDensity: 0.0021,
    sunColor: 0xffb884,
    sunIntensity: 2.55,
    sunPos: [168, 22, 26],
    hemiSky: 0x6f8fd6,
    hemiGround: 0x223866,
    hemiIntensity: 0.60,
    headlightIntensity: 38,
    flareOpacity: 0.66,
    snowOpacity: 0.44,
    snowSize: 0.32,
    snowCountSpeed: 0.95,
    exposure: 0.96,
    cloudTint: 0xffc29c,
    sssColor: 0xffb380,
    sssStrength: 1.05,
    glintStrength: 2.05,
    haloStrength: 0.82,
    haloTint: 0xffc48e,
    starStrength: 0.0,
    spindriftOpacity: 0.36,
    spindriftSpeed: 9.0,
    refillRate: 0.025,
    powderTint: 0xffd9c2,
    lampHaloOpacity: 0.38,
    kitTint: 0xdfb9b4,
    snowAccum: 0.88,
  },
  {
    id: 'moonlight',
    label: 'MOONLIGHT',
    useHdriBg: false,
    envIntensity: 0.32,
    skyTop: 0x04091a,
    skyMid: 0x102247,
    skyBottom: 0x223f6e,
    fogColor: 0x132645,
    fogDensity: 0.0028,
    sunColor: 0xc2dcff,
    sunIntensity: 1.15,
    sunPos: [148, 52, -62],
    hemiSky: 0x4b74ab,
    hemiGround: 0x0d1b33,
    hemiIntensity: 0.56,
    headlightIntensity: 84,
    flareOpacity: 0.94,
    snowOpacity: 0.56,
    snowSize: 0.38,
    snowCountSpeed: 1.15,
    exposure: 1.16,
    cloudTint: 0x5c7ca8,
    sssColor: 0x62a8ff,
    sssStrength: 0.55,
    glintStrength: 1.35,
    haloStrength: 0.78,
    haloTint: 0xb8dcff,
    starStrength: 1.0,
    spindriftOpacity: 0.34,
    spindriftSpeed: 8.0,
    refillRate: 0.030,
    powderTint: 0x9abbe0,
    lampHaloOpacity: 0.72,
    kitTint: 0x6b84ab,
    snowAccum: 0.92,
  },
  {
    id: 'whiteout',
    label: 'WHITEOUT',
    useHdriBg: false,
    envIntensity: 0.45,
    skyTop: 0x5c7ca0,
    skyMid: 0x8ea9c4,
    skyBottom: 0xd2e0ee,
    fogColor: 0xcbdbe9,
    fogDensity: 0.0105,
    sunColor: 0xe6f0fa,
    sunIntensity: 1.35,
    sunPos: [140, 56, 10],
    hemiSky: 0xbad0e6,
    hemiGround: 0x69819c,
    hemiIntensity: 0.96,
    headlightIntensity: 96,
    flareOpacity: 0.98,
    snowOpacity: 0.92,
    snowSize: 0.58,
    snowCountSpeed: 2.65,
    exposure: 1.0,
    cloudTint: 0xdce8f4,
    sssColor: 0xb8dcff,
    sssStrength: 0.72,
    glintStrength: 0.60,
    haloStrength: 0.65,
    haloTint: 0xeef6ff,
    starStrength: 0.0,
    spindriftOpacity: 0.88,
    spindriftSpeed: 21.0,
    refillRate: 0.165,
    powderTint: 0xe6f0f8,
    lampHaloOpacity: 0.92,
    kitTint: 0xd4e2f0,
    snowAccum: 1.0,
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
const barkDiff = loadTiledTex('./textures/snow/bark_diff.webp', 2, 2, true);
const barkNor = loadTiledTex('./textures/snow/bark_nor.webp', 2, 2, false);

// Crisp procedural detail textures (wood grain, slate shingles, 2x2 carbon weave, cabin windows, banner, frosted grass)
function makeProceduralCedarTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#6f4e37'; ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const wave = Math.sin(y * 0.14) * 14 + Math.sin(y * 0.55) * 6;
    const tone = Math.round(92 + wave + ((y * 37) % 13) - 6);
    ctx.fillStyle = `rgb(${tone + 18}, ${Math.round(tone * 0.72)}, ${Math.round(tone * 0.48)})`;
    ctx.fillRect(0, y, 256, 1);
  }
  for (let s = 0; s < 4; s++) {
    const sy = s * 64;
    ctx.fillStyle = 'rgba(28,18,12,0.58)'; ctx.fillRect(0, sy, 256, 3);
    ctx.fillStyle = 'rgba(185,155,125,0.22)'; ctx.fillRect(0, sy + 3, 256, 2);
  }
  for (let k = 0; k < 5; k++) {
    const kx = (k * 53 + 29) % 230, ky = (k * 71 + 18) % 240;
    const g = ctx.createRadialGradient(kx, ky, 1, kx, ky, 10);
    g.addColorStop(0, 'rgba(38,24,14,0.65)'); g.addColorStop(1, 'rgba(38,24,14,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(kx, ky, 14, 5, 0, 0, Math.PI * 2); ctx.fill();
  }
  for (let f = 0; f < 420; f++) {
    const fx = (f * 97) % 256, fy = (f * 43) % 256;
    ctx.fillStyle = f % 2 === 0 ? 'rgba(32,20,12,0.18)' : 'rgba(215,190,165,0.10)';
    ctx.fillRect(fx, fy, 12 + (f % 18), 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
function makeShingleTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#252930'; ctx.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 8; row++) {
    const y = row * 32, off = (row % 2) * 16;
    for (let col = -1; col < 9; col++) {
      const x = col * 32 + off;
      const v = 34 + ((row * 17 + col * 29) & 15);
      ctx.fillStyle = `rgb(${v + 4}, ${v + 8}, ${v + 14})`;
      ctx.fillRect(x + 1, y + 1, 30, 30);
      ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(x, y + 29, 32, 3);
      ctx.fillStyle = 'rgba(180,200,225,0.12)'; ctx.fillRect(x + 1, y + 1, 30, 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
function makeCarbonWeaveTex() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#0e1116'; ctx.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 64; y += 4) {
    for (let x = 0; x < 64; x += 4) {
      const diag = ((x + y) / 4) % 2 === 0;
      ctx.fillStyle = diag ? '#222833' : '#10141b';
      ctx.fillRect(x, y, 3, 3);
      if (diag) { ctx.fillStyle = '#333d4c'; ctx.fillRect(x, y, 2, 1); }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(10, 10); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
function makeCabinWindowTex() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 18, 128, 128, 140);
  g.addColorStop(0.0, '#fff4cf'); g.addColorStop(0.45, '#ffca72'); g.addColorStop(0.85, '#b8682c'); g.addColorStop(1.0, '#5a3016');
  ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
  // Subtle frost crystals creeping into pane corners
  for (let i = 0; i < 4; i++) {
    const cx = i % 2 === 0 ? 0 : 256, cy = i < 2 ? 0 : 256;
    const fg = ctx.createRadialGradient(cx, cy, 4, cx, cy, 62);
    fg.addColorStop(0, 'rgba(218,236,255,0.55)'); fg.addColorStop(1, 'rgba(218,236,255,0)');
    ctx.fillStyle = fg; ctx.fillRect(0, 0, 256, 256);
  }
  // Dark wooden cross-mullions & frame
  ctx.fillStyle = '#2d1c12';
  ctx.fillRect(0, 0, 256, 16); ctx.fillRect(0, 240, 256, 16);
  ctx.fillRect(0, 0, 16, 256); ctx.fillRect(240, 0, 16, 256);
  ctx.fillRect(122, 0, 12, 256); ctx.fillRect(0, 122, 256, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
function makeGantryBannerTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#1b2636'; ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#d93829'; ctx.fillRect(0, 0, 512, 10); ctx.fillRect(0, 118, 512, 10);
  ctx.strokeStyle = 'rgba(232,241,251,0.38)'; ctx.lineWidth = 3; ctx.strokeRect(10, 18, 492, 92);
  ctx.fillStyle = '#f2f7fd'; ctx.font = 'bold 42px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('CANADA SNOW', 256, 54);
  ctx.fillStyle = '#88d4f6'; ctx.font = 'bold 18px sans-serif';
  ctx.fillText('BANFF ALPINE PASS  ·  ELEV. 2,140 M', 256, 90);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
function makeFrostedGrassTex() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const ctx = c.getContext('2d'); ctx.clearRect(0, 0, 128, 128);
  for (let i = 0; i < 19; i++) {
    const bx = 26 + Math.random() * 76;
    const h = 42 + Math.random() * 68;
    const lean = (bx - 64) * 0.55 + (Math.random() - 0.5) * 18;
    const grad = ctx.createLinearGradient(bx, 124, bx + lean, 124 - h);
    grad.addColorStop(0.0, 'rgba(72, 56, 40, 0.92)');
    grad.addColorStop(0.55, 'rgba(136, 114, 86, 0.88)');
    grad.addColorStop(0.84, 'rgba(220, 232, 246, 0.95)');
    grad.addColorStop(1.0, 'rgba(244, 250, 255, 0.85)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4 + Math.random() * 1.8;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, 124);
    ctx.quadraticCurveTo(bx + lean * 0.35, 124 - h * 0.55, bx + lean, 124 - h);
    ctx.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
  return t;
}
const cedarTex = makeProceduralCedarTex();
const shingleTex = makeShingleTex();
const carbonWeaveTex = makeCarbonWeaveTex();
const cabinWinTex = makeCabinWindowTex();
const gantryBannerTex = makeGantryBannerTex();
const frostedGrassTex = makeFrostedGrassTex();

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

// Atmospheric Rayleigh sky dome with 22° prismatic ice halo, sundogs (parhelia), moon glow, stars & cirrus clouds
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    topColor: { value: new THREE.Color(WEATHER_MODES[0].skyTop) },
    midColor: { value: new THREE.Color(WEATHER_MODES[0].skyMid) },
    bottomColor: { value: new THREE.Color(WEATHER_MODES[0].skyBottom) },
    sunDir: { value: new THREE.Vector3(...WEATHER_MODES[0].sunPos).normalize() },
    sunColor: { value: new THREE.Color(WEATHER_MODES[0].sunColor) },
    cloudTint: { value: new THREE.Color(WEATHER_MODES[0].cloudTint) },
    haloStrength: { value: WEATHER_MODES[0].haloStrength },
    haloTint: { value: new THREE.Color(WEATHER_MODES[0].haloTint) },
    starStrength: { value: WEATHER_MODES[0].starStrength },
  },
  vertexShader: `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 wp = modelMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `,
  fragmentShader: `
    uniform vec3 topColor;
    uniform vec3 midColor;
    uniform vec3 bottomColor;
    uniform vec3 sunDir;
    uniform vec3 sunColor;
    uniform vec3 cloudTint;
    uniform float haloStrength;
    uniform vec3 haloTint;
    uniform float starStrength;
    varying vec3 vDir;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }
    float vnoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      f = f * f * (3.0 - 2.0 * f);
      return mix(
        mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x),
        mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x),
        f.y
      );
    }
    float fbm(vec2 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 4; i++) {
        v += a * vnoise(p);
        p *= 2.07;
        a *= 0.5;
      }
      return v;
    }

    void main() {
      vec3 d = normalize(vDir);
      vec3 sDir = normalize(sunDir);
      float h = clamp(d.y, -0.1, 1.0);
      vec3 col = mix(bottomColor, midColor, smoothstep(-0.02, 0.24, h));
      col = mix(col, topColor, smoothstep(0.18, 0.72, h));

      // Crisp stars in moonlight sky
      if (starStrength > 0.01 && d.y > 0.04) {
        vec2 suv = floor((d.xz / (d.y + 0.35)) * 185.0);
        float st = hash(suv);
        float bright = smoothstep(0.992, 0.9995, st) * smoothstep(0.04, 0.28, d.y);
        col += vec3(0.84, 0.92, 1.0) * bright * starStrength * 1.15;
      }

      // Subtle wind-swept alpine cirrus clouds fading cleanly near horizon
      if (d.y > 0.03) {
        vec2 cuv = d.xz / (d.y + 0.18) * 1.15;
        float c = fbm(cuv + vec2(1.7, -0.8));
        float streaks = fbm(cuv * vec2(0.65, 2.2) + vec2(c * 1.4, 0.3));
        float cloud = smoothstep(0.50, 0.80, streaks) * smoothstep(0.03, 0.22, d.y) * (1.0 - smoothstep(0.65, 1.0, d.y) * 0.45);
        col = mix(col, cloudTint, cloud * 0.22);
      }

      // Solar / lunar disc + smooth Mie glow + delicate prismatic 22° ice halo & sundogs
      float mu = clamp(dot(d, sDir), -1.0, 1.0);
      float ang = acos(mu);
      col += sunColor * pow(max(mu, 0.0), 8.0) * 0.14;
      col += sunColor * pow(max(mu, 0.0), 56.0) * 0.28;
      col += mix(sunColor, vec3(1.0), 0.78) * smoothstep(0.9986, 0.99965, mu) * 1.35;

      // Translucent razor-crisp 22° ice halo (0.384 rad): subtle amber inner rim -> soft white -> pale ice-cyan outer
      float rInner = exp(-pow((ang - 0.369) / 0.0095, 2.0));
      float rCore  = exp(-pow((ang - 0.384) / 0.0135, 2.0));
      float rOuter = exp(-pow((ang - 0.401) / 0.0155, 2.0));
      float horizonVis = smoothstep(-0.02, 0.14, d.y);
      vec3 haloCol = vec3(1.0, 0.62, 0.38) * rInner * 0.14
                   + haloTint * rCore * 0.22
                   + vec3(0.62, 0.86, 1.0) * rOuter * 0.15;
      // Subtle parhelia (sundogs) glowing left & right along the 22° ring
      float dogBand = exp(-pow((d.y - sDir.y) / 0.068, 2.0));
      float sundog = exp(-pow((ang - 0.384) / 0.020, 2.0)) * dogBand * 0.40;
      float corona = exp(-pow(ang / 0.095, 2.0)) * 0.12;
      col += (haloCol + haloTint * (sundog + corona)) * haloStrength * horizonVis;

      gl_FragColor = vec4(col, 1.0);
    }
  `,
});
const skyMesh = new THREE.Mesh(new THREE.SphereGeometry(860, 32, 20), skyMat);
scene.add(skyMesh);

// Lighting (low dramatic alpine sun carving shadows across snowbanks and pines)
const hemiLight = new THREE.HemisphereLight(0xcde4ff, 0x4f6d96, 0.66);
scene.add(hemiLight);

const sunLight = new THREE.DirectionalLight(0xfff0d4, 3.15);
sunLight.position.set(165, 68, 92);
sunLight.castShadow = true;
sunLight.shadow.mapSize.set(2048, 2048);
sunLight.shadow.camera.near = 12;
sunLight.shadow.camera.far = 230;
const sBound = 28;
sunLight.shadow.camera.left = -sBound;
sunLight.shadow.camera.right = sBound;
sunLight.shadow.camera.top = sBound;
sunLight.shadow.camera.bottom = -sBound;
sunLight.shadow.radius = 3.0;
sunLight.shadow.bias = -0.00045;
sunLight.shadow.normalBias = 0.035;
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
function createIceHaloRingTex(core = 'rgba(255,255,255,0.95)', rimWarm = 'rgba(255,205,165,0.28)', rimCool = 'rgba(155,220,255,0.34)') {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 1, 64, 64, 62);
  g.addColorStop(0.0, core);
  g.addColorStop(0.18, 'rgba(235,246,255,0.36)');
  g.addColorStop(0.42, 'rgba(180,220,255,0.03)');
  g.addColorStop(0.62, rimWarm);
  g.addColorStop(0.70, 'rgba(255,255,255,0.26)');
  g.addColorStop(0.78, rimCool);
  g.addColorStop(0.88, 'rgba(155,220,255,0.04)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
function createSpindriftStreakTex() {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);
  const g = ctx.createRadialGradient(128, 32, 4, 128, 32, 120);
  g.addColorStop(0.0, 'rgba(255,255,255,0.62)');
  g.addColorStop(0.35, 'rgba(232,244,255,0.32)');
  g.addColorStop(0.75, 'rgba(215,235,255,0.08)');
  g.addColorStop(1.0, 'rgba(255,255,255,0)');
  ctx.save();
  ctx.scale(1.0, 0.25);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  ctx.restore();
  return new THREE.CanvasTexture(c);
}
const softParticleTex = createGlowTex('rgba(255,255,255,1)', 'rgba(240,248,255,0.68)');
const whiteFlareTex = createIceHaloRingTex('rgba(255,255,255,0.96)', 'rgba(255,218,175,0.26)', 'rgba(165,224,255,0.34)');
const redFlareTex = createIceHaloRingTex('rgba(255,95,70,0.92)', 'rgba(255,120,85,0.24)', 'rgba(255,180,195,0.20)');
const lampIceHaloTex = createIceHaloRingTex('rgba(255,250,236,0.92)', 'rgba(255,200,145,0.28)', 'rgba(165,218,255,0.32)');
const spindriftStreakTex = createSpindriftStreakTex();

// Soft radial ice-halo sprites around lamps & glowing windows (visible in Moonlight & Whiteout!)
const lampHalos = [];
function addLampHalo(parent, x, y, z, scale = 3.2, color = 0xffdca8) {
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: lampIceHaloTex, color, transparent: true, opacity: WEATHER_MODES[0].lampHaloOpacity, blending: THREE.AdditiveBlending, depthWrite: false })
  );
  sp.position.set(x, y, z);
  sp.scale.set(scale, scale, 1);
  parent.add(sp);
  lampHalos.push(sp);
}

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

// 1. PBR alpine snow valley terrain with crisp sunlit-vs-shadow blue tinting & granite ridge blending
function buildTerrain() {
  const size = WORLD_RADIUS * 2.4;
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

  const norm = geom.attributes.normal;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const ny = norm.getY(i);
    const rockMix = Math.max(0, Math.min(1, (0.86 - ny) * 4.2 + (y - 26) * 0.02));
    const macro = 0.94 + Math.sin(x * 0.032) * Math.cos(z * 0.028) * 0.06;
    const r = 0.92 * macro * (1 - rockMix) + 0.30 * rockMix;
    const g = 0.96 * macro * (1 - rockMix) + 0.36 * rockMix;
    const b = 1.00 * (1 - rockMix) + 0.45 * rockMix;
    colors[i * 3] = r;
    colors[i * 3 + 1] = g;
    colors[i * 3 + 2] = b;
  }
  geom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: snowDiff,
    normalMap: snowNor,
    normalScale: new THREE.Vector2(1.4, 1.4),
    roughnessMap: snowRough,
    roughness: 0.72,
    metalness: 0.04,
    envMapIntensity: 0.0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// 2. Smooth extruded wet-asphalt ribbon + plowed snowbank berms + painted road lines + corner chevrons
function buildAsphaltRoadRibbon() {
  const n = ROAD_SAMPLES.length;
  const halfW = ROAD_HALF_WIDTH + 0.3;
  const positions = [];
  const uvs = [];
  const indices = [];
  const bermPos = [];
  const bermUvs = [];
  const bermCols = [];
  const bermIdx = [];
  let distAcc = 0;

  for (let i = 0; i <= n; i++) {
    const s = ROAD_SAMPLES[i % n];
    if (i > 0) {
      const prev = ROAD_SAMPLES[(i - 1) % n];
      distAcc += Math.hypot(s.x - prev.x, s.z - prev.z);
    }
    const rx = s.tz;
    const rz = -s.tx;
    // Wet crowned road profile
    const rowPts = [
      [-halfW - 0.55, -0.08, 0.0],
      [-halfW, 0.06, 0.12],
      [0.0, 0.125, 0.50],
      [halfW, 0.06, 0.88],
      [halfW + 0.55, -0.08, 1.0],
    ];
    for (const [lat, dy, u] of rowPts) {
      positions.push(s.x + rx * lat, s.y + dy, s.z + rz * lat);
      uvs.push(u * 1.4, distAcc * 0.16);
    }

    // Mounded plowed snowbank berms flanking both road edges (left = 0..3, right = 4..7)
    const drift = Math.sin(i * 0.42) * 0.14;
    const bermRow = [
      [-halfW - 3.6, -0.30, 0.0, 0.86, 0.91, 0.98],
      [-halfW - 1.7, 0.52 + drift, 0.45, 0.98, 0.99, 1.0],
      [-halfW - 0.3, 0.18, 0.82, 0.84, 0.88, 0.95],
      [-halfW + 0.4, -0.10, 1.0, 0.68, 0.72, 0.79],
      [halfW - 0.4, -0.10, 0.0, 0.68, 0.72, 0.79],
      [halfW + 0.3, 0.18, 0.18, 0.84, 0.88, 0.95],
      [halfW + 1.7, 0.52 - drift, 0.55, 0.98, 0.99, 1.0],
      [halfW + 3.6, -0.30, 1.0, 0.86, 0.91, 0.98],
    ];
    for (const [lat, dy, u, r, g, b] of bermRow) {
      bermPos.push(s.x + rx * lat, s.y + dy, s.z + rz * lat);
      bermUvs.push(u * 1.6, distAcc * 0.18);
      bermCols.push(r, g, b);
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
    for (const base of [0, 4]) {
      for (let j = 0; j < 3; j++) {
        const a = i * 8 + base + j;
        const b = a + 1;
        const c = (i + 1) * 8 + base + j;
        const d = c + 1;
        bermIdx.push(a, c, b, b, c, d);
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Deeper wet-cold mountain asphalt with crisp specular gleam
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadDiff,
    normalMap: roadNor,
    normalScale: new THREE.Vector2(1.65, 1.65),
    roughnessMap: roadRough,
    roughness: 0.42,
    metalness: 0.18,
    envMapIntensity: 1.55,
    color: 0x5d6978,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -2,
  });
  const roadMesh = new THREE.Mesh(geo, roadMat);
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);

  const bermGeo = new THREE.BufferGeometry();
  bermGeo.setAttribute('position', new THREE.Float32BufferAttribute(bermPos, 3));
  bermGeo.setAttribute('uv', new THREE.Float32BufferAttribute(bermUvs, 2));
  bermGeo.setAttribute('color', new THREE.Float32BufferAttribute(bermCols, 3));
  bermGeo.setIndex(bermIdx);
  bermGeo.computeVertexNormals();
  const bermMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: snowDiff,
    normalMap: snowNor,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughness: 0.74,
    envMapIntensity: 0.0,
  });
  const bermMesh = new THREE.Mesh(bermGeo, bermMat);
  bermMesh.receiveShadow = true;
  scene.add(bermMesh);

  // Warm amber dashed alpine centerline + crisp white outer edge lines (2 draw calls total!)
  const centerMat = new THREE.MeshBasicMaterial({
    color: 0xf6c957,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const centerGeo = new THREE.PlaneGeometry(0.24, 3.8);
  centerGeo.rotateX(-Math.PI / 2);
  const dashes = new THREE.InstancedMesh(centerGeo, centerMat, Math.floor(n / 2));

  const edgeMat = new THREE.MeshBasicMaterial({
    color: 0xeef5fc,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4,
  });
  const edgeGeo = new THREE.PlaneGeometry(0.22, 4.4);
  edgeGeo.rotateX(-Math.PI / 2);
  const edges = new THREE.InstancedMesh(edgeGeo, edgeMat, n * 2);

  const dum = new THREE.Object3D();
  let di = 0;
  let ei = 0;
  for (let i = 0; i < n; i++) {
    const s = ROAD_SAMPLES[i];
    const yaw = Math.atan2(s.tx, s.tz);
    if (i % 2 === 0 && di < dashes.count) {
      dum.position.set(s.x, s.y + 0.175, s.z);
      dum.rotation.set(0, yaw, 0);
      dum.scale.setScalar(1);
      dum.updateMatrix();
      dashes.setMatrixAt(di++, dum.matrix);
    }
    const rx = s.tz, rz = -s.tx;
    for (const side of [-1, 1]) {
      dum.position.set(s.x + rx * side * (halfW - 0.55), s.y + 0.125, s.z + rz * side * (halfW - 0.55));
      dum.rotation.set(0, yaw, 0);
      dum.scale.setScalar(1);
      dum.updateMatrix();
      edges.setMatrixAt(ei++, dum.matrix);
    }
  }
  scene.add(dashes, edges);

  // Reflective crimson/white rally chevron boards on sharper bends (1 draw call!)
  const chevCanvas = document.createElement('canvas');
  chevCanvas.width = 64; chevCanvas.height = 64;
  const cg = chevCanvas.getContext('2d');
  cg.fillStyle = '#d93829'; cg.fillRect(0, 0, 64, 64);
  cg.fillStyle = '#f8fbff';
  cg.beginPath(); cg.moveTo(16, 4); cg.lineTo(36, 4); cg.lineTo(54, 32); cg.lineTo(36, 60); cg.lineTo(16, 60); cg.lineTo(34, 32); cg.closePath(); cg.fill();
  const chevTex = new THREE.CanvasTexture(chevCanvas);
  chevTex.colorSpace = THREE.SRGBColorSpace;
  const chevGeo = new THREE.BoxGeometry(0.95, 0.72, 0.10);
  const chevMat = new THREE.MeshStandardMaterial({ map: chevTex, emissive: 0x3b0b08, roughness: 0.35, envMapIntensity: 0.4 });
  const chevMats = [];
  for (let i = 0; i < n; i += 4) {
    const p = ROAD_SAMPLES[(i - 2 + n) % n];
    const s = ROAD_SAMPLES[i];
    const nx = ROAD_SAMPLES[(i + 2) % n];
    const cross = (s.tx * nx.tz - s.tz * nx.tx) + (p.tx * s.tz - p.tz * s.tx);
    if (Math.abs(cross) > 0.045) {
      const side = cross > 0 ? -1 : 1;
      const rx = s.tz, rz = -s.tx;
      dum.position.set(s.x + rx * side * (halfW + 2.3), s.y + 1.25, s.z + rz * side * (halfW + 2.3));
      dum.rotation.set(0, Math.atan2(-s.tx, -s.tz) + (side > 0 ? 0.25 : -0.25), 0);
      dum.scale.setScalar(1);
      dum.updateMatrix();
      chevMats.push(dum.matrix.clone());
    }
  }
  if (chevMats.length) {
    const chevInst = new THREE.InstancedMesh(chevGeo, chevMat, chevMats.length);
    chevMats.forEach((m, idx) => chevInst.setMatrixAt(idx, m));
    scene.add(chevInst);
  }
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
    metalness: 0.28,
    envMapIntensity: 1.75,
    transparent: true,
    opacity: 0.88,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(LAKE_CENTER.x, LAKE_Y + 0.10, LAKE_CENTER.z);
  mesh.receiveShadow = true;
  scene.add(mesh);
}

// 4. Continuous panoramic 360° Canadian Rockies ridged amphitheater (zero giant cones!)
function buildMountainRangeLayer(rInner, rOuter, radialSegs, heightScale, baseY, seed, rockRgb, snowRgb, sunFade) {
  const rings = 14;
  const positions = [];
  const colors = [];
  const indices = [];

  const ridgeHeight = (ang, radialT) => {
    const n1 = 1 - Math.abs(Math.sin(ang * 3.0 + seed * 1.3));
    const n2 = 1 - Math.abs(Math.sin(ang * 7.0 - seed * 2.1 + 0.7));
    const n3 = 1 - Math.abs(Math.sin(ang * 13.0 + seed * 0.8 + radialT * 1.8));
    const n4 = Math.sin(ang * 23.0 + radialT * 4.5 + seed) * 0.5 + 0.5;
    const n5 = 1 - Math.abs(Math.sin(ang * 31.0 - radialT * 5.2 + seed * 1.9));
    const ridgeProfile = Math.pow(n1, 1.3) * 0.42 + Math.pow(n2, 1.6) * 0.26 + n3 * 0.14 + n4 * 0.09 + n5 * 0.09;
    // Broad natural saddle profile peaking sharply along the crest spine (~0.64)
    const crestEnv = Math.sin(Math.pow(radialT, 0.78) * Math.PI);
    const spine = Math.exp(-Math.pow((radialT - 0.62) / 0.28, 2));
    return Math.max(0, (crestEnv * 0.65 + spine * 0.52) * ridgeProfile * heightScale);
  };

  for (let i = 0; i <= radialSegs; i++) {
    const ang = (i / radialSegs) * Math.PI * 2;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    for (let j = 0; j <= rings; j++) {
      const rt = j / rings;
      const r = rInner + (rOuter - rInner) * rt;
      const h = baseY + ridgeHeight(ang, rt) - (rt === 0 ? 12 : 0) - (rt === 1 ? 26 : 0);
      positions.push(ca * r, h, sa * r);
    }
  }

  for (let i = 0; i < radialSegs; i++) {
    for (let j = 0; j < rings; j++) {
      const a = i * (rings + 1) + j;
      const b = a + 1;
      const c = (i + 1) * (rings + 1) + j;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  // Shade peaks realistically from computed surface normals: exposed slate granite cliffs vs sunlit snow ledges
  const posAttr = geo.attributes.position;
  const normAttr = geo.attributes.normal;
  for (let v = 0; v < posAttr.count; v++) {
    const y = posAttr.getY(v);
    const ny = Math.max(0, normAttr.getY(v));
    const nx = normAttr.getX(v), nz = normAttr.getZ(v);
    const hNorm = Math.max(0, Math.min(1, (y - baseY) / heightScale));
    const sunDot = Math.max(0, nx * 0.72 + ny * 0.56 + nz * 0.40);
    const strata = Math.sin(y * 0.14 + Math.atan2(nz, nx) * 3.0) * 0.08;
    const snowMask = Math.max(0, Math.min(1, (ny - 0.76 + strata) * 4.2 + (hNorm - 0.52) * 1.45));
    // Cool glacial blue ambient tint in shadowed crevices + warm sun sheen on east ridges
    const shade = 0.72 + sunDot * 0.34;
    const baseR = rockRgb[0] * (1 - snowMask) + snowRgb[0] * snowMask;
    const baseG = rockRgb[1] * (1 - snowMask) + snowRgb[1] * snowMask;
    const baseB = rockRgb[2] * (1 - snowMask) + snowRgb[2] * snowMask;
    const haze = sunFade * (1 - hNorm * 0.38);
    colors.push(
      Math.min(1, (baseR * shade) * (1 - haze) + 0.76 * haze),
      Math.min(1, (baseG * shade) * (1 - haze) + 0.85 * haze),
      Math.min(1, (baseB * shade + (1 - sunDot) * 0.08) * (1 - haze) + 0.94 * haze)
    );
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
    envMapIntensity: 0.0,
    side: THREE.DoubleSide,
  });
  return new THREE.Mesh(geo, mat);
}

function buildMountainRing() {
  const group = new THREE.Group();
  // Near forested foothills shoulder ring
  group.add(buildMountainRangeLayer(275, 430, 144, 118, -6, 1.4, [0.22, 0.28, 0.34], [0.90, 0.94, 0.99], 0.14));
  // Towering distant snow-draped Rockies massif with aerial haze
  group.add(buildMountainRangeLayer(410, 680, 180, 228, -4, 4.7, [0.26, 0.34, 0.45], [0.95, 0.97, 1.0], 0.30));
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

// Photorealistic 12-asset winter forest & snowkit extracted from user's transparent RGBA sheet
const photoForestGroup = new THREE.Group();
scene.add(photoForestGroup);
const photoForestMats = [];
const PHOTO_KIT_FILES = {
  spruce_tall: './textures/snow/kit/spruce_tall.webp',
  scots_pine: './textures/snow/kit/scots_pine.webp',
  silver_birch: './textures/snow/kit/silver_birch.webp',
  spruce_bushy: './textures/snow/kit/spruce_bushy.webp',
  winter_oak: './textures/snow/kit/winter_oak.webp',
  wind_pine: './textures/snow/kit/wind_pine.webp',
  snow_drift: './textures/snow/kit/snow_drift.webp',
  rock_cluster: './textures/snow/kit/rock_cluster.webp',
  snow_log: './textures/snow/kit/snow_log.webp',
  rock_outcrop: './textures/snow/kit/rock_outcrop.webp',
  snow_mound: './textures/snow/kit/snow_mound.webp',
  snow_bush: './textures/snow/kit/snow_bush.webp',
};

const PHOTO_BB_VERT = `
  attribute vec3 aPos;
  attribute vec2 aSize;
  attribute float aFlip;
  attribute float aTintVar;
  uniform vec3 uSunDir;
  uniform float uTime;
  uniform float uSway;
  varying vec2 vUv;
  varying float vFogDepth;
  varying float vShade;
  void main() {
    vUv = vec2(aFlip < 0.0 ? 1.0 - uv.x : uv.x, uv.y);
    vec3 toCam = vec3(cameraPosition.x - aPos.x, 0.0, cameraPosition.z - aPos.z);
    float d = max(length(toCam), 0.001);
    vec3 fwd = toCam / d;
    vec3 right = vec3(fwd.z, 0.0, -fwd.x);
    float swayAmt = sin(uTime * 1.15 + aPos.x * 0.13 + aPos.z * 0.17) * 0.55 + sin(uTime * 2.3 + aPos.z * 0.29) * 0.22;
    float swayOff = swayAmt * uv.y * uv.y * uSway;
    vec3 worldPos = aPos + right * (position.x * aSize.x + swayOff) + vec3(0.0, position.y * aSize.y, 0.0);
    vec3 sunXZ = normalize(vec3(uSunDir.x, 0.0, uSunDir.z) + vec3(0.0001));
    float sideDot = dot(right, sunXZ);
    vShade = aTintVar * (0.90 + 0.14 * sideDot * (position.x * 2.0) + 0.10 * uv.y);
    vec4 mvPos = viewMatrix * vec4(worldPos, 1.0);
    vFogDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PHOTO_BB_FRAG = `
  uniform sampler2D uMap;
  uniform vec3 uTint;
  uniform vec3 uFogColor;
  uniform float uFogDensity;
  uniform float uAlphaCutoff;
  uniform float uSoftBlend;
  varying vec2 vUv;
  varying float vFogDepth;
  varying float vShade;
  void main() {
    vec4 tex = texture2D(uMap, vUv);
    if (tex.a < uAlphaCutoff) discard;
    vec3 col = tex.rgb * uTint * vShade;
    float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
    col = mix(col, uFogColor, clamp(fogFactor, 0.0, 1.0));
    gl_FragColor = vec4(col, uSoftBlend > 0.5 ? tex.a : 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function makePhotoLayer(url, items, isGround = false) {
  if (!items.length) return;
  const tex = texLoader.load(url);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;

  const base = new THREE.PlaneGeometry(1, 1);
  base.translate(0, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = items.length;

  const aPos = new Float32Array(items.length * 3);
  const aSize = new Float32Array(items.length * 2);
  const aFlip = new Float32Array(items.length);
  const aTintVar = new Float32Array(items.length);
  items.forEach((it, i) => {
    aPos[i * 3] = it.x;
    aPos[i * 3 + 1] = it.y;
    aPos[i * 3 + 2] = it.z;
    aSize[i * 2] = it.w;
    aSize[i * 2 + 1] = it.h;
    aFlip[i] = it.flip;
    aTintVar[i] = it.shade;
  });
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(aPos, 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(aSize, 2));
  geo.setAttribute('aFlip', new THREE.InstancedBufferAttribute(aFlip, 1));
  geo.setAttribute('aTintVar', new THREE.InstancedBufferAttribute(aTintVar, 1));

  const w0 = WEATHER_MODES[weatherIdx];
  const mat = new THREE.ShaderMaterial({
    vertexShader: PHOTO_BB_VERT,
    fragmentShader: PHOTO_BB_FRAG,
    transparent: isGround,
    depthWrite: !isGround,
    depthTest: true,
    uniforms: {
      uMap: { value: tex },
      uTint: { value: new THREE.Color(0xf6f9ff) },
      uSunDir: { value: new THREE.Vector3(...w0.sunPos).normalize() },
      uFogColor: { value: new THREE.Color(w0.fogColor) },
      uFogDensity: { value: w0.fogDensity },
      uAlphaCutoff: { value: isGround ? 0.04 : 0.28 },
      uSoftBlend: { value: isGround ? 1.0 : 0.0 },
      uTime: { value: 0 },
      uSway: { value: isGround ? 0.0 : 0.16 },
    },
  });
  photoForestMats.push(mat);

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = isGround ? 1 : 0;
  photoForestGroup.add(mesh);
}

function buildPhotoForest() {
  while (photoForestGroup.children.length) photoForestGroup.remove(photoForestGroup.children[0]);
  photoForestMats.length = 0;

  const { pines, boulders } = getWorldObstacles();
  const buckets = {
    spruce_tall: [], spruce_bushy: [], scots_pine: [], wind_pine: [], silver_birch: [], winter_oak: [],
    rock_cluster: [], rock_outcrop: [], snow_drift: [], snow_mound: [], snow_log: [], snow_bush: [],
  };
  const shadowMatrices = [];
  const dum = new THREE.Object3D();

  // Exact same deterministic 221 solid trunk positions, upgraded to all 6 photorealistic tree species!
  const treeSpecies = [
    ['spruce_tall', 11.4], ['spruce_bushy', 10.6], ['spruce_tall', 10.8], ['scots_pine', 10.2],
    ['spruce_bushy', 10.0], ['wind_pine', 9.8], ['silver_birch', 9.6], ['scots_pine', 10.0],
    ['winter_oak', 9.2], ['spruce_tall', 11.0],
  ];
  for (let i = 0; i < pines.length; i++) {
    const p = pines[i];
    const [spKey, baseH] = treeSpecies[i % treeSpecies.length];
    const h = baseH * p.sc;
    const w = h * 0.75; // exact 384x512 aspect ratio
    const gy = sampleWorld(p.x, p.z).height;
    buckets[spKey].push({ x: p.x, y: gy - 0.35, z: p.z, w, h, flip: i % 2 === 0 ? 1 : -1, shade: 0.90 + (i % 5) * 0.045 });
    dum.position.set(p.x, gy + 0.09, p.z);
    dum.rotation.set(-Math.PI / 2, 0, 0);
    dum.scale.set(2.8 * p.sc, 2.8 * p.sc, 1);
    dum.updateMatrix();
    shadowMatrices.push(dum.matrix.clone());

    // Add lush ground snow bushes, sculpted sastrugi drifts & fallen logs around forest clearings
    if (i % 3 === 0) {
      const bx = p.x + Math.cos(p.rot) * 3.4;
      const bz = p.z + Math.sin(p.rot) * 3.4;
      const bw = sampleWorld(bx, bz);
      if (bw.roadDist > ROAD_HALF_WIDTH + 4.8 && bw.lake < 0.25) {
        const gKey = i % 9 === 0 ? 'snow_log' : (i % 6 === 0 ? 'snow_bush' : 'snow_drift');
        const gh = (gKey === 'snow_drift' ? 2.5 : 2.15) * (0.85 + (i % 4) * 0.14);
        buckets[gKey].push({ x: bx, y: bw.height - 0.42, z: bz, w: gh * 1.5, h: gh, flip: i % 2 === 0 ? -1 : 1, shade: 0.94 + (i % 3) * 0.04 });
      }
    }
    if (i % 5 === 2) {
      const dx = p.x - Math.cos(p.rot) * 4.5;
      const dz = p.z - Math.sin(p.rot) * 4.5;
      const dw = sampleWorld(dx, dz);
      if (dw.roadDist > ROAD_HALF_WIDTH + 5.6 && dw.lake < 0.22) {
        const gKey = i % 10 === 2 ? 'snow_mound' : 'snow_drift';
        const gh = (gKey === 'snow_drift' ? 2.6 : 2.2) * (0.82 + (i % 4) * 0.15);
        buckets[gKey].push({ x: dx, y: dw.height - 0.45, z: dz, w: gh * 1.5, h: gh, flip: i % 3 === 0 ? -1 : 1, shade: 0.96 });
      }
    }
  }

  // Exact same 39 solid granite boulder colliders, rendered with photorealistic craggy rock & icicle cutouts!
  for (let i = 0; i < boulders.length; i++) {
    const b = boulders[i];
    const rKey = i % 2 === 0 ? 'rock_cluster' : 'rock_outcrop';
    const gy = sampleWorld(b.x, b.z).height;
    const h = 2.65 * b.sc;
    buckets[rKey].push({ x: b.x, y: gy - 0.62 * b.sc, z: b.z, w: h * 1.5, h, flip: i % 2 === 0 ? 1 : -1, shade: 0.92 + (i % 4) * 0.04 });
    dum.position.set(b.x, gy + 0.07, b.z);
    dum.rotation.set(-Math.PI / 2, 0, 0);
    dum.scale.set(2.5 * b.sc, 2.5 * b.sc, 1);
    dum.updateMatrix();
    shadowMatrices.push(dum.matrix.clone());
  }

  // Extra roadside snowdrifts & frosted bushes framing the pass right outside the plowed snowbanks
  for (let i = 0; i < ROAD_SAMPLES.length; i += 9) {
    const s = ROAD_SAMPLES[i];
    const side = (i / 9) % 2 === 0 ? 1 : -1;
    const dist = ROAD_HALF_WIDTH + 5.8 + (i % 5) * 1.1;
    const px = s.x + s.tz * side * dist;
    const pz = s.z - s.tx * side * dist;
    const w = sampleWorld(px, pz);
    if (w.lake > 0.25) continue;
    const rKey = (i % 27 === 0) ? 'snow_bush' : ((i % 18 === 0) ? 'snow_mound' : 'snow_drift');
    const gh = rKey === 'snow_bush' ? 2.25 : 2.15;
    buckets[rKey].push({ x: px, y: w.height - 0.42, z: pz, w: gh * 1.5, h: gh, flip: side, shade: 0.96 });
  }

  // Ground contact shadow discs (1 single draw call for all 260 trees & boulders!)
  if (shadowMatrices.length) {
    const shTex = createGlowTex('rgba(22, 46, 78, 0.52)', 'rgba(34, 64, 102, 0.16)');
    const shGeo = new THREE.PlaneGeometry(1, 1);
    const shMat = new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false, opacity: 0.80, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const shInst = new THREE.InstancedMesh(shGeo, shMat, shadowMatrices.length);
    for (let i = 0; i < shadowMatrices.length; i++) shInst.setMatrixAt(i, shadowMatrices[i]);
    shInst.instanceMatrix.needsUpdate = true;
    photoForestGroup.add(shInst);
  }

  Object.entries(PHOTO_KIT_FILES).forEach(([key, url]) => {
    const isGround = key.startsWith('rock_') || key.startsWith('snow_');
    makePhotoLayer(url, buckets[key], isGround);
  });
}

function populateProps(templates = {}) {
  while (propGroup.children.length) propGroup.remove(propGroup.children[0]);
  for (let i = lampHalos.length - 1; i >= 0; i--) {
    if (lampHalos[i].userData && lampHalos[i].userData.isBeaconHalo) lampHalos.splice(i, 1);
  }
  const postProto = templates.TrailPost || buildProceduralPost();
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
  buildInstancedParts(postProto, postMats, () => false, () => false);
  // Subtle ice-halo rings floating around roadside reflector beacons (prominent in Moonlight & Whiteout!)
  for (let i = 0; i < ROAD_SAMPLES.length; i += 8) {
    const s = ROAD_SAMPLES[i];
    const rx = s.tz, rz = -s.tx;
    for (const side of [-1, 1]) {
      const px = s.x + rx * side * (ROAD_HALF_WIDTH + 2.0);
      const pz = s.z + rz * side * (ROAD_HALF_WIDTH + 2.0);
      if (sampleWorld(px, pz).lake > 0.45 && side < 0) continue;
      const _bh = new THREE.Sprite(new THREE.SpriteMaterial({ map: lampIceHaloTex, color: 0xffd08c, transparent: true, opacity: WEATHER_MODES[weatherIdx].lampHaloOpacity, blending: THREE.AdditiveBlending, depthWrite: false }));
      _bh.position.set(px, sampleWorld(px, pz).height + 1.15, pz);
      _bh.scale.set(2.1, 2.1, 1);
      _bh.userData.isBeaconHalo = true;
      propGroup.add(_bh);
      lampHalos.push(_bh);
    }
  }
  buildPhotoForest();
}

// 7. Car wrapper, baked Cycles contact shadow, headlights & additive glow flares
const carRoot = new THREE.Group();
const carBodyPivot = new THREE.Group();
carRoot.add(carBodyPivot);
scene.add(carRoot);

// Baked Cycles soft contact shadow decal sitting cleanly under car tires (matches ShadowCam ortho_scale=6.2)
const shadowTex = texLoader.load('./assets/northstar_shadow.png');
const contactShadow = new THREE.Mesh(
  new THREE.PlaneGeometry(6.35, 6.35),
  new THREE.MeshBasicMaterial({
    map: shadowTex,
    color: 0x102238,
    transparent: true,
    opacity: 0.86,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -6,
  })
);
contactShadow.rotation.set(-Math.PI / 2, 0, Math.PI);
contactShadow.position.y = 0.075;
contactShadow.renderOrder = 3;
carRoot.add(contactShadow);

let wheels = { fl: null, fr: null, rl: null, rr: null };
let chainMeshes = [];
car.chainsOn = true;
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
const dashFlares = [];
const cyanFlareTex = createGlowTex('rgba(220,250,255,0.98)', 'rgba(92,205,255,0.52)');
headFlares.push(makeFlare(whiteFlareTex, 2.25, [0.69, 0.66, 1.84]), makeFlare(whiteFlareTex, 2.25, [-0.69, 0.66, 1.84]));
tailFlares.push(makeFlare(redFlareTex, 1.55, [0.62, 0.72, -2.16]), makeFlare(redFlareTex, 1.55, [-0.62, 0.72, -2.16]));
dashFlares.push(makeFlare(cyanFlareTex, 0.78, [0.11, 0.68, -2.12]), makeFlare(cyanFlareTex, 0.78, [-0.11, 0.68, -2.12]));
dashFlares.forEach((f) => { f.material.opacity = 0; });

function preserveCarExtras() {
  carBodyPivot.clear();
  carBodyPivot.add(headlightL, headlightL.target, headlightR, headlightR.target, ...headFlares, ...tailFlares, ...dashFlares);
}

function attachFallbackCar() {
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(1.9, 0.65, 4.2),
    new THREE.MeshStandardMaterial({ color: 0xf0f3f7, metalness: 0.25, roughness: 0.16 })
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
    chainMeshes = [];
    model.traverse((node) => {
      if (node.isMesh) {
        node.castShadow = true;
        node.receiveShadow = true;
        if ((node.name || '').startsWith('Chains_')) {
          node.visible = Boolean(car.chainsOn);
          chainMeshes.push(node);
        }
        const m = node.material;
        if (m) {
          const mname = m.name || '';
          if (mname.includes('Taillight')) {
            if (m.color) m.color.setHex(0xc80810);
            if (m.emissive) m.emissive.setHex(0xd40812);
            tailMaterials.push(m);
          }
          if (mname.includes('Glass')) {
            m.transparent = true;
            m.opacity = 0.44;
            m.roughness = 0.03;
            m.depthWrite = false;
            m.envMapIntensity = 2.4;
          } else if (mname.includes('PearlWhite')) {
            m.color.setHex(0xf5f8fc);
            m.metalness = 0.24;
            m.roughness = 0.15;
            m.envMapIntensity = 2.15;
            // Subtle winter road-spray slush/frost grit dusting lower arches & rear bumper edge
            m.customProgramCacheKey = () => 'gfe_car_frost_v1';
            m.onBeforeCompile = (sh) => {
              sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarLP;');
              sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCarLP = position;');
              sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCarLP;');
              sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
                float _sprayH = 1.0 - smoothstep(0.18, 0.56, vCarLP.y);
                float _speck = fract(sin(dot(floor(vCarLP.xz * 42.0), vec2(12.9898, 78.233))) * 43758.5453);
                float _grit = _sprayH * smoothstep(0.32, 0.85, _speck) * 0.28;
                diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.60, 0.65, 0.72), _grit);`);
            };
          } else if (mname.includes('CarbonWeave')) {
            m.color.setHex(0xffffff);
            m.map = carbonWeaveTex;
            m.bumpMap = carbonWeaveTex;
            m.bumpScale = 0.015;
            m.metalness = 0.52;
            m.roughness = 0.24;
            m.envMapIntensity = 1.55;
            patchAccumulationMaterial(m, 0.44);
          } else if (mname.includes('Gunmetal') || mname.includes('Bronze') || mname.includes('Exhaust')) {
            m.envMapIntensity = 1.8;
            patchAccumulationMaterial(m, 0.36);
          } else if (mname.includes('Crimson') || mname.includes('RallyPaint')) {
            m.color.setHex(0xb8101c);
            m.metalness = 0.62;
            m.roughness = 0.19;
            m.envMapIntensity = 1.9;
            patchAccumulationMaterial(m, 0.42);
          } else if (mname.includes('Gold') || mname.includes('Alloy') || mname.includes('Rotor')) {
            m.envMapIntensity = 1.6;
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
    const sharedMats = {};
    const propNames = ['AlpinePine', 'SnowPine', 'FrostBirch', 'SnowBush', 'SnowBoulder', 'SnowDrift', 'TrailPost'];
    propNames.forEach((name) => {
      const obj = gltf.scene.getObjectByName(name);
      if (obj) {
        obj.traverse((n) => {
          if (n.isMesh) {
            const nm = n.name || '';
            const mn = (n.material && n.material.name) || '';
            const isBough = nm.includes('Bough') || nm.includes('Tip') || nm.includes('Card');
            const isSnowCap = mn.includes('PillowSnow') || nm.includes('SnowCap') || nm.includes('Snow') || nm.includes('Drift');
            const isIce = mn.includes('Icicle') || nm.includes('Icicle');
            n.castShadow = name !== 'TrailPost' && name !== 'SnowDrift' && name !== 'SnowBush' && !isBough;
            n.receiveShadow = !isBough;
            if (mn.includes('Bough')) {
              if (!sharedMats.bough) {
                sharedMats.bough = new THREE.MeshLambertMaterial({
                  name: mn,
                  map: n.material.map,
                  color: 0xeaf4f2,
                  emissive: 0x0a1c17,
                  alphaTest: 0.34,
                  side: THREE.DoubleSide,
                });
              }
              n.material = sharedMats.bough;
            } else if (isSnowCap && !isIce) {
              if (!sharedMats.snow) {
                sharedMats.snow = new THREE.MeshStandardMaterial({
                  name: 'Mat_PillowSnow',
                  map: snowDiff,
                  normalMap: snowNor,
                  normalScale: new THREE.Vector2(1.45, 1.45),
                  roughnessMap: snowRough,
                  color: 0xf4f8ff,
                  roughness: 0.64,
                  metalness: 0.04,
                  envMapIntensity: 0.26,
                });
              }
              n.material = sharedMats.snow;
            } else if (isIce) {
              if (!sharedMats.ice) {
                sharedMats.ice = new THREE.MeshStandardMaterial({
                  name: 'Mat_IceIcicle',
                  color: 0xbde2fa,
                  roughness: 0.08,
                  metalness: 0.18,
                  transparent: true,
                  opacity: 0.80,
                  envMapIntensity: 1.5,
                });
              }
              n.material = sharedMats.ice;
            } else if (mn.includes('BirchBark')) {
              if (!sharedMats.birch) {
                sharedMats.birch = n.material;
                if ('envMapIntensity' in sharedMats.birch) sharedMats.birch.envMapIntensity = 0.05;
              }
              n.material = sharedMats.birch;
            } else if (n.material) {
              if (!sharedMats[mn]) {
                sharedMats[mn] = n.material;
                if ('envMapIntensity' in sharedMats[mn]) sharedMats[mn].envMapIntensity = 0.04;
              }
              n.material = sharedMats[mn];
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

// Build procedural fallback world immediately (replaced smoothly when Blender canada_snow_map.glb loads)
buildTerrain();
buildAsphaltRoadRibbon();
buildFrozenLakeOverlay();
buildMountainRing();
buildCheckpointArches();
populateProps();

// Shared scrolling 256x256 snow deformation buffer (R = rut depth, G = raised side snow lip)
const DEFORM_SIZE = 256;
const DEFORM_SPAN = 64.0; // 0.25m/cell razor-crisp tire tracks & trailing snow marks around the car
const DEFORM_CELL = DEFORM_SPAN / DEFORM_SIZE;
const deformCanvas = document.createElement('canvas');
deformCanvas.width = DEFORM_SIZE;
deformCanvas.height = DEFORM_SIZE;
const deformCtx = deformCanvas.getContext('2d');
deformCtx.fillStyle = '#000000';
deformCtx.fillRect(0, 0, DEFORM_SIZE, DEFORM_SIZE);
const deformShiftCanvas = document.createElement('canvas');
deformShiftCanvas.width = DEFORM_SIZE;
deformShiftCanvas.height = DEFORM_SIZE;
const deformShiftCtx = deformShiftCanvas.getContext('2d');
const deformTex = new THREE.CanvasTexture(deformCanvas);
deformTex.wrapS = THREE.ClampToEdgeWrapping;
deformTex.wrapT = THREE.ClampToEdgeWrapping;
deformTex.minFilter = THREE.LinearFilter;
deformTex.magFilter = THREE.LinearFilter;
let deformCellX = Math.round(spawn.x / DEFORM_CELL);
let deformCellZ = Math.round(spawn.z / DEFORM_CELL);
let deformDecayAcc = 0;

const snowShaderUniforms = {
  uDeformMap: { value: deformTex },
  uDeformOrigin: { value: new THREE.Vector2(deformCellX * DEFORM_CELL, deformCellZ * DEFORM_CELL) },
  uDeformSpan: { value: DEFORM_SPAN },
  uSnowSunDir: { value: new THREE.Vector3(...WEATHER_MODES[0].sunPos).normalize() },
  uSnowSunCol: { value: new THREE.Color(WEATHER_MODES[0].sunColor) },
  uSnowSkyTint: { value: new THREE.Color(WEATHER_MODES[0].hemiSky) },
  uSnowSssCol: { value: new THREE.Color(WEATHER_MODES[0].sssColor) },
  uSnowSssStr: { value: WEATHER_MODES[0].sssStrength },
  uSnowGlintStr: { value: WEATHER_MODES[0].glintStrength },
  uSnowAccum: { value: WEATHER_MODES[0].snowAccum },
  uSnowTime: { value: 0 },
};

function updateDeformOrigin(wx, wz) {
  const cx = Math.round(wx / DEFORM_CELL);
  const cz = Math.round(wz / DEFORM_CELL);
  const dx = cx - deformCellX;
  const dz = cz - deformCellZ;
  if (dx === 0 && dz === 0) return;
  deformCellX = cx;
  deformCellZ = cz;
  snowShaderUniforms.uDeformOrigin.value.set(cx * DEFORM_CELL, cz * DEFORM_CELL);
  deformShiftCtx.globalCompositeOperation = 'copy';
  deformShiftCtx.drawImage(deformCanvas, 0, 0);
  deformCtx.globalCompositeOperation = 'source-over';
  deformCtx.fillStyle = '#000000';
  deformCtx.fillRect(0, 0, DEFORM_SIZE, DEFORM_SIZE);
  deformCtx.drawImage(deformShiftCanvas, -dx, dz);
  deformTex.needsUpdate = true;
}

function stampSnowDeform(wx, wz, radiusM = 0.65, depth = 0.85, ridge = 0.72) {
  const ox = snowShaderUniforms.uDeformOrigin.value.x;
  const oz = snowShaderUniforms.uDeformOrigin.value.y;
  const u = (wx - ox) / DEFORM_SPAN + 0.5;
  const v = (wz - oz) / DEFORM_SPAN + 0.5;
  if (u < 0.02 || u > 0.98 || v < 0.02 || v > 0.98) return;
  const px = u * DEFORM_SIZE;
  const py = (1.0 - v) * DEFORM_SIZE;
  const rPx = Math.max(2.2, (radiusM / DEFORM_SPAN) * DEFORM_SIZE);
  const grad = deformCtx.createRadialGradient(px, py, rPx * 0.12, px, py, rPx * 1.65);
  grad.addColorStop(0.0, `rgba(${Math.round(depth * 220)}, 0, 0, 0.78)`);
  grad.addColorStop(0.46, `rgba(${Math.round(depth * 145)}, ${Math.round(ridge * 95)}, 0, 0.52)`);
  grad.addColorStop(0.76, `rgba(0, ${Math.round(ridge * 195)}, 0, 0.42)`);
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
  deformCtx.globalCompositeOperation = 'lighter';
  deformCtx.fillStyle = grad;
  deformCtx.beginPath();
  deformCtx.arc(px, py, rPx * 1.65, 0, Math.PI * 2);
  deformCtx.fill();
  deformTex.needsUpdate = true;
}

// Gradually refill old pressed tire tracks with fresh wind-blown spindrift snow
function decaySnowDeform(dt, refillRate) {
  deformDecayAcc += dt;
  if (deformDecayAcc < 0.09) return;
  const fade = Math.min(0.45, refillRate * deformDecayAcc * 2.2);
  deformDecayAcc = 0;
  deformCtx.globalCompositeOperation = 'source-over';
  deformCtx.fillStyle = `rgba(0, 0, 0, ${fade.toFixed(4)})`;
  deformCtx.fillRect(0, 0, DEFORM_SIZE, DEFORM_SIZE);
  deformTex.needsUpdate = true;
}

function patchSnowMaterial(mat, useDeform = true, isTerrain = true) {
  mat.customProgramCacheKey = () => `gfe_snow_${useDeform ? 1 : 0}_${isTerrain ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowShaderUniforms);
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vSnowWPos;
      varying vec3 vSnowWNorm;
      varying float vRutDepth;
      varying float vRutRidge;
      uniform sampler2D uDeformMap;
      uniform vec2 uDeformOrigin;
      uniform float uDeformSpan;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec4 _swp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
        vSnowWNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
      #else
        vec4 _swp = modelMatrix * vec4(transformed, 1.0);
        vSnowWNorm = normalize(mat3(modelMatrix) * objectNormal);
      #endif
      vSnowWPos = _swp.xyz;
      vec2 _duv = (_swp.xz - uDeformOrigin) / uDeformSpan + 0.5;
      float _inD = step(0.01, _duv.x) * step(_duv.x, 0.99) * step(0.01, _duv.y) * step(_duv.y, 0.99);
      vec2 _df = ${useDeform ? 'texture2D(uDeformMap, clamp(_duv, 0.0, 1.0)).rg * _inD' : 'vec2(0.0)'};
      vRutDepth = _df.r;
      vRutRidge = _df.g;
      ${useDeform && isTerrain ? 'transformed.y -= (_df.r * 0.22 - _df.g * 0.085);' : ''}`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vSnowWPos;
      varying vec3 vSnowWNorm;
      varying float vRutDepth;
      varying float vRutRidge;
      uniform sampler2D uDeformMap;
      uniform vec2 uDeformOrigin;
      uniform float uDeformSpan;
      uniform vec3 uSnowSunDir;
      uniform vec3 uSnowSunCol;
      uniform vec3 uSnowSkyTint;
      uniform vec3 uSnowSssCol;
      uniform float uSnowSssStr;
      uniform float uSnowGlintStr;
      uniform float uSnowTime;
      float gfeHash21(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
      }
      vec3 gfeCrystalN(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        float a = gfeHash21(i) * 6.28318;
        float b = gfeHash21(i + 19.3) * 0.85;
        return normalize(vec3(cos(a) * b * (0.4 + 0.6 * (1.0 - abs(f.x - 0.5))), 1.0, sin(a) * b * (0.4 + 0.6 * (1.0 - abs(f.y - 0.5)))));
      }`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `#include <color_fragment>
      vec2 _fduv = (vSnowWPos.xz - uDeformOrigin) / uDeformSpan + 0.5;
      float _fInD = step(0.01, _fduv.x) * step(_fduv.x, 0.99) * step(0.01, _fduv.y) * step(_fduv.y, 0.99);
      float _eps = 1.0 / 256.0;
      float _dC = ${useDeform ? 'texture2D(uDeformMap, clamp(_fduv, 0.0, 1.0)).r * _fInD' : '0.0'};
      float _gC = ${useDeform ? 'texture2D(uDeformMap, clamp(_fduv, 0.0, 1.0)).g * _fInD' : '0.0'};
      float _dR = ${useDeform ? 'texture2D(uDeformMap, clamp(_fduv + vec2(_eps, 0.0), 0.0, 1.0)).r * _fInD' : '0.0'};
      float _dU = ${useDeform ? 'texture2D(uDeformMap, clamp(_fduv + vec2(0.0, _eps), 0.0, 1.0)).r * _fInD' : '0.0'};
      // Cool blue alpine skylight shadow fill + deep glacial-blue compacted tracks + crisp sunlit ridge lips
      float _skyLift = smoothstep(0.30, 0.92, vSnowWNorm.y);
      float _camDistC = length(cameraPosition - vSnowWPos);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * mix(vec3(0.68, 0.83, 1.0), uSnowSkyTint * 1.16, 0.28), 0.34 * (1.0 - _skyLift * 0.40));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.18, 0.36, 0.68), clamp(_dC * 0.95, 0.0, 0.95));
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.98, 0.99, 1.0), clamp(_gC * 0.56, 0.0, 0.56));
      // Visible sugar-like ice-crystal micro-grains + subtle pine-needle / grit flecks near shoulders
      float _grainFade = 1.0 - smoothstep(14.0, 46.0, _camDistC);
      float _grA = gfeHash21(floor(vSnowWPos.xz * 38.0));
      float _grB = gfeHash21(floor(vSnowWPos.xz * 78.0 + vec2(11.3, -4.7)));
      float _grain = ((_grA * 0.55 + _grB * 0.45) - 0.5) * 0.13 * _grainFade;
      diffuseColor.rgb += vec3(_grain * 0.85, _grain * 0.96, _grain * 1.15);
      float _speckN = gfeHash21(floor(vSnowWPos.xz * 19.0 + vec2(-5.2, 8.1)));
      float _fleck = step(0.986, _speckN) * _grainFade * (1.0 - _dC * 0.7);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.32, 0.30, 0.27), _fleck * 0.45);`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
      // Silky rolling snowdrift mounds (fade macro wave subtly with distance) + crisp tire rut walls
      float _camDist = length(cameraPosition - vSnowWPos);
      float _mFade = 1.0 - smoothstep(45.0, 175.0, _camDist) * 0.55;
      float _mx = cos(vSnowWPos.x * 0.095 + sin(vSnowWPos.z * 0.065) * 1.5) * 0.14 * _mFade;
      float _mz = sin(vSnowWPos.z * 0.088 + cos(vSnowWPos.x * 0.072) * 1.3) * 0.12 * _mFade;
      float _microFade = 1.0 - smoothstep(18.0, 58.0, _camDist);
      float _cx = cos(vSnowWPos.x * 1.45 + sin(vSnowWPos.z * 1.12) * 1.1) * 0.08 * _microFade;
      float _cz = sin(vSnowWPos.z * 1.38 + cos(vSnowWPos.x * 1.18) * 1.1) * 0.08 * _microFade;
      vec3 _pert = vec3(_mx + _cx + (_dR - _dC) * 6.2, 0.0, _mz + _cz + (_dU - _dC) * 6.2);
      normal = normalize(normal + mat3(viewMatrix) * _pert * 0.44);`
    );

    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      vec3 _wV = normalize(cameraPosition - vSnowWPos);
      vec3 _wN = normalize(vSnowWNorm);
      float _skyLiftS = smoothstep(0.35, 0.95, _wN.y);
      // Subsurface scattering: backlit light glowing through thin snowdrift crests & berms!
      // Subsurface scattering: backlit crest glow + soft wrap translucency glowing gently from within
      vec3 _backDir = normalize(-uSnowSunDir + _wN * 0.52);
      float _sssBack = pow(clamp(dot(_wV, _backDir), 0.0, 1.0), 2.3) * (0.42 + 0.58 * _skyLiftS);
      float _sssWrap = smoothstep(-0.35, 0.55, dot(_wN, uSnowSunDir)) * (1.0 - pow(max(dot(_wV, _wN), 0.0), 1.4)) * 0.35;
      totalEmissiveRadiance += uSnowSssCol * (_sssBack + _sssWrap) * uSnowSssStr * (0.28 + 0.32 * clamp(1.0 - _dC, 0.0, 1.0));
      // Diamond ice-crystal glints with subtle prismatic cyan/gold flashes anchored in world XZ (zero swimming!)
      float _glintFade = 1.0 - smoothstep(26.0, 95.0, length(cameraPosition - vSnowWPos)) * 0.65;
      vec3 _H = normalize(uSnowSunDir + _wV);
      vec3 _crN = gfeCrystalN(vSnowWPos.xz * 32.0);
      float _specA = pow(max(dot(_H, _crN), 0.0), 135.0);
      vec3 _crN2 = gfeCrystalN(vSnowWPos.xz * 66.0 + vec2(3.7, -8.2));
      float _specB = pow(max(dot(_H, _crN2), 0.0), 220.0);
      float _hSeed = gfeHash21(floor(vSnowWPos.xz * 32.0));
      float _twinkle = 0.55 + 0.45 * sin(uSnowTime * 3.4 + _hSeed * 38.0);
      vec3 _prism = mix(vec3(0.75, 0.94, 1.0), vec3(1.0, 0.92, 0.72), _hSeed);
      float _glint = (_specA * 0.95 + _specB * 1.45) * _twinkle * _glintFade * smoothstep(0.02, 0.42, dot(_wN, uSnowSunDir) + 0.28);
      totalEmissiveRadiance += mix(uSnowSunCol, _prism, 0.45) * _glint * uSnowGlintStr * (1.0 - _dC * 0.45);`
    );
  };
}

// Upward-facing snow accumulation shader (+ rugged granite cliff strata on Canadian Rockies peaks!)
function patchAccumulationMaterial(mat, strength = 1.0, isRockies = false) {
  mat.customProgramCacheKey = () => `gfe_acc_${Math.round(strength * 100)}_${isRockies ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, snowShaderUniforms);
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vAccWPos;
      varying vec3 vAccWNorm;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      vec4 _awp = modelMatrix * vec4(transformed, 1.0);
      vAccWPos = _awp.xyz;
      vAccWNorm = normalize(mat3(modelMatrix) * objectNormal);`
    );
    if (isRockies) {
      shader.uniforms.uRockTex = { value: rockDiff };
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <common>',
      `#include <common>
      varying vec3 vAccWPos;
      varying vec3 vAccWNorm;
      uniform float uSnowAccum;
      ${isRockies ? 'uniform sampler2D uRockTex;' : ''}`
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      isRockies
        ? `#include <color_fragment>
      float _upDot = vAccWNorm.y;
      vec3 _tw = pow(abs(vAccWNorm), vec3(3.0));
      _tw /= max(_tw.x + _tw.y + _tw.z, 0.001);
      vec3 _rX = texture2D(uRockTex, vAccWPos.zy * 0.022).rgb;
      vec3 _rY = texture2D(uRockTex, vAccWPos.xz * 0.022).rgb;
      vec3 _rZ = texture2D(uRockTex, vAccWPos.xy * 0.022).rgb;
      vec3 _rockSample = _rX * _tw.x + _rY * _tw.y + _rZ * _tw.z;
      float _warp = sin(vAccWPos.x * 0.028 + vAccWPos.z * 0.024) * 5.2;
      float _strata = sin((vAccWPos.y + _warp) * 0.34) * 0.5 + 0.5;
      float _ribs = sin(vAccWPos.x * 0.085 - vAccWPos.z * 0.065 + sin(vAccWPos.y * 0.09) * 1.8) * 0.5 + 0.5;
      float _crag = sin(vAccWPos.x * 0.16 + vAccWPos.y * 0.18) * cos(vAccWPos.z * 0.14 - vAccWPos.y * 0.15);
      vec3 _rockC = clamp((_rockSample - 0.5) * 1.7 + 0.48, 0.12, 0.96);
      vec3 _granite = mix(vec3(0.20, 0.30, 0.46), _rockC * vec3(0.72, 0.82, 0.96), 0.64) * (0.68 + 0.38 * _strata + 0.22 * _ribs);
      float _snowNoise = (_ribs - 0.42) * 0.18 + (_strata - 0.5) * 0.11 + _crag * 0.10 + (_rockSample.r - 0.5) * 0.14;
      float _ridgeCap = smoothstep(42.0, 108.0, vAccWPos.y) * 0.20;
      float _accMask = smoothstep(0.56, 0.82, _upDot + _snowNoise + _ridgeCap) * clamp(uSnowAccum * ${strength.toFixed(2)}, 0.0, 1.0);
      diffuseColor.rgb = mix(_granite, vec3(0.93, 0.96, 1.0), _accMask);`
        : `#include <color_fragment>
      float _upDot = vAccWNorm.y;
      float _patchN = (sin(vAccWPos.x * 0.23 + cos(vAccWPos.z * 0.19) * 1.7) * cos(vAccWPos.z * 0.21 - sin(vAccWPos.x * 0.17) * 1.4)) * 0.08 + 0.06;
      float _accMask = smoothstep(0.46, 0.80, _upDot + _patchN) * clamp(uSnowAccum * ${strength.toFixed(2)}, 0.0, 1.0);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.92, 0.99), _accMask);`
    );
    if (isRockies) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float _rcx = cos(vAccWPos.x * 0.34 + vAccWPos.y * 0.22) * 0.32;
        float _rcz = sin(vAccWPos.z * 0.31 - vAccWPos.y * 0.26) * 0.32;
        normal = normalize(normal + mat3(viewMatrix) * vec3(_rcx, 0.0, _rcz) * (1.0 - smoothstep(0.75, 0.95, vAccWNorm.y)));`
      );
    }
  };
}



// Load real Blender 5.2 sculpted Canada Snow map GLB (terrain, snowberms, Rockies, Timber Lodge & Start Gantry)
let blenderMapLoaded = false;
function applyBlenderMap(root) {
  if (blenderMapLoaded) return;
  blenderMapLoaded = true;
  const toRemove = [];
  scene.children.forEach((obj) => {
    if (obj.isMesh && obj.geometry && obj.geometry.type === 'PlaneGeometry' && obj.material && obj.material.map === snowDiff) {
      toRemove.push(obj);
    } else if (obj.isMesh && obj.material && (obj.material.map === roadDiff || obj.material.map === snowDiff)) {
      toRemove.push(obj);
    } else if (obj.isGroup && obj !== propGroup && obj !== carRoot && obj !== photoForestGroup && obj.children.some((c) => c.isMesh && c.geometry && c.geometry.attributes && c.geometry.attributes.color && !c.material.map)) {
      toRemove.push(obj);
    }
  });
  toRemove.forEach((o) => scene.remove(o));
  if (checkpointRings[0] && checkpointRings[0].beam && checkpointRings[0].beam.parent) {
    scene.remove(checkpointRings[0].beam.parent);
  }

  // Blender SnowTerrain/SnowBerms UVs are already world-scaled (wx*0.14); reset repeat from fallback 36x36 -> 1x1!
  snowDiff.repeat.set(1, 1);
  snowNor.repeat.set(1, 1);
  snowRough.repeat.set(1, 1);

  root.traverse((n) => {
    if (!n.isMesh) return;
    const nm = n.name || '';
    const isTerrain = nm.includes('SnowTerrain');
    const isRoad = nm.includes('PlowedRoad');
    const isBerm = nm.includes('SnowBerm');
    const isRockies = nm.includes('Rockies');
    const isLodge = nm.includes('Lodge');
    const isGantry = nm.includes('Gantry');
    const isLamp = nm.includes('Lamp') || nm.includes('Win');

    n.receiveShadow = isTerrain || isRoad || isBerm || isLodge;
    n.castShadow = isLodge || isGantry;

    if (isTerrain || isBerm) {
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: Boolean(n.geometry.attributes.color),
        map: snowDiff,
        normalMap: snowNor,
        normalScale: new THREE.Vector2(isTerrain ? 0.88 : 0.78, isTerrain ? 0.88 : 0.78),
        roughnessMap: snowRough,
        roughness: isTerrain ? 0.74 : 0.70,
        metalness: 0.03,
        envMapIntensity: 0.26,
      });
      patchSnowMaterial(mat, true, isTerrain);
      n.material = mat;
    } else if (isRoad) {
      // Sparkling crystalline packed-snow & blue-ice alpine rally road blending seamlessly into rounded snowbanks!
      const mat = new THREE.MeshStandardMaterial({
        map: snowDiff,
        normalMap: roadNor,
        normalScale: new THREE.Vector2(2.05, 2.05),
        roughnessMap: roadRough,
        roughness: 0.62,
        metalness: 0.05,
        envMapIntensity: 0.42,
        color: 0xc4d8f2,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -2,
      });
      mat.customProgramCacheKey = () => 'gfe_packed_snow_road_v2';
      mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, snowShaderUniforms);
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vRoadUv;\nvarying vec3 vRoadWP;');
        sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRoadUv = uv;\nvRoadWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
          varying vec2 vRoadUv;
          varying vec3 vRoadWP;
          uniform vec3 uSnowSunDir;
          uniform vec3 uSnowSunCol;
          uniform float uSnowGlintStr;
          uniform float uSnowTime;
          float rHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
          float _edge = abs(vRoadUv.x - 0.5) * 2.0;
          float _driftW = sin(vRoadWP.x * 0.22 + vRoadWP.z * 0.18) * 0.10 + sin(vRoadWP.z * 0.61 - vRoadWP.x * 0.44) * 0.04;
          // High-contrast coarse crystalline packed-snow grains covering the entire rally road!
          float _g1 = rHash(floor(vRoadWP.xz * 24.0));
          float _g2 = rHash(floor(vRoadWP.xz * 56.0 + vec2(7.3, -13.1)));
          float _crystal = (_g1 * 0.52 + _g2 * 0.48);
          // Distinct cool blue-slate compacted tire tracks running down both lanes
          float _rutL = exp(-pow((vRoadUv.x - 0.35) / 0.125, 2.0));
          float _rutR = exp(-pow((vRoadUv.x - 0.65) / 0.125, 2.0));
          vec3 _packed = mix(vec3(0.58, 0.70, 0.86), vec3(0.94, 0.97, 1.0), smoothstep(0.18, 0.92, _crystal));
          vec3 _iceRut = mix(vec3(0.36, 0.49, 0.69), vec3(0.66, 0.77, 0.92), _crystal * 0.68);
          diffuseColor.rgb = mix(_packed, _iceRut, clamp((_rutL + _rutR) * 0.82, 0.0, 0.86));
          // Plush fluffy white drifted snow shoulders melting seamlessly into Blender SnowBerms
          float _edgeSnow = smoothstep(0.68, 0.97, _edge + _driftW);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.96, 1.0), _edgeSnow * 0.94);`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          vec3 _rv = normalize(cameraPosition - vRoadWP);
          float _rSeed = rHash(floor(vRoadWP.xz * 34.0));
          float _rSp = pow(max(dot(normalize(uSnowSunDir + _rv), normalize(vec3((_rSeed - 0.5) * 1.4, 1.0, (rHash(floor(vRoadWP.xz * 34.0) + 9.2) - 0.5) * 1.4))), 0.0), 120.0);
          float _rFade = 1.0 - smoothstep(18.0, 75.0, length(cameraPosition - vRoadWP)) * 0.65;
          totalEmissiveRadiance += mix(uSnowSunCol, vec3(0.86, 0.96, 1.0), 0.45) * _rSp * _rFade * uSnowGlintStr * 0.95;`);
      };
      n.material = mat;
    } else if (isRockies) {
      const mat = new THREE.MeshStandardMaterial({
        vertexColors: Boolean(n.geometry.attributes.color),
        roughness: 0.90,
        metalness: 0.02,
        envMapIntensity: 0.08,
        side: THREE.DoubleSide,
      });
      patchAccumulationMaterial(mat, 1.08, true);
      n.material = mat;
    } else if (isLamp) {
      if (nm.includes('Win')) {
        n.material = new THREE.MeshStandardMaterial({
          map: cabinWinTex,
          emissiveMap: cabinWinTex,
          emissive: new THREE.Color(0xffdf8e),
          emissiveIntensity: 2.9,
          roughness: 0.14,
          metalness: 0.08,
        });
      }
      n.geometry.computeBoundingBox(); const _lc = new THREE.Vector3(); n.geometry.boundingBox.getCenter(_lc); addLampHalo(n, _lc.x, _lc.y, _lc.z, nm.includes('Win') ? 4.4 : 3.2, nm.includes('Win') ? 0xffcb86 : 0xeef6ff);
    } else if (isLodge || isGantry) {
      const isSnowPart = nm.includes('RoofSnow') || nm.includes('Snow');
      if (isSnowPart) {
        if (n.material && 'envMapIntensity' in n.material) n.material.envMapIntensity = 0.24;
      } else if (nm.includes('Chimney') || nm.includes('Base')) {
        const sm = new THREE.MeshStandardMaterial({ map: rockDiff, normalMap: rockNor, normalScale: new THREE.Vector2(1.6, 1.6), color: 0x9fa8b4, roughness: 0.88, metalness: 0.02, envMapIntensity: 0.10 });
        sm.customProgramCacheKey = () => 'gfe_masonry_v1';
        sm.onBeforeCompile = (sh) => {
          sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMsnWP;\nvarying vec3 vMsnWN;');
          sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvMsnWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvMsnWN = normalize(mat3(modelMatrix) * objectNormal);');
          sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMsnWP;\nvarying vec3 vMsnWN;');
          sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
            float _row = floor(vMsnWP.y * 3.2);
            float _col = (vMsnWP.x + vMsnWP.z) * 1.9 + mod(_row, 2.0) * 0.5;
            float _mortar = smoothstep(0.06, 0.14, fract(vMsnWP.y * 3.2)) * smoothstep(0.05, 0.12, fract(_col));
            float _sTint = 0.65 + 0.45 * fract(sin(dot(vec2(_row, floor(_col)), vec2(12.9898, 78.233))) * 43758.5453);
            vec3 _stoneCol = mix(vec3(0.24, 0.27, 0.32), vec3(0.54, 0.56, 0.60) * _sTint, _mortar);
            diffuseColor.rgb = mix(_stoneCol, vec3(0.88, 0.93, 0.99), smoothstep(0.52, 0.84, vMsnWN.y) * 0.88);`);
        };
        n.material = sm;
      } else if (nm.includes('Roof')) {
        const rm = new THREE.MeshStandardMaterial({ map: shingleTex, bumpMap: shingleTex, bumpScale: 0.04, roughness: 0.82, metalness: 0.04, envMapIntensity: 0.12 });
        patchAccumulationMaterial(rm, 0.96);
        n.material = rm;
      } else if (nm.includes('Wall') || nm.includes('Post') || nm.includes('Beam') || nm.includes('Brace') || nm.includes('Deck') || nm.includes('Door')) {
        const wm = new THREE.MeshStandardMaterial({
          map: nm.includes('Post') ? barkDiff : cedarTex,
          normalMap: barkNor,
          normalScale: new THREE.Vector2(nm.includes('Post') ? 1.65 : 1.1, nm.includes('Post') ? 1.65 : 1.1),
          color: nm.includes('Door') ? 0x7a4e32 : (nm.includes('Post') ? 0xba9576 : 0xd0ac8e),
          roughness: 0.85,
          metalness: 0.02,
          envMapIntensity: 0.16,
        });
        if (nm.includes('Post')) {
          wm.customProgramCacheKey = () => 'gfe_timber_post_v1';
          wm.onBeforeCompile = (sh) => {
            sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vTpWP;\nvarying vec3 vTpWN;');
            sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTpWP = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvTpWN = normalize(mat3(modelMatrix) * objectNormal);');
            sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTpWP;\nvarying vec3 vTpWN;');
            sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
              float _g = sin((vTpWP.x + vTpWP.z) * 26.0 + sin(vTpWP.y * 2.4) * 2.1) * 0.5 + 0.5;
              float _plank = smoothstep(0.05, 0.12, fract(vTpWP.y * 0.85));
              vec3 _bark = mix(vec3(0.24, 0.15, 0.09), vec3(0.48, 0.33, 0.21), _g * 0.72 + 0.18) * (0.72 + 0.28 * _plank);
              diffuseColor.rgb = mix(_bark, vec3(0.88, 0.93, 0.99), smoothstep(0.55, 0.85, vTpWN.y) * 0.85);`);
          };
        } else {
          patchAccumulationMaterial(wm, 0.92);
        }
        n.material = wm;
      } else if (n.material && 'envMapIntensity' in n.material) {
        n.material.envMapIntensity = 0.12;
        patchAccumulationMaterial(n.material, 0.90);
      }
    } else if (n.material && 'envMapIntensity' in n.material) {
      n.material.envMapIntensity = 0.12;
    }
  });

  // Soft rounded 3D snowdrift mounds sculpting the flat meadow & shoulders (zero asphalt overlap!)
  const driftGroup = new THREE.Group();
  const driftMat = new THREE.MeshStandardMaterial({
    color: 0xeef5fc,
    map: snowDiff,
    normalMap: snowNor,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughnessMap: snowRough,
    roughness: 0.72,
    metalness: 0.03,
    envMapIntensity: 0.28,
  });
  patchSnowMaterial(driftMat, true, true);
  const driftGeo = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  const driftMatrices = [];
  const dDum = new THREE.Object3D();
  for (let i = 0; i < ROAD_SAMPLES.length; i += 6) {
    const s = ROAD_SAMPLES[i];
    const side = (i / 6) % 2 === 0 ? 1 : -1;
    const dist = ROAD_HALF_WIDTH + 4.4 + ((i * 7) % 14) * 0.85;
    const px = s.x + s.tz * side * dist;
    const pz = s.z - s.tx * side * dist;
    const w = sampleWorld(px, pz);
    if (w.roadDist < ROAD_HALF_WIDTH + 3.6 || w.lake > 0.22) continue;
    const sx = 3.2 + (i % 5) * 1.1;
    const sz = 2.0 + ((i * 3) % 4) * 0.8;
    const sy = 0.55 + (i % 4) * 0.22;
    dDum.position.set(px, w.height - sy * 0.22, pz);
    dDum.rotation.set(0, Math.atan2(s.tx, s.tz) + (i % 3) * 0.28 - 0.28, 0);
    dDum.scale.set(sx, sy, sz);
    dDum.updateMatrix();
    driftMatrices.push(dDum.matrix.clone());
  }
  if (driftMatrices.length) {
    const driftInst = new THREE.InstancedMesh(driftGeo, driftMat, driftMatrices.length);
    for (let i = 0; i < driftMatrices.length; i++) driftInst.setMatrixAt(i, driftMatrices[i]);
    driftInst.instanceMatrix.needsUpdate = true;
    driftInst.castShadow = false;
    driftInst.receiveShadow = true;
    driftGroup.add(driftInst);
    scene.add(driftGroup);
  }

  // Trailhead Banff Alpine Pass wooden signboard tucked cleanly beside the Lodge (never blocks sun, halo or SCORE HUD!)
  const sSign = ROAD_SAMPLES[6];
  if (sSign) {
    const sx = sSign.x - sSign.tz * (ROAD_HALF_WIDTH + 3.8);
    const sz = sSign.z + sSign.tx * (ROAD_HALF_WIDTH + 3.8);
    const sy = sampleWorld(sx, sz).height;
    const signGrp = new THREE.Group();
    const postMatS = new THREE.MeshStandardMaterial({ map: cedarTex, normalMap: barkNor, color: 0x8f6b4f, roughness: 0.88 });
    for (const off of [-1.45, 1.45]) {
      const sp = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.8, 0.18), postMatS);
      sp.position.set(off, 1.35, 0);
      sp.castShadow = true;
      signGrp.add(sp);
    }
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(3.45, 0.96, 0.14),
      new THREE.MeshStandardMaterial({ map: gantryBannerTex, roughness: 0.58, metalness: 0.08 })
    );
    board.position.set(0, 2.15, 0);
    board.castShadow = true;
    signGrp.add(board);
    const cap = new THREE.Mesh(new THREE.BoxGeometry(3.65, 0.12, 0.26), new THREE.MeshStandardMaterial({ color: 0xeef5fc, roughness: 0.72 }));
    cap.position.set(0, 2.68, 0);
    signGrp.add(cap);
    signGrp.position.set(sx, sy, sz);
    signGrp.rotation.y = Math.atan2(-sSign.tx, -sSign.tz) + 0.28;
    scene.add(signGrp);
  }
  // Upper-beam bolted iron gusset brackets (no protruding bottom snow-edge plates)
  const gBeam = root.getObjectByName('Gantry_Beam');
  if (gBeam) {
    const gb = new THREE.Box3().setFromObject(gBeam);
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x20262f, metalness: 0.78, roughness: 0.42 });
    ['Gantry_Post_1', 'Gantry_Post_-1'].forEach((pn) => {
      const po = root.getObjectByName(pn);
      if (!po) return;
      const pb = new THREE.Box3().setFromObject(po);
      const pc = new THREE.Vector3(); pb.getCenter(pc);
      const band = new THREE.Mesh(new THREE.BoxGeometry(pb.max.x - pb.min.x + 0.06, 0.26, pb.max.z - pb.min.z + 0.06), ironMat);
      band.position.set(pc.x, gb.min.y + 0.14, pc.z);
      scene.add(band);
    });
  }

  // Timber Lodge chimney smoke plume anchor
  const chim = root.getObjectByName('Lodge_Chimney');
  if (chim) {
    const cb = new THREE.Box3().setFromObject(chim);
    window._chimneyTop = new THREE.Vector3((cb.min.x + cb.max.x) * 0.5, cb.max.y + 0.35, (cb.min.z + cb.max.z) * 0.5);
  }

  // Extra roadside detail: weathered cedar post-and-rail guardrails + frosted grass tufts + snow-depth poles
  const railPostMats = [], railBeamMats = [], poleMats = [], grassMats = [];
  const pDum = new THREE.Object3D();
  for (let i = 0; i < ROAD_SAMPLES.length; i += 2) {
    const s = ROAD_SAMPLES[i];
    const rx = s.tz, rz = -s.tx;
    const yaw = Math.atan2(s.tx, s.tz);
    // Frosted dry-grass tufts poking organically through snowbank edges along both shoulders
    for (const side of [-1, 1]) {
      const gx = s.x + rx * side * (ROAD_HALF_WIDTH + 2.85 + ((i * 3) % 5) * 0.45);
      const gz = s.z + rz * side * (ROAD_HALF_WIDTH + 2.85 + ((i * 3) % 5) * 0.45);
      const gw = sampleWorld(gx, gz);
      if (gw.lake > 0.26) continue;
      pDum.position.set(gx, gw.height + 0.52, gz);
      pDum.rotation.set(0, yaw + (i % 7) * 0.65, 0);
      const gs = 0.95 + ((i * 5) % 4) * 0.22;
      pDum.scale.set(gs, gs * 0.9, gs);
      pDum.updateMatrix();
      grassMats.push(pDum.matrix.clone());
    }
    // Tall red/white fiberglass snow-depth guide poles every 10 samples
    if (i % 10 === 4) {
      for (const side of [-1, 1]) {
        const px = s.x + rx * side * (ROAD_HALF_WIDTH + 1.32);
        const pz = s.z + rz * side * (ROAD_HALF_WIDTH + 1.32);
        const pw = sampleWorld(px, pz);
        if (pw.lake > 0.45 && side < 0) continue;
        pDum.position.set(px, pw.height + 0.92, pz);
        pDum.rotation.set(0, yaw, 0);
        pDum.scale.set(1, 1, 1);
        pDum.updateMatrix();
        poleMats.push(pDum.matrix.clone());
      }
    }
    // Scenic timber guardrails along the mountain bend near Lodge
    if (i >= 14 && i <= 42 && i % 2 === 0) {
      const side = 1;
      const fx = s.x + rx * side * (ROAD_HALF_WIDTH + 1.75);
      const fz = s.z + rz * side * (ROAD_HALF_WIDTH + 1.75);
      const fw = sampleWorld(fx, fz);
      if (fw.lake < 0.25) {
        pDum.position.set(fx, fw.height + 0.42, fz);
        pDum.rotation.set(0, yaw, 0);
        pDum.scale.set(1, 1, 1);
        pDum.updateMatrix();
        railPostMats.push(pDum.matrix.clone());
        if (i < 42) {
          const ns = ROAD_SAMPLES[Math.min(i + 2, ROAD_SAMPLES.length - 1)];
          const nfx = ns.x + ns.tz * side * (ROAD_HALF_WIDTH + 1.75);
          const nfz = ns.z - ns.tx * side * (ROAD_HALF_WIDTH + 1.75);
          const nfw = sampleWorld(nfx, nfz);
          const dx = nfx - fx, dy = nfw.height - fw.height, dz = nfz - fz;
          const len = Math.hypot(dx, dz);
          pDum.position.set((fx + nfx) * 0.5, (fw.height + nfw.height) * 0.5 + 0.68, (fz + nfz) * 0.5);
          pDum.rotation.set(-Math.atan2(dy, len), Math.atan2(dx, dz), 0);
          pDum.scale.set(1, 1, len + 0.16);
          pDum.updateMatrix();
          railBeamMats.push(pDum.matrix.clone());
        }
      }
    }
  }
  const railMat = new THREE.MeshStandardMaterial({ map: cedarTex, normalMap: barkNor, normalScale: new THREE.Vector2(1.1, 1.1), color: 0xb69578, roughness: 0.88, envMapIntensity: 0.12 });
  patchAccumulationMaterial(railMat, 0.96);
  if (railPostMats.length) {
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 1.05, 0.18), railMat, railPostMats.length);
    railPostMats.forEach((m, k) => inst.setMatrixAt(k, m));
    inst.instanceMatrix.needsUpdate = true; inst.castShadow = true; inst.receiveShadow = true; scene.add(inst);
  }
  if (railBeamMats.length) {
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 0.18, 1), railMat, railBeamMats.length);
    railBeamMats.forEach((m, k) => inst.setMatrixAt(k, m));
    inst.instanceMatrix.needsUpdate = true; inst.castShadow = true; inst.receiveShadow = true; scene.add(inst);
  }
  if (poleMats.length) {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe64833, emissive: 0x3b0c06, emissiveIntensity: 0.35, roughness: 0.42 });
    const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.032, 0.032, 1.95, 6), poleMat, poleMats.length);
    poleMats.forEach((m, k) => inst.setMatrixAt(k, m));
    inst.instanceMatrix.needsUpdate = true; scene.add(inst);
  }
  if (grassMats.length) {
    const gMat = new THREE.MeshBasicMaterial({ map: frostedGrassTex, alphaTest: 0.18, side: THREE.DoubleSide });
    const gGeo = new THREE.PlaneGeometry(0.88, 0.80);
    const inst = new THREE.InstancedMesh(gGeo, gMat, grassMats.length);
    grassMats.forEach((m, k) => inst.setMatrixAt(k, m));
    inst.instanceMatrix.needsUpdate = true; scene.add(inst);
  }

  scene.add(root);
  assetStatus.textContent = 'Canada Snow Ready · Blender 5.2 + Full PBR Detail';
  setTimeout(() => assetStatus.classList.add('is-ready'), 3200);
}

gltfLoader.load(
  './assets/canada_snow_map.glb',
  (gltf) => {
    applyBlenderMap(gltf.scene);
  },
  undefined,
  () => {}
);

// Asphalt-only skid marks (snow/powder uses the real 3D deformation height/normal buffer!)
const MAX_TRACKS = 900;
const trackGeo = new THREE.PlaneGeometry(0.30, 0.88);
trackGeo.rotateX(-Math.PI / 2);
const trackMat = new THREE.MeshBasicMaterial({ color: 0x1e2836, transparent: true, opacity: 0.36, depthWrite: false });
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
  trackDummy.position.set(wx, wy + 0.145, wz);
  trackDummy.rotation.set(0, travelAngle, 0);
  trackDummy.scale.set(1, 1, lenScale);
  trackDummy.updateMatrix();
  trackMesh.setMatrixAt(trackIdx, trackDummy.matrix);
  trackIdx = (trackIdx + 1) % MAX_TRACKS;
  trackMesh.instanceMatrix.needsUpdate = true;
}

// Billowing snow powder clouds (expand from tight tire spray into wide translucent dust clouds as they age!)
const SPRAY_COUNT = 380;
const sprayPositions = new Float32Array(SPRAY_COUNT * 3);
const spraySizes = new Float32Array(SPRAY_COUNT);
const sprayAlphas = new Float32Array(SPRAY_COUNT);
const sprayVel = Array.from({ length: SPRAY_COUNT }, () => ({ x: 0, y: -10, z: 0, life: 0, maxLife: 1, baseSize: 1.5 }));
const sprayGeo = new THREE.BufferGeometry();
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPositions, 3));
sprayGeo.setAttribute('aSize', new THREE.BufferAttribute(spraySizes, 1));
sprayGeo.setAttribute('aAlpha', new THREE.BufferAttribute(sprayAlphas, 1));
const sprayMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: {
    uColor: { value: new THREE.Color(WEATHER_MODES[0].powderTint) },
    uMap: { value: softParticleTex },
  },
  vertexShader: `
    attribute float aSize;
    attribute float aAlpha;
    varying float vAlpha;
    void main() {
      vAlpha = aAlpha;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = clamp(aSize * (340.0 / max(-mv.z, 1.0)), 0.0, 128.0);
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: `
    uniform vec3 uColor;
    uniform sampler2D uMap;
    varying float vAlpha;
    void main() {
      vec4 t = texture2D(uMap, gl_PointCoord);
      float a = t.a * vAlpha;
      if (a < 0.01) discard;
      gl_FragColor = vec4(uColor, a);
    }
  `,
});
// Keep compatibility shim for any code reading sprayMat.color
sprayMat.color = sprayMat.uniforms.uColor.value;
scene.add(new THREE.Points(sprayGeo, sprayMat));
let sprayIdx = 0;

function emitSpray(x, y, z, vx, vz, mult = 1.0) {
  const p = sprayVel[sprayIdx];
  sprayPositions[sprayIdx * 3] = x + (Math.random() - 0.5) * 0.55;
  sprayPositions[sprayIdx * 3 + 1] = y + 0.25;
  sprayPositions[sprayIdx * 3 + 2] = z + (Math.random() - 0.5) * 0.55;
  p.x = -vx * 0.16 + (Math.random() - 0.5) * 3.8 * mult;
  p.y = (1.5 + Math.random() * 2.9) * mult;
  p.z = -vz * 0.16 + (Math.random() - 0.5) * 3.8 * mult;
  p.maxLife = 1.15 + Math.random() * 0.72;
  p.life = p.maxLife;
  p.baseSize = (1.35 + Math.random() * 1.15) * mult;
  spraySizes[sprayIdx] = p.baseSize;
  sprayAlphas[sprayIdx] = 0.01;
  sprayIdx = (sprayIdx + 1) % SPRAY_COUNT;
}

// Multi-size / multi-speed fluttering snowflakes (1,800 varied crystals across 3 parallax bands)
function makeSnowLayer(count, sizeMin, sizeMax, speedMin, speedMax, windMult, opacity, spreadXZ = 112, topH = 44) {
  const pos = new Float32Array(count * 3);
  const aScale = new Float32Array(count);
  const aPhase = new Float32Array(count);
  const speeds = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = (Math.random() - 0.5) * spreadXZ;
    pos[i * 3 + 1] = Math.random() * topH;
    pos[i * 3 + 2] = (Math.random() - 0.5) * spreadXZ;
    const t = Math.random();
    aScale[i] = sizeMin + t * (sizeMax - sizeMin);
    speeds[i] = speedMin + t * (speedMax - speedMin);
    aPhase[i] = Math.random() * Math.PI * 2;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aScale', new THREE.BufferAttribute(aScale, 1));
  geo.setAttribute('aPhase', new THREE.BufferAttribute(aPhase, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uColor: { value: new THREE.Color(0xf4f9ff) },
      uOpacity: { value: opacity },
      uSizeMult: { value: 1.0 },
      uTime: { value: 0 },
    },
    vertexShader: `
      attribute float aScale;
      attribute float aPhase;
      uniform float uSizeMult;
      uniform float uTime;
      varying float vFade;
      void main() {
        vec3 p = position;
        p.x += sin(uTime * 1.4 + aPhase) * 0.45 * aScale;
        p.z += cos(uTime * 1.1 + aPhase * 1.3) * 0.35 * aScale;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = max(-mv.z, 1.0);
        gl_PointSize = clamp(aScale * uSizeMult * (280.0 / dist), 1.4, 24.0);
        vFade = clamp(1.0 - smoothstep(28.0, 74.0, dist), 0.15, 1.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying float vFade;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        float ang = atan(c.y, c.x);
        float star = 0.86 + 0.14 * cos(ang * 6.0);
        float alpha = smoothstep(star, star * 0.25, r) * uOpacity * vFade;
        if (alpha < 0.015) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });
  mat.color = mat.uniforms.uColor.value;
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  scene.add(pts);
  return { pts, geo, mat, count, speeds, windMult, spreadXZ, topH, baseOpacity: opacity };
}
const snowLayers = [
  makeSnowLayer(850, 0.12, 0.24, 2.4, 4.2, 0.65, 0.40, 128, 48), // fine slow background crystals
  makeSnowLayer(620, 0.24, 0.44, 4.5, 7.6, 1.08, 0.52, 96, 40),  // medium tumbling flakes
  makeSnowLayer(330, 0.44, 0.82, 7.4, 12.2, 1.65, 0.64, 66, 32), // large fast foreground bokeh flakes
];
const snowPoints = snowLayers[1].pts;

// Wind-stretched ground-hugging spindrift ribbon wisps blowing loose snow along the terrain
const SPINDRIFT_COUNT = 180;
const spinData = Array.from({ length: SPINDRIFT_COUNT }, () => {
  const px = spawn.x + (Math.random() - 0.5) * 90;
  const pz = spawn.z + (Math.random() - 0.5) * 90;
  return { x: px, z: pz, hOff: 0.16 + Math.random() * 1.15, sc: 4.5 + Math.random() * 6.5, seed: Math.random() };
});
const spinRibbonGeo = new THREE.PlaneGeometry(1, 0.42);
const spinMat = new THREE.MeshBasicMaterial({
  color: 0xeaf4ff,
  map: spindriftStreakTex,
  transparent: true,
  opacity: WEATHER_MODES[0].spindriftOpacity,
  depthWrite: false,
  side: THREE.DoubleSide,
});
const spinInst = new THREE.InstancedMesh(spinRibbonGeo, spinMat, SPINDRIFT_COUNT);
spinInst.frustumCulled = false;
const spinDummy = new THREE.Object3D();
scene.add(spinInst);

// Cozy rising woodsmoke puffs from the Timber Lodge stone chimney
const SMOKE_COUNT = 26;
const smokePos = new Float32Array(SMOKE_COUNT * 3);
const smokeAge = Float32Array.from({ length: SMOKE_COUNT }, (_, i) => i / SMOKE_COUNT);
const smokeGeo = new THREE.BufferGeometry();
smokeGeo.setAttribute('position', new THREE.BufferAttribute(smokePos, 3));
const smokeMat = new THREE.PointsMaterial({ color: 0xe6edf6, map: softParticleTex, size: 3.1, transparent: true, opacity: 0.30, depthWrite: false });
scene.add(new THREE.Points(smokeGeo, smokeMat));

// Diagnostic error ring buffer & Q/q screenshot recorder (works even inside sandboxed iframes!)
const errorLog = [];
const captures = [];
let shotQueued = false;
let shotFlashTimer = 0;
let shotToastTimer = 0;
let fpsEst = 60;
const btnShot = document.getElementById('btn-shot');
const btnShotsTray = document.getElementById('btn-shots-tray');
const shotFlash = document.getElementById('shot-flash');
const shotToast = document.getElementById('shot-toast');
const shotDrawer = document.getElementById('shot-drawer');
const btnShotClose = document.getElementById('btn-shot-close');
const shotList = document.getElementById('shot-list');

function pushError(kind, msg) {
  const clean = String(msg || 'Unknown error').slice(0, 220);
  errorLog.push({ t: new Date().toISOString().slice(11, 23), kind, msg: clean });
  if (errorLog.length > 12) errorLog.shift();
}
window.addEventListener('error', (e) => pushError('error', `${e.message || 'JS Error'} @ ${e.filename || ''}:${e.lineno || 0}`));
window.addEventListener('unhandledrejection', (e) => pushError('promise', e.reason && e.reason.message ? e.reason.message : String(e.reason)));
const origConsoleError = console.error.bind(console);
console.error = (...args) => {
  try { pushError('console', args.map((a) => (a && a.message ? a.message : String(a))).join(' ')); } catch {}
  origConsoleError(...args);
};

let lastShotMs = 0;
function requestBugShot() {
  const now = performance.now();
  if (now - lastShotMs < 550) return;
  lastShotMs = now;
  shotQueued = true;
}

function captureBugShotNow() {
  const ts = new Date();
  const stamp = ts.toISOString().replace(/[:.]/g, '-');
  const glCanvas = renderer.domElement;
  const out = document.createElement('canvas');
  const barH = errorLog.length ? 68 : 42;
  out.width = glCanvas.width || 1280;
  out.height = (glCanvas.height || 720) + barH;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#09111d';
  ctx.fillRect(0, 0, out.width, out.height);
  try { ctx.drawImage(glCanvas, 0, 0); } catch (e) { pushError('capture', e.message); }

  const groundY = sampleWorld(car.x, car.z).height;
  const airH = Math.max(0, car.y - groundY);
  const report = {
    time: ts.toISOString(),
    started,
    pos: [Number(car.x.toFixed(2)), Number(car.y.toFixed(2)), Number(car.z.toFixed(2))],
    headingDeg: Math.round((car.heading * 180) / Math.PI),
    speedKmh: car.speedKmh,
    gear: car.gear,
    surface: car.surface,
    airtimeM: Number(airH.toFixed(2)),
    weather: WEATHER_MODES[weatherIdx].id,
    tune: tuneKey,
    dash: car.dashState ? car.dashState.variantId : 'none',
    cam: CAMERA_MODES[camIdx],
    fps: Math.round(fpsEst),
    calls: renderer.info.render.calls,
    tris: renderer.info.render.triangles,
    errors: errorLog.slice(-4),
  };

  // Burn telemetry + latest errors straight onto PNG so sharing the screenshot reveals everything
  const y0 = out.height - barH;
  ctx.fillStyle = errorLog.length ? 'rgba(65, 14, 14, 0.96)' : 'rgba(10, 19, 32, 0.96)';
  ctx.fillRect(0, y0, out.width, barH);
  ctx.fillStyle = '#7fd4f5';
  const fs = Math.max(11, Math.min(14, Math.floor(out.width / 82)));
  ctx.font = `bold ${fs}px monospace`;
  const line1 = `[Q] ${report.time.slice(11, 19)} | ${report.speedKmh} km/h G${report.gear} | pos(${report.pos.join(',')}) | ${report.surface} air=${report.airtimeM}m | ${report.weather}/${report.tune}/${report.dash}/${report.cam} | ${report.fps}fps ${report.calls}dc ${report.tris}t | err=${errorLog.length}`;
  ctx.fillText(line1, 10, y0 + fs + 9);
  if (errorLog.length) {
    ctx.fillStyle = '#ff988c';
    const eLine = `ERR: ${errorLog.slice(-2).map((e) => `${e.kind}:${e.msg}`).join('  ||  ')}`;
    ctx.fillText(eLine.slice(0, Math.floor((out.width - 20) / (fs * 0.6))), 10, y0 + fs * 2 + 18);
  }

  const filename = `gfe_bugshot_${stamp}.png`;
  const finalizeCapture = (blobUrl) => {
    const entry = { filename, url: blobUrl, report };
    captures.unshift(entry);
    if (captures.length > 6) {
      const dropped = captures.pop();
      if (dropped && dropped.url && dropped.url.startsWith('blob:')) {
        try { URL.revokeObjectURL(dropped.url); } catch {}
      }
    }

    if (btnShotsTray) {
      btnShotsTray.classList.remove('hidden');
      btnShotsTray.textContent = `SHOTS (${captures.length})`;
    }
    renderShotTray();

    if (blobUrl) {
      try {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
      } catch {}
    }

    if (shotFlash) { shotFlash.classList.remove('hidden'); shotFlash.style.opacity = '1'; shotFlashTimer = 0.22; }
    if (shotToast) {
      shotToast.textContent = `CAPTURED [Q] #${captures.length} · ${errorLog.length} ERR`;
      shotToast.classList.remove('hidden');
      shotToastTimer = 1.8;
    }
  };

  if (out.toBlob) {
    out.toBlob((blob) => {
      const blobUrl = blob ? URL.createObjectURL(blob) : '';
      finalizeCapture(blobUrl);
    }, 'image/png');
  } else {
    finalizeCapture('');
  }
}

function renderShotTray() {
  if (!shotList) return;
  shotList.innerHTML = '';
  captures.forEach((cap) => {
    const card = document.createElement('div');
    card.className = 'shot-card';
    if (cap.url) {
      const img = document.createElement('img');
      img.src = cap.url;
      img.alt = cap.filename;
      card.appendChild(img);
    }
    const meta = document.createElement('div');
    meta.className = cap.report.errors.length ? 'shot-meta has-err' : 'shot-meta';
    meta.textContent = `${cap.report.time.slice(11, 19)} · ${cap.report.speedKmh}km/h · ${cap.report.surface} · ${cap.report.dash} · ${cap.report.calls}dc · ${cap.report.errors.length} err${cap.report.errors.length ? ': ' + cap.report.errors[cap.report.errors.length - 1].msg : ''}`;
    card.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'shot-actions';
    if (cap.url) {
      const dl = document.createElement('a');
      dl.href = cap.url;
      dl.download = cap.filename;
      dl.className = 'hud-btn';
      dl.textContent = 'SAVE PNG';
      actions.appendChild(dl);
    }
    const cp = document.createElement('button');
    cp.type = 'button';
    cp.className = 'hud-btn';
    cp.textContent = 'COPY JSON';
    cp.addEventListener('click', () => {
      const txt = JSON.stringify(cap.report, null, 2);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => { cp.textContent = 'COPIED'; setTimeout(() => { cp.textContent = 'COPY JSON'; }, 1200); }).catch(() => {});
      }
    });
    actions.appendChild(cp);
    card.appendChild(actions);
    shotList.appendChild(card);
  });
}

if (btnShot) btnShot.addEventListener('click', (e) => { requestBugShot(); e.currentTarget.blur(); focusGameCanvas(); });
if (btnShotsTray) btnShotsTray.addEventListener('click', (e) => { if (shotDrawer) shotDrawer.classList.toggle('hidden'); e.currentTarget.blur(); focusGameCanvas(); });

// Smooth sun & weather transition updater + live Sun Angle / Bearing sliders & Chains toggle!
const _tmpC = new THREE.Color();
const _curSunDir = new THREE.Vector3(...WEATHER_MODES[0].sunPos).normalize();
let _tgtSunDir = _curSunDir.clone();
let customSunOverride = false;
let sunAngleDeg = 24;
let sunBearingDeg = 102;
const sunAngleSlider = document.getElementById('sun-angle');
const sunBearingSlider = document.getElementById('sun-bearing');
const btnChains = document.getElementById('btn-chains');
const weatherTabs = Array.from(document.querySelectorAll('[data-weather]'));

function computeSliderSunDir(elevDeg, azDeg) {
  const el = (elevDeg * Math.PI) / 180;
  const az = (azDeg * Math.PI) / 180;
  return new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)).normalize();
}
function syncSlidersFromVec(vec) {
  const n = vec.clone().normalize();
  sunAngleDeg = Math.round(Math.asin(Math.max(-1, Math.min(1, n.y))) * 180 / Math.PI);
  sunBearingDeg = Math.round((Math.atan2(n.z, n.x) * 180 / Math.PI + 360) % 360);
  if (sunAngleSlider) sunAngleSlider.value = String(Math.max(6, Math.min(68, sunAngleDeg)));
  if (sunBearingSlider) sunBearingSlider.value = String(sunBearingDeg);
}
function toggleChains() {
  car.chainsOn = !car.chainsOn;
  chainMeshes.forEach((m) => { m.visible = car.chainsOn; });
  if (btnChains) {
    btnChains.textContent = car.chainsOn ? 'Chains: On' : 'Chains: Off';
    btnChains.classList.toggle('is-active', car.chainsOn);
  }
}
if (btnChains) {
  btnChains.classList.toggle('is-active', car.chainsOn);
  btnChains.addEventListener('click', (e) => { toggleChains(); e.currentTarget.blur(); focusGameCanvas(); });
}
if (sunAngleSlider) {
  sunAngleSlider.addEventListener('input', () => {
    sunAngleDeg = Number(sunAngleSlider.value);
    customSunOverride = true;
    _tgtSunDir.copy(computeSliderSunDir(sunAngleDeg, sunBearingDeg));
    _curSunDir.copy(_tgtSunDir);
  });
}
if (sunBearingSlider) {
  sunBearingSlider.addEventListener('input', () => {
    sunBearingDeg = Number(sunBearingSlider.value);
    customSunOverride = true;
    _tgtSunDir.copy(computeSliderSunDir(sunAngleDeg, sunBearingDeg));
    _curSunDir.copy(_tgtSunDir);
  });
}
weatherTabs.forEach((tab) => {
  tab.addEventListener('click', (e) => {
    customSunOverride = false;
    applyWeather(Number(tab.dataset.weather));
    e.currentTarget.blur();
    focusGameCanvas();
  });
});

function syncWeatherState(w, t) {
  if (!customSunOverride) _tgtSunDir.set(...w.sunPos).normalize();
  _curSunDir.lerp(_tgtSunDir, t).normalize();
  skyMat.uniforms.topColor.value.lerp(_tmpC.setHex(w.skyTop), t);
  skyMat.uniforms.midColor.value.lerp(_tmpC.setHex(w.skyMid), t);
  skyMat.uniforms.bottomColor.value.lerp(_tmpC.setHex(w.skyBottom), t);
  skyMat.uniforms.sunDir.value.copy(_curSunDir);
  skyMat.uniforms.sunColor.value.lerp(_tmpC.setHex(w.sunColor), t);
  skyMat.uniforms.cloudTint.value.lerp(_tmpC.setHex(w.cloudTint), t);
  skyMat.uniforms.haloStrength.value += (w.haloStrength - skyMat.uniforms.haloStrength.value) * t;
  skyMat.uniforms.haloTint.value.lerp(_tmpC.setHex(w.haloTint), t);
  skyMat.uniforms.starStrength.value += (w.starStrength - skyMat.uniforms.starStrength.value) * t;
  if (hdriEnvTex) {
    scene.environment = hdriEnvTex;
    scene.environmentIntensity += (w.envIntensity - scene.environmentIntensity) * t;
    scene.background = w.useHdriBg ? hdriEnvTex : null;
    skyMesh.visible = !w.useHdriBg;
  } else {
    scene.background = null;
    skyMesh.visible = true;
  }
  scene.fog.color.lerp(_tmpC.setHex(w.fogColor), t);
  scene.fog.density += (w.fogDensity - scene.fog.density) * t;
  sunLight.color.lerp(_tmpC.setHex(w.sunColor), t);
  sunLight.intensity += (w.sunIntensity - sunLight.intensity) * t;
  hemiLight.color.lerp(_tmpC.setHex(w.hemiSky), t);
  hemiLight.groundColor.lerp(_tmpC.setHex(w.hemiGround), t);
  hemiLight.intensity += (w.hemiIntensity - hemiLight.intensity) * t;
  headlightL.intensity += (w.headlightIntensity - headlightL.intensity) * t;
  headlightR.intensity += (w.headlightIntensity - headlightR.intensity) * t;
  headFlares.forEach((f) => { f.material.opacity += (w.flareOpacity - f.material.opacity) * t; });
  lampHalos.forEach((sp) => { sp.material.opacity += (w.lampHaloOpacity - sp.material.opacity) * t; });
  sprayMat.uniforms.uColor.value.lerp(_tmpC.setHex(w.powderTint), t);
  spinMat.color.lerp(_tmpC.setHex(w.powderTint), t);
  spinMat.opacity += (w.spindriftOpacity - spinMat.opacity) * t;
  snowLayers.forEach((l, li) => {
    l.mat.uniforms.uColor.value.lerp(_tmpC.setHex(w.powderTint), t);
    const tgtOp = Math.min(0.95, w.snowOpacity * (li === 2 ? 1.15 : (li === 1 ? 1.0 : 0.82)));
    const tgtSz = w.id === 'whiteout' ? 1.48 : (w.id === 'moonlight' ? 1.22 : 1.0);
    l.mat.uniforms.uOpacity.value += (tgtOp - l.mat.uniforms.uOpacity.value) * t;
    l.mat.uniforms.uSizeMult.value += (tgtSz - l.mat.uniforms.uSizeMult.value) * t;
  });
  snowShaderUniforms.uSnowSunDir.value.copy(_curSunDir);
  snowShaderUniforms.uSnowSunCol.value.lerp(_tmpC.setHex(w.sunColor), t);
  snowShaderUniforms.uSnowSkyTint.value.lerp(_tmpC.setHex(w.hemiSky), t);
  snowShaderUniforms.uSnowSssCol.value.lerp(_tmpC.setHex(w.sssColor), t);
  snowShaderUniforms.uSnowSssStr.value += (w.sssStrength - snowShaderUniforms.uSnowSssStr.value) * t;
  snowShaderUniforms.uSnowGlintStr.value += (w.glintStrength - snowShaderUniforms.uSnowGlintStr.value) * t;
  snowShaderUniforms.uSnowAccum.value += (w.snowAccum - snowShaderUniforms.uSnowAccum.value) * t;
  renderer.toneMappingExposure += (w.exposure - renderer.toneMappingExposure) * t;
  const tgtSway = w.id === 'whiteout' ? 0.44 : (w.id === 'sunset' ? 0.24 : 0.16);
  for (const pm of photoForestMats) {
    pm.uniforms.uTint.value.lerp(_tmpC.setHex(w.kitTint), t);
    pm.uniforms.uSunDir.value.copy(_curSunDir);
    pm.uniforms.uFogColor.value.lerp(_tmpC.setHex(w.fogColor), t);
    pm.uniforms.uFogDensity.value += (w.fogDensity - pm.uniforms.uFogDensity.value) * t;
    if (pm.uniforms.uSway && pm.uniforms.uSway.value > 0) {
      pm.uniforms.uSway.value += (tgtSway - pm.uniforms.uSway.value) * t;
    }
  }
}

function applyWeather(idx, instant = false) {
  weatherIdx = ((idx % WEATHER_MODES.length) + WEATHER_MODES.length) % WEATHER_MODES.length;
  const w = WEATHER_MODES[weatherIdx];
  customSunOverride = false;
  if (btnWeather) btnWeather.textContent = w.label;
  weatherTabs.forEach((tb) => tb.classList.toggle('is-active', Number(tb.dataset.weather) === weatherIdx));
  syncSlidersFromVec(new THREE.Vector3(...w.sunPos));
  if (instant) syncWeatherState(w, 1.0);
}
applyWeather(0, true);

// Input handling (supports both e.code and e.key for PC/laptop & international keyboards)
const keys = new Set();
const touch = { left: false, right: false, gas: false, brake: false, drift: false, boost: false, jump: false };
let jumpQueued = false;
const focusHintEl = document.getElementById('focus-hint');

function updateFocusHint() {
  if (!focusHintEl) return;
  const hasFocus = document.hasFocus();
  focusHintEl.classList.toggle('hidden', !started || hasFocus);
}

function focusGameCanvas() {
  try {
    if (canvas && canvas.focus) canvas.focus({ preventScroll: true });
  } catch {}
  updateFocusHint();
}

function normalizeDrivingAction(e) {
  const code = e.code || '';
  const k = (e.key || '').toLowerCase();
  if (code === 'KeyW' || k === 'w' || code === 'ArrowUp' || k === 'arrowup') return 'gas';
  if (code === 'KeyS' || k === 's' || code === 'ArrowDown' || k === 'arrowdown') return 'brake';
  if (code === 'KeyA' || k === 'a' || code === 'ArrowLeft' || k === 'arrowleft') return 'left';
  if (code === 'KeyD' || k === 'd' || code === 'ArrowRight' || k === 'arrowright') return 'right';
  if (code === 'Space' || k === ' ' || code === 'KeyJ' || k === 'j') return 'jump';
  if (code === 'AltLeft' || code === 'AltRight' || k === 'alt' || k === 'altgraph') return 'handbrake';
  if (code === 'ShiftLeft' || code === 'ShiftRight' || k === 'shift') return 'boost';
  if (code === 'KeyQ' || k === 'q') return 'shot';
  if (code === 'KeyC' || k === 'c') return 'cam';
  if (code === 'KeyT' || k === 't') return 'weather';
  if (code === 'KeyK' || k === 'k') return 'chains';
  if (code === 'KeyH' || k === 'h') return 'tune';
  if (code === 'KeyB' || k === 'b') return 'dash';
  if (code === 'KeyR' || k === 'r') return 'reset';
  if (code === 'KeyM' || k === 'm') return 'audio';
  if (code === 'Enter' || k === 'enter') return 'start';
  return '';
}

function onKeyDown(e) {
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  const action = normalizeDrivingAction(e);
  if (!action) return;
  if (['gas', 'brake', 'left', 'right', 'jump', 'handbrake'].includes(action)) e.preventDefault();
  if (action === 'shot') {
    if (!e.repeat) requestBugShot();
    return;
  }
  if (!started && (action === 'start' || action === 'jump')) {
    startGame();
    focusGameCanvas();
    return;
  }
  if (action === 'jump' && !keys.has('jump')) jumpQueued = true;
  keys.add(action);
  updateFocusHint();
  if (e.repeat) return;
  if (action === 'cam') cycleCamera();
  if (action === 'weather') applyWeather(weatherIdx + 1);
  if (action === 'chains') toggleChains();
  if (action === 'tune') cycleTune();
  if (action === 'dash') cycleDash();
  if (action === 'reset') resetCar();
  if (action === 'audio') toggleAudio();
}

function onKeyUp(e) {
  const action = normalizeDrivingAction(e);
  if (!action) return;
  if (action === 'handbrake') e.preventDefault();
  keys.delete(action);
}

window.addEventListener('keydown', onKeyDown, { passive: false });
window.addEventListener('keyup', onKeyUp, { passive: false });
window.addEventListener('blur', () => { keys.clear(); updateFocusHint(); });
window.addEventListener('focus', updateFocusHint);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) keys.clear();
  updateFocusHint();
});
if (canvas) {
  canvas.addEventListener('pointerdown', focusGameCanvas);
}

function bindTouchBtn(id, field) {
  const el = document.getElementById(id);
  if (!el) return;
  const on = (e) => {
    e.preventDefault();
    if (field === 'jump' && !touch.jump) jumpQueued = true;
    touch[field] = true;
    el.classList.add('pressed');
    focusGameCanvas();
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
  const left = keys.has('left') || touch.left;
  const right = keys.has('right') || touch.right;
  const gas = keys.has('gas') || touch.gas;
  const brake = keys.has('brake') || touch.brake;
  const jumpPressed = jumpQueued;
  jumpQueued = false;
  return {
    steer: (left ? 1 : 0) - (right ? 1 : 0),
    throttle: gas ? 1 : 0,
    brake: brake ? 1 : 0,
    handbrake: keys.has('handbrake') || touch.drift,
    boost: keys.has('boost') || touch.boost,
    jumpPressed,
    jumpHeld: keys.has('jump') || touch.jump,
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
  car.lastImpact = 0;
  car.lastImpactType = '';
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
  focusGameCanvas();
}

function bindHudButton(el, fn) {
  if (!el) return;
  el.addEventListener('click', (e) => {
    fn(e);
    if (e.currentTarget && e.currentTarget.blur) e.currentTarget.blur();
    focusGameCanvas();
  });
}

bindHudButton(document.getElementById('btn-drive'), startGame);
document.querySelectorAll('[data-tune]').forEach((btn) => bindHudButton(btn, () => cycleTune(btn.dataset.tune)));
if (btnWeather) bindHudButton(btnWeather, () => applyWeather(weatherIdx + 1));
bindHudButton(btnTune, () => cycleTune());
bindHudButton(btnDash, cycleDash);
bindHudButton(btnCamera, cycleCamera);
bindHudButton(btnAudio, toggleAudio);
bindHudButton(btnReset, resetCar);
bindHudButton(btnShotClose, () => shotDrawer && shotDrawer.classList.add('hidden'));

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
    const dist = 6.05 + Math.min(1.75, car.speed * 0.034);
    camPosTarget.set(car.x - fx * dist, car.y + 2.34, car.z - fz * dist);
    camLookTarget.set(car.x + fx * 9.0, car.y + 1.18, car.z + fz * 9.0);
  } else if (mode === 'RALLY') {
    camPosTarget.set(car.x - fx * 5.0, car.y + 1.85, car.z - fz * 5.0);
    camLookTarget.set(car.x + fx * 8.5, car.y + 1.05, car.z + fz * 8.5);
  } else if (mode === 'HOOD') {
    camPosTarget.set(car.x + fx * 0.92, car.y + 1.46 + car.heave * 0.5, car.z + fz * 0.92);
    camLookTarget.set(car.x + fx * 18.0, car.y + 1.18, car.z + fz * 18.0);
  } else {
    orbitAngle += dt * 0.35;
    camPosTarget.set(car.x + Math.sin(orbitAngle) * 7.8, car.y + 2.8, car.z + Math.cos(orbitAngle) * 7.8);
    camLookTarget.set(car.x, car.y + 0.95, car.z);
  }
  const smooth = mode === 'HOOD' ? 1 - Math.exp(-24 * dt) : 1 - Math.exp(-8.0 * dt);
  camera.position.lerp(camPosTarget, smooth);
  camera.lookAt(camLookTarget);
  const targetFov = 56 + Math.min(16, car.speed * 0.28) + (car.dashActive ? 7 : (car.boosting ? 4 : 0));
  camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6 * dt));
  camera.updateProjectionMatrix();
}

let lastTime = performance.now();
function animate(now) {
  requestAnimationFrame(animate);
  const rawDt = (now - lastTime) / 1000;
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  lastTime = now;
  fpsEst += ((1 / Math.max(0.005, rawDt)) - fpsEst) * 0.08;

  if (shotFlashTimer > 0) {
    shotFlashTimer -= dt;
    if (shotFlash && shotFlashTimer <= 0) shotFlash.classList.add('hidden');
    else if (shotFlash) shotFlash.style.opacity = String(Math.max(0, shotFlashTimer / 0.22));
  }
  if (shotToastTimer > 0) {
    shotToastTimer -= dt;
    if (shotToast && shotToastTimer <= 0) shotToast.classList.add('hidden');
  }

  if (started) {
    stepCarPhysics(car, getInput(), dt, tuneKey);
    audio.update(car);
  }

  // Ride flush on the crowned asphalt ribbon using exact cross-section height (no step drop at lane edges)
  const wNow = sampleWorld(car.x, car.z);
  const yLift = sampleRoadCrownLift(wNow.roadDist);
  const groundY = wNow.height;
  const airH = Math.max(0, car.y - groundY);
  const landDip = car.jumpState ? car.jumpState.suspensionDip : 0;
  carRoot.position.set(car.x, car.y + yLift, car.z);
  // Align chassis smoothly with road/terrain slope normal while grounded; level out gently while airborne
  const gn = car.grounded && car.groundNormal ? car.groundNormal : { x: 0, y: 1, z: 0 };
  const targetUp = animate._upVec || (animate._upVec = new THREE.Vector3(0, 1, 0));
  const curUp = animate._curUp || (animate._curUp = new THREE.Vector3(0, 1, 0));
  targetUp.set(gn.x, gn.y, gn.z).normalize();
  curUp.lerp(targetUp, 1 - Math.exp(-12 * dt)).normalize();
  const qYaw = animate._qYaw || (animate._qYaw = new THREE.Quaternion());
  const qTilt = animate._qTilt || (animate._qTilt = new THREE.Quaternion());
  const worldUp = animate._worldUp || (animate._worldUp = new THREE.Vector3(0, 1, 0));
  qYaw.setFromAxisAngle(worldUp, car.heading);
  qTilt.setFromUnitVectors(worldUp, curUp);
  carRoot.quaternion.copy(qTilt).multiply(qYaw);
  carBodyPivot.position.y = car.heave - landDip * 0.55;
  carBodyPivot.rotation.set(car.pitch, 0, car.roll);

  contactShadow.position.y = 0.075 - airH;
  contactShadow.scale.setScalar(1.02 + Math.min(0.45, airH * 0.18));
  contactShadow.material.opacity = Math.max(0.20, 0.86 - airH * 0.20);

  if (wheels.fl) { wheels.fl.rotation.y = car.steer * 0.52; wheels.fl.rotation.x = -car.wheelSpin; }
  if (wheels.fr) { wheels.fr.rotation.y = car.steer * 0.52; wheels.fr.rotation.x = -car.wheelSpin; }
  if (wheels.rl) wheels.rl.rotation.x = -car.wheelSpin;
  if (wheels.rr) wheels.rr.rotation.x = -car.wheelSpin;

  const tailEm = car.braking ? 3.2 : 0.95;
  for (const mat of tailMaterials) {
    if ('emissiveIntensity' in mat) mat.emissiveIntensity = tailEm;
  }
  const tailFlareOp = car.braking ? 0.85 : (weatherIdx === 0 ? 0.0 : 0.28);
  tailFlares.forEach((f) => { f.material.opacity = tailFlareOp; });
  const dashOp = car.dashActive ? 0.88 : (car.boosting ? 0.42 : 0.0);
  dashFlares.forEach((f) => {
    f.material.opacity = dashOp;
    const sc = car.dashActive ? 0.95 + Math.random() * 0.45 : 0.65;
    f.scale.set(sc, sc, 1);
  });

  const wMode = WEATHER_MODES[weatherIdx];
  syncWeatherState(wMode, 1 - Math.exp(-4.2 * dt));
  sunLight.position.set(car.x + _curSunDir.x * 110, car.y + _curSunDir.y * 110, car.z + _curSunDir.z * 110);
  sunLight.target.position.set(car.x, car.y, car.z);
  sunLight.target.updateMatrixWorld();

  for (const c of checkpointRings) {
    c.beam.material = c.id === car.nextCheckpoint ? c.activeMat : c.bannerMat;
  }

  snowShaderUniforms.uSnowTime.value += dt;
  for (let pi = 0; pi < photoForestMats.length; pi++) {
    if (photoForestMats[pi].uniforms.uTime) photoForestMats[pi].uniforms.uTime.value = snowShaderUniforms.uSnowTime.value;
  }
  updateDeformOrigin(car.x, car.z);
  decaySnowDeform(dt, wMode.refillRate);

  const onSnowyGround = car.surface !== 'tarmac' || wNow.roadDist > ROAD_HALF_WIDTH - 1.3;
  // Landing impact crater & radial snow burst whenever anything slams down onto snow!
  if (animate._wasGrounded === false && car.grounded && onSnowyGround && car.surface !== 'ice') {
    stampSnowDeform(car.x, car.z, 2.05, 1.0, 1.0);
    for (let k = 0; k < 14; k++) {
      const a = (k / 14) * Math.PI * 2;
      emitSpray(car.x + Math.cos(a) * 1.4, car.y + yLift, car.z + Math.sin(a) * 1.4, Math.cos(a) * -10, Math.sin(a) * -10, 1.55);
    }
  }
  animate._wasGrounded = car.grounded;

  if (started && car.speed > 0.6 && car.grounded) {
    const fx = Math.sin(car.heading), fz = Math.cos(car.heading);
    const rx = Math.cos(car.heading), rz = -Math.sin(car.heading);
    const shouldAsphaltMark = car.surface === 'tarmac' && car.drifting;

    // Press all 4 wheel ruts, drift bumper drag, and deep-powder belly trails into the snow!
    if (onSnowyGround && car.surface !== 'ice') {
      const depth = car.surface === 'powder' ? 0.98 : 0.80;
      const ridge = car.surface === 'powder' ? 0.96 : 0.74;
      for (const frontBack of [1.34, -1.34]) {
        for (const side of [-0.94, 0.94]) {
          stampSnowDeform(
            car.x + fx * frontBack + rx * side,
            car.z + fz * frontBack + rz * side,
            0.40,
            depth,
            ridge
          );
        }
      }
      if (car.surface === 'powder' || car.drifting) {
        stampSnowDeform(car.x - fx * 1.25, car.z - fz * 1.25, 1.05, 0.62, 0.55);
      }
    }

    [-0.96, 0.96].forEach((side, wIdx) => {
      const bx = car.x - fx * 1.34 + rx * side;
      const bz = car.z - fz * 1.34 + rz * side;
      if (shouldAsphaltMark) {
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

    // Billowing powder dust clouds kicked up by any snow movement, drifting, boost or speed
    const kickPowder = car.drifting || car.surface === 'powder' || (onSnowyGround && car.speed > 1.8) || (car.speed > 10);
    if (kickPowder) {
      const isDeep = car.drifting || car.surface === 'powder';
      const count = isDeep ? 3 : 2;
      const mult = isDeep ? 1.45 : (onSnowyGround ? 1.15 : 0.68);
      for (const side of [-0.96, 0.96]) {
        for (let k = 0; k < count; k++) {
          emitSpray(car.x - fx * 1.55 + rx * side, car.y + yLift, car.z - fz * 1.55 + rz * side, car.vx, car.vz, mult);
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
      const age = 1 - Math.max(0, p.life) / p.maxLife;
      p.y -= 3.2 * dt;
      p.x *= Math.exp(-1.15 * dt);
      p.z *= Math.exp(-1.15 * dt);
      sprayPositions[i * 3] += p.x * dt;
      sprayPositions[i * 3 + 1] += p.y * dt;
      sprayPositions[i * 3 + 2] += p.z * dt;
      spraySizes[i] = p.baseSize * (1.0 + age * 2.9);
      sprayAlphas[i] = Math.sin(Math.min(1, age) * Math.PI) * 0.56;
    } else {
      sprayPositions[i * 3 + 1] = -200;
      sprayAlphas[i] = 0;
    }
  }
  sprayGeo.attributes.position.needsUpdate = true;
  sprayGeo.attributes.aSize.needsUpdate = true;
  sprayGeo.attributes.aAlpha.needsUpdate = true;

  // Per-flake varied size/speed fluttering snowfall
  const windX = wMode.spindriftSpeed * 0.44;
  const windZ = wMode.spindriftSpeed * 0.28;
  for (let li = 0; li < snowLayers.length; li++) {
    const layer = snowLayers[li];
    layer.mat.uniforms.uTime.value = snowShaderUniforms.uSnowTime.value;
    const arr = layer.geo.attributes.position.array;
    const wx = windX * layer.windMult;
    const wz = windZ * layer.windMult;
    const half = layer.spreadXZ * 0.5;
    for (let i = 0; i < layer.count; i++) {
      const fall = layer.speeds[i] * wMode.snowCountSpeed;
      let x = arr[i * 3] + wx * dt;
      let y = arr[i * 3 + 1] - fall * dt;
      let z = arr[i * 3 + 2] + wz * dt;
      if (y < car.y - 2 || Math.abs(x - car.x) > half + 8 || Math.abs(z - car.z) > half + 8) {
        x = car.x + (Math.random() - 0.5) * layer.spreadXZ;
        y = car.y + layer.topH * (0.65 + Math.random() * 0.35);
        z = car.z + (Math.random() - 0.5) * layer.spreadXZ;
      }
      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    layer.geo.attributes.position.needsUpdate = true;
  }

  // Wind-aligned ground-hugging spindrift ribbons blowing loose snow across mounds
  const spWindX = wMode.spindriftSpeed * 1.25;
  const spWindZ = wMode.spindriftSpeed * 0.52;
  const spYaw = Math.atan2(spWindX, spWindZ) + Math.PI * 0.5;
  for (let i = 0; i < SPINDRIFT_COUNT; i++) {
    const d = spinData[i];
    d.x += spWindX * (0.65 + d.seed * 0.7) * dt;
    d.z += spWindZ * (0.65 + d.seed * 0.7) * dt;
    if (Math.hypot(d.x - car.x, d.z - car.z) > 48) {
      d.x = car.x + (Math.random() - 0.5) * 76 - spWindX * 0.6;
      d.z = car.z + (Math.random() - 0.5) * 76 - spWindZ * 0.6;
    }
    const gy = sampleWorld(d.x, d.z).height;
    spinDummy.position.set(d.x, gy + d.hOff, d.z);
    spinDummy.rotation.set(0, spYaw, 0);
    spinDummy.scale.set(d.sc, 1.0 + d.seed * 1.15, 1);
    spinDummy.updateMatrix();
    spinInst.setMatrixAt(i, spinDummy.matrix);
  }
  spinInst.instanceMatrix.needsUpdate = true;

  // Drift gentle woodsmoke puffs upward & downwind from the Lodge chimney
  const chAnchor = window._chimneyTop;
  if (chAnchor) {
    const sArr = smokeGeo.attributes.position.array;
    for (let i = 0; i < SMOKE_COUNT; i++) {
      smokeAge[i] = (smokeAge[i] + dt * 0.14) % 1.0;
      const a = smokeAge[i];
      sArr[i * 3] = chAnchor.x + a * (1.8 + wMode.spindriftSpeed * 0.42) + Math.sin(snowShaderUniforms.uSnowTime.value * 0.9 + i) * a * 0.85;
      sArr[i * 3 + 1] = chAnchor.y + a * 11.5;
      sArr[i * 3 + 2] = chAnchor.z + a * (0.9 + wMode.spindriftSpeed * 0.22);
    }
    smokeGeo.attributes.position.needsUpdate = true;
    smokeMat.color.setHex(wMode.id === 'sunset' ? 0xf2d9ce : (wMode.id === 'moonlight' ? 0x6f87aa : 0xe8eff8));
  }

  updateCamera(dt);

  if (started) {
    speedEl.textContent = String(car.speedKmh);
    gearEl.textContent = car.gear === -1 ? 'R' : car.gear === 0 ? 'N' : String(car.gear);
    rpmFill.style.width = `${Math.round(car.rpm * 100)}%`;
    boostFill.style.width = `${Math.round(car.boost)}%`;
    boostFill.style.background = car.dashActive ? '#ffffff' : '';
    const surf = SURFACE_PARAMS[car.surface];
    if (car.lastImpact > 0.16 && car.lastImpactType) {
      const hitLabels = { pine: 'TREE HIT', boulder: 'BOULDER HIT', pillar: 'POST HIT', lodge: 'LODGE WALL', berm: 'SNOWBANK' };
      surfEl.textContent = hitLabels[car.lastImpactType] || 'IMPACT';
      surfEl.className = 'surface-badge surface-powder';
    } else if (!car.grounded && airH > 0.12) {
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

  // Capture screenshot synchronously right after WebGL draw so no preserveDrawingBuffer overhead is needed
  if (shotQueued) {
    shotQueued = false;
    captureBugShotNow();
  }
}

requestAnimationFrame(animate);
