// Clean-room AWD rally & ice-drift physics with surface-aware grip, suspension feel, and drift scoring.

import { sampleNormal, sampleWorld, WORLD_RADIUS, ROAD_HALF_WIDTH, CHECKPOINTS, getWorldObstacles } from './terrain.js';
import { createJumpState, stepJumpPhysics } from './jump.js';
import { createDashState, stepDashState } from './dash.js';

export const HANDLING_TUNES = {
  grip: { label: 'GRIP', lateralMult: 1.35, driftHold: 0.72, maxSpeed: 54, accel: 21.5 },
  rally: { label: 'RALLY', lateralMult: 1.05, driftHold: 0.86, maxSpeed: 52, accel: 22.5 },
  drift: { label: 'DRIFT', lateralMult: 0.52, driftHold: 0.96, maxSpeed: 50, accel: 23.5 },
};

export const SURFACE_PARAMS = {
  tarmac: { label: 'COLD ASPHALT', grip: 1.0, drag: 0.24, rollResist: 0.015, bump: 0.02 },
  snow: { label: 'HARD SNOW', grip: 0.62, drag: 0.36, rollResist: 0.026, bump: 0.08 },
  ice: { label: 'BLACK ICE', grip: 0.26, drag: 0.16, rollResist: 0.008, bump: 0.01 },
  powder: { label: 'DEEP POWDER', grip: 0.48, drag: 0.82, rollResist: 0.055, bump: 0.22 },
};

