// Auto-generated dash variant #36/40: snap_whip_36
export const DASH_VARIANT = {
  id: 'snap_whip_36',
  shape: 'front_exp',
  peakBoost: 1.82,
  duration: 0.2,
  attack: 0,
  decayExp: 3.1,
  cooldown: 0.42,
  driftKeep: 0.93,
  brakeTail: 0.22,
  boostCost: 33.8,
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
