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
