import type { GestureType, TrackedHand } from '../types';

export type WebcamStatus =
  | 'idle'
  | 'starting'
  | 'active'
  | 'denied'
  | 'unavailable'
  | 'error';

export interface WebcamOptions {
  width?: number;
  height?: number;
  frameRate?: number;
  facingMode?: 'user' | 'environment';
}

export interface PipDrawOptions {
  /** Draw the mirrored webcam video frame behind the skeleton (default: true). */
  drawVideo?: boolean;
  /** Current active gesture for color-coding skeleton glow. */
  activeGesture?: GestureType;
  /** Optional charge progress [0, 1] rendered as a subtle bottom bar on PIP. */
  chargeProgress?: number;
  /** Whether hand landmarks passed in are already mirrored horizontally (default: true). */
  landmarksAlreadyMirrored?: boolean;
}

/** Standard MediaPipe 21-landmark hand bone topology. */
export const HAND_BONE_CONNECTIONS: ReadonlyArray<readonly [number, number]> = [
  // Thumb
  [0, 1], [1, 2], [2, 3], [3, 4],
  // Index
  [0, 5], [5, 6], [6, 7], [7, 8],
  // Middle
  [0, 9], [9, 10], [10, 11], [11, 12],
  // Ring
  [0, 13], [13, 14], [14, 15], [15, 16],
  // Pinky
  [0, 17], [17, 18], [18, 19], [19, 20],
  // Palm arch
  [5, 9], [9, 13], [13, 17],
];

const GESTURE_SKELETON_COLORS: Record<GestureType, { bone: string; joint: string }> = {
  NONE: { bone: '#5ce6ff', joint: '#e6fbff' },
  INFINITY: { bone: '#7ef6ff', joint: '#ffffff' },
  BLUE: { bone: '#1e90ff', joint: '#80d8ff' },
  RED: { bone: '#ff2e55', joint: '#ff9eb5' },
  PURPLE_CHARGE: { bone: '#c060ff', joint: '#f4d6ff' },
  PURPLE_FIRE: { bone: '#d966ff', joint: '#ffffff' },
  UNLIMITED_VOID: { bone: '#ffffff', joint: '#b388ff' },
  DASH_LEFT: { bone: '#38f2ff', joint: '#ffffff' },
  DASH_RIGHT: { bone: '#38f2ff', joint: '#ffffff' },
};

/**
 * Manages webcam capture (640x480 @ 30fps), graceful permission/device fallback,
 * mirrored video playback, and PIP hand-skeleton rendering.
 */
export class WebcamManager {
  private readonly options: Required<WebcamOptions>;
  private stream: MediaStream | null = null;
  private video: HTMLVideoElement | null = null;
  private status: WebcamStatus = 'idle';
  private lastError: string | null = null;

  constructor(options: WebcamOptions = {}) {
    this.options = {
      width: options.width ?? 640,
      height: options.height ?? 480,
      frameRate: options.frameRate ?? 30,
      facingMode: options.facingMode ?? 'user',
    };
  }

