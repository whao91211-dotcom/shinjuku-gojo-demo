import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { HandLandmarkerResult } from '@mediapipe/tasks-vision';
import type { HandLandmark3D, TrackedHand } from '../types';
import { MultiHandFilter } from './OneEuroFilter';
import type { OneEuroParams } from './OneEuroFilter';

const LOCAL_WASM_PATH = './models/wasm';
const CDN_WASM_PATHS = [
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm',
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm',
] as const;

const LOCAL_MODEL_PATH = './models/hand_landmarker.task';
const CDN_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export interface HandTrackerOptions {
  numHands?: number;
  minHandDetectionConfidence?: number;
  minHandPresenceConfidence?: number;
  minTrackingConfidence?: number;
  /** Mirror X coordinates to match selfie-view first-person controls (default: true). */
  mirrorX?: boolean;
  /** Optional custom One-Euro Filter parameters. */
  filterParams?: Partial<OneEuroParams>;
  /** Override local WASM directory path. */
  localWasmPath?: string;
  /** Override local model asset path. */
  localModelPath?: string;
}

export type AssetSource = 'local' | 'cdn' | 'none';

/**
 * Wraps MediaPipe HandLandmarker (2 hands) with local-first WASM/model loading,
 * clean CDN fallback, GPU->CPU delegate fallback, and 21x3D One-Euro smoothing.
 */
export class HandTracker {
  private readonly options: {
    numHands: number;
    minHandDetectionConfidence: number;
    minHandPresenceConfidence: number;
    minTrackingConfidence: number;
    mirrorX: boolean;
    localWasmPath: string;
    localModelPath: string;
  };

  private landmarker: HandLandmarker | null = null;
  private readonly filter: MultiHandFilter;
  private ready = false;
  private initializing: Promise<boolean> | null = null;
  private wasmSource: AssetSource = 'none';
  private modelSource: AssetSource = 'none';
  private delegateUsed: 'GPU' | 'CPU' | 'none' = 'none';
  private lastError: string | null = null;

  private lastVideoTime = -1;
  private lastTimestampMs = -1;
  private cachedHands: TrackedHand[] = [];

  constructor(options: HandTrackerOptions = {}) {
    this.options = {
      numHands: options.numHands ?? 2,
      minHandDetectionConfidence: options.minHandDetectionConfidence ?? 0.55,
      minHandPresenceConfidence: options.minHandPresenceConfidence ?? 0.55,
      minTrackingConfidence: options.minTrackingConfidence ?? 0.5,
      mirrorX: options.mirrorX ?? true,
      localWasmPath: options.localWasmPath ?? LOCAL_WASM_PATH,
      localModelPath: options.localModelPath ?? LOCAL_MODEL_PATH,
    };
    this.filter = new MultiHandFilter(options.filterParams);
  }

  /**
   * Initializes MediaPipe HandLandmarker. Safe to call multiple times; concurrent calls share the promise.
   * Returns true if ready, false if both local and CDN initialization failed.
   */
  public async init(): Promise<boolean> {
    if (this.ready && this.landmarker) return true;
    if (this.initializing) return this.initializing;

    this.initializing = this.doInit();
    try {
      return await this.initializing;
    } finally {
      this.initializing = null;
    }
  }

  public isReady(): boolean {
    return this.ready && this.landmarker !== null;
  }

  public getWasmSource(): AssetSource {
    return this.wasmSource;
  }

  public getModelSource(): AssetSource {
    return this.modelSource;
  }

