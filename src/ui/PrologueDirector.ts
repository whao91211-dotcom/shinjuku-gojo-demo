import type {
  AudioCueType,
  GestureSnapshot,
  ImpactBannerRequest,
  SpellType,
} from '../types';
import { IMPACT_BANNER_PRESETS } from '../vfx/ImpactFrames';

export type PrologueStepId =
  | 'INACTIVE'
  | 'STEP_1_BLUE'
  | 'STEP_2_RED'
  | 'STEP_3_PURPLE_200'
  | 'FINALE_IMPACT'
  | 'COMPLETED';

export type PrologueCameraCue = 'ROOFTOP' | 'PURPLE_CHARGE' | 'TOWER_IMPACT' | 'COMBAT_DROP';

export interface PrologueCallbacks {
  onAudioCue?: (cue: AudioCueType) => void;
  onImpactBanner?: (req: ImpactBannerRequest) => void;
  /** Fired when the player completes a calibration step so main.ts spawns the visual spell. */
  onCastDemoSpell?: (spell: 'BLUE' | 'RED' | 'PURPLE_200') => void;
  /** Fired mid-finale when the 200% Hollow Purple hits Sukuna's distant perch tower. */
  onDemolishTargetTower?: () => void;
  /** Optional camera choreography hint for LockOnCamera. */
  onCameraCue?: (cue: PrologueCameraCue) => void;
  /** Fired when the prologue finishes (or is skipped) to enter PHASE_1. */
  onComplete?: (skipped: boolean) => void;
}

export interface PrologueHudState {
  active: boolean;
  stepId: PrologueStepId;
  prologueStep: number;
  prologuePrompt: string;
  prologueProgress: number;
  statusMessage: string | null;
}

/**
 * Orchestrates the Manga Chapter 223 rooftop warm-up & natural gesture calibration:
 *   Step 1: Calibrate & cast BLUE (苍)
 *   Step 2: Calibrate & cast RED (赫)
 *   Step 3: Converge hands (or press R) to unleash 200% Hollow Purple (虚式·茈),
 *           demolishing Sukuna's distant skyscraper and dropping into PHASE_1!
 *
 * Works seamlessly with both live webcam gestures and keyboard fallback (`Q` / `E` / `R`),
 * and exposes `skip()` to jump straight into combat at any time.
 */
export class PrologueDirector {
  private readonly callbacks: PrologueCallbacks;

  private step: PrologueStepId = 'INACTIVE';
  private stepElapsedSec = 0;
  private holdAccumulatorSec = 0;
  private transitionPauseSec = 0;
  private finaleTimerSec = 0;
  private towerDemolished = false;
  private purpleChargeCueSent = false;
  private statusMessage: string | null = null;

  private static readonly STEP_HOLD_FALLBACK_SEC = 0.28;
  private static readonly STEP_TRANSITION_PAUSE_SEC = 0.25;
  private static readonly FINALE_IMPACT_DELAY_SEC = 1.05;
  private static readonly FINALE_TOTAL_SEC = 2.45;

  constructor(callbacks: PrologueCallbacks = {}) {
    this.callbacks = callbacks;
  }

  /**
   * Starts the Chapter 223 rooftop calibration sequence from Step 1.
   */
  public start(): void {
    this.step = 'STEP_1_BLUE';
    this.stepElapsedSec = 0;
    this.holdAccumulatorSec = 0;
    this.transitionPauseSec = 0;
    this.finaleTimerSec = 0;
    this.towerDemolished = false;
    this.purpleChargeCueSent = false;
    this.statusMessage = '新宿西口高楼天台 · 223 话开局热身';

    this.callbacks.onCameraCue?.('ROOFTOP');
    this.callbacks.onImpactBanner?.({
      titleJp: '第223話・新宿決戦',
      titleZh: '天台热身 · 手势校准',
      color: '#5ce6ff',
      durationMs: 1400,
      impactFrames: 0,
      hitStopMs: 0,
      shakeIntensity: 0,
    });
  }

  /**
   * Immediately skips the prologue and transitions into PHASE_1 combat.
   */
  public skip(): void {
    if (this.step === 'COMPLETED' || this.step === 'INACTIVE') {
      return;
    }
    this.step = 'COMPLETED';
    this.statusMessage = null;
    this.callbacks.onCameraCue?.('COMBAT_DROP');
    this.callbacks.onComplete?.(true);
  }

  /**
   * Resets internal state back to INACTIVE (e.g. returning to Title Screen).
   */
  public reset(): void {
    this.step = 'INACTIVE';
    this.stepElapsedSec = 0;
    this.holdAccumulatorSec = 0;
    this.transitionPauseSec = 0;
    this.finaleTimerSec = 0;
    this.towerDemolished = false;
    this.purpleChargeCueSent = false;
    this.statusMessage = null;
  }

