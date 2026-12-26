import { GESTURE_THRESHOLDS } from '../config/gestureThresholds';
import type { HandLandmark3D } from '../types';

export interface OneEuroParams {
  minCutoff: number;
  beta: number;
  dCutoff: number;
}

const DEFAULT_PARAMS: OneEuroParams = {
  minCutoff: GESTURE_THRESHOLDS.oneEuro.minCutoff,
  beta: GESTURE_THRESHOLDS.oneEuro.beta,
  dCutoff: GESTURE_THRESHOLDS.oneEuro.dCutoff,
};

function computeAlpha(cutoffHz: number, dtSec: number): number {
  const safeCutoff = Math.max(0.001, cutoffHz);
  const tau = 1.0 / (2.0 * Math.PI * safeCutoff);
  return 1.0 / (1.0 + tau / Math.max(dtSec, 1e-4));
}

/**
 * Scalar One-Euro low-pass filter (Casiez et al., 2012).
 * Smooths jitter aggressively when stationary while raising cutoff automatically
 * on high-velocity movement (e.g. rapid teleport dash swipes).
 */
export class OneEuroFilter1D {
  private readonly minCutoff: number;
  private readonly beta: number;
  private readonly dCutoff: number;

  private initialized = false;
  private prevValue = 0;
  private prevDerivative = 0;
  private lastTimestampMs = 0;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.minCutoff = params.minCutoff ?? DEFAULT_PARAMS.minCutoff;
    this.beta = params.beta ?? DEFAULT_PARAMS.beta;
    this.dCutoff = params.dCutoff ?? DEFAULT_PARAMS.dCutoff;
  }

  public filter(value: number, timestampMs: number): number {
    if (!this.initialized) {
      this.initialized = true;
      this.prevValue = value;
      this.prevDerivative = 0;
      this.lastTimestampMs = timestampMs;
      return value;
    }

    const dtMs = timestampMs - this.lastTimestampMs;
    if (dtMs <= 0) {
      return this.prevValue;
    }

    // If tracking dropped for > 350ms, snap to avoid rubber-banding.
    if (dtMs > 350) {
      this.prevValue = value;
      this.prevDerivative = 0;
      this.lastTimestampMs = timestampMs;
      return value;
    }

    const dtSec = dtMs / 1000;
    this.lastTimestampMs = timestampMs;

    const rawDerivative = (value - this.prevValue) / dtSec;
    const alphaD = computeAlpha(this.dCutoff, dtSec);
    const filteredDerivative =
      alphaD * rawDerivative + (1 - alphaD) * this.prevDerivative;
    this.prevDerivative = filteredDerivative;

    const adaptiveCutoff = this.minCutoff + this.beta * Math.abs(filteredDerivative);
    const alpha = computeAlpha(adaptiveCutoff, dtSec);
    const filteredValue = alpha * value + (1 - alpha) * this.prevValue;
    this.prevValue = filteredValue;

    return filteredValue;
  }

  public reset(): void {
    this.initialized = false;
    this.prevValue = 0;
    this.prevDerivative = 0;
    this.lastTimestampMs = 0;
  }
}

/**
 * 3D One-Euro filter for a single (x, y, z) hand landmark.
 */
export class OneEuroFilter3D {
  private readonly fx: OneEuroFilter1D;
  private readonly fy: OneEuroFilter1D;
  private readonly fz: OneEuroFilter1D;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.fx = new OneEuroFilter1D(params);
    this.fy = new OneEuroFilter1D(params);
    this.fz = new OneEuroFilter1D(params);
  }

  public filter(point: HandLandmark3D, timestampMs: number): HandLandmark3D {
    return {
      x: this.fx.filter(point.x, timestampMs),
      y: this.fy.filter(point.y, timestampMs),
      z: this.fz.filter(point.z, timestampMs),
    };
  }

  public reset(): void {
    this.fx.reset();
    this.fy.reset();
    this.fz.reset();
  }
}

/**
 * 21-landmark 3D One-Euro filter for a single tracked hand.
 */
export class HandLandmarkFilter {
  private readonly filters: OneEuroFilter3D[];
  private lastSeenMs = 0;

  constructor(landmarkCount = 21, params: Partial<OneEuroParams> = {}) {
    this.filters = Array.from(
      { length: landmarkCount },
      () => new OneEuroFilter3D(params),
    );
  }

  public filterLandmarks(
    landmarks: readonly HandLandmark3D[],
    timestampMs: number,
  ): HandLandmark3D[] {
    if (this.lastSeenMs > 0 && timestampMs - this.lastSeenMs > 300) {
      this.reset();
    }
    this.lastSeenMs = timestampMs;

    const count = Math.min(landmarks.length, this.filters.length);
    const out: HandLandmark3D[] = new Array(count);
    for (let i = 0; i < count; i++) {
      out[i] = this.filters[i].filter(landmarks[i], timestampMs);
    }
    return out;
  }

  public getLastSeenMs(): number {
    return this.lastSeenMs;
  }

  public reset(): void {
    for (let i = 0; i < this.filters.length; i++) {
      this.filters[i].reset();
    }
    this.lastSeenMs = 0;
  }
}

/**
 * Manages independent 21x3D landmark filters for Left and Right hands
 * (both normalized image landmarks and optional world landmarks).
 */
export class MultiHandFilter {
  private readonly imageFilters: Record<'Left' | 'Right', HandLandmarkFilter>;
  private readonly worldFilters: Record<'Left' | 'Right', HandLandmarkFilter>;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.imageFilters = {
      Left: new HandLandmarkFilter(21, params),
      Right: new HandLandmarkFilter(21, params),
    };
    this.worldFilters = {
      Left: new HandLandmarkFilter(21, params),
      Right: new HandLandmarkFilter(21, params),
    };
  }

  public filterImageLandmarks(
    handedness: 'Left' | 'Right',
    landmarks: readonly HandLandmark3D[],
    timestampMs: number,
  ): HandLandmark3D[] {
    return this.imageFilters[handedness].filterLandmarks(landmarks, timestampMs);
  }

  public filterWorldLandmarks(
    handedness: 'Left' | 'Right',
    landmarks: readonly HandLandmark3D[],
    timestampMs: number,
  ): HandLandmark3D[] {
    return this.worldFilters[handedness].filterLandmarks(landmarks, timestampMs);
  }

  /** Resets filters for any hand that was not observed within staleMs. */
  public pruneStale(timestampMs: number, staleMs = 300): void {
    for (const side of ['Left', 'Right'] as const) {
      const last = this.imageFilters[side].getLastSeenMs();
      if (last > 0 && timestampMs - last > staleMs) {
        this.imageFilters[side].reset();
        this.worldFilters[side].reset();
      }
    }
  }

  public reset(): void {
    this.imageFilters.Left.reset();
    this.imageFilters.Right.reset();
    this.worldFilters.Left.reset();
    this.worldFilters.Right.reset();
  }
}
