// Auto-generated dash variant #37/40: snap_drift_37
export const DASH_VARIANT = {
  id: 'snap_drift_37',
  shape: 'cubic_snap',
  peakBoost: 1.68,
  duration: 0.26,
  attack: 0.01,
  decayExp: 2.5,
  cooldown: 0.52,
  driftKeep: 0.97,
  brakeTail: 0.14,
  boostCost: 36.9,
};

export function evalDashEnvelope(elapsed) {
  const cfg = DASH_VARIANT;
  if (elapsed < 0 || elapsed >= cfg.duration) return 0;
  const t = elapsed / cfg.duration;
  const raw = (t < cfg.attack ? (t / Math.max(0.001, cfg.attack)) : Math.max(0, (1 - (t - cfg.attack) / Math.max(0.001, 1 - cfg.attack)) ** cfg.decayExp));
  // Optional crisp end-of-dash settling brake when exiting final 15%
  const settle = t > 0.85 ? -cfg.brakeTail * ((t - 0.85) / 0.15) * (1 - t) * 4.0 : 0;
  return Math.max(-0.2, Math.min(1.0, raw + settle));
}