  /**
   * Requests camera access and starts streaming into an internal mirrored video element.
   * Never throws on denied/missing cameras; returns false so the app falls back to keyboard mode.
   */
  public async start(): Promise<boolean> {
    if (this.status === 'active' && this.video && this.stream) {
      return true;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.status = 'unavailable';
      this.lastError = '当前浏览器不支持摄像头访问，已切换键盘模式。';
      return false;
    }

    this.status = 'starting';
    this.lastError = null;

    try {
      const constraints: MediaStreamConstraints = {
        video: {
          width: { ideal: this.options.width },
          height: { ideal: this.options.height },
          frameRate: { ideal: this.options.frameRate, max: 60 },
          facingMode: this.options.facingMode,
        },
        audio: false,
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      this.stream = stream;

      const video = this.ensureVideoElement();
      video.srcObject = stream;

      await new Promise<void>((resolve, reject) => {
        const onLoaded = (): void => {
          cleanup();
          resolve();
        };
        const onError = (): void => {
          cleanup();
          reject(new Error('Video metadata failed to load'));
        };
        const cleanup = (): void => {
          video.removeEventListener('loadedmetadata', onLoaded);
          video.removeEventListener('error', onError);
        };

        if (video.readyState >= 1) {
          resolve();
          return;
        }
        video.addEventListener('loadedmetadata', onLoaded);
        video.addEventListener('error', onError);
      });

      await video.play();
      this.status = 'active';
      return true;
    } catch (err: unknown) {
      this.stopStreamOnly();
      const errorName =
        err instanceof DOMException
          ? err.name
          : err instanceof Error
            ? err.name
            : '';

      if (errorName === 'NotAllowedError' || errorName === 'PermissionDeniedError') {
        this.status = 'denied';
        this.lastError = '摄像头权限被拒绝，已自动切换至键盘保底操作。';
      } else if (
        errorName === 'NotFoundError' ||
        errorName === 'DevicesNotFoundError' ||
        errorName === 'OverconstrainedError'
      ) {
        this.status = 'unavailable';
        this.lastError = '未检测到可用摄像头，已自动切换至键盘保底操作。';
      } else {
        this.status = 'error';
        this.lastError =
          err instanceof Error
            ? `摄像头启动失败：${err.message}`
            : '摄像头启动失败，已切换至键盘模式。';
      }
      return false;
    }
  }

  public stop(): void {
    this.stopStreamOnly();
    if (this.video) {
      this.video.srcObject = null;
    }
    this.status = 'idle';
  }

  public dispose(): void {
    this.stop();
    if (this.video && this.video.parentElement) {
      this.video.parentElement.removeChild(this.video);
    }
    this.video = null;
  }

  public isActive(): boolean {
    return (
      this.status === 'active' &&
      this.video !== null &&
      this.video.readyState >= 2 &&
      this.video.videoWidth > 0
    );
  }

  public getStatus(): WebcamStatus {
    return this.status;
  }

  public getLastError(): string | null {
    return this.lastError;
  }

  public getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  public getStream(): MediaStream | null {
    return this.stream;
  }

  /**
   * Renders the mirrored webcam feed (optional) and glowing Six-Eyes hand landmark skeleton
   * onto a PIP canvas element (e.g. from SixEyesHUD.getPipCanvas()).
   */
  public drawPipOverlay(
    canvas: HTMLCanvasElement,
    hands: readonly TrackedHand[],
    options: PipDrawOptions = {},
  ): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const targetW = canvas.clientWidth > 0 ? canvas.clientWidth : canvas.width || 224;
    const targetH = canvas.clientHeight > 0 ? canvas.clientHeight : canvas.height || 150;
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const w = canvas.width;
    const h = canvas.height;
    const drawVideo = options.drawVideo ?? true;
    const landmarksMirrored = options.landmarksAlreadyMirrored ?? true;
    const activeGesture = options.activeGesture ?? 'NONE';
    const chargeProgress = options.chargeProgress ?? 0;

    // Detect if CSS already applies scaleX(-1) (e.g. .webcam-pip-overlay in style.css)
    const cssMirrored = this.isCanvasCssMirrored(canvas);

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // If CSS mirrors the canvas horizontally, undo it in canvas space so video, skeleton,
    // and any overlaid indicators all render in consistent screen-mirrored orientation.
    if (cssMirrored) {
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
    }

    // 1. Background / Mirrored Video Frame
    if (drawVideo && this.isActive() && this.video) {
      ctx.save();
      ctx.translate(w, 0);
      ctx.scale(-1, 1);
      ctx.drawImage(this.video, 0, 0, w, h);
      ctx.restore();

      // Subtle Six-Eyes dark cyan tint so glowing skeleton pops clearly
      ctx.fillStyle = 'rgba(4, 12, 24, 0.28)';
      ctx.fillRect(0, 0, w, h);
    } else if (drawVideo) {
      this.drawStandbyGrid(ctx, w, h);
    }

    // 2. Hand Skeletons
    const palette = GESTURE_SKELETON_COLORS[activeGesture];
    for (const hand of hands) {
      const lms = hand.landmarks;
      if (lms.length < 21) continue;

      const mapX = (nx: number): number => (landmarksMirrored ? nx : 1 - nx) * w;
      const mapY = (ny: number): number => ny * h;

      // Glowing bones
      ctx.save();
      ctx.strokeStyle = palette.bone;
      ctx.lineWidth = 2.2;
      ctx.lineCap = 'round';
      ctx.shadowColor = palette.bone;
      ctx.shadowBlur = 8;

      ctx.beginPath();
      for (const [startIdx, endIdx] of HAND_BONE_CONNECTIONS) {
        const a = lms[startIdx];
        const b = lms[endIdx];
        ctx.moveTo(mapX(a.x), mapY(a.y));
        ctx.lineTo(mapX(b.x), mapY(b.y));
      }
      ctx.stroke();

      // Joint dots (highlight fingertips slightly brighter)
      ctx.shadowBlur = 6;
      for (let i = 0; i < lms.length; i++) {
        const p = lms[i];
        const isTip = i === 4 || i === 8 || i === 12 || i === 16 || i === 20;
        ctx.fillStyle = isTip ? '#ffffff' : palette.joint;
        ctx.beginPath();
        ctx.arc(mapX(p.x), mapY(p.y), isTip ? 3.2 : 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Palm center reticle marker
      if (hand.palmCenter) {
        const px = mapX(hand.palmCenter.x);
        const py = mapY(hand.palmCenter.y);
        ctx.strokeStyle = palette.bone;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Subtle charge progress bar at bottom edge of PIP
    if (chargeProgress > 0.01) {
      const clamped = Math.min(1, Math.max(0, chargeProgress));
      ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
      ctx.fillRect(0, h - 4, w, 4);
      ctx.fillStyle = palette.bone;
      ctx.fillRect(0, h - 4, w * clamped, 4);
    }

    ctx.restore();
  }

  private ensureVideoElement(): HTMLVideoElement {
    if (!this.video) {
      const video = document.createElement('video');
      video.playsInline = true;
      video.muted = true;
      video.autoplay = true;
      video.width = this.options.width;
      video.height = this.options.height;
      video.style.transform = 'scaleX(-1)';
      this.video = video;
    }
    return this.video;
  }

  private stopStreamOnly(): void {
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
  }

  private isCanvasCssMirrored(canvas: HTMLCanvasElement): boolean {
    if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
      return false;
    }
    const transform = window.getComputedStyle(canvas).transform;
    if (!transform || transform === 'none') return false;
    // matrix(a, b, c, d, tx, ty) -> negative `a` indicates horizontal flip
    const match = transform.match(/^matrix\(([^,]+),/);
    if (!match) return false;
    const scaleX = parseFloat(match[1]);
    return Number.isFinite(scaleX) && scaleX < 0;
  }

  private drawStandbyGrid(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    ctx.fillStyle = '#050914';
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(92, 230, 255, 0.12)';
    ctx.lineWidth = 1;
    const step = 24;
    ctx.beginPath();
    for (let x = step; x < w; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
    }
    for (let y = step; y < h; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();

    ctx.fillStyle = 'rgba(92, 230, 255, 0.72)';
    ctx.font = '11px "Noto Sans SC", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label =
      this.status === 'starting'
        ? '摄像头启动中...'
        : this.status === 'denied'
          ? '摄像头未授权 · 键盘模式'
          : '键盘保底模式 (Q/E/R/F/Space)';
    ctx.fillText(label, w * 0.5, h * 0.5);
  }
}
