import { BATTLE_BALANCE } from '../config/battleBalance';
import type { ImpactBannerRequest } from '../types';

export type ImpactVisualMode = 'NONE' | 'BW' | 'INVERT';

export interface ImpactFramesOptions {
  /** DOM root element; defaults to `#impact-root`. */
  root?: HTMLElement | null;
  /** Optional hook to sync WebGL PostProcessing monochrome/invert pass. */
  onImpactModeChange?: (mode: ImpactVisualMode) => void;
  /** Optional hook to forward requested camera shake intensity to LockOnCamera. */
  onCameraShake?: (intensity: number) => void;
}

/**
 * Iconic Jujutsu Kaisen Shinjuku calligraphy banner presets.
 */
export const IMPACT_BANNER_PRESETS = {
  BLUE: {
    titleJp: '術式順転「蒼」',
    titleZh: '术式顺转 · 苍',
    color: '#1e90ff',
    durationMs: 1100,
    impactFrames: 0,
    hitStopMs: 0,
    shakeIntensity: 0.25,
  },
  RED: {
    titleJp: '術式反転「赫」',
    titleZh: '术式反转 · 赫',
    color: '#ff2e55',
    durationMs: 1200,
    impactFrames: 2,
    hitStopMs: 55,
    shakeIntensity: 0.55,
  },
  PURPLE: {
    titleJp: '虚式「茈」',
    titleZh: '虚式 · 茈',
    color: '#b84dff',
    durationMs: 1800,
    impactFrames: BATTLE_BALANCE.vfx.purpleImpactFrames,
    hitStopMs: BATTLE_BALANCE.vfx.purpleHitStopMs,
    shakeIntensity: 1.0,
  },
  PURPLE_200: {
    titleJp: '二〇〇％ 虚式「茈」',
    titleZh: '200% 虚式 · 茈',
    color: '#c76bff',
    durationMs: 2100,
    impactFrames: 4,
    hitStopMs: 120,
    shakeIntensity: 1.2,
  },
  UNLIMITED_VOID: {
    titleJp: '領域展開「無量空処」',
    titleZh: '领域展开 · 无量空处',
    color: '#5ce6ff',
    durationMs: 2200,
    impactFrames: BATTLE_BALANCE.vfx.domainClashImpactFrames,
    hitStopMs: 95,
    shakeIntensity: 0.85,
  },
  MALEVOLENT_SHRINE: {
    titleJp: '領域展開「伏魔御廚子」',
    titleZh: '领域展开 · 伏魔御厨子',
    color: '#d91438',
    durationMs: 2000,
    impactFrames: 3,
    hitStopMs: 85,
    shakeIntensity: 0.85,
  },
  WORLD_SLASH_CHANT: {
    titleJp: '龍鱗・反発・番の流星',
    titleZh: '龙鳞 · 反发 · 成双之流星',
    color: '#ff2e55',
    durationMs: 1600,
    impactFrames: 2,
    hitStopMs: 45,
    shakeIntensity: 0.5,
  },
  WORLD_SLASH_DODGE: {
    titleJp: '空間切断 回避',
    titleZh: '擦肩瞬移 · 反杀时刻',
    color: '#5ce6ff',
    durationMs: 1500,
    impactFrames: BATTLE_BALANCE.vfx.worldSlashImpactFrames,
    hitStopMs: 100,
    shakeIntensity: 0.9,
  },
  VICTORY: {
    titleJp: '勝つさ',
    titleZh: '会赢的',
    color: '#5ce6ff',
    durationMs: 2600,
    impactFrames: 4,
    hitStopMs: 130,
    shakeIntensity: 0.95,
  },
} as const satisfies Record<string, ImpactBannerRequest>;

/**
 * Manages comic-book monochrome Impact Frames (2-4 frames high-contrast flash),
 * Hit-Stop freeze timer (`update(rawDt)` -> effective `simDt`), manga speedlines,
 * and dramatic vertical Japanese/Chinese brush calligraphy overlays on `#impact-root`.
 */
export class ImpactFrames {
  private readonly root: HTMLElement;
  private readonly overlayEl: HTMLDivElement;
  private readonly speedlinesEl: HTMLDivElement;
  private readonly inkFrameEl: HTMLDivElement;