  public getDelegate(): 'GPU' | 'CPU' | 'none' {
    return this.delegateUsed;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  /**
   * Runs hand tracking on the current video frame and returns One-Euro smoothed TrackedHand[].
   * Skips redundant inference when video.currentTime has not advanced since the previous frame.
   */
  public detect(
    video: HTMLVideoElement,
    timestampMs: number = performance.now(),
  ): TrackedHand[] {
    if (!this.ready || !this.landmarker) {
      return [];
    }
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return [];
    }

    // Avoid re-running MediaPipe on identical 30fps video frames during a 60fps render loop.
    if (video.currentTime === this.lastVideoTime && this.lastTimestampMs >= 0) {
      return this.cachedHands;
    }
    this.lastVideoTime = video.currentTime;

    // MediaPipe strictly requires monotonically increasing timestamps.
    const safeTimestamp =
      timestampMs > this.lastTimestampMs ? timestampMs : this.lastTimestampMs + 1;
    this.lastTimestampMs = safeTimestamp;

    let result: HandLandmarkerResult;
    try {
      result = this.landmarker.detectForVideo(video, safeTimestamp);
    } catch (err: unknown) {
      this.lastError =
        err instanceof Error ? err.message : 'HandLandmarker inference error';
      return this.cachedHands;
    }

    const tracked = this.processResult(result, safeTimestamp);
    this.filter.pruneStale(safeTimestamp, 320);
    this.cachedHands = tracked;
    return tracked;
  }

  public resetFilters(): void {
    this.filter.reset();
    this.cachedHands = [];
    this.lastVideoTime = -1;
  }

  public dispose(): void {
    if (this.landmarker) {
      try {
        this.landmarker.close();
      } catch {
        // Ignore teardown errors
      }
      this.landmarker = null;
    }
    this.ready = false;
    this.cachedHands = [];
    this.filter.reset();
  }

  private async doInit(): Promise<boolean> {
    this.lastError = null;

    // 1. Load WASM runtime (local first -> CDN fallback)
    const wasmResult = await this.loadWasmFileset();
    if (!wasmResult) {
      this.lastError = '无法加载 MediaPipe WASM 运行时（本地与 CDN 均失败）。';
      return false;
    }
    this.wasmSource = wasmResult.source;

    // 2. Determine ordered list of model candidates (local first if actually present, then CDN)
    const modelCandidates: Array<{ url: string; source: AssetSource }> = [];
    const hasLocalModel = await this.checkLocalModelAvailable(
      this.options.localModelPath,
    );
    if (hasLocalModel) {
      modelCandidates.push({ url: this.options.localModelPath, source: 'local' });
    }
    modelCandidates.push({ url: CDN_MODEL_URL, source: 'cdn' });

    // 3. Create HandLandmarker trying GPU delegate first, then CPU fallback per candidate
    for (const candidate of modelCandidates) {
      for (const delegate of ['GPU', 'CPU'] as const) {
        try {
          const landmarker = await HandLandmarker.createFromOptions(
            wasmResult.fileset,
            {
              baseOptions: {
                modelAssetPath: candidate.url,
                delegate,
              },
              runningMode: 'VIDEO',
              numHands: this.options.numHands,
              minHandDetectionConfidence: this.options.minHandDetectionConfidence,
              minHandPresenceConfidence: this.options.minHandPresenceConfidence,
              minTrackingConfidence: this.options.minTrackingConfidence,
            },
          );
          this.landmarker = landmarker;
          this.modelSource = candidate.source;
          this.delegateUsed = delegate;
          this.ready = true;
          return true;
        } catch (err: unknown) {
          this.lastError =
            err instanceof Error
              ? err.message
              : `HandLandmarker init failed (${candidate.source}/${delegate})`;
        }
      }
    }

    this.ready = false;
    return false;
  }

  private async loadWasmFileset(): Promise<{
    fileset: Awaited<ReturnType<typeof FilesetResolver.forVisionTasks>>;
    source: AssetSource;
  } | null> {
    // Try local staged WASM first
    try {
      const fileset = await FilesetResolver.forVisionTasks(
        this.options.localWasmPath,
      );
      return { fileset, source: 'local' };
    } catch {
      // Fall through to CDN
    }

    for (const cdnUrl of CDN_WASM_PATHS) {
      try {
        const fileset = await FilesetResolver.forVisionTasks(cdnUrl);
        return { fileset, source: 'cdn' };
      } catch {
        // Try next CDN URL
      }
    }

    return null;
  }

