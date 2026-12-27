// Auto-generated dash variant #40/40: snap_bolt_40
export const DASH_VARIANT = {
  id: 'snap_bolt_40',
  shape: 'cubic_snap',
  peakBoost: 1.86,
  duration: 0.18,
  attack: 0,
  decayExp: 3.3,
  cooldown: 0.56,
  driftKeep: 0.91,
  brakeTail: 0.24,
  boostCost: 32.6,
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