  private readonly onImpactModeChange?: (mode: ImpactVisualMode) => void;
  private readonly onCameraShake?: (intensity: number) => void;

  private activeBannerEl: HTMLDivElement | null = null;
  private bannerRemainingMs = 0;
  private bannerClosing = false;

  private impactFramesLeft = 0;
  private impactFrameTotal = 0;
  private currentMode: ImpactVisualMode = 'NONE';

  private hitStopRemainingSec = 0;
  private speedlineRemainingSec = 0;

  constructor(options: ImpactFramesOptions = {}) {
    const resolvedRoot = options.root ?? document.getElementById('impact-root');
    if (!resolvedRoot) {
      throw new Error('ImpactFrames requires #impact-root element in the DOM.');
    }
    this.root = resolvedRoot;
    this.onImpactModeChange = options.onImpactModeChange;
    this.onCameraShake = options.onCameraShake;

    this.injectScopedStyles();

    this.speedlinesEl = document.createElement('div');
    this.speedlinesEl.className = 'impact-speedlines';

    this.overlayEl = document.createElement('div');
    this.overlayEl.className = 'impact-frame-overlay';

    this.inkFrameEl = document.createElement('div');
    this.inkFrameEl.className = 'impact-ink-border';

    this.root.appendChild(this.speedlinesEl);
    this.root.appendChild(this.overlayEl);
    this.root.appendChild(this.inkFrameEl);
  }

  /**
   * Triggers a full comic calligraphy banner + optional B&W impact frames,
   * hit-stop freeze, and camera shake.
   */
  public triggerBanner(request: ImpactBannerRequest): void {
    this.showCalligraphy(request.titleJp, request.titleZh, request.color, request.durationMs);

    const frames = request.impactFrames ?? 0;
    const hitStopMs = request.hitStopMs ?? 0;
    const shake = request.shakeIntensity ?? 0;

    if (frames > 0 || hitStopMs > 0 || shake > 0) {
      this.triggerImpactFlash(frames, hitStopMs, shake);
    }
  }

  /**
   * Triggers a standalone comic-book impact flash (2-4 frames), hit-stop, and shake.
   */
  public triggerImpactFlash(
    frames: number = BATTLE_BALANCE.vfx.defaultImpactFrames,
    hitStopMs: number = BATTLE_BALANCE.vfx.defaultHitStopMs,
    shakeIntensity = 0.65,
  ): void {
    if (frames > 0) {
      this.impactFramesLeft = Math.max(this.impactFramesLeft, Math.round(frames));
      this.impactFrameTotal = Math.max(this.impactFrameTotal, this.impactFramesLeft);
      this.speedlineRemainingSec = Math.max(this.speedlineRemainingSec, 0.24);
      this.speedlinesEl.classList.add('active');
      this.inkFrameEl.classList.add('active');
      this.applyVisualMode('INVERT');
    }

    if (hitStopMs > 0) {
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, hitStopMs / 1000);
    }

