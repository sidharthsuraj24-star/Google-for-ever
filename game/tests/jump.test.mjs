import assert from 'node:assert/strict';
import test from 'node:test';
import { JUMP_CONFIG, createJumpState, stepJumpPhysics } from '../src/jump.js';

const DT = 1 / 60;

test('grounded car launches cleanly on jump press with upward velocity', () => {
  const s = createJumpState(2.0);
  assert.equal(s.grounded, true);
  assert.equal(s.vy, 0);
  const launched = stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 2.0, DT);
  assert.equal(launched.jumped, true);
  assert.equal(s.grounded, false);
  assert.ok(s.vy >= JUMP_CONFIG.launchVel * 0.9, `Expected upward launch vy, got ${s.vy}`);
  assert.ok(s.y > 2.0, 'Car should lift above ground immediately on launch tick');
});

test('parabolic gravity arc hits analytical apex and lands cleanly without tunneling', () => {
  const groundY = 1.5;
  const s = createJumpState(groundY);
  stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, groundY, DT);

  let maxH = s.y;
  let landed = false;
  for (let i = 0; i < 180; i++) {
    const res = stepJumpPhysics(s, { jumpPressed: false, jumpHeld: true }, groundY, DT);
    assert.ok(s.y >= groundY, `Tunneled below ground: y=${s.y} < ${groundY}`);
    if (s.y > maxH) maxH = s.y;
    if (res.landed) {
      landed = true;
      assert.ok(res.impactSpeed > 4, `Expected meaningful landing impact speed, got ${res.impactSpeed}`);
      assert.ok(s.suspensionDip > 0.05, `Expected landing suspension compression > 0.05, got ${s.suspensionDip}`);
      break;
    }
  }

  const expectedApex = (JUMP_CONFIG.launchVel ** 2) / (2 * JUMP_CONFIG.gravity);
  const actualRise = maxH - groundY;
  assert.equal(landed, true, 'Expected car to land within 3 seconds');
  assert.equal(s.grounded, true);
  assert.equal(s.vy, 0);
  assert.ok(
    actualRise > expectedApex * 0.85 && actualRise < expectedApex * 1.15,
    `Expected apex rise near ${expectedApex.toFixed(2)}m, got ${actualRise.toFixed(2)}m`
  );
});

test('prevents mid-air double jump after coyote window expires', () => {
  const s = createJumpState(0);
  stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 0, DT);
  for (let i = 0; i < 15; i++) {
    stepJumpPhysics(s, { jumpPressed: false, jumpHeld: true }, 0, DT);
  }
  const vyBefore = s.vy;
  const res = stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 0, DT);
  assert.equal(res.jumped, false);
  assert.ok(s.vy <= vyBefore, 'Mid-air jump press must not boost upward velocity');
});

test('variable jump height cuts upward velocity when jump button is released early', () => {
  const full = createJumpState(0);
  const short = createJumpState(0);
  stepJumpPhysics(full, { jumpPressed: true, jumpHeld: true }, 0, DT);
  stepJumpPhysics(short, { jumpPressed: true, jumpHeld: true }, 0, DT);

  let fullMax = 0;
  let shortMax = 0;
  for (let i = 0; i < 120; i++) {
    stepJumpPhysics(full, { jumpPressed: false, jumpHeld: true }, 0, DT);
    stepJumpPhysics(short, { jumpPressed: false, jumpHeld: i < 4 }, 0, DT);
    fullMax = Math.max(fullMax, full.y);
    shortMax = Math.max(shortMax, short.y);
  }
  assert.ok(shortMax < fullMax * 0.72, `Short hop (${shortMax.toFixed(2)}m) should be noticeably lower than full hold (${fullMax.toFixed(2)}m)`);
});

test('coyote time allows one jump right after rolling off a ledge', () => {
  const s = createJumpState(4.0);
  // Drop ground away abruptly (driving off a snow crest/ramp)
  for (let i = 0; i < 4; i++) {
    stepJumpPhysics(s, { jumpPressed: false, jumpHeld: false }, 0.0, DT); // ~0.067s < 0.12s coyote
  }
  assert.equal(s.grounded, false);
  const res = stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 0.0, DT);
  assert.equal(res.jumped, true, 'Jump within coyote window after crest drop must succeed');
  assert.ok(s.vy > 0);
});

test('jump buffering triggers automatically on touchdown if pressed slightly before landing', () => {
  const s = createJumpState(0);
  stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 0, DT);
  let reJumped = false;
  for (let i = 0; i < 120; i++) {
    // Buffer a jump right before touching down (when falling and close to ground)
    const nearLand = !s.grounded && s.vy < 0 && s.y < 0.35 && !reJumped;
    const res = stepJumpPhysics(s, { jumpPressed: nearLand, jumpHeld: true }, 0, DT);
    if (res.landed && res.jumped) {
      reJumped = true;
      break;
    }
    if (res.jumped && i > 10) {
      reJumped = true;
      break;
    }
  }
  assert.equal(reJumped, true, 'Buffered jump near touchdown should auto-fire on landing');
});

test('large dt spike clamps cleanly with zero NaN and no underground tunneling', () => {
  const s = createJumpState(3.0);
  stepJumpPhysics(s, { jumpPressed: true, jumpHeld: true }, 3.0, 0.5);
  stepJumpPhysics(s, { jumpPressed: false, jumpHeld: false }, 3.0, 0.5);
  assert.ok(Number.isFinite(s.y) && Number.isFinite(s.vy));
  assert.ok(s.y >= 3.0, `Must not tunnel below 3.0, got ${s.y}`);
});
