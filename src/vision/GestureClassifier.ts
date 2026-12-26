import { GESTURE_THRESHOLDS } from '../config/gestureThresholds';
import type {
  GestureSnapshot,
  GestureType,
  HandLandmark3D,
  TrackedHand,
} from '../types';

export type DiscreteGestureTrigger =
  | 'BLUE'
  | 'RED'
  | 'PURPLE_FIRE'
  | 'UNLIMITED_VOID'
  | 'DASH_LEFT'
  | 'DASH_RIGHT';

export interface GestureTriggerEvent {
  gesture: DiscreteGestureTrigger;
  timestamp: number;
  aimOffset: { x: number; y: number };
}

export type GestureTriggerListener = (event: GestureTriggerEvent) => void;

interface SwipeSample {
  x: number;
  t: number;
}

interface FingerMetrics {
  thumbAngle: number;
  indexAngle: number;
  middleAngle: number;
  ringAngle: number;
  pinkyAngle: number;
  palmCenter: HandLandmark3D;
  palmScale: number;
  palmNormalZ: number;
  meanTipToPalmRatio: number;
  minAdjacentTipSpacingRatio: number;
  indexMiddleTipDistRatio: number;
  indexMiddleCrossed: boolean;
  /** Additional fold indicators comparing tip-to-wrist vs pip-to-wrist distance. */
  middleTucked: boolean;
  ringTucked: boolean;
  pinkyTucked: boolean;
  thumbExtended: boolean;
}

interface SingleHandPoseFlags {
  infinity: boolean;
  blue: boolean;
  red: boolean;
  unlimitedVoid: boolean;
  purpleBlueCandidate: boolean;
  purpleRedCandidate: boolean;
}

const RAD_TO_DEG = 180 / Math.PI;
const IMAGE_ASPECT_Y = 0.75; // 480 / 640 camera aspect correction for normalized landmarks

/**
 * Palm-scale normalized geometric gesture classifier & hysteresis/charge FSM
 * implementing all 6 Gojo Satoru techniques from Section 3 of the design spec.
 */
export class GestureClassifier {
  private readonly listeners = new Set<GestureTriggerListener>();
  private pendingTriggers: GestureTriggerEvent[] = [];

  private lastTimestampMs = 0;

  // Infinity hold & release debounce
  private infinityCandidateStartMs: number | null = null;
  private infinityLastSeenMs = 0;
  private infinityActive = false;

  // Blue & Red charge timers + grace windows + recast gates
  private blueChargeSec = 0;
  private blueLastSeenMs = 0;
  private blueFiredThisHold = false;
  private blueNextAllowedMs = 0;

  private redChargeSec = 0;
  private redLastSeenMs = 0;
  private redFiredThisHold = false;
  private redNextAllowedMs = 0;

  // Unlimited Void charge + 180ms monocular occlusion grace window
  private voidChargeSec = 0;
  private voidLastSeenMs = 0;
  private voidFiredThisHold = false;
  private voidNextAllowedMs = 0;

  // Hollow Purple two-hand convergence state machine
  private purpleState: 'IDLE' | 'CHARGING' = 'IDLE';
  private purpleChargeStartMs = 0;
  private purpleBaselineScale = 0.15;
  private purpleConvergedStartMs: number | null = null;
  private purpleRefractoryUntilMs = 0;
  private purpleFireBannerUntilMs = 0;
  private lastPurpleDistance = 1;

  // Swipe dash velocity sliding windows per hand
  private readonly swipeHistory: Record<'Left' | 'Right', SwipeSample[]> = {
    Left: [],
    Right: [],
  };
  private dashCooldownUntilMs = 0;
  private dashBannerGesture: 'DASH_LEFT' | 'DASH_RIGHT' | null = null;
  private dashBannerUntilMs = 0;

  // Smoothed aiming offset in [-1, 1] x [-1, 1] (+x = right, +y = up)
  private smoothAim = { x: 0, y: 0 };

