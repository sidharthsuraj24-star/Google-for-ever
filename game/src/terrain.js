// Clean-room mathematical Canada Snow open-world terrain, alpine rally loop, and frozen glacial lake.

export const WORLD_RADIUS = 310;
export const ROAD_HALF_WIDTH = 7.4;
export const SHOULDER_HALF_WIDTH = 12.2;
export const LAKE_CENTER = { x: -82, z: 54 };
export const LAKE_RX = 56;
export const LAKE_RZ = 42;
export const LAKE_Y = 0.0;

// Smooth closed rally loop control points around the valley and lakeside pass
const CONTROL_POINTS = [
  [0, -142],
  [92, -138],
  [162, -74],
  [168, 18],
  [124, 108],
  [44, 152],
  [-48, 146],
  [-136, 118],
  [-168, 38],
  [-142, -52],
  [-86, -124],
];

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// Precompute dense spline samples for fast distance & elevation lookups
export const ROAD_SAMPLES = [];
const SUBDIV = 28;
const nCtrl = CONTROL_POINTS.length;
for (let i = 0; i < nCtrl; i++) {
  const p0 = CONTROL_POINTS[(i - 1 + nCtrl) % nCtrl];
  const p1 = CONTROL_POINTS[i];
  const p2 = CONTROL_POINTS[(i + 1) % nCtrl];
  const p3 = CONTROL_POINTS[(i + 2) % nCtrl];
  for (let s = 0; s < SUBDIV; s++) {
    const t = s / SUBDIV;
    const x = catmullRom(p0[0], p1[0], p2[0], p3[0], t);
    const z = catmullRom(p0[1], p1[1], p2[1], p3[1], t);
    // Gentle alpine elevation change: stays low near the frozen lake (-X, +Z), climbs in the north/east ridge
    const elev = 2.6 + Math.sin((i + t) * (Math.PI * 2 / nCtrl) - 0.5) * 4.4 + Math.cos((i + t) * 1.15) * 2.2;
    const lakeFactor = lakeMask(x, z);
    const h = Math.max(LAKE_Y + 0.55, elev * (1 - lakeFactor * 0.72));
    ROAD_SAMPLES.push({ x, z, y: h });
  }
}

// Compute tangents & checkpoint indices
for (let i = 0; i < ROAD_SAMPLES.length; i++) {
  const prev = ROAD_SAMPLES[(i - 1 + ROAD_SAMPLES.length) % ROAD_SAMPLES.length];
  const next = ROAD_SAMPLES[(i + 1) % ROAD_SAMPLES.length];
  const dx = next.x - prev.x;
  const dz = next.z - prev.z;
  const len = Math.hypot(dx, dz) || 1;
  ROAD_SAMPLES[i].tx = dx / len;
  ROAD_SAMPLES[i].tz = dz / len;
}

export const CHECKPOINTS = [0, 52, 104, 156, 208, 260].map((idx, k) => {
  const p = ROAD_SAMPLES[idx % ROAD_SAMPLES.length];
  return { id: k, x: p.x, z: p.z, y: p.y, tx: p.tx, tz: p.tz };
});

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function lakeMask(x, z) {
  const dx = (x - LAKE_CENTER.x) / LAKE_RX;
  const dz = (z - LAKE_CENTER.z) / LAKE_RZ;
  const d = Math.hypot(dx, dz);
  return 1 - smoothstep(0.84, 1.18, d);
}

export function sampleRoadCrownLift(roadDist) {
  const hw = ROAD_HALF_WIDTH + 0.3;
  if (roadDist <= 0) return 0.125;
  if (roadDist <= hw) return 0.125 - (roadDist / hw) * 0.065;
  if (roadDist <= hw + 0.4) return 0.06 * (1 - (roadDist - hw) / 0.4);
  return 0.0;
}

function nearestRoad(x, z) {
  let bestD2 = Infinity;
  let bestIdx = 0;
  let bestSample = ROAD_SAMPLES[0];
  const n = ROAD_SAMPLES.length;
  for (let i = 0; i < n; i++) {
    const a = ROAD_SAMPLES[i];
    const b = ROAD_SAMPLES[(i + 1) % n];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLen2 = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / abLen2));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const dx = x - px;
    const dz = z - pz;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = i;
      const tx = a.tx + (b.tx - a.tx) * t;
      const tz = a.tz + (b.tz - a.tz) * t;
      const tLen = Math.hypot(tx, tz) || 1;
      bestSample = {
        x: px,
        z: pz,
        y: a.y + (b.y - a.y) * t,
        tx: tx / tLen,
        tz: tz / tLen,
      };
    }
  }
  return { sample: bestSample, dist: Math.sqrt(bestD2), index: bestIdx };
}

function rawMountainHeight(x, z) {
  const r = Math.hypot(x, z);
  const hills =
    Math.sin(x * 0.018) * Math.cos(z * 0.015) * 6.5 +
    Math.sin((x + z) * 0.009) * 5.2 +
    Math.cos(x * 0.043 - z * 0.037) * 1.6;
  const ridge = smoothstep(182, 310, r) * (32 + 18 * Math.sin(Math.atan2(z, x) * 5.0 + 0.4) ** 2);
  return 2.4 + hills * 0.72 + ridge;
}

