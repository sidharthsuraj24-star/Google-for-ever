# Dash Variant Swarm Benchmark (40 Parallel Workers)

Evaluated **40** distinct dash envelopes concurrently via Node.js `worker_threads` in **1099 ms**.
Kept **6** snappy winners; deleted **34** non-snappy variants.

## Hard Snappiness Gates
- `attack <= 0.03s`, `t90 <= 0.068s` (instant frame-1..4 punch)
- `0.16s <= duration <= 0.30s` (no hiccups, no floaty drift)
- `1.58 <= peakBoost <= 1.95` (strong rally burst without uncontrollable spinout)
- `tailResidual <= 0.22` (crisp snap-off ending)
- `cooldown <= 0.60s` (fast rhythmic chaining)
- `driftRetained >= 0.85` (preserves tail-out line on ice)
- `score >= 80 / 100`

## Kept Winners
| Rank | Variant | Shape | Score | t90 (s) | Dur (s) | Peak | Tail | CD (s) | Drift Keep | dV (m/s) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `snap_whip_36` | `front_exp` | **92.6** | 0 | 0.2 | 1.82× | 0.016 | 0.42 | 0.882 | +2.56 |
| 2 | `snap_apex_35` | `cubic_snap` | **91.7** | 0 | 0.22 | 1.78× | 0 | 0.46 | 0.9 | +2.53 |
| 3 | `snap_bolt_40` | `cubic_snap` | **90** | 0 | 0.18 | 1.86× | 0.001 | 0.56 | 0.862 | +2.17 |
| 4 | `snap_punch_38` | `step_punch` | **88.8** | 0 | 0.19 | 1.74× | 0.003 | 0.44 | 0.866 | +5.02 |
| 5 | `snap_drift_37` | `cubic_snap` | **82** | 0.017 | 0.26 | 1.68× | 0.003 | 0.52 | 0.931 | +2.31 |
| 6 | `snap_flow_39` | `front_exp` | **80.2** | 0.017 | 0.24 | 1.64× | 0.036 | 0.5 | 0.914 | +2.16 |

## Deleted Variants (Pruned)
- `twitch_25` (85.7) — too_short, overshoot_peak, breaks_drift
- `twitch_22` (84.8) — too_short, overshoot_peak, breaks_drift
- `double_29` (83.9) — breaks_drift
- `twitch_21` (83.4) — too_short, overshoot_peak, breaks_drift
- `weak_nudge_15` (81.3) — weak_peak
- `twitch_24` (81.2) — breaks_drift
- `twitch_23` (78.1) — overshoot_peak, breaks_drift, low_score
- `slow_cd_17` (77.9) — slow_cooldown, breaks_drift, low_score
- `slow_cd_19` (76.7) — slow_cooldown, breaks_drift, low_score
- `double_30` (76.3) — slow_attack, breaks_drift, low_score
- `double_28` (75.5) — weak_peak, breaks_drift, low_score
- `slow_cd_18` (73.5) — slow_cooldown, low_score
- `slow_cd_20` (73.3) — slow_cooldown, low_score
- `slow_cd_16` (72.4) — slow_cooldown, breaks_drift, low_score
- `weak_nudge_11` (70.6) — weak_peak, breaks_drift, low_score
- `weak_nudge_13` (70.6) — weak_peak, breaks_drift, low_score
- `weak_nudge_12` (70.5) — weak_peak, low_score
- `sloppy_tail_32` (70.4) — breaks_drift, low_score
- `sloppy_tail_33` (70.3) — breaks_drift, low_score
- `double_27` (70.2) — slow_attack, floaty_duration, slow_cooldown, breaks_drift, low_score
- `double_26` (70.1) — breaks_drift, low_score
- `weak_nudge_14` (67) — weak_peak, breaks_drift, low_score
- `sloppy_tail_31` (65.6) — breaks_drift, low_score
- `sloppy_tail_34` (61.9) — floaty_duration, breaks_drift, low_score
- `mushy_ramp_05` (51.7) — slow_attack, floaty_duration, slow_cooldown, breaks_drift, low_score
- `floaty_long_08` (51.3) — floaty_duration, slow_cooldown, breaks_drift, low_score
- `floaty_long_09` (50.6) — floaty_duration, slow_cooldown, breaks_drift, low_score
- `floaty_long_10` (48.2) — floaty_duration, weak_peak, slow_cooldown, breaks_drift, low_score
- `floaty_long_06` (45.6) — floaty_duration, slow_cooldown, breaks_drift, low_score
- `floaty_long_07` (41.3) — floaty_duration, weak_peak, sloppy_tail, slow_cooldown, breaks_drift, low_score
- `mushy_ramp_01` (29.5) — slow_attack, late_t90, floaty_duration, weak_peak, slow_cooldown, breaks_drift, low_score
- `mushy_ramp_02` (28) — slow_attack, late_t90, floaty_duration, slow_cooldown, breaks_drift, low_score
- `mushy_ramp_04` (26.6) — slow_attack, late_t90, floaty_duration, sloppy_tail, slow_cooldown, breaks_drift, low_score
- `mushy_ramp_03` (23.4) — slow_attack, late_t90, floaty_duration, weak_peak, sloppy_tail, slow_cooldown, breaks_drift, low_score
