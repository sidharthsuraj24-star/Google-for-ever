// Auto-generated dash variant #38/40: snap_punch_38
export const DASH_VARIANT = {
  id: 'snap_punch_38',
  shape: 'step_punch',
  peakBoost: 1.74,
  duration: 0.19,
  attack: 0,
  decayExp: 2.8,
  cooldown: 0.44,
  driftKeep: 0.92,
  brakeTail: 0.2,
  boostCost: 31.4,
};

export function evalDashEnvelope(elapsed) {
  const cfg = DASH_VARIANT;
  if (elapsed < 0 || elapsed >= cfg.duration) return 0;
  const t = elapsed / cfg.duration;
  const raw = (t < 0.55 ? 1.0 : Math.max(0, ((1 - t) / 0.45) ** cfg.decayExp));
  // Optional crisp end-of-dash settling brake when exiting final 15%
  const settle = t > 0.85 ? -cfg.brakeTail * ((t - 0.85) / 0.15) * (1 - t) * 4.0 : 0;
  return Math.max(-0.2, Math.min(1.0, raw + settle));
}
