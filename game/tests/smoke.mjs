import assert from 'node:assert/strict';
import test from 'node:test';
import { CHECKPOINTS, LAKE_CENTER, ROAD_SAMPLES, getSpawnTransform, getWorldObstacles, sampleWorld } from '../src/terrain.js';
import { createCarState, stepCarPhysics } from '../src/physics.js';

// Minimal localStorage polyfill for Node unit tests
globalThis.localStorage = {
  _map: new Map(),
  getItem(k) { return this._map.get(k) ?? null; },
  setItem(k, v) { this._map.set(k, v); },
};

test('spawn lies on cold tarmac road corridor', () => {
  const sp = getSpawnTransform();
  const w = sampleWorld(sp.x, sp.z);
  assert.equal(w.surface, 'tarmac');
  assert.ok(Math.abs(w.height - sp.y) < 0.05);
  assert.ok(ROAD_SAMPLES.length >= 250);
  assert.equal(CHECKPOINTS.length, 6);
});

test('frozen glacial lake reports black ice surface', () => {
  const w = sampleWorld(LAKE_CENTER.x, LAKE_CENTER.z);
  assert.equal(w.surface, 'ice');
  assert.ok(w.lake > 0.9);
});

test('car accelerates, steers, drifts on black ice, and builds drift score', () => {
  const car = createCarState({ x: LAKE_CENTER.x, y: 0, z: LAKE_CENTER.z, heading: 0 });
  // Accelerate straight
  for (let i = 0; i < 60; i++) {
    stepCarPhysics(car, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'drift');
  }
  assert.ok(car.speedKmh > 30, `Expected car speed > 30 km/h, got ${car.speedKmh}`);
  // Steer hard + handbrake to kick out the tail
  for (let i = 0; i < 40; i++) {
    stepCarPhysics(car, { steer: 1, throttle: 1, brake: 0, handbrake: i < 18, boost: false }, 1 / 60, 'drift');
  }
  assert.ok(car.driftLive > 0 || car.score > 0, 'Expected drift points to accumulate on ice');
});

test('soft perimeter snowbank prevents escaping world bounds', () => {
  const car = createCarState({ x: 300, y: 20, z: 0, heading: Math.PI / 2 });
  car.vx = 50;
  stepCarPhysics(car, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 30, 'rally');
  assert.ok(Math.hypot(car.x, car.z) <= 280, `Expected car clamped inside perimeter, got ${Math.hypot(car.x, car.z)}`);
});

