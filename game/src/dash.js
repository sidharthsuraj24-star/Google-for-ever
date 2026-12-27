// Exports the winning snappy dash selected from the 40-variant parallel swarm benchmark
// (plus all 6 surviving snappy variants under game/src/dash_variants/).

import * as whip36 from './dash_variants/snap_whip_36.js';
import * as apex35 from './dash_variants/snap_apex_35.js';
import * as bolt40 from './dash_variants/snap_bolt_40.js';
import * as punch38 from './dash_variants/snap_punch_38.js';
import * as drift37 from './dash_variants/snap_drift_37.js';
import * as flow39 from './dash_variants/snap_flow_39.js';

export const SNAPPY_DASHES = {
  snap_whip_36: whip36,   // #1 (92.6) — crispest all-round rally whip
  snap_apex_35: apex35,   // #2 (91.7) — zero-residual exit
  snap_bolt_40: bolt40,   // #3 (90.0) — shortest ultra-punch burst
  snap_punch_38: punch38, // #4 (88.8) — highest delta-V kick
  snap_drift_37: drift37, // #5 (82.0) — best ice-drift line retention
  snap_flow_39: flow39,   // #6 (80.2) — smooth rhythmic chaining
};

export const ACTIVE_DASH = whip36;

export function createDashState(variantId = 'snap_whip_36') {
  return {
    variantId: SNAPPY_DASHES[variantId] ? variantId : 'snap_whip_36',
    active: false,
    elapsed: 0,
    cooldown: 0,
    strength: 0,
  };
}

export function stepDashState(state, dashPressed, dt) {
  const mod = SNAPPY_DASHES[state.variantId] || ACTIVE_DASH;
  const cfg = mod.DASH_VARIANT;

  state.cooldown = Math.max(0, state.cooldown - dt);
  if (dashPressed && !state.active && state.cooldown <= 0) {
    state.active = true;
    state.elapsed = 0;
  }

  if (state.active) {
    state.strength = mod.evalDashEnvelope(state.elapsed);
    state.elapsed += dt;
    if (state.elapsed >= cfg.duration) {
      state.active = false;
      state.elapsed = 0;
      state.strength = 0;
      state.cooldown = cfg.cooldown;
    }
  } else {
    state.strength = 0;
  }

  return {
    active: state.active,
    strength: state.strength,
    accelMult: state.active ? 1 + (cfg.peakBoost - 1) * Math.max(0, state.strength) : 1,
    driftKeep: cfg.driftKeep,
  };
}