  public isActive(): boolean {
    return (
      this.step === 'STEP_1_BLUE' ||
      this.step === 'STEP_2_RED' ||
      this.step === 'STEP_3_PURPLE_200' ||
      this.step === 'FINALE_IMPACT'
    );
  }

  public getStep(): PrologueStepId {
    return this.step;
  }

  /**
   * Explicit notification hook called by GojoController / main.ts whenever a player
   * casts a spell (via webcam gesture OR keyboard Q / E / R) during PROLOGUE.
   * Always accepts the current step's spell immediately (never dropped by hold pause).
   * Set `alreadySpawned = false` if you want `onCastDemoSpell` to fire for this cast.
   */
  public notifySpellCast(spell: SpellType, alreadySpawned = true): void {
    if (!this.isActive()) return;

    const shouldSpawn = !alreadySpawned;
    if (this.step === 'STEP_1_BLUE' && spell === 'BLUE') {
      this.transitionPauseSec = 0;
      this.completeBlueStep(shouldSpawn);
    } else if (this.step === 'STEP_2_RED' && spell === 'RED') {
      this.transitionPauseSec = 0;
      this.completeRedStep(shouldSpawn);
    } else if (this.step === 'STEP_3_PURPLE_200' && spell === 'PURPLE') {
      this.transitionPauseSec = 0;
      this.triggerPurple200Finale(shouldSpawn);
    }
  }

  public getStepElapsedSec(): number {
    return this.stepElapsedSec;
  }

  /**
   * Per-frame update driven by the latest `GestureSnapshot`.
   * Returns current HUD state fields (`prologueStep`, `prologuePrompt`, `prologueProgress`).
   */
  public update(dt: number, gesture: GestureSnapshot): PrologueHudState {
    if (!this.isActive()) {
      return this.getHudState();
    }

    const safeDt = Math.max(0, Math.min(dt, 0.1));
    this.stepElapsedSec += safeDt;

    // Brief celebratory pause between steps so each cast feels weighty
    if (this.transitionPauseSec > 0) {
      this.transitionPauseSec = Math.max(0, this.transitionPauseSec - safeDt);
      return this.getHudState();
    }

    switch (this.step) {
      case 'STEP_1_BLUE': {
        if (gesture.activeGesture === 'BLUE') {
          this.holdAccumulatorSec += safeDt;
          if (
            gesture.chargeProgress >= 0.92 ||
            this.holdAccumulatorSec >= PrologueDirector.STEP_HOLD_FALLBACK_SEC
          ) {
            this.completeBlueStep(true);
          }
        } else {
          this.holdAccumulatorSec = Math.max(0, this.holdAccumulatorSec - safeDt * 1.5);
        }
        break;
      }

      case 'STEP_2_RED': {
        if (gesture.activeGesture === 'RED') {
          this.holdAccumulatorSec += safeDt;
          if (
            gesture.chargeProgress >= 0.92 ||
            this.holdAccumulatorSec >= PrologueDirector.STEP_HOLD_FALLBACK_SEC
          ) {
            this.completeRedStep(true);
          }
        } else {
          this.holdAccumulatorSec = Math.max(0, this.holdAccumulatorSec - safeDt * 1.5);
        }
        break;
      }

      case 'STEP_3_PURPLE_200': {
        if (gesture.activeGesture === 'PURPLE_CHARGE') {
          if (!this.purpleChargeCueSent) {
            this.purpleChargeCueSent = true;
            this.callbacks.onAudioCue?.('PURPLE_CHARGE');
            this.callbacks.onCameraCue?.('PURPLE_CHARGE');
          }
          this.holdAccumulatorSec = Math.min(
            1,
            Math.max(this.holdAccumulatorSec + safeDt * 0.65, gesture.chargeProgress),
          );
        } else if (gesture.activeGesture === 'PURPLE_FIRE') {
          this.triggerPurple200Finale(true);
        } else {
          this.holdAccumulatorSec = Math.max(0, this.holdAccumulatorSec - safeDt * 0.45);
        }
        break;
      }

      case 'FINALE_IMPACT': {
        this.finaleTimerSec += safeDt;
        if (!this.towerDemolished && this.finaleTimerSec >= PrologueDirector.FINALE_IMPACT_DELAY_SEC) {
          this.towerDemolished = true;
          this.callbacks.onDemolishTargetTower?.();
          this.callbacks.onAudioCue?.('IMPACT');
          this.callbacks.onCameraCue?.('TOWER_IMPACT');
          this.callbacks.onImpactBanner?.({
            titleJp: '新宿決戦 開幕',
            titleZh: '200% 虚式·茈 命中！开战！',
            color: '#b84dff',
            durationMs: 1450,
            impactFrames: 4,
            hitStopMs: 95,
            shakeIntensity: 1.15,
          });
        }
        if (this.finaleTimerSec >= PrologueDirector.FINALE_TOTAL_SEC) {
          this.step = 'COMPLETED';
          this.statusMessage = null;
          this.callbacks.onCameraCue?.('COMBAT_DROP');
          this.callbacks.onComplete?.(false);
        }
        break;
      }
    }

    return this.getHudState();
  }

