import type { GestureType } from '../types';

/**
 * Tuned gesture recognition, One-Euro Filter, and anti-misfire thresholds
 * matching Section 3 of the Shinjuku Gojo Demo design spec.
 */
export const GESTURE_THRESHOLDS = {
  /** One-Euro Filter smoothing parameters for 21 x 3D landmarks. */
  oneEuro: {
    minCutoff: 1.4,
    beta: 0.08,
    dCutoff: 1.0,
  },

  /** Finger joint angle thresholds in degrees (MCP->PIP vs PIP->TIP). */
  fingerAnglesDeg: {
    /** Finger considered extended (> 150 deg). */
    extendedMin: 150,
    /** Stricter index extension threshold for Reversal Red (> 155 deg). */
    redIndexExtendedMin: 155,
    /** Semi-curled claw grip range for Lapse Blue ([85, 145] deg). */
    curledMin: 85,
    curledMax: 145,
    /** Folded finger threshold (< 85 deg). */
    foldedMax: 85,
  },

  /** Limitless: Infinity — open palm facing camera. */
  infinity: {
    /** Adjacent fingertip spacing divided by L_palm must exceed 0.25. */
    minAdjacentTipSpacingRatio: 0.25,
    /** Palm normal Z alignment toward camera (tolerance for mirrored feed). */
    minPalmFacingDot: 0.28,
    /** Target response latency (< 80ms). */
    activationDelayMs: 65,
  },

  /** Cursed Technique Lapse: Blue — single-hand claw grip. */
  blue: {
    /** Mean distance of 4 fingertips to palm center / L_palm in [0.55, 1.05]. */
    tipToPalmMinRatio: 0.55,
    tipToPalmMaxRatio: 1.05,
    /** Hold duration to finish charging (0.25s). */
    holdDurationSec: 0.25,
  },

  /** Cursed Technique Reversal: Red — single index finger pointing at camera. */
  red: {
    indexExtendedMinDeg: 155,
    otherFingersFoldedMaxDeg: 85,
    /** Hold duration to charge crimson point (0.25s). */
    holdDurationSec: 0.25,
  },

  /** Hollow Technique: Purple — two-stage Blue + Red hand convergence & forward push. */
  purple: {
    /** Stage A: minimum normalized distance between left & right palm centers. */
    chargeMinPalmDistance: 0.45,
    /** Stage B: palms brought closer than 0.22 screen width. */
    fireMaxPalmDistance: 0.22,
    /** Time window from Stage A charge to Stage B fire (1.8s). */
    combineWindowSec: 1.8,
    /** Forward push detected when average L_palm grows by >= 12%. */
    pushScaleIncreaseRatio: 0.12,
    /** Fallback hold time when palms stay converged even without big depth push. */
    convergedAutoFireSec: 0.22,
  },

  /** Domain Expansion: Unlimited Void — middle finger crossed/pressed over index finger. */
  unlimitedVoid: {
    /** Lateral distance between index tip (8) and middle tip (12) / L_palm < 0.28. */
    maxIndexMiddleTipDistRatio: 0.28,
    /** Hold duration to fill domain ring (0.45s). */
    holdDurationSec: 0.45,
    /** Monocular occlusion grace window to bridge brief landmark jitter (180ms). */
    occlusionGraceWindowMs: 180,
  },

  /** Teleport Dash — fast horizontal swipe left/right. */
  dash: {
    /** Sliding velocity window (150ms). */
    velocityWindowMs: 150,
    /** Peak horizontal speed threshold (> 1.8 screen-widths / sec). */
    minHorizontalVelocity: 1.8,
    /** Minimum horizontal displacement (> 0.18 screen-width). */
    minHorizontalSpan: 0.18,
    /** Post-dash cooldown (0.8s). */
    cooldownSec: 0.8,
    /** Invulnerability frames duration (0.35s). */
    invulnerableDurationSec: 0.35,
  },

  /** Aiming offset mapping from palm centroid in normalized camera space. */
  aim: {
    deadzone: 0.04,
    sensitivityX: 1.65,
    sensitivityY: 1.45,
    smoothingAlpha: 0.22,
  },

  /** Arbitration priority order (highest first). */
  priorityOrder: [
    'UNLIMITED_VOID',
    'PURPLE_FIRE',
    'PURPLE_CHARGE',
    'DASH_LEFT',
    'DASH_RIGHT',
    'INFINITY',
    'BLUE',
    'RED',
    'NONE',
  ] as readonly GestureType[],
} as const;