test('solid collision stops car from driving inside spruce trees and boulders', () => {
  const { colliders } = getWorldObstacles();
  const tree = colliders.find((c) => c.type === 'pine');
  const boulder = colliders.find((c) => c.type === 'boulder');
  assert.ok(tree && boulder, 'Expected both pine and boulder colliders');

  // Ram directly into a spruce tree trunk from 4m away
  const carT = createCarState({ x: tree.x - 4.0, y: 0, z: tree.z, heading: Math.PI / 2 });
  carT.vx = 22;
  for (let i = 0; i < 45; i++) {
    stepCarPhysics(carT, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
    const dist = Math.hypot(carT.x - tree.x, carT.z - tree.z);
    assert.ok(dist >= tree.r + 1.05, `Car clipped into tree trunk! dist=${dist.toFixed(2)}, min=${(tree.r + 1.15).toFixed(2)}`);
  }
  assert.ok(carT.lastImpact > 0, 'Expected impact event recorded on tree hit');

  // Ram directly into a boulder
  const carB = createCarState({ x: boulder.x - 5.0, y: 0, z: boulder.z, heading: Math.PI / 2 });
  carB.vx = 25;
  for (let i = 0; i < 45; i++) {
    stepCarPhysics(carB, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
    const dist = Math.hypot(carB.x - boulder.x, carB.z - boulder.z);
    assert.ok(dist >= boulder.r + 1.05, `Car clipped into boulder! dist=${dist.toFixed(2)}`);
  }
});

test('driving downhill at speed stays continuously grounded with zero road stair-step drops', () => {
  const s = ROAD_SAMPLES[186];
  const car = createCarState({ x: s.x, y: s.y, z: s.z, heading: Math.atan2(s.tx, s.tz) });
  car.vx = s.tx * 30;
  car.vz = s.tz * 30;
  for (let f = 0; f < 60; f++) {
    const cur = sampleWorld(car.x, car.z);
    const next = ROAD_SAMPLES[(cur.roadIndex + 3) % ROAD_SAMPLES.length];
    let diff = Math.atan2(next.x - car.x, next.z - car.z) - car.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    stepCarPhysics(car, { steer: Math.max(-1, Math.min(1, diff * 2.5)), throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
    const nw = sampleWorld(car.x, car.z);
    assert.equal(car.grounded, true, `Car detached from smooth downhill road on frame ${f}`);
    assert.ok(Math.abs(car.y - nw.height) < 0.02, `Height gap too large: ${Math.abs(car.y - nw.height)}`);
  }
});

test('cold asphalt holds planted grip on normal steering while Space handbrake kicks out drift', () => {
  const sp = getSpawnTransform();
  const rally = createCarState(sp);
  for (let f = 0; f < 60; f++) {
    stepCarPhysics(rally, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
  }
  let maxSlipDeg = 0;
  for (let f = 0; f < 40; f++) {
    stepCarPhysics(rally, { steer: -1, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
    maxSlipDeg = Math.max(maxSlipDeg, Math.abs((rally.slipAngle * 180) / Math.PI));
    assert.equal(rally.drifting, false, `Unexpected tarmac drift on normal steer at ${maxSlipDeg.toFixed(1)} deg`);
  }
  assert.ok(maxSlipDeg < 10.0, `Expected crisp tarmac slip < 10 deg, got ${maxSlipDeg.toFixed(1)}`);
  assert.equal(sampleWorld(rally.x, rally.z).surface, 'tarmac');

  const hb = createCarState(sp);
  for (let f = 0; f < 60; f++) {
    stepCarPhysics(hb, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
  }
  let hbDrifted = false;
  for (let f = 0; f < 30; f++) {
    stepCarPhysics(hb, { steer: -1, throttle: 1, brake: 0, handbrake: true, boost: false }, 1 / 60, 'rally');
    if (hb.drifting) hbDrifted = true;
  }
  assert.equal(hbDrifted, true, 'Expected Space handbrake to trigger drift cleanly on tarmac');
});

test('steep cliffside snowbank berm prevents plunging off road edge while keeping lake open', () => {
  const s20 = ROAD_SAMPLES[20];
  const car = createCarState({ x: s20.x, y: s20.y, z: s20.z, heading: Math.atan2(s20.tz, -s20.tx) });
  car.vx = s20.tz * 18;
  car.vz = -s20.tx * 18;
  for (let f = 0; f < 60; f++) {
    stepCarPhysics(car, { steer: 0, throttle: 0.6, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
  }
  const w = sampleWorld(car.x, car.z);
  assert.ok(w.roadDist <= 9.2, `Expected cliffside snowbank to catch car near road edge, got roadDist=${w.roadDist.toFixed(2)}`);
  assert.ok(Math.abs(car.y - w.roadSample.y) < 0.25, 'Car dropped off the road cliff!');
});

test('Alt straight-line brake stops cleanly at zero without shifting into reverse', () => {
  const sp = getSpawnTransform();
  const car = createCarState(sp);
  for (let f = 0; f < 60; f++) {
    stepCarPhysics(car, { steer: 0, throttle: 1, brake: 0, handbrake: false, boost: false }, 1 / 60, 'rally');
  }
  assert.ok(car.speedKmh > 50);
  for (let f = 0; f < 120; f++) {
    stepCarPhysics(car, { steer: 0, throttle: 0, brake: 0, handbrake: true, boost: false }, 1 / 60, 'rally');
  }
  assert.ok(car.speedKmh <= 1, `Expected Alt straight brake to stop car, got ${car.speedKmh} km/h`);
  assert.notEqual(car.gear, -1, 'Alt brake must not shift into reverse');
});