    if (shakeIntensity > 0 && this.onCameraShake) {
      this.onCameraShake(shakeIntensity);
    }
  }

  /**
   * Manually triggers only a hit-stop freeze in milliseconds.
   */
  public triggerHitStop(durationMs: number): void {
    if (durationMs > 0) {
      this.hitStopRemainingSec = Math.max(this.hitStopRemainingSec, durationMs / 1000);
    }
  }

  public isHitStopped(): boolean {
    return this.hitStopRemainingSec > 0;
  }

  public getImpactMode(): ImpactVisualMode {
    return this.currentMode;
  }

  /**
   * Advances impact frame counters, calligraphy timers, and hit-stop timer.
   * Returns effective `simDt` (0 during hit-stop, otherwise `rawDt`).
   */
  public update(rawDt: number): number {
    const dt = Math.max(0, Math.min(rawDt, 0.1));

    // Step monochrome / inverted comic impact frames (frame-accurate)
    if (this.impactFramesLeft > 0) {
      const elapsedIdx = this.impactFrameTotal - this.impactFramesLeft;
      const mode: ImpactVisualMode = elapsedIdx % 2 === 0 ? 'INVERT' : 'BW';
      this.applyVisualMode(mode);
      this.impactFramesLeft -= 1;

      if (this.impactFramesLeft === 0) {
        this.impactFrameTotal = 0;
      }
    } else if (this.currentMode !== 'NONE') {
      this.applyVisualMode('NONE');
      this.inkFrameEl.classList.remove('active');
    }

    // Update radial speedlines
    if (this.speedlineRemainingSec > 0) {
      this.speedlineRemainingSec = Math.max(0, this.speedlineRemainingSec - dt);
      if (this.speedlineRemainingSec === 0) {
        this.speedlinesEl.classList.remove('active');
      }
    }

    // Update calligraphy overlay lifetime
    if (this.activeBannerEl) {
      this.bannerRemainingMs -= dt * 1000;
      if (this.bannerRemainingMs <= 300 && !this.bannerClosing) {
        this.bannerClosing = true;
        this.activeBannerEl.classList.add('closing');
      }
      if (this.bannerRemainingMs <= 0) {
        this.clearBanner();
      }
    }

    // Hit-stop freeze arbitration
    if (this.hitStopRemainingSec > 0) {
      this.hitStopRemainingSec = Math.max(0, this.hitStopRemainingSec - dt);
      return 0;
    }

    return rawDt;
  }

  /**
   * Immediately clears all active banners, flashes, and hit-stop timers.
   */
  public reset(): void {
    this.impactFramesLeft = 0;
    this.impactFrameTotal = 0;
    this.hitStopRemainingSec = 0;
    this.speedlineRemainingSec = 0;
    this.speedlinesEl.classList.remove('active');
    this.inkFrameEl.classList.remove('active');
    this.applyVisualMode('NONE');
    this.clearBanner();
  }

  public dispose(): void {
    this.reset();
    this.speedlinesEl.remove();
    this.overlayEl.remove();
    this.inkFrameEl.remove();
  }

  // ---------------------------------------------------------------------------
  // Internal Rendering Helpers
  // ---------------------------------------------------------------------------

  private showCalligraphy(titleJp: string, titleZh: string, color: string, durationMs: number): void {
    this.clearBanner();

    const banner = document.createElement('div');
    banner.className = 'calligraphy-banner';
    banner.style.setProperty('--banner-accent', color);

    const jpEl = document.createElement('div');
    jpEl.className = 'calligraphy-jp';
    jpEl.textContent = titleJp;

    const zhEl = document.createElement('div');
    zhEl.className = 'calligraphy-zh';
    zhEl.textContent = titleZh;

    banner.appendChild(jpEl);
    if (titleZh.trim().length > 0) {
      banner.appendChild(zhEl);
    }

    this.root.appendChild(banner);
    this.activeBannerEl = banner;
    this.bannerRemainingMs = Math.max(600, durationMs);
    this.bannerClosing = false;
  }

  private clearBanner(): void {
    if (this.activeBannerEl) {
      this.activeBannerEl.remove();
      this.activeBannerEl = null;
    }
    this.bannerRemainingMs = 0;
    this.bannerClosing = false;
  }

  private applyVisualMode(mode: ImpactVisualMode): void {
    if (this.currentMode === mode) return;
    this.currentMode = mode;

    this.overlayEl.classList.remove('active-bw', 'active-invert');
    if (mode === 'BW') {
      this.overlayEl.classList.add('active-bw');
    } else if (mode === 'INVERT') {
      this.overlayEl.classList.add('active-invert');
    }

    if (this.onImpactModeChange) {
      this.onImpactModeChange(mode);
    }
  }

  private injectScopedStyles(): void {
    if (document.getElementById('impact-frames-extra-styles')) return;
    const style = document.createElement('style');
    style.id = 'impact-frames-extra-styles';
    style.textContent = `
      .impact-ink-border {
        position: fixed;
        inset: 0;
        pointer-events: none;
        z-index: 33;
        opacity: 0;
        border: 14px solid #000000;
        box-shadow: inset 0 0 0 4px #ffffff, inset 0 0 46px rgba(0, 0, 0, 0.92);
        transition: opacity 40ms linear;
      }
      .impact-ink-border.active {
        opacity: 1;
      }
    `;
    document.head.appendChild(style);
  }
}
