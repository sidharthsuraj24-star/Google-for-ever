// Auto-generated dash variant #39/40: snap_flow_39
export const DASH_VARIANT = {
  id: 'snap_flow_39',
  shape: 'front_exp',
  peakBoost: 1.64,
  duration: 0.24,
  attack: 0.01,
  decayExp: 2.6,
  cooldown: 0.5,
  driftKeep: 0.96,
  brakeTail: 0.15,
  boostCost: 34.3,
};

export function evalDashEnvelope(elapsed) {
  const cfg = DASH_VARIANT;
  if (elapsed < 0 || elapsed >= cfg.duration) return 0;
  const t = elapsed / cfg.duration;
  const raw = (t < cfg.attack ? t / Math.max(0.001, cfg.attack) : Math.exp(-cfg.decayExp * (t - cfg.attack)) * (1 - t * 0.45));
  // Optional crisp end-of-dash settling brake when exiting final 15%
  const settle = t > 0.85 ? -cfg.brakeTail * ((t - 0.85) / 0.15) * (1 - t) * 4.0 : 0;
  return Math.max(-0.2, Math.min(1.0, raw + settle));
}