export function sampleWorld(x, z) {
  const road = nearestRoad(x, z);
  const lake = lakeMask(x, z);
  const baseH = rawMountainHeight(x, z);

  // Carve smooth alpine basin for the frozen glacial lake
  const terrainWithLake = baseH * (1 - lake) + LAKE_Y * lake;

  // Flatten & grade road corridor smoothly into surrounding snowbanks
  const roadBlend = 1 - smoothstep(ROAD_HALF_WIDTH + 1.0, SHOULDER_HALF_WIDTH + 10.0, road.dist);
  const height = terrainWithLake * (1 - roadBlend) + road.sample.y * roadBlend;

  // Determine driving surface for physics + visuals (tarmac covers the full asphalt ribbon to edge lines)
  let surface = 'powder';
  if (lake > 0.72 && road.dist > ROAD_HALF_WIDTH + 1.2) {
    surface = 'ice';
  } else if (road.dist <= ROAD_HALF_WIDTH - 0.35) {
    surface = 'tarmac';
  } else if (road.dist <= ROAD_HALF_WIDTH + 2.2) {
    surface = 'snow';
  } else if (lake > 0.35) {
    surface = 'ice';
  }

  return {
    height,
    surface,
    roadDist: road.dist,
    roadIndex: road.index,
    roadSample: road.sample,
    lake,
  };
}

export function sampleNormal(x, z) {
  const eps = 1.2;
  const hL = sampleWorld(x - eps, z).height;
  const hR = sampleWorld(x + eps, z).height;
  const hD = sampleWorld(x, z - eps).height;
  const hU = sampleWorld(x, z + eps).height;
  const nx = hL - hR;
  const ny = 2 * eps;
  const nz = hD - hU;
  const len = Math.hypot(nx, ny, nz) || 1;
  return { x: nx / len, y: ny / len, z: nz / len };
}

export function getSpawnTransform() {
  const s = ROAD_SAMPLES[0];
  return {
    x: s.x,
    y: s.y,
    z: s.z,
    heading: Math.atan2(s.tx, s.tz),
  };
}

// Timber Rally Lodge footprint positioned cleanly beside the start corridor (never blocking road)
export const LODGE_POS = (() => {
  const s = ROAD_SAMPLES[8];
  const rx = s.tz;
  const rz = -s.tx;
  const px = s.x + rx * (ROAD_HALF_WIDTH + 17.5);
  const pz = s.z + rz * (ROAD_HALF_WIDTH + 17.5);
  return { x: px, z: pz, y: s.y, heading: Math.atan2(s.tx, s.tz) - Math.PI * 0.5, radius: 7.4 };
})();

let _cachedObstacles = null;
export function getWorldObstacles() {
  if (_cachedObstacles) return _cachedObstacles;
  let seed = 20261227;
  const rand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const pines = [];
  const boulders = [];
  const colliders = [];

  // Rally lodge solid cabin collider
  colliders.push({ x: LODGE_POS.x, z: LODGE_POS.z, r: LODGE_POS.radius, type: 'lodge' });

  // Checkpoint arch timber pillars (left & right posts — center stays wide open!)
  CHECKPOINTS.forEach((cp) => {
    const rx = cp.tz;
    const rz = -cp.tx;
    const halfW = ROAD_HALF_WIDTH + 1.4;
    for (const side of [-1, 1]) {
      colliders.push({
        x: cp.x + rx * side * halfW,
        z: cp.z + rz * side * halfW,
        r: 0.65,
        type: 'pillar',
      });
    }
  });

  // Deterministic trees & boulders shared identically by renderer + physics + Blender map exporter
  let placed = 0;
  for (let attempt = 0; attempt < 2200 && placed < 260; attempt++) {
    const a = rand() * Math.PI * 2;
    const r = 24 + Math.pow(rand(), 0.72) * (WORLD_RADIUS - 58);
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const w = sampleWorld(x, z);
    if (w.roadDist < ROAD_HALF_WIDTH + 7.8 || w.lake > 0.25) continue;
    if (Math.hypot(x - LODGE_POS.x, z - LODGE_POS.z) < LODGE_POS.radius + 7.0) continue;

    // Prevent overlapping existing pines/boulders (minimum clean spacing)
    let tooClose = false;
    for (let k = 0; k < colliders.length; k++) {
      const c = colliders[k];
      if (Math.hypot(x - c.x, z - c.z) < c.r + 4.4) { tooClose = true; break; }
    }
    if (tooClose) continue;

    if (rand() < 0.17) {
      const sc = 0.85 + rand() * 1.45;
      const rot = rand() * Math.PI * 2;
      boulders.push({ x, y: w.height - 0.78 * sc, z, sc, rot });
      colliders.push({ x, z, r: 1.55 * sc, type: 'boulder' });
    } else {
      const sc = 0.92 + rand() * 1.05;
      const rot = rand() * Math.PI * 2;
      pines.push({ x, y: w.height - 0.28, z, sc, rot });
      // Solid trunk + dense inner bough collision radius so car never clips inside the tree
      colliders.push({ x, z, r: Math.max(0.85, 0.78 * sc), type: 'pine' });
    }
    placed++;
  }

  _cachedObstacles = { pines, boulders, colliders };
  return _cachedObstacles;
}