  public onTrigger(listener: GestureTriggerListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Returns and clears any discrete spell/dash triggers emitted since the last call.
   * Use either this polling helper or onTrigger() subscriptions in main.ts.
   */
  public consumeTriggers(): GestureTriggerEvent[] {
    if (this.pendingTriggers.length === 0) return [];
    const copy = this.pendingTriggers;
    this.pendingTriggers = [];
    return copy;
  }

  public reset(): void {
    this.pendingTriggers = [];
    this.lastTimestampMs = 0;
    this.infinityCandidateStartMs = null;
    this.infinityLastSeenMs = 0;
    this.infinityActive = false;

    this.blueChargeSec = 0;
    this.blueLastSeenMs = 0;
    this.blueFiredThisHold = false;
    this.blueNextAllowedMs = 0;

    this.redChargeSec = 0;
    this.redLastSeenMs = 0;
    this.redFiredThisHold = false;
    this.redNextAllowedMs = 0;

    this.voidChargeSec = 0;
    this.voidLastSeenMs = 0;
    this.voidFiredThisHold = false;
    this.voidNextAllowedMs = 0;

    this.purpleState = 'IDLE';
    this.purpleChargeStartMs = 0;
    this.purpleConvergedStartMs = null;
    this.purpleRefractoryUntilMs = 0;
    this.purpleFireBannerUntilMs = 0;
    this.lastPurpleDistance = 1;

    this.swipeHistory.Left = [];
    this.swipeHistory.Right = [];
    this.dashCooldownUntilMs = 0;
    this.dashBannerGesture = null;
    this.dashBannerUntilMs = 0;

    this.smoothAim = { x: 0, y: 0 };
  }

  /**
   * Evaluates smoothed tracked hands for the current frame, updates internal FSMs,
   * emits discrete triggers when thresholds complete, and returns the unified GestureSnapshot.
   */
  public update(
    hands: TrackedHand[],
    timestampMs: number = performance.now(),
  ): GestureSnapshot {
    const dtSec =
      this.lastTimestampMs > 0
        ? clamp((timestampMs - this.lastTimestampMs) / 1000, 0.001, 0.1)
        : 1 / 60;
    this.lastTimestampMs = timestampMs;

    // 1. Compute per-hand normalized geometric metrics & pose candidates
    const analyzed = hands
      .filter((h) => h.landmarks.length >= 21)
      .map((hand) => {
        const metrics = extractFingerMetrics(hand);
        const flags = evaluateSingleHandFlags(metrics);
        return { hand, metrics, flags };
      });

    // 2. Update smooth normalized aimOffset from dominant hand (or midpoint for 2 hands)
    this.updateAimOffset(analyzed.map((a) => ({ hand: a.hand, center: a.metrics.palmCenter })));

    // 3. Evaluate two-hand Hollow Purple FSM (Stage A -> Stage B)
    const purpleResult = this.updatePurpleFsm(analyzed, timestampMs);

    // 4. Evaluate Unlimited Void (dual-tolerance + 180ms monocular occlusion grace)
    const anyRawVoid = analyzed.some((a) => a.flags.unlimitedVoid);
    const voidResult = this.updateUnlimitedVoidFsm(
      anyRawVoid,
      analyzed.length > 0,
      dtSec,
      timestampMs,
    );

    // 5. Evaluate Teleport Dash horizontal swipe velocity (suppressed during Purple convergence)
    const dashResult = this.updateDashDetector(
      analyzed,
      purpleResult.active || purpleResult.fired,
      timestampMs,
    );

    // 6. Evaluate Limitless: Infinity (<80ms activation, continuous hold)
    const anyRawInfinity = analyzed.some((a) => a.flags.infinity);
    this.updateInfinityState(
      anyRawInfinity && !purpleResult.active && !voidResult.active,
      timestampMs,
    );

    // 7. Evaluate single-hand Blue & Red charge states (suppressed during Purple/Void/Infinity)
    const suppressBasicSpells =
      purpleResult.active ||
      purpleResult.fired ||
      voidResult.active ||
      this.infinityActive;

    const anyRawBlue = !suppressBasicSpells && analyzed.some((a) => a.flags.blue);
    const anyRawRed = !suppressBasicSpells && analyzed.some((a) => a.flags.red);

    const blueProgress = this.updateBasicCharge(
      'BLUE',
      anyRawBlue,
      dtSec,
      timestampMs,
    );
    const redProgress = this.updateBasicCharge(
      'RED',
      anyRawRed,
      dtSec,
      timestampMs,
    );

    // 8. Priority arbitration matching GESTURE_THRESHOLDS.priorityOrder:
    // UNLIMITED_VOID > PURPLE_FIRE > PURPLE_CHARGE > DASH_LEFT/RIGHT > INFINITY > BLUE > RED > NONE
    let activeGesture: GestureType = 'NONE';
    let chargeProgress = 0;

    if (voidResult.active) {
      activeGesture = 'UNLIMITED_VOID';
      chargeProgress = voidResult.progress;
    } else if (purpleResult.fired || timestampMs < this.purpleFireBannerUntilMs) {
      activeGesture = 'PURPLE_FIRE';
      chargeProgress = 1;
    } else if (purpleResult.active) {
      activeGesture = 'PURPLE_CHARGE';
      chargeProgress = purpleResult.progress;
    } else if (dashResult !== null) {
      activeGesture = dashResult;
      chargeProgress = 1;
    } else if (this.infinityActive) {
      activeGesture = 'INFINITY';
      chargeProgress = 1;
    } else if (blueProgress > 0) {
      activeGesture = 'BLUE';
      chargeProgress = blueProgress;
    } else if (redProgress > 0) {
      activeGesture = 'RED';
      chargeProgress = redProgress;
    }

    const rawGesture = this.resolveRawGesture(
      analyzed.map((a) => a.flags),
      purpleResult.active,
    );

    return {
      activeGesture,
      chargeProgress: clamp(chargeProgress, 0, 1),
      aimOffset: { x: this.smoothAim.x, y: this.smoothAim.y },
      hands,
      purpleChargeDistance: this.lastPurpleDistance,
      infinityActive: this.infinityActive,
      timestamp: timestampMs,
      rawGesture,
      source: 'CAMERA',
    };
  }

  private emitTrigger(gesture: DiscreteGestureTrigger, timestamp: number): void {
    const event: GestureTriggerEvent = {
      gesture,
      timestamp,
      aimOffset: { x: this.smoothAim.x, y: this.smoothAim.y },
    };
    this.pendingTriggers.push(event);
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  private updateAimOffset(
    entries: Array<{ hand: TrackedHand; center: HandLandmark3D }>,
  ): void {
    const cfg = GESTURE_THRESHOLDS.aim;
    if (entries.length === 0) {
      // Gently decay aim back toward center when no hands are visible
      this.smoothAim.x *= 1 - cfg.smoothingAlpha * 0.5;
      this.smoothAim.y *= 1 - cfg.smoothingAlpha * 0.5;
      if (Math.abs(this.smoothAim.x) < 0.002) this.smoothAim.x = 0;
      if (Math.abs(this.smoothAim.y) < 0.002) this.smoothAim.y = 0;
      return;
    }

    let targetCenter: HandLandmark3D;
    if (entries.length >= 2 && this.purpleState === 'CHARGING') {
      targetCenter = {
        x: (entries[0].center.x + entries[1].center.x) * 0.5,
        y: (entries[0].center.y + entries[1].center.y) * 0.5,
        z: (entries[0].center.z + entries[1].center.z) * 0.5,
      };
    } else {
      // Prefer Right (dominant) hand when present
      const dominant =
        entries.find((e) => e.hand.handedness === 'Right') ?? entries[0];
      targetCenter = dominant.center;
    }

    // Center of camera frame is (0.5, 0.5); map to [-1, 1] with +x right, +y up
    const rawX = (targetCenter.x - 0.5) * 2;
    const rawY = -(targetCenter.y - 0.5) * 2;

    const deadzonedX = applyDeadzone(rawX, cfg.deadzone);
    const deadzonedY = applyDeadzone(rawY, cfg.deadzone);

    const targetX = clamp(deadzonedX * cfg.sensitivityX, -1, 1);
    const targetY = clamp(deadzonedY * cfg.sensitivityY, -1, 1);

    this.smoothAim.x += (targetX - this.smoothAim.x) * cfg.smoothingAlpha;
    this.smoothAim.y += (targetY - this.smoothAim.y) * cfg.smoothingAlpha;
  }

  private updatePurpleFsm(
    analyzed: Array<{
      hand: TrackedHand;
      metrics: FingerMetrics;
      flags: SingleHandPoseFlags;
    }>,
    nowMs: number,
  ): { active: boolean; fired: boolean; progress: number } {
    const cfg = GESTURE_THRESHOLDS.purple;

    if (analyzed.length < 2) {
      // Allow a brief 160ms dropout tolerance if one hand briefly flickers during convergence
      if (
        this.purpleState === 'CHARGING' &&
        nowMs - this.purpleChargeStartMs > cfg.combineWindowSec * 1000
      ) {
        this.purpleState = 'IDLE';
        this.purpleConvergedStartMs = null;
      }
      if (analyzed.length === 0) {
        this.purpleState = 'IDLE';
        this.purpleConvergedStartMs = null;
        this.lastPurpleDistance = 1;
      }
      return { active: false, fired: false, progress: 0 };
    }

    const a = analyzed[0];
    const b = analyzed[1];
    const dist = Math.hypot(
      a.metrics.palmCenter.x - b.metrics.palmCenter.x,
      a.metrics.palmCenter.y - b.metrics.palmCenter.y,
    );
    this.lastPurpleDistance = dist;

    const avgScale = (a.metrics.palmScale + b.metrics.palmScale) * 0.5;
    const validDualStance =
      (a.flags.purpleBlueCandidate && b.flags.purpleRedCandidate) ||
      (b.flags.purpleBlueCandidate && a.flags.purpleRedCandidate);

    if (nowMs < this.purpleRefractoryUntilMs) {
      return { active: false, fired: false, progress: 0 };
    }

    if (this.purpleState === 'IDLE') {
      if (validDualStance && dist >= cfg.chargeMinPalmDistance) {
        this.purpleState = 'CHARGING';
        this.purpleChargeStartMs = nowMs;
        this.purpleBaselineScale = Math.max(0.05, avgScale);
        this.purpleConvergedStartMs = null;
        return { active: true, fired: false, progress: 0.08 };
      }
      return { active: false, fired: false, progress: 0 };
    }

    // Currently CHARGING
    const elapsedSec = (nowMs - this.purpleChargeStartMs) / 1000;
    if (elapsedSec > cfg.combineWindowSec) {
      // If hands are still held apart in dual stance, refresh Stage A window seamlessly
      if (validDualStance && dist >= cfg.chargeMinPalmDistance) {
        this.purpleChargeStartMs = nowMs;
        this.purpleBaselineScale = Math.max(0.05, avgScale);
        this.purpleConvergedStartMs = null;
        return { active: true, fired: false, progress: 0.08 };
      }
      this.purpleState = 'IDLE';
      this.purpleConvergedStartMs = null;
      return { active: false, fired: false, progress: 0 };
    }

    const span = Math.max(0.05, cfg.chargeMinPalmDistance - cfg.fireMaxPalmDistance);
    const progress = clamp((cfg.chargeMinPalmDistance - dist) / span, 0.08, 0.99);

    if (dist <= cfg.fireMaxPalmDistance) {
      if (this.purpleConvergedStartMs === null) {
        this.purpleConvergedStartMs = nowMs;
      }
      const scaleGrowth =
        (avgScale - this.purpleBaselineScale) / Math.max(0.05, this.purpleBaselineScale);
      const pushedForward = scaleGrowth >= cfg.pushScaleIncreaseRatio;
      const heldConverged =
        (nowMs - this.purpleConvergedStartMs) / 1000 >= cfg.convergedAutoFireSec;

      if (pushedForward || heldConverged) {
        this.purpleState = 'IDLE';
        this.purpleConvergedStartMs = null;
        this.purpleRefractoryUntilMs = nowMs + 750;
        this.purpleFireBannerUntilMs = nowMs + 320;
        this.emitTrigger('PURPLE_FIRE', nowMs);
        return { active: false, fired: true, progress: 1 };
      }
    } else {
      this.purpleConvergedStartMs = null;
    }

    return { active: true, fired: false, progress };
  }

  private updateUnlimitedVoidFsm(
    rawDetected: boolean,
    hasAnyHand: boolean,
    dtSec: number,
    nowMs: number,
  ): { active: boolean; progress: number } {
    const cfg = GESTURE_THRESHOLDS.unlimitedVoid;

    if (rawDetected) {
      this.voidLastSeenMs = nowMs;
      if (nowMs >= this.voidNextAllowedMs && !this.voidFiredThisHold) {
        this.voidChargeSec = Math.min(cfg.holdDurationSec, this.voidChargeSec + dtSec);
      }
    } else {
      const withinOcclusionGrace =
        hasAnyHand &&
        this.voidLastSeenMs > 0 &&
        nowMs - this.voidLastSeenMs <= cfg.occlusionGraceWindowMs;

      if (withinOcclusionGrace && this.voidChargeSec > 0) {
        // Hold steady during brief monocular overlap jitter instead of dropping charge
      } else {
        this.voidChargeSec = Math.max(0, this.voidChargeSec - dtSec * 2.5);
        if (this.voidChargeSec <= 0.01) {
          this.voidChargeSec = 0;
          this.voidFiredThisHold = false;
        }
      }
    }

    const progress = clamp(this.voidChargeSec / cfg.holdDurationSec, 0, 1);
    if (
      progress >= 1 &&
      !this.voidFiredThisHold &&
      nowMs >= this.voidNextAllowedMs
    ) {
      this.voidFiredThisHold = true;
      this.voidNextAllowedMs = nowMs + 900;
      this.emitTrigger('UNLIMITED_VOID', nowMs);
    }

    return {
      active: this.voidChargeSec > 0.01 || this.voidFiredThisHold,
      progress: this.voidFiredThisHold ? 1 : progress,
    };
  }

  private updateDashDetector(
    analyzed: Array<{ hand: TrackedHand; metrics: FingerMetrics }>,
    suppressDash: boolean,
    nowMs: number,
  ): 'DASH_LEFT' | 'DASH_RIGHT' | null {
    const cfg = GESTURE_THRESHOLDS.dash;

    // Record sliding-window samples for each visible hand
    const seenSides = new Set<'Left' | 'Right'>();
    for (const entry of analyzed) {
      const side = entry.hand.handedness;
      seenSides.add(side);
      const wristX = entry.hand.landmarks[0].x;
      const centerX = entry.metrics.palmCenter.x;
      const sampleX = (wristX + centerX) * 0.5;

      const list = this.swipeHistory[side];
      list.push({ x: sampleX, t: nowMs });
      const cutoff = nowMs - cfg.velocityWindowMs;
      while (list.length > 0 && list[0].t < cutoff) {
        list.shift();
      }
    }

    // Clear history for absent hands
    for (const side of ['Left', 'Right'] as const) {
      if (!seenSides.has(side)) {
        this.swipeHistory[side] = [];
      }
    }

    if (nowMs < this.dashBannerUntilMs && this.dashBannerGesture) {
      return this.dashBannerGesture;
    }

    if (suppressDash || nowMs < this.dashCooldownUntilMs) {
      return null;
    }

    // Check peak horizontal velocity & displacement span in the 150ms sliding window
    for (const side of ['Right', 'Left'] as const) {
      const list = this.swipeHistory[side];
      if (list.length < 3) continue;

      const first = list[0];
      const last = list[list.length - 1];
      const totalSpan = last.x - first.x;
      const totalDt = (last.t - first.t) / 1000;
      if (totalDt < 0.03) continue;

      let peakVx = totalSpan / totalDt;
      for (let i = 1; i < list.length; i++) {
        const segDt = (list[i].t - list[i - 1].t) / 1000;
        if (segDt >= 0.01) {
          const segVx = (list[i].x - list[i - 1].x) / segDt;
          if (Math.abs(segVx) > Math.abs(peakVx) && Math.sign(segVx) === Math.sign(totalSpan)) {
            peakVx = segVx;
          }
        }
      }

      if (
        Math.abs(totalSpan) >= cfg.minHorizontalSpan &&
        Math.abs(peakVx) >= cfg.minHorizontalVelocity
      ) {
        const trigger: 'DASH_LEFT' | 'DASH_RIGHT' =
          totalSpan > 0 ? 'DASH_RIGHT' : 'DASH_LEFT';
        this.dashCooldownUntilMs = nowMs + cfg.cooldownSec * 1000;
        this.dashBannerGesture = trigger;
        this.dashBannerUntilMs = nowMs + 220;
        this.swipeHistory.Left = [];
        this.swipeHistory.Right = [];
        this.emitTrigger(trigger, nowMs);
        return trigger;
      }
    }

    return null;
  }

  private updateInfinityState(rawInfinity: boolean, nowMs: number): void {
    const cfg = GESTURE_THRESHOLDS.infinity;
    if (rawInfinity) {
      this.infinityLastSeenMs = nowMs;
      if (this.infinityCandidateStartMs === null) {
        this.infinityCandidateStartMs = nowMs;
      }
      if (nowMs - this.infinityCandidateStartMs >= cfg.activationDelayMs) {
        this.infinityActive = true;
      }
    } else {
      // Short 60ms release debounce avoids single-frame camera jitter drops
      if (this.infinityActive && nowMs - this.infinityLastSeenMs <= 60) {
        return;
      }
      this.infinityCandidateStartMs = null;
      this.infinityActive = false;
    }
  }

  private updateBasicCharge(
    spell: 'BLUE' | 'RED',
    rawDetected: boolean,
    dtSec: number,
    nowMs: number,
  ): number {
    const holdSec =
      spell === 'BLUE'
        ? GESTURE_THRESHOLDS.blue.holdDurationSec
        : GESTURE_THRESHOLDS.red.holdDurationSec;

    let charge = spell === 'BLUE' ? this.blueChargeSec : this.redChargeSec;
    let lastSeen = spell === 'BLUE' ? this.blueLastSeenMs : this.redLastSeenMs;
    let fired = spell === 'BLUE' ? this.blueFiredThisHold : this.redFiredThisHold;
    let nextAllowed =
      spell === 'BLUE' ? this.blueNextAllowedMs : this.redNextAllowedMs;

    if (rawDetected) {
      lastSeen = nowMs;
      if (nowMs >= nextAllowed) {
        charge = Math.min(holdSec, charge + dtSec);
      }
    } else {
      // Brief 80ms grace window so minor landmark flicker doesn't discard charge
      if (nowMs - lastSeen > 80) {
        charge = Math.max(0, charge - dtSec * 3.0);
        if (charge <= 0.01) {
          charge = 0;
          fired = false;
        }
      }
    }

    const progress = clamp(charge / holdSec, 0, 1);
    if (progress >= 1 && !fired && nowMs >= nextAllowed) {
      fired = true;
      nextAllowed = nowMs + 550;
      this.emitTrigger(spell, nowMs);
      // Allow re-charging if the player keeps holding after a beat
      charge = 0;
      fired = false;
    }

    if (spell === 'BLUE') {
      this.blueChargeSec = charge;
      this.blueLastSeenMs = lastSeen;
      this.blueFiredThisHold = fired;
      this.blueNextAllowedMs = nextAllowed;
    } else {
      this.redChargeSec = charge;
      this.redLastSeenMs = lastSeen;
      this.redFiredThisHold = fired;
      this.redNextAllowedMs = nextAllowed;
    }

    return rawDetected ? Math.max(progress, 0.05) : progress;
  }

  private resolveRawGesture(
    flagsList: readonly SingleHandPoseFlags[],
    purpleCharging: boolean,
  ): GestureType {
    if (flagsList.some((f) => f.unlimitedVoid)) return 'UNLIMITED_VOID';
    if (purpleCharging) return 'PURPLE_CHARGE';
    if (flagsList.some((f) => f.infinity)) return 'INFINITY';
    if (flagsList.some((f) => f.blue)) return 'BLUE';
    if (flagsList.some((f) => f.red)) return 'RED';
    return 'NONE';
  }
}

/* ============================================================================
 * Scale-Normalized Geometric Feature Extraction
 * ========================================================================== */

function extractFingerMetrics(hand: TrackedHand): FingerMetrics {
  const lms = hand.landmarks;
  // Prefer metric 3D worldLandmarks for joint angles when available; fall back to aspect-corrected normalized landmarks.
  const anglePts =
    hand.worldLandmarks && hand.worldLandmarks.length >= 21
      ? hand.worldLandmarks
      : lms.map((p) => ({ x: p.x, y: p.y * IMAGE_ASPECT_Y, z: p.z * 0.85 }));

  const palmCenter =
    hand.palmCenter ?? {
      x: (lms[0].x + lms[5].x + lms[9].x + lms[13].x + lms[17].x) / 5,
      y: (lms[0].y + lms[5].y + lms[9].y + lms[13].y + lms[17].y) / 5,
      z: (lms[0].z + lms[5].z + lms[9].z + lms[13].z + lms[17].z) / 5,
    };

  const palmScale = Math.max(
    0.025,
    hand.palmScale ?? dist3D(lms[9], lms[0]),
  );

  // Joint opening angles (180 deg = fully straight, <85 deg = folded)
  const thumbAngle = jointAngleDeg(anglePts[1], anglePts[2], anglePts[4]);
  const indexAngle = jointAngleDeg(anglePts[5], anglePts[6], anglePts[8]);
  const middleAngle = jointAngleDeg(anglePts[9], anglePts[10], anglePts[12]);
  const ringAngle = jointAngleDeg(anglePts[13], anglePts[14], anglePts[16]);
  const pinkyAngle = jointAngleDeg(anglePts[17], anglePts[18], anglePts[20]);

  // Palm surface normal: (p5 - p0) x (p17 - p0)
  const vA = sub3D(anglePts[5], anglePts[0]);
  const vB = sub3D(anglePts[17], anglePts[0]);
  const normal = normalize3D(cross3D(vA, vB));

  // Mean fingertip-to-palm-center distance / L_palm (for Blue claw grip)
  const tipIndices = [8, 12, 16, 20] as const;
  let tipDistSum = 0;
  for (const idx of tipIndices) {
    tipDistSum += dist3D(lms[idx], palmCenter);
  }
  const meanTipToPalmRatio = tipDistSum / (tipIndices.length * palmScale);

  // Minimum adjacent fingertip spacing / L_palm (for Infinity spread palm)
  const d8_12 = dist2D(lms[8], lms[12]);
  const d12_16 = dist2D(lms[12], lms[16]);
  const d16_20 = dist2D(lms[16], lms[20]);
  const minAdjacentTipSpacingRatio = Math.min(d8_12, d12_16, d16_20) / palmScale;

  // Unlimited Void: index tip (8) & middle tip (12) closeness or lateral cross sign flip
  const indexMiddleTipDistRatio = d8_12 / palmScale;
  const palmAxisX = lms[17].x - lms[5].x;
  const palmAxisY = lms[17].y - lms[5].y;
  const mcpLat = (lms[12].x - lms[8].x) * palmAxisX + (lms[12].y - lms[8].y) * palmAxisY;
  const baseLat = (lms[9].x - lms[5].x) * palmAxisX + (lms[9].y - lms[5].y) * palmAxisY;
  const indexMiddleCrossed =
    Math.abs(baseLat) > 1e-5 && Math.sign(mcpLat) !== Math.sign(baseLat);

  // Tucked checks (tip closer to wrist than PIP is — resilient against foreshortening)
  const middleTucked = dist3D(anglePts[12], anglePts[0]) < dist3D(anglePts[10], anglePts[0]) * 1.08;
  const ringTucked = dist3D(anglePts[16], anglePts[0]) < dist3D(anglePts[14], anglePts[0]) * 1.08;
  const pinkyTucked = dist3D(anglePts[20], anglePts[0]) < dist3D(anglePts[18], anglePts[0]) * 1.08;
  const thumbExtended =
    thumbAngle > 138 && dist3D(lms[4], lms[5]) / palmScale > 0.32;

  return {
    thumbAngle,
    indexAngle,
    middleAngle,
    ringAngle,
    pinkyAngle,
    palmCenter,
    palmScale,
    palmNormalZ: normal.z,
    meanTipToPalmRatio,
    minAdjacentTipSpacingRatio,
    indexMiddleTipDistRatio,
    indexMiddleCrossed,
    middleTucked,
    ringTucked,
    pinkyTucked,
    thumbExtended,
  };
}

function evaluateSingleHandFlags(m: FingerMetrics): SingleHandPoseFlags {
  const ang = GESTURE_THRESHOLDS.fingerAnglesDeg;
  const inf = GESTURE_THRESHOLDS.infinity;
  const blueCfg = GESTURE_THRESHOLDS.blue;
  const redCfg = GESTURE_THRESHOLDS.red;
  const voidCfg = GESTURE_THRESHOLDS.unlimitedVoid;

  // 1. INFINITY: 5 fingers extended, fingertips spread > 0.25 L_palm, palm facing camera
  const fourExtended =
    m.indexAngle > ang.extendedMin &&
    m.middleAngle > ang.extendedMin &&
    m.ringAngle > ang.extendedMin &&
    m.pinkyAngle > ang.extendedMin;
  const infinity =
    fourExtended &&
    m.thumbExtended &&
    m.minAdjacentTipSpacingRatio > inf.minAdjacentTipSpacingRatio &&
    Math.abs(m.palmNormalZ) >= inf.minPalmFacingDot;

  // 2. UNLIMITED VOID: index + middle extended, ring + pinky folded, tips pressed OR crossed
  const indexMiddleUp =
    m.indexAngle > ang.extendedMin - 8 && m.middleAngle > ang.extendedMin - 8;
  const ringFolded = m.ringAngle < ang.foldedMax + 15 || m.ringTucked;
  const pinkyFolded = m.pinkyAngle < ang.foldedMax + 15 || m.pinkyTucked;
  const tipsCrossedOrPressed =
    m.indexMiddleCrossed ||
    m.indexMiddleTipDistRatio < voidCfg.maxIndexMiddleTipDistRatio;
  const unlimitedVoid =
    indexMiddleUp && ringFolded && pinkyFolded && tipsCrossedOrPressed;

  // 3. RED: only index finger pointing straight (>155 deg), middle/ring/pinky folded (<85 deg or tucked)
  const middleFolded =
    m.middleAngle < redCfg.otherFingersFoldedMaxDeg ||
    (m.middleTucked && m.middleAngle < 105);
  const ringStrictlyFolded =
    m.ringAngle < redCfg.otherFingersFoldedMaxDeg ||
    (m.ringTucked && m.ringAngle < 105);
  const pinkyStrictlyFolded =
    m.pinkyAngle < redCfg.otherFingersFoldedMaxDeg ||
    (m.pinkyTucked && m.pinkyAngle < 105);
  const red =
    m.indexAngle > redCfg.indexExtendedMinDeg &&
    middleFolded &&
    ringStrictlyFolded &&
    pinkyStrictlyFolded;

  // 4. BLUE: curved claw/pinch grab (fingers in semi-curled [85, 145] deg + tip-to-palm ratio in [0.55, 1.05])
  const fingerAngles = [m.indexAngle, m.middleAngle, m.ringAngle, m.pinkyAngle];
  const curledCount = fingerAngles.filter(
    (a) => a >= ang.curledMin && a <= ang.curledMax,
  ).length;
  const noneFullyStraightClaw = fingerAngles.filter((a) => a > 162).length <= 1;
  const blue =
    !infinity &&
    !red &&
    !unlimitedVoid &&
    curledCount >= 3 &&
    noneFullyStraightClaw &&
    m.meanTipToPalmRatio >= blueCfg.tipToPalmMinRatio &&
    m.meanTipToPalmRatio <= blueCfg.tipToPalmMaxRatio;

  // Flexible candidates for two-hand Hollow Purple (Stage A: Blue/open + Red/point)
  const purpleBlueCandidate = blue || infinity || curledCount >= 2;
  const purpleRedCandidate = red || infinity || m.indexAngle > 142;

  return {
    infinity,
    blue,
    red,
    unlimitedVoid,
    purpleBlueCandidate,
    purpleRedCandidate,
  };
}

function jointAngleDeg(
  a: HandLandmark3D,
  b: HandLandmark3D,
  c: HandLandmark3D,
): number {
  const v1 = sub3D(a, b);
  const v2 = sub3D(c, b);
  const len1 = Math.hypot(v1.x, v1.y, v1.z);
  const len2 = Math.hypot(v2.x, v2.y, v2.z);
  if (len1 < 1e-6 || len2 < 1e-6) return 180;
  const dot = (v1.x * v2.x + v1.y * v2.y + v1.z * v2.z) / (len1 * len2);
  return Math.acos(clamp(dot, -1, 1)) * RAD_TO_DEG;
}

function sub3D(a: HandLandmark3D, b: HandLandmark3D): HandLandmark3D {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function cross3D(a: HandLandmark3D, b: HandLandmark3D): HandLandmark3D {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function normalize3D(v: HandLandmark3D): HandLandmark3D {
  const len = Math.hypot(v.x, v.y, v.z);
  if (len < 1e-6) return { x: 0, y: 0, z: 1 };
  return { x: v.x / len, y: v.y / len, z: v.z / len };
}

function dist3D(a: HandLandmark3D, b: HandLandmark3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function dist2D(a: HandLandmark3D, b: HandLandmark3D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function applyDeadzone(val: number, deadzone: number): number {
  if (Math.abs(val) <= deadzone) return 0;
  return (val - Math.sign(val) * deadzone) / (1 - deadzone);
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}