  /**
   * Probes whether the local .task model file actually exists (avoiding Vite SPA HTML fallbacks).
   */
  private async checkLocalModelAvailable(path: string): Promise<boolean> {
    try {
      const res = await fetch(path, { method: 'HEAD' });
      if (!res.ok) return false;
      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.includes('text/html')) return false;
      const lengthHeader = res.headers.get('content-length');
      if (lengthHeader !== null) {
        const bytes = parseInt(lengthHeader, 10);
        if (Number.isFinite(bytes) && bytes < 100_000) return false;
      }
      return true;
    } catch {
      return false;
    }
  }

  private processResult(
    result: HandLandmarkerResult,
    timestampMs: number,
  ): TrackedHand[] {
    const rawLandmarksList = result.landmarks;
    if (!rawLandmarksList || rawLandmarksList.length === 0) {
      return [];
    }

    const rawWorldList = result.worldLandmarks ?? [];
    const rawHandednessList = result.handedness ?? result.handednesses ?? [];

    interface IntermediateHand {
      handedness: 'Left' | 'Right';
      score: number;
      landmarks: HandLandmark3D[];
      worldLandmarks?: HandLandmark3D[];
      wristX: number;
    }

    const items: IntermediateHand[] = [];
    for (let i = 0; i < rawLandmarksList.length; i++) {
      const rawLms = rawLandmarksList[i];
      if (!rawLms || rawLms.length < 21) continue;

      const cat = rawHandednessList[i]?.[0];
      const rawLabel = cat?.categoryName === 'Left' ? 'Left' : 'Right';
      const score = cat?.score ?? 0.8;

      // In an unmirrored selfie webcam image, MediaPipe labels the player's physical
      // Right hand as 'Left'. When mirrored to first-person coordinates, flip the label
      // so 'Right' corresponds to the player's anatomical right hand on screen-right.
      const handedness: 'Left' | 'Right' = this.options.mirrorX
        ? rawLabel === 'Left'
          ? 'Right'
          : 'Left'
        : rawLabel;

      const landmarks: HandLandmark3D[] = rawLms.map((lm) => ({
        x: this.options.mirrorX ? 1 - lm.x : lm.x,
        y: lm.y,
        z: lm.z,
      }));

      const rawWorld = rawWorldList[i];
      const worldLandmarks: HandLandmark3D[] | undefined =
        rawWorld && rawWorld.length >= 21
          ? rawWorld.map((wl) => ({
              x: this.options.mirrorX ? -wl.x : wl.x,
              y: wl.y,
              z: wl.z,
            }))
          : undefined;

      items.push({
        handedness,
        score,
        landmarks,
        worldLandmarks,
        wristX: landmarks[0].x,
      });
    }

    // Disambiguate duplicate handedness when 2 hands are detected so Left/Right filters never collide.
    if (items.length === 2 && items[0].handedness === items[1].handedness) {
      if (items[0].wristX <= items[1].wristX) {
        items[0].handedness = 'Left';
        items[1].handedness = 'Right';
      } else {
        items[0].handedness = 'Right';
        items[1].handedness = 'Left';
      }
    }

    const trackedHands: TrackedHand[] = [];
    for (const item of items) {
      const smoothedLandmarks = this.filter.filterImageLandmarks(
        item.handedness,
        item.landmarks,
        timestampMs,
      );
      const smoothedWorld = item.worldLandmarks
        ? this.filter.filterWorldLandmarks(
            item.handedness,
            item.worldLandmarks,
            timestampMs,
          )
        : undefined;

      const palmCenter = computePalmCenter(smoothedLandmarks);
      const palmScale = computePalmScale(smoothedLandmarks);

      trackedHands.push({
        handedness: item.handedness,
        landmarks: smoothedLandmarks,
        worldLandmarks: smoothedWorld,
        score: item.score,
        palmCenter,
        palmScale,
      });
    }

    return trackedHands;
  }
}

function computePalmCenter(landmarks: readonly HandLandmark3D[]): HandLandmark3D {
  const indices = [0, 5, 9, 13, 17] as const;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const idx of indices) {
    x += landmarks[idx].x;
    y += landmarks[idx].y;
    z += landmarks[idx].z;
  }
  const inv = 1 / indices.length;
  return { x: x * inv, y: y * inv, z: z * inv };
}

function computePalmScale(landmarks: readonly HandLandmark3D[]): number {
  const p0 = landmarks[0];
  const p9 = landmarks[9];
  const dx = p9.x - p0.x;
  const dy = p9.y - p0.y;
  const dz = p9.z - p0.z;
  return Math.max(0.025, Math.hypot(dx, dy, dz));
}
