import assert from 'node:assert/strict';
import test from 'node:test';
import { ACTIVE_DASH, SNAPPY_DASHES, createDashState, stepDashState } from '../src/dash.js';

test('all 6 surviving swarm dash variants satisfy strict snappy gates', () => {
  const ids = Object.keys(SNAPPY_DASHES);
  assert.equal(ids.length, 6);
  for (const id of ids) {
    const { DASH_VARIANT: cfg, evalDashEnvelope } = SNAPPY_DASHES[id];
    assert.ok(cfg.attack <= 0.03, `${id} attack too slow`);
    assert.ok(cfg.duration >= 0.16 && cfg.duration <= 0.30, `${id} duration out of snappy band`);
    assert.ok(cfg.peakBoost >= 1.58 && cfg.peakBoost <= 1.95, `${id} peakBoost out of band`);
    assert.ok(cfg.cooldown <= 0.60, `${id} cooldown too long`);
    assert.ok(evalDashEnvelope(0.01) > 0.75, `${id} must hit strong snap within first frame`);
    assert.ok(evalDashEnvelope(cfg.duration * 0.96) < 0.25, `${id} tail must settle sharply`);
  }
});

test('winning snap_whip_36 dash bursts immediately, decays cleanly, and enforces cooldown', () => {
  assert.equal(ACTIVE_DASH.DASH_VARIANT.id, 'snap_whip_36');
  const d = createDashState();
  const first = stepDashState(d, true, 1 / 60);
  assert.equal(first.active, true);
  assert.ok(first.accelMult > 1.7, `Expected snappy burst accelMult > 1.7, got ${first.accelMult}`);

  let finished = false;
  for (let i = 0; i < 30; i++) {
    const r = stepDashState(d, false, 1 / 60);
    if (!r.active) { finished = true; break; }
  }
  assert.equal(finished, true, 'Dash should finish crisply within 0.5s');

  // Trying to re-trigger during cooldown must be blocked
  const blocked = stepDashState(d, true, 1 / 60);
  assert.equal(blocked.active, false);
});