  /**
   * Returns a read-only HUD view of the prologue state for `SixEyesHUD`.
   */
  public getHudState(): PrologueHudState {
    switch (this.step) {
      case 'STEP_1_BLUE':
        return {
          active: true,
          stepId: this.step,
          prologueStep: 1,
          prologuePrompt: '步骤 1/3：单手五指微曲抓握（或按 Q），校准并释放「术式顺转 · 苍」',
          prologueProgress: Math.min(
            1,
            this.holdAccumulatorSec / PrologueDirector.STEP_HOLD_FALLBACK_SEC,
          ),
          statusMessage: this.statusMessage,
        };

      case 'STEP_2_RED':
        return {
          active: true,
          stepId: this.step,
          prologueStep: 2,
          prologuePrompt: '步骤 2/3：单手食指直指镜头（或按 E），校准并释放「术式反转 · 赫」',
          prologueProgress: Math.min(
            1,
            this.holdAccumulatorSec / PrologueDirector.STEP_HOLD_FALLBACK_SEC,
          ),
          statusMessage: this.statusMessage,
        };

      case 'STEP_3_PURPLE_200':
        return {
          active: true,
          stepId: this.step,
          prologueStep: 3,
          prologuePrompt:
            '步骤 3/3：双手蓝红合拢前推（或按 R），轰出「200% 虚式·茈」摧毁宿傩大楼！',
          prologueProgress: Math.min(1, this.holdAccumulatorSec),
          statusMessage: this.statusMessage,
        };

      case 'FINALE_IMPACT':
        return {
          active: true,
          stepId: this.step,
          prologueStep: 3,
          prologuePrompt: '200% 虚式·茈 贯穿新宿天际线 — 决战开幕！',
          prologueProgress: 1,
          statusMessage: this.statusMessage,
        };

      default:
        return {
          active: false,
          stepId: this.step,
          prologueStep: 3,
          prologuePrompt: '',
          prologueProgress: this.step === 'COMPLETED' ? 1 : 0,
          statusMessage: null,
        };
    }
  }

  // ---------------------------------------------------------------------------
  // Internal Step Transitions
  // ---------------------------------------------------------------------------

  private completeBlueStep(spawnVisualSpell: boolean): void {
    this.step = 'STEP_2_RED';
    this.stepElapsedSec = 0;
    this.holdAccumulatorSec = 0;
    this.transitionPauseSec = PrologueDirector.STEP_TRANSITION_PAUSE_SEC;
    this.statusMessage = '「苍」校准完成！接下来校准「赫」';

    if (spawnVisualSpell) {
      this.callbacks.onCastDemoSpell?.('BLUE');
    }
    this.callbacks.onAudioCue?.('BLUE_CAST');
    this.callbacks.onImpactBanner?.(IMPACT_BANNER_PRESETS.BLUE);
  }

  private completeRedStep(spawnVisualSpell: boolean): void {
    this.step = 'STEP_3_PURPLE_200';
    this.stepElapsedSec = 0;
    this.holdAccumulatorSec = 0;
    this.purpleChargeCueSent = false;
    this.transitionPauseSec = PrologueDirector.STEP_TRANSITION_PAUSE_SEC;
    this.statusMessage = '「赫」校准完成！准备合拢双手释放 200% 虚式·茈';

    if (spawnVisualSpell) {
      this.callbacks.onCastDemoSpell?.('RED');
    }
    this.callbacks.onAudioCue?.('RED_CAST');
    this.callbacks.onImpactBanner?.(IMPACT_BANNER_PRESETS.RED);
  }

  private triggerPurple200Finale(spawnVisualSpell: boolean): void {
    this.step = 'FINALE_IMPACT';
    this.stepElapsedSec = 0;
    this.finaleTimerSec = 0;
    this.towerDemolished = false;
    this.statusMessage = '九纲 · 偏光 · 乌与声明 · 表里之间 — 200% 虚式「茈」！';

    if (spawnVisualSpell) {
      this.callbacks.onCastDemoSpell?.('PURPLE_200');
    }
    this.callbacks.onAudioCue?.('PURPLE_FIRE');
    this.callbacks.onImpactBanner?.(IMPACT_BANNER_PRESETS.PURPLE_200);
  }
}