export function createCarState(spawn) {
  return {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    heading: spawn.heading,
    yawRate: 0,
    steer: 0,
    wheelSpin: 0,
    rpm: 0.12,
    gear: 1,
    speed: 0,
    speedKmh: 0,
    slipAngle: 0,
    surface: 'tarmac',
    braking: false,
    chainsOn: false,
    drifting: false,
    boost: 100,
    boosting: false,
    roll: 0,
    pitch: 0,
    heave: 0,
    rollVel: 0,
    pitchVel: 0,
    heaveVel: 0,
    score: 0,
    bestScore: (() => { try { return Number(localStorage.getItem('gfe_snow_best') || 0); } catch { return 0; } })(),
    driftLive: 0,
    driftMult: 1,
    driftTimer: 0,
    nextCheckpoint: 1,
    checkpointsHit: 0,
    groundNormal: { x: 0, y: 1, z: 0 },
    jumpState: createJumpState(spawn.y),
    dashState: createDashState('snap_whip_36'),
    grounded: true,
    dashActive: false,
    lastImpact: 0,
    lastImpactType: '',
  };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function stepCarPhysics(car, input, dt, tuneKey = 'rally') {
  const tune = HANDLING_TUNES[tuneKey] || HANDLING_TUNES.rally;
  const world = sampleWorld(car.x, car.z);
  const normal = sampleNormal(car.x, car.z);
  const surf = SURFACE_PARAMS[world.surface];
  car.surface = world.surface;
  car.groundNormal = normal;

  // Forward & right unit vectors (car faces +sin(h), +cos(h))
  const fx = Math.sin(car.heading);
  const fz = Math.cos(car.heading);
  const rx = Math.cos(car.heading);
  const rz = -Math.sin(car.heading);

  // Decompose velocity into car local frame
  let forwardVel = car.vx * fx + car.vz * fz;
  let lateralVel = car.vx * rx + car.vz * rz;

  // Smooth steering curve that softens slightly at high speed
  const steerTarget = input.steer;
  const steerRate = Math.abs(steerTarget) > Math.abs(car.steer) ? 8.2 : 11.5;
  car.steer += (steerTarget - car.steer) * clamp(steerRate * dt, 0, 1);

  const throttle = input.throttle;
  const brake = input.brake;
  const handbrake = input.handbrake;
  car.braking = brake > 0.1 || handbrake;

  // Boost + winning snappy dash burst (snap_whip_36 from 40-variant swarm)
  const dash = stepDashState(car.dashState, Boolean(input.boost && car.boost > 8 && throttle > 0.1), dt);
  car.dashActive = dash.active;
  car.boosting = (input.boost && car.boost > 2 && throttle > 0.1) || dash.active;
  if (car.boosting) {
    car.boost = Math.max(0, car.boost - 28 * dt);
  } else {
    car.boost = Math.min(100, car.boost + (car.drifting ? 16 : 7.5) * dt);
  }

  // Slope gravity contribution projected along forward axis
  const slopeAccel = -(normal.x * fx + normal.z * fz) * 14.0;

  // Longitudinal engine / brake forces
  const boostMult = Math.max(car.boosting ? 1.48 : 1.0, dash.accelMult);
  let longAccel = slopeAccel;
  if (throttle > 0.01) {
    const speedRatio = clamp(Math.abs(forwardVel) / tune.maxSpeed, 0, 1);
    const torque = 1.0 - speedRatio * 0.58;
    longAccel += throttle * tune.accel * boostMult * (0.72 + 0.28 * surf.grip) * torque;
  }
  if (brake > 0.01) {
    if (forwardVel > 1.2) {
      longAccel -= brake * (24.0 * (0.55 + 0.45 * surf.grip));
    } else {
      longAccel -= brake * 12.5;
    }
  }
  const prevForwardVel = forwardVel;
  if (handbrake) {
    const hbDecel = Math.abs(car.steer) < 0.15 ? 21.5 : 8.5;
    longAccel -= Math.sign(forwardVel) * hbDecel * (0.5 + 0.5 * surf.grip);
  }

  // Aerodynamic drag + surface snow resistance
  longAccel -= forwardVel * (surf.drag + Math.abs(forwardVel) * 0.0085);
  forwardVel += longAccel * dt;
  if (handbrake && brake < 0.01 && prevForwardVel !== 0 && Math.sign(forwardVel) !== Math.sign(prevForwardVel)) {
    forwardVel = 0;
  }
  if (Math.abs(throttle) < 0.02 && Math.abs(brake) < 0.02 && Math.abs(forwardVel) < 0.18) {
    forwardVel = 0;
  }
  forwardVel = clamp(forwardVel, -18, tune.maxSpeed * (car.boosting ? 1.24 : 1.0));

  // Steering & yaw dynamics: planted cornering on cold asphalt, effortless tail-out on handbrake/snow/ice
  const speedAbs = Math.abs(forwardVel);
  const speedFactor = clamp(speedAbs / 5.0, 0, 1) * (1 - clamp((speedAbs - 16) / 48, 0, 0.52));
  const reverseSign = forwardVel >= -0.2 ? 1 : -1;
  const handbrakeYaw = handbrake && speedAbs > 4 ? 1.72 : 1.0;
  const desiredYaw = car.steer * reverseSign * 1.85 * speedFactor * handbrakeYaw * (0.86 + 0.14 * (2 - tune.lateralMult));
  const yawResponse = (handbrake ? 5.6 : 7.8) * (0.48 + 0.52 * surf.grip);
  car.yawRate += (desiredYaw - car.yawRate) * clamp(yawResponse * dt, 0, 1);
  car.heading += car.yawRate * dt;

  // Preserve world-space momentum from before yaw change, then decompose onto the NEW heading
  // so turning genuinely rotates the nose ahead of the velocity vector (real drift slip angle!).
  const worldVx = fx * forwardVel + rx * lateralVel;
  const worldVz = fz * forwardVel + rz * lateralVel;
  const nfx = Math.sin(car.heading);
  const nfz = Math.cos(car.heading);
  const nrx = Math.cos(car.heading);
  const nrz = -Math.sin(car.heading);

  forwardVel = worldVx * nfx + worldVz * nfz;
  lateralVel = worldVx * nrx + worldVz * nrz;

  // Surface-specific lateral grip: planted tarmac unless handbraking/drift tune; playful slip on snow & black ice
  const chainBoost = car.chainsOn && world.surface !== 'tarmac' ? 1.24 : 1.0;
  const effectiveGrip = surf.grip * tune.lateralMult * chainBoost * (handbrake ? 0.24 : 1.0);
  const baseDamp = world.surface === 'tarmac' ? 11.2 : (world.surface === 'ice' ? 6.2 : 8.2);
  const dampRate = effectiveGrip * (handbrake ? 2.4 : baseDamp);
  lateralVel *= Math.exp(-dampRate * dt);

  // Clamp peak forward speed cleanly
  forwardVel = clamp(forwardVel, -18, tune.maxSpeed * (car.boosting ? 1.24 : 1.0));

  car.vx = nfx * forwardVel + nrx * lateralVel;
  car.vz = nfz * forwardVel + nrz * lateralVel;

  car.x += car.vx * dt;
  car.z += car.vz * dt;

  // Soft snowbank perimeter containment so you stay in the alpine valley
  const rad = Math.hypot(car.x, car.z);
  const maxR = WORLD_RADIUS - 32;
  if (rad > maxR) {
    const nx = car.x / rad;
    const nz = car.z / rad;
    car.x = nx * maxR;
    car.z = nz * maxR;
    const vn = car.vx * nx + car.vz * nz;
    if (vn > 0) {
      car.vx -= 1.38 * vn * nx;
      car.vz -= 1.38 * vn * nz;
      car.vx *= 0.75;
      car.vz *= 0.75;
    }
  }

  // Solid collision against spruce trunks, boulders, checkpoint pillars & timber rally lodge
  const CAR_RADIUS = 1.25;
  car.lastImpact = Math.max(0, car.lastImpact - dt * 2.5);

  // Soft plowed-snowbank deflection along steep cliffside road drops (keeps flat lakeside access open!)
  const afterRoad = sampleWorld(car.x, car.z);
  const bermLimit = ROAD_HALF_WIDTH + 1.5;
  if (car.grounded && afterRoad.roadDist > bermLimit && afterRoad.roadDist < bermLimit + 3.2 && afterRoad.lake < 0.25) {
    const dx = car.x - afterRoad.roadSample.x;
    const dz = car.z - afterRoad.roadSample.z;
    const dLen = Math.hypot(dx, dz) || 1;
    const outX = dx / dLen;
    const outZ = dz / dLen;
    const probeY = sampleWorld(afterRoad.roadSample.x + outX * 20, afterRoad.roadSample.z + outZ * 20).height;
    if (afterRoad.roadSample.y - probeY > 1.2) {
      car.x = afterRoad.roadSample.x + outX * bermLimit;
      car.z = afterRoad.roadSample.z + outZ * bermLimit;
      const vn = car.vx * outX + car.vz * outZ;
      if (vn > 0) {
        car.vx -= 1.22 * vn * outX;
        car.vz -= 1.22 * vn * outZ;
        car.vx *= 0.84;
        car.vz *= 0.84;
        if (vn > 2.2) {
          car.lastImpact = Math.min(1.0, vn / 18);
          car.lastImpactType = 'berm';
          car.rollVel += Math.min(2.2, vn * 0.12);
        }
      }
    }
  }

  const { colliders } = getWorldObstacles();
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i];
    const dx = car.x - c.x;
    const dz = car.z - c.z;
    const minDist = CAR_RADIUS + c.r;
    const dist2 = dx * dx + dz * dz;
    if (dist2 < minDist * minDist) {
      const dist = Math.sqrt(dist2) || 0.001;
      const nx = dx / dist;
      const nz = dz / dist;
      // Push car strictly outside the obstacle (never clip inside a tree!)
      car.x = c.x + nx * minDist;
      car.z = c.z + nz * minDist;
      const vn = car.vx * nx + car.vz * nz;
      if (vn < 0) {
        const hitSpeed = -vn;
        const restitution = c.type === 'boulder' || c.type === 'lodge' ? 0.36 : 0.28;
        car.vx -= (1 + restitution) * vn * nx;
        car.vz -= (1 + restitution) * vn * nz;
        // Tangential scrape friction
        car.vx *= 0.72;
        car.vz *= 0.72;
        if (hitSpeed > 2.5) {
          car.lastImpact = Math.min(1.0, hitSpeed / 20);
          car.lastImpactType = c.type;
          car.pitchVel += Math.min(4.2, hitSpeed * 0.18);
          car.heaveVel += Math.min(2.5, hitSpeed * 0.12);
          car.driftLive *= 0.25;
          car.driftTimer = 0;
        }
      }
    }
  }

  // Vertical airtime & jump physics (shift-left unit-tested via game/tests/jump.test.mjs)
  const newWorld = sampleWorld(car.x, car.z);
  const jumpRes = stepJumpPhysics(
    car.jumpState,
    { jumpPressed: Boolean(input.jumpPressed), jumpHeld: Boolean(input.jumpHeld) },
    newWorld.height,
    dt
  );
  car.y = car.jumpState.y;
  car.vy = car.jumpState.vy;
  car.grounded = car.jumpState.grounded;
  if (jumpRes.landed) {
    car.heaveVel -= Math.min(6.0, jumpRes.impactSpeed * 0.45);
  }

  // Derived metrics
  car.speed = Math.hypot(car.vx, car.vz);
  car.speedKmh = Math.round(car.speed * 3.6);
  car.wheelSpin += (forwardVel / 0.37) * dt;
  car.slipAngle = speedAbs > 2.5 ? Math.atan2(lateralVel, Math.max(1.5, Math.abs(forwardVel))) : 0;

  // Gear & RPM curve (6-speed rally gearbox)
  const gearTops = [0, 11, 20, 30, 41, 51, 70];
  let g = 1;
  if ((brake > 0.05 && forwardVel < -0.6) || forwardVel < -2.4) {
    car.gear = -1;
    car.rpm = clamp(0.18 + Math.abs(forwardVel) / 22, 0.15, 0.92);
  } else {
    while (g < 6 && car.speed > gearTops[g]) g++;
    car.gear = car.speed < 0.2 ? 0 : g;
    const prev = gearTops[g - 1] || 0;
    const next = gearTops[g] || 65;
    const ratio = clamp((car.speed - prev) / Math.max(1, next - prev), 0, 1);
    car.rpm = clamp(0.14 + ratio * 0.78 + (throttle > 0.1 ? 0.08 : 0), 0.12, 1.0);
  }

  // Secondary suspension spring-damper (roll, pitch, heave bumps)
  const targetRoll = clamp(lateralVel * 0.011 + car.yawRate * 0.035, -0.14, 0.14);
  const targetPitch = clamp(-longAccel * 0.0042, -0.09, 0.08);
  const bump = (Math.sin(car.x * 0.8 + car.z * 0.7) * surf.bump * clamp(car.speed / 22, 0, 1));
  const springK = 36;
  const dampC = 6.8;
  car.rollVel += ((targetRoll - car.roll) * springK - car.rollVel * dampC) * dt;
  car.pitchVel += ((targetPitch - car.pitch) * springK - car.pitchVel * dampC) * dt;
  car.heaveVel += ((bump - car.heave) * 48 - car.heaveVel * 8.0) * dt;
  car.roll += car.rollVel * dt;
  car.pitch += car.pitchVel * dt;
  car.heave += car.heaveVel * dt;

  // Drift detection & combo scoring
  const absSlip = Math.abs(car.slipAngle);
  car.drifting = car.speed > 7.2 && absSlip > 0.17;
  if (car.drifting) {
    const pts = (car.speed * 1.15) * clamp(absSlip, 0.15, 1.2) * dt * 18;
    car.driftLive += pts;
    car.driftTimer = 1.6;
    car.driftMult = Math.min(5, 1 + Math.floor(car.driftLive / 320));
  } else if (car.driftTimer > 0) {
    car.driftTimer -= dt;
    if (car.driftTimer <= 0 && car.driftLive > 15) {
      car.score += Math.round(car.driftLive * car.driftMult);
      if (car.score > car.bestScore) {
        car.bestScore = car.score;
        try { localStorage.setItem('gfe_snow_best', String(car.bestScore)); } catch {}
      }
      car.driftLive = 0;
      car.driftMult = 1;
    }
  }

  // Checkpoint progression around the alpine pass
  const cp = CHECKPOINTS[car.nextCheckpoint];
  if (cp && Math.hypot(car.x - cp.x, car.z - cp.z) < 16) {
    car.checkpointsHit += 1;
    car.score += 250;
    car.boost = Math.min(100, car.boost + 25);
    car.nextCheckpoint = (car.nextCheckpoint + 1) % CHECKPOINTS.length;
    if (car.score > car.bestScore) {
      car.bestScore = car.score;
      try { localStorage.setItem('gfe_snow_best', String(car.bestScore)); } catch {}
    }
  }
}
