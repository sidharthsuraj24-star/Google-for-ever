// Clean, shift-left unit-tested vertical jump & airtime physics (coyote time, jump buffering, variable hop height).

export const JUMP_CONFIG = {
  launchVel: 9.2,          // m/s upward impulse (~1.76m apex height)
  gravity: 24.0,           // m/s^2 crisp arcade-rally gravity
  coyoteTime: 0.12,        // s grace window after crest/ledge drop
  bufferTime: 0.12,        // s pre-land input buffer
  jumpCutMult: 0.45,       // early-release velocity multiplier for short hops
  maxDt: 0.05,             // clamp extreme frame spikes
  maxFallSpeed: 36.0,      // terminal velocity clamp
};

export function createJumpState(groundY = 0) {
  return {
    y: groundY,
    vy: 0,
    grounded: true,
    airtime: 0,
    coyoteTimer: JUMP_CONFIG.coyoteTime,
    bufferTimer: 0,
    jumpCutApplied: false,
    suspensionDip: 0,
  };
}

export function stepJumpPhysics(state, input, groundY, rawDt) {
  const dt = Math.max(0.0001, Math.min(JUMP_CONFIG.maxDt, Number.isFinite(rawDt) ? rawDt : 1 / 60));
  const safeGround = Number.isFinite(groundY) ? groundY : state.y;
  const pressed = Boolean(input && input.jumpPressed);
  const held = Boolean(input && input.jumpHeld);

  let jumped = false;
  let landed = false;
  let impactSpeed = 0;

  // Decay suspension landing dip smoothly
  state.suspensionDip = Math.max(0, state.suspensionDip - dt * 1.4);

  // Detect rolling off a ledge or crest without having jumped
  if (state.grounded && state.y > safeGround + 0.08 && state.vy <= 0) {
    state.grounded = false;
    state.coyoteTimer = JUMP_CONFIG.coyoteTime;
  }

  // Track coyote & buffer timers
  if (state.grounded) {
    state.coyoteTimer = JUMP_CONFIG.coyoteTime;
    state.jumpCutApplied = false;
  } else {
    state.coyoteTimer = Math.max(0, state.coyoteTimer - dt);
  }
  if (pressed) {
    state.bufferTimer = JUMP_CONFIG.bufferTime;
  } else {
    state.bufferTimer = Math.max(0, state.bufferTimer - dt);
  }

  // Execute jump when buffered and either grounded or inside coyote grace window
  if (state.bufferTimer > 0 && state.coyoteTimer > 0) {
    state.vy = JUMP_CONFIG.launchVel;
    state.grounded = false;
    state.coyoteTimer = 0;
    state.bufferTimer = 0;
    state.jumpCutApplied = false;
    state.airtime = 0;
    jumped = true;
  }

  // Variable jump height: releasing early while ascending snaps upward velocity down cleanly
  if (!state.grounded && !held && state.vy > 0 && !state.jumpCutApplied) {
    state.vy *= JUMP_CONFIG.jumpCutMult;
    state.jumpCutApplied = true;
  }

  if (!state.grounded) {
    state.vy = Math.max(-JUMP_CONFIG.maxFallSpeed, state.vy - JUMP_CONFIG.gravity * dt);
    state.y += state.vy * dt;
    state.airtime += dt;

    if (state.y <= safeGround) {
      impactSpeed = Math.abs(state.vy);
      state.y = safeGround;
      state.vy = 0;
      state.grounded = true;
      state.airtime = 0;
      state.coyoteTimer = JUMP_CONFIG.coyoteTime;
      state.suspensionDip = Math.min(0.32, impactSpeed * 0.024);
      landed = true;

      // Consume any jump buffered just prior to touchdown
      if (state.bufferTimer > 0) {
        state.vy = JUMP_CONFIG.launchVel;
        state.grounded = false;
        state.coyoteTimer = 0;
        state.bufferTimer = 0;
        state.jumpCutApplied = false;
        state.y += state.vy * dt;
        jumped = true;
      }
    }
  } else {
    // Follow upward terrain grades smoothly while grounded
    state.y = safeGround;
    state.vy = 0;
  }

  return { jumped, landed, impactSpeed };
}
