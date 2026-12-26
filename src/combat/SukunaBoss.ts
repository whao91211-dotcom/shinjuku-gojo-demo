import * as THREE from 'three';
import { BATTLE_BALANCE } from '../config/battleBalance';
import type {
  AdaptationState,
  AudioCueType,
  BossPoseState,
  DestructionForce,
  DomainVisualMode,
  GameStage,
  ImpactBannerRequest,
  SpellType,
} from '../types';
import { BossModelAdapter } from './BossModelAdapter';
import type { CameraChoreographyOptions } from './LockOnCamera';
import type { SpellProjectiles } from './SpellProjectiles';

export interface SukunaBossCallbacks {
  onAudioCue?: (cue: AudioCueType) => void;
  onImpactBanner?: (banner: ImpactBannerRequest) => void;
  onDestructionForce?: (force: DestructionForce) => void;
  onDomainModeChange?: (mode: DomainVisualMode) => void;
  onStageChange?: (stage: GameStage, prevStage: GameStage) => void;
  onCameraShake?: (intensity: number, durationSec?: number) => void;
  onCameraChoreography?: (opts: CameraChoreographyOptions) => void;
  onWarning?: (text: string | null) => void;
  onStatusMessage?: (text: string | null) => void;
  onShrineStormDamage?: (damage: number) => void;
}

export interface SukunaUpdateContext {
  playerPos: THREE.Vector3;
  playerForward: THREE.Vector3;
  playerInfinityActive: boolean;
  playerInvulnerable: boolean;
  playerHoldingVoid?: boolean;
  playerChantActive?: boolean;
}

export interface SukunaHudState {
  stage: GameStage;
  bossHp: number;
  bossMaxHp: number;
  bossName: string;
  bossPhase: 1 | 2 | 3;
  adaptation: AdaptationState;
  domainClashProgress?: number;
  domainClashTimeLeft?: number;
  worldSlashTimeLeft?: number;
  worldSlashChantIndex?: number;
  finalCounterTimeLeft?: number;
  warningText: string | null;
  statusMessage: string | null;
}

/**
 * Tactical rooftop & street combat perches around the Shinjuku intersection.
 */
const SHINJUKU_WAYPOINTS: ReadonlyArray<THREE.Vector3> = [
  new THREE.Vector3(0, 0.2, -12),
  new THREE.Vector3(24, 10, -22),
  new THREE.Vector3(-26, 12, -18),
  new THREE.Vector3(28, 0.2, 12),
  new THREE.Vector3(-24, 0.2, 16),
  new THREE.Vector3(0, 14, -32),
  new THREE.Vector3(18, 16, 20),
  new THREE.Vector3(-18, 14, 22),
];

const DEFAULT_PROLOGUE_TOWER_POS = new THREE.Vector3(0, 36, -68);

/**
 * Full 3-Phase Shinjuku Showdown Sukuna Boss State Machine driven by BATTLE_BALANCE:
 * - PROLOGUE: Perched atop landmark tower, hit by 200% Hollow Purple to start PHASE_1
 * - PHASE_1 (100% -> 70%): Rooftop/street leaps, Dismantle waves & close-range Cleave combos
 * - PHASE_2 (70% -> 25%): Malevolent Shrine Domain Clash (2.8s sign window -> 4s Void Stun
 *   or 4.5s Shrine Storm) + 4-stack Mahoraga Adaptation Wheel (75% resistance; Purple shatters!)
 * - PHASE_3 (<= 25%): Slow-mo World Cutting Slash QTE ("龙鳞 / 反发 / 成双之流星") bypassing
 *   Infinity -> Dash dodge unlocks FINAL_COUNTER -> Purple/Void finishes with VICTORY ("会赢的")!
 */
export class SukunaBoss {
  readonly model: BossModelAdapter;
  private readonly projectiles: SpellProjectiles;
  private readonly callbacks: SukunaBossCallbacks;

  private stage: GameStage = 'TITLE';
  private hp: number = BATTLE_BALANCE.sukuna.maxHp;
  private readonly maxHp: number = BATTLE_BALANCE.sukuna.maxHp;
  private phase: 1 | 2 | 3 = 1;

  // Spatial movement & leaping
  private readonly position = new THREE.Vector3(0, 0, -12);
  private readonly targetPosition = new THREE.Vector3(0, 0, -12);
  private readonly leapStartPos = new THREE.Vector3(0, 0, -12);
  private leapTimer = 0;
  private leapDuration = 0;
  private leapArcHeight = 0;
  private moveCooldown = 3.2;
  private currentWaypointIdx = 0;
  private knockbackVel = new THREE.Vector3();

  // Pose & combat timers
  private staggerTimer = 0;
  private slashPoseTimer = 0;
  private dismantleTimer = 1.6;
  private cleaveTimer = 4.5;
  private cleaveActive = false;

  // Phase 2 Mahoraga Adaptation Wheel
  private readonly adaptation: AdaptationState = {
    blueStacks: 0,
    redStacks: 0,
    adaptedBlue: false,
    adaptedRed: false,
    wheelAngle: 0,
  };

  // Phase 2 Domain Clash / Void Stun / Shrine Storm
  private domainCooldown = 2.6;
  private domainClashWindowTimer = 0;
  private domainClashActive = false;
  private domainClashTimer = 0;
  private domainClashProgress = 0.5;
  private voidStunTimer = 0;
  private shrineStormTimer = 0;
  private shrineStormTickTimer = 0;

  // Phase 3 World Cutting Slash QTE & Final Counter
  private worldSlashCooldown = 1.4;
  private worldSlashChantIndex = -1;
  private worldSlashChantTimer = 0;
  private worldSlashDodgeTimer = 0;
  private worldSlashRiftSpawned = false;
  private worldSlashDodgedThisQte = false;
  private finalCounterTimer = 0;

  // Transient UI warnings & status messages
  private warningText: string | null = null;
  private warningTimer = 0;
  private statusMessage: string | null = null;
  private statusTimer = 0;

  private readonly tmpLook = new THREE.Vector3();

  constructor(
    projectiles: SpellProjectiles,
    callbacks: SukunaBossCallbacks = {},
    existingModel?: BossModelAdapter
  ) {
    this.projectiles = projectiles;
    this.callbacks = callbacks;
    this.model = existingModel ?? new BossModelAdapter();
    this.model.anchors.root.position.copy(this.position);
  }

  getObject3D(): THREE.Group {
    return this.model.anchors.root;
  }

  getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.position);
  }

  getStage(): GameStage {
    return this.stage;
  }

  getPhase(): 1 | 2 | 3 {
    return this.phase;
  }

  /**
   * Enter Chapter 223 Prologue: Sukuna stands atop the distant Shinjuku tower waiting
   * for Gojo's 200% Hollow Purple to shatter the building and kick off Phase 1.
   */
  enterPrologue(towerPosition: THREE.Vector3 = DEFAULT_PROLOGUE_TOWER_POS): void {
    this.resetCombatVars();
    this.position.copy(towerPosition);
    this.targetPosition.copy(towerPosition);
    this.model.anchors.root.position.copy(this.position);
    this.model.setWheelVisible(false);
    this.model.setPhaseVisuals(1);
    this.model.setPose('IDLE');
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.setStage('PROLOGUE');
  }

  /**
   * Called when Gojo's 200% Hollow Purple hits Sukuna's landmark tower in Chapter 223.
   */
  receiveProloguePurpleImpact(): void {
    if (this.stage !== 'PROLOGUE') return;

    this.callbacks.onAudioCue?.('IMPACT');
    this.callbacks.onCameraShake?.(1.15, 0.65);
    this.callbacks.onCameraChoreography?.({
      fovDelta: 12,
      durationSec: 0.55,
      timeScale: 0.45,
    });
    this.callbacks.onImpactBanner?.({
      titleJp: '虚式「茈」200%',
      titleZh: '新宿决战 · 开战！',
      color: '#a855f7',
      durationMs: 2000,
      impactFrames: BATTLE_BALANCE.vfx.purpleImpactFrames,
      hitStopMs: BATTLE_BALANCE.vfx.purpleHitStopMs,
      shakeIntensity: 1.1,
    });
    this.callbacks.onDestructionForce?.({
      type: 'PURPLE',
      origin: this.position.clone(),
      direction: new THREE.Vector3(0, -0.2, -1).normalize(),
      radius: 26,
      strength: 200,
      dt: 0.5,
    });

    // Sukuna leaps down from the shattered skyscraper into the Shinjuku intersection!
    this.startPhase1Battle();
  }

  /**
   * Starts Phase 1 combat directly (or immediately after Prologue 200% Purple).
   */
  startPhase1Battle(): void {
    this.resetCombatVars();
    this.hp = this.maxHp;
    this.phase = 1;
    this.position.copy(SHINJUKU_WAYPOINTS[0]);
    this.targetPosition.copy(SHINJUKU_WAYPOINTS[0]);
    this.model.anchors.root.position.copy(this.position);
    this.model.setPhaseVisuals(1);
    this.model.setWheelVisible(false);
    this.model.setPose('IDLE');
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.setStage('PHASE_1');
    this.setStatus('伏黑宿傩现身！用「不可侵」挡下解，用「瞬移」闪避贴脸捌！', 4.0);
  }

  /**
   * Instant Phase 3 retry ("重战 P3（反杀世界斩）") from the 236 Defeat screen.
   */
  retryPhase3(): void {
    this.resetCombatVars();
    this.projectiles.clearAll();
    this.hp = Math.round(this.maxHp * BATTLE_BALANCE.sukuna.phase3ThresholdRatio);
    this.phase = 3;
    this.position.set(0, 2.5, -16);
    this.targetPosition.copy(this.position);
    this.model.anchors.root.position.copy(this.position);
    this.model.setPhaseVisuals(3);
    this.model.setWheelVisible(true);
    this.model.setPose('IDLE');
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.worldSlashCooldown = 1.3;
    this.setStage('PHASE_3');
    this.setStatus('P3 重战！准备迎击宿傩的绝命「世界斩」！', 3.0);
  }

  /**
   * Returns boss to idle title screen pose.
   */
  enterTitleMode(): void {
    this.resetCombatVars();
    this.projectiles.clearAll();
    this.position.set(0, 1.5, -16);
    this.targetPosition.copy(this.position);
    this.model.anchors.root.position.copy(this.position);
    this.model.setWheelVisible(false);
    this.model.setPhaseVisuals(1);
    this.model.setPose('IDLE');
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.setStage('TITLE');
  }

  private resetCombatVars(): void {
    this.hp = this.maxHp;
    this.phase = 1;
    this.staggerTimer = 0;
    this.slashPoseTimer = 0;
    this.leapTimer = 0;
    this.leapDuration = 0;
    this.knockbackVel.set(0, 0, 0);
    this.dismantleTimer = 1.5;
    this.cleaveTimer = 4.6;
    this.cleaveActive = false;

    this.adaptation.blueStacks = 0;
    this.adaptation.redStacks = 0;
    this.adaptation.adaptedBlue = false;
    this.adaptation.adaptedRed = false;
    this.adaptation.wheelAngle = 0;
    this.model.setWheelAngle(0);

    this.domainCooldown = 2.6;
    this.domainClashWindowTimer = 0;
    this.domainClashActive = false;
    this.domainClashTimer = 0;
    this.domainClashProgress = 0.5;
    this.voidStunTimer = 0;
    this.shrineStormTimer = 0;
    this.shrineStormTickTimer = 0;

    this.worldSlashCooldown = 1.5;
    this.worldSlashChantIndex = -1;
    this.worldSlashChantTimer = 0;
    this.worldSlashDodgeTimer = 0;
    this.worldSlashRiftSpawned = false;
    this.worldSlashDodgedThisQte = false;
    this.finalCounterTimer = 0;

    this.setWarning(null);
    this.setStatus(null);
  }

  /**
   * Notifies SukunaBoss when Gojo casts a technique (crucial for Domain Clash,
   * proactive Unlimited Void, and Final Counter finisher).
   */
  onPlayerCastSpell(
    spell: SpellType,
    _powerMultiplier = 1,
    isChantBoosted = false
  ): void {
    if (this.stage === 'VICTORY' || this.stage === 'DEFEAT' || this.stage === 'TITLE') {
      return;
    }

    // 1. Answering Malevolent Shrine with Unlimited Void during DOMAIN_CLASH
    if (spell === 'UNLIMITED_VOID' && this.stage === 'DOMAIN_CLASH') {
      if (!this.domainClashActive) {
        this.domainClashActive = true;
        this.domainClashTimer = BATTLE_BALANCE.sukuna.phase2.domainClashDurationSec;
        this.domainClashProgress = isChantBoosted ? 0.68 : 0.54;
        this.callbacks.onAudioCue?.('DOMAIN_CLASH');
        this.callbacks.onCameraShake?.(0.7, 0.5);
        this.callbacks.onCameraChoreography?.({
          fovDelta: -8,
          durationSec: 1.6,
          rollRad: 0.04,
        });
        this.callbacks.onImpactBanner?.({
          titleJp: '領域対決！',
          titleZh: '无量空处 VS 伏魔御厨子',
          color: '#38bdf8',
          durationMs: 1800,
          impactFrames: BATTLE_BALANCE.vfx.domainClashImpactFrames,
          hitStopMs: BATTLE_BALANCE.vfx.defaultHitStopMs,
          shakeIntensity: 0.75,
        });
        this.setWarning('领域对拼中！保持「无量空处」压垮宿傩！', 2.2);
      } else {
        this.domainClashProgress = Math.min(1, this.domainClashProgress + 0.18);
      }
      return;
    }

    // 2. Finishing blow during FINAL_COUNTER with Hollow Purple or Unlimited Void -> VICTORY!
    if (
      this.stage === 'FINAL_COUNTER' &&
      (spell === 'PURPLE' || spell === 'UNLIMITED_VOID')
    ) {
      this.triggerVictory(spell);
      return;
    }

    // 3. Proactive Unlimited Void outside Domain Clash -> instant 4s VOID_STUN!
    if (
      spell === 'UNLIMITED_VOID' &&
      (this.stage === 'PHASE_1' || this.stage === 'PHASE_2' || this.stage === 'PHASE_3')
    ) {
      this.enterVoidStun();
    }
  }

  /**
   * Notifies SukunaBoss when Gojo dashes (used to confirm early dodge during WORLD_SLASH_QTE).
   */
  onPlayerDash(_direction: -1 | 1): void {
    if (
      this.stage === 'WORLD_SLASH_QTE' &&
      this.worldSlashRiftSpawned &&
      !this.worldSlashDodgedThisQte
    ) {
      // Player timed dash during convergence window!
      this.worldSlashDodgedThisQte = true;
    }
  }

  /**
   * Called by SpellProjectiles when World Cutting Slash snaps and misses Gojo.
   */
  onWorldSlashDodged(): void {
    if (this.stage !== 'WORLD_SLASH_QTE') return;
    this.worldSlashDodgedThisQte = true;
    this.enterFinalCounter();
  }

  /**
   * Called when Gojo's HP hits 0 or when hit by lethal World Cutting Slash.
   */
  onGojoDefeated(byWorldSlash = false): void {
    if (this.stage === 'DEFEAT' || this.stage === 'VICTORY') return;
    this.projectiles.clearAll();
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.callbacks.onAudioCue?.('DEFEAT');
    this.callbacks.onCameraShake?.(1.1, 0.55);
    this.callbacks.onImpactBanner?.({
      titleJp: byWorldSlash ? '世界を断つ斬撃' : '敗北',
      titleZh: byWorldSlash ? '「南へ…」— 第236话 机场彩蛋' : '败北 — 宿傩获胜',
      color: '#ef4444',
      durationMs: 2600,
      impactFrames: 4,
      hitStopMs: 120,
      shakeIntensity: 1.0,
    });
    this.setWarning(null);
    this.model.setPose('IDLE');
    this.setStage('DEFEAT');
  }

  /**
   * Processes damage from Gojo's Blue, Red, or Hollow Purple, enforcing Mahoraga
   * Adaptation in Phase 2, Cleave interruption by Red, and 3-phase transitions.
   */
  applyPlayerSpellHit(
    spell: 'BLUE' | 'RED' | 'PURPLE',
    rawDamage: number,
    knockbackDir?: THREE.Vector3
  ): number {
    if (
      this.stage === 'TITLE' ||
      this.stage === 'PROLOGUE' ||
      this.stage === 'VICTORY' ||
      this.stage === 'DEFEAT'
    ) {
      return 0;
    }

    let finalDamage = rawDamage;

    // Bonus damage during Unlimited Void stun
    if (this.stage === 'VOID_STUN') {
      finalDamage *= 1.25;
    }

    // Phase 2 & 3 Mahoraga Adaptation Wheel mechanics
    if (this.phase >= 2) {
      if (spell === 'BLUE') {
        if (this.adaptation.adaptedBlue) {
          finalDamage *= BATTLE_BALANCE.sukuna.adaptation.adaptedDamageMultiplier;
          this.setWarning('魔虚罗已适应「苍」（伤害 -75%）！请切换「赫」或「虚式·茈」破防！', 2.4);
        } else {
          this.incrementAdaptation('BLUE');
        }
      } else if (spell === 'RED') {
        if (this.adaptation.adaptedRed) {
          finalDamage *= BATTLE_BALANCE.sukuna.adaptation.adaptedDamageMultiplier;
          this.setWarning('魔虚罗已适应「赫」（伤害 -75%）！请切换「苍」或「虚式·茈」破防！', 2.4);
        } else {
          this.incrementAdaptation('RED');
        }
      } else if (spell === 'PURPLE') {
        // Hollow Purple SHATTERS Mahoraga adaptation and causes heavy stagger!
        const hadAdaptation =
          this.adaptation.adaptedBlue ||
          this.adaptation.adaptedRed ||
          this.adaptation.blueStacks > 0 ||
          this.adaptation.redStacks > 0;
        this.adaptation.blueStacks = 0;
        this.adaptation.redStacks = 0;
        this.adaptation.adaptedBlue = false;
        this.adaptation.adaptedRed = false;
        this.staggerTimer = Math.max(
          this.staggerTimer,
          BATTLE_BALANCE.spells.purple.staggerDurationSec
        );
        this.model.setPose('STAGGER');
        this.callbacks.onCameraShake?.(0.95, 0.5);
        this.callbacks.onImpactBanner?.({
          titleJp: '虚式「茈」',
          titleZh: hadAdaptation ? '击穿魔虚罗适应 · 破防硬直！' : '虚式·茈 命中！',
          color: '#a855f7',
          durationMs: 1700,
          impactFrames: BATTLE_BALANCE.vfx.purpleImpactFrames,
          hitStopMs: BATTLE_BALANCE.vfx.purpleHitStopMs,
          shakeIntensity: 0.95,
        });
      }
    }

    // Red interrupts close-range Cleave telegraph and applies knockback!
    if (spell === 'RED') {
      if (this.cleaveActive && this.projectiles.cancelActiveCleaves()) {
        this.cleaveActive = false;
        this.staggerTimer = Math.max(this.staggerTimer, 1.0);
        this.model.setPose('STAGGER');
        this.setStatus('「赫」击退打断了宿傩的贴脸「捌」！', 2.0);
      }
      if (knockbackDir) {
        this.knockbackVel.copy(knockbackDir).multiplyScalar(18);
        this.knockbackVel.y = 0;
      }
      this.callbacks.onCameraShake?.(0.45, 0.25);
    }

    // Visual hit flash
    const flashColor =
      spell === 'BLUE' ? 0x38bdf8 : spell === 'RED' ? 0xff2a55 : 0xc084fc;
    this.model.triggerHitFlash(flashColor);

    // Apply HP reduction
    this.hp = Math.max(0, this.hp - finalDamage);

    // During FINAL_COUNTER, any lethal blow or Hollow Purple triggers VICTORY
    if (this.stage === 'FINAL_COUNTER' && (spell === 'PURPLE' || this.hp <= 0)) {
      this.triggerVictory(spell);
      return finalDamage;
    }

    // Ensure Phase 3 World Slash climax always plays before Sukuna dies
    const hpRatio = this.hp / this.maxHp;
    if (this.phase === 1 && hpRatio <= BATTLE_BALANCE.sukuna.phase2ThresholdRatio) {
      this.enterPhase2();
    } else if (this.phase === 2 && hpRatio <= BATTLE_BALANCE.sukuna.phase3ThresholdRatio) {
      this.hp = Math.max(this.hp, Math.round(this.maxHp * 0.15));
      this.enterPhase3();
    } else if (this.phase === 3) {
      if (this.stage === 'PHASE_3' && this.hp <= 1) {
        // Hold at 1 HP until player experiences & counters World Slash!
        this.hp = 1;
        this.worldSlashCooldown = Math.min(this.worldSlashCooldown, 0.35);
      } else if (this.hp <= 0) {
        this.triggerVictory(spell);
      }
    }

    return finalDamage;
  }

  private incrementAdaptation(spell: 'BLUE' | 'RED'): void {
    const maxStacks = BATTLE_BALANCE.sukuna.adaptation.maxStacks;
    if (spell === 'BLUE') {
      this.adaptation.blueStacks = Math.min(maxStacks, this.adaptation.blueStacks + 1);
      if (this.adaptation.blueStacks >= maxStacks) {
        this.adaptation.adaptedBlue = true;
        this.setWarning('魔虚罗已适应：苍（伤害 -75%）！切换「赫」或「茈」！', 3.4);
      }
    } else {
      this.adaptation.redStacks = Math.min(maxStacks, this.adaptation.redStacks + 1);
      if (this.adaptation.redStacks >= maxStacks) {
        this.adaptation.adaptedRed = true;
        this.setWarning('魔虚罗已适应：赫（伤害 -75%）！切换「苍」或「茈」！', 3.4);
      }
    }

    this.adaptation.wheelAngle += BATTLE_BALANCE.sukuna.adaptation.wheelStepRad;
    this.model.setWheelAngle(this.adaptation.wheelAngle);
    this.callbacks.onAudioCue?.('WHEEL_TURN');
  }

  private enterPhase2(): void {
    this.phase = 2;
    this.model.setPhaseVisuals(2);
    this.model.setWheelVisible(true);
    this.callbacks.onAudioCue?.('WHEEL_TURN');
    this.callbacks.onCameraShake?.(0.65, 0.4);
    this.callbacks.onImpactBanner?.({
      titleJp: '第二段階 · 魔虚羅の法輪',
      titleZh: 'P2 伏魔御厨子 & 法轮适应',
      color: '#facc15',
      durationMs: 2200,
      impactFrames: 3,
      hitStopMs: 85,
      shakeIntensity: 0.7,
    });
    this.domainCooldown = 2.6;
    this.setStage('PHASE_2');
    this.setStatus('八握剑法轮浮现！准备迎接「伏魔御厨子」领域对拼！', 3.8);
  }

  private enterDomainClash(): void {
    this.projectiles.cancelActiveCleaves();
    this.cleaveActive = false;
    this.domainClashActive = false;
    this.domainClashWindowTimer = BATTLE_BALANCE.sukuna.phase2.domainClashSignWindowSec;
    this.domainClashTimer = BATTLE_BALANCE.sukuna.phase2.domainClashDurationSec;
    this.domainClashProgress = 0.5;

    // Hover dramatically at center-front during Domain hand sign
    this.startLeapTo(new THREE.Vector3(0, 4.0, -14), 0.45, 4);
    this.model.setPose('DOMAIN_SIGN');
    this.callbacks.onDomainModeChange?.('DOMAIN_CLASH');
    this.callbacks.onAudioCue?.('DOMAIN_SHRINE');
    this.callbacks.onCameraShake?.(0.75, 0.45);
    this.callbacks.onImpactBanner?.({
      titleJp: '領域展開「伏魔御廚子」',
      titleZh: '快结印「无量空处」(F) 领域对拼！',
      color: '#ef4444',
      durationMs: 2200,
      impactFrames: 3,
      hitStopMs: 80,
      shakeIntensity: 0.75,
    });
    this.setWarning('伏魔御厨子展开！2.8秒内结印「无量空处」(F) 进行领域对拼！', 3.2);
    this.setStage('DOMAIN_CLASH');
  }

  private enterVoidStun(): void {
    this.voidStunTimer = BATTLE_BALANCE.sukuna.phase2.voidStunDurationSec;
    this.domainCooldown = BATTLE_BALANCE.sukuna.phase2.domainCooldownSec;
    this.model.setPose('STAGGER');
    this.callbacks.onDomainModeChange?.('UNLIMITED_VOID');
    this.callbacks.onAudioCue?.('DOMAIN_VOID');
    this.callbacks.onCameraShake?.(0.85, 0.45);
    this.callbacks.onCameraChoreography?.({
      fovDelta: 10,
      durationSec: 0.8,
      timeScale: 0.65,
    });
    this.callbacks.onImpactBanner?.({
      titleJp: '領域展開「無量空処」',
      titleZh: '领域压制成功 · 宿傩定身 4 秒！',
      color: '#38bdf8',
      durationMs: 2000,
      impactFrames: BATTLE_BALANCE.vfx.domainClashImpactFrames,
      hitStopMs: 90,
      shakeIntensity: 0.85,
    });
    this.setWarning(null);
    this.setStatus('无量空处压制！全力倾泻「赫」与「虚式·茈」！', 4.0);
    this.setStage('VOID_STUN');
  }

  private enterShrineStorm(): void {
    this.shrineStormTimer = BATTLE_BALANCE.sukuna.phase2.shrineStormDurationSec;
    this.shrineStormTickTimer = 0.35;
    this.domainCooldown = BATTLE_BALANCE.sukuna.phase2.domainCooldownSec;
    this.model.setPose('DOMAIN_SIGN');
    this.callbacks.onDomainModeChange?.('MALEVOLENT_SHRINE');
    this.callbacks.onAudioCue?.('DOMAIN_SHRINE');
    this.callbacks.onCameraShake?.(0.8, 0.6);
    this.setWarning('伏魔御厨子斩击暴雨！持续张开「不可侵」或「瞬移」硬扛！', 4.5);
    this.setStage('SHRINE_STORM');
  }

  private enterPhase3(): void {
    this.phase = 3;
    this.projectiles.cancelActiveCleaves();
    this.cleaveActive = false;
    this.model.setPhaseVisuals(3);
    this.model.setWheelVisible(true);
    this.callbacks.onDomainModeChange?.('SHINJUKU');
    this.callbacks.onAudioCue?.('WORLD_SLASH_CHANT');
    this.callbacks.onCameraShake?.(0.85, 0.45);
    this.callbacks.onImpactBanner?.({
      titleJp: '最終段階 · 空間切断',
      titleZh: 'P3 绝命咏唱 · 世界斩逼近！',
      color: '#d946ef',
      durationMs: 2200,
      impactFrames: 3,
      hitStopMs: 90,
      shakeIntensity: 0.85,
    });
    this.worldSlashCooldown = 1.4;
    this.setStage('PHASE_3');
    this.setStatus('宿傩进入绝境！小心无视不可侵的「世界斩」！', 3.0);
  }

  private enterWorldSlashQte(): void {
    this.projectiles.clearAll();
    this.worldSlashChantIndex = 0;
    this.worldSlashChantTimer = BATTLE_BALANCE.sukuna.phase3.chantStepSec;
    this.worldSlashDodgeTimer = BATTLE_BALANCE.sukuna.phase3.worldSlashDodgeWindowSec;
    this.worldSlashRiftSpawned = false;
    this.worldSlashDodgedThisQte = false;

    this.startLeapTo(new THREE.Vector3(0, 3.2, -16), 0.35, 3);
    this.model.setPose('CHANT_WORLD_SLASH');
    this.callbacks.onAudioCue?.('WORLD_SLASH_CHANT');
    this.callbacks.onCameraChoreography?.({
      fovDelta: -10,
      durationSec: 2.8,
      timeScale: 0.68,
    });

    this.emitChantBanner(0);
    this.setWarning('空间切断咏唱中 — 不可侵无效！准备挥手瞬移 (A/D/Shift)！', 4.0);
    this.setStage('WORLD_SLASH_QTE');
  }

  private emitChantBanner(idx: number): void {
    const words = BATTLE_BALANCE.sukuna.phase3.chantWords;
    const jpWords = ['龍鱗', '反発', '番の流星'];
    const zh = words[idx] ?? '';
    const jp = jpWords[idx] ?? zh;

    this.callbacks.onAudioCue?.('WORLD_SLASH_CHANT');
    this.callbacks.onImpactBanner?.({
      titleJp: `「${jp}」`,
      titleZh: `咏唱 · ${zh}`,
      color: '#d946ef',
      durationMs: 700,
      impactFrames: idx === 2 ? 2 : 0,
      hitStopMs: idx === 2 ? 50 : 0,
      shakeIntensity: 0.35 + idx * 0.18,
    });
  }

  private enterFinalCounter(): void {
    this.finalCounterTimer = BATTLE_BALANCE.sukuna.phase3.finalCounterWindowSec;
    this.staggerTimer = this.finalCounterTimer;
    this.model.setPose('STAGGER');

    this.callbacks.onCameraShake?.(0.95, 0.45);
    this.callbacks.onCameraChoreography?.({
      fovDelta: 14,
      durationSec: BATTLE_BALANCE.sukuna.phase3.dodgeBulletTimeSec + 0.35,
      timeScale: 0.28,
      rollRad: 0.1,
    });
    this.callbacks.onImpactBanner?.({
      titleJp: '回避成功！今だ！！',
      titleZh: '擦肩躲过世界斩！合拢双手轰出「虚式·茈」(R)！',
      color: '#38bdf8',
      durationMs: 2200,
      impactFrames: BATTLE_BALANCE.vfx.worldSlashImpactFrames,
      hitStopMs: 110,
      shakeIntensity: 0.95,
    });
    this.setWarning('宿傩大硬直！立刻释放「虚式·茈」(R) 或「无量空处」(F) 终结战斗！', 7.0);
    this.setStage('FINAL_COUNTER');
  }

  private triggerVictory(finisher: SpellType): void {
    if (this.stage === 'VICTORY') return;
    this.hp = 0;
    this.projectiles.clearAll();
    this.model.setPose('DEFEATED');
    this.model.setWheelVisible(false);
    this.callbacks.onDomainModeChange?.(
      finisher === 'UNLIMITED_VOID' ? 'UNLIMITED_VOID' : 'SHINJUKU'
    );
    this.callbacks.onAudioCue?.('VICTORY');
    this.callbacks.onCameraShake?.(1.15, 0.7);
    this.callbacks.onCameraChoreography?.({
      fovDelta: -12,
      durationSec: 1.4,
      timeScale: 0.25,
    });
    this.callbacks.onImpactBanner?.({
      titleJp: '勝つさ。',
      titleZh: '会赢的。',
      color: '#38bdf8',
      durationMs: 3600,
      impactFrames: 4,
      hitStopMs: 130,
      shakeIntensity: 1.15,
    });
    this.setWarning(null);
    this.setStatus('改写 236 话结局 — 现代最强，五条悟胜利！', 6.0);
    this.setStage('VICTORY');
  }

  private setStage(next: GameStage): void {
    if (this.stage === next) return;
    const prev = this.stage;
    this.stage = next;
    this.callbacks.onStageChange?.(next, prev);
  }

  private setWarning(text: string | null, durationSec = 2.5): void {
    this.warningText = text;
    this.warningTimer = text ? durationSec : 0;
    this.callbacks.onWarning?.(text);
  }

  private setStatus(text: string | null, durationSec = 3.0): void {
    this.statusMessage = text;
    this.statusTimer = text ? durationSec : 0;
    this.callbacks.onStatusMessage?.(text);
  }

  private startLeapTo(dest: THREE.Vector3, durationSec: number, arcHeight: number): void {
    this.leapStartPos.copy(this.position);
    this.targetPosition.copy(dest);
    this.leapDuration = Math.max(0.15, durationSec);
    this.leapTimer = this.leapDuration;
    this.leapArcHeight = arcHeight;
  }

  /**
   * Main per-frame AI & animation tick.
   */
  update(dt: number, ctx: SukunaUpdateContext): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));

    // Expire HUD warning / status banners
    if (this.warningTimer > 0) {
      this.warningTimer -= safeDt;
      if (this.warningTimer <= 0) {
        this.warningText = null;
        this.callbacks.onWarning?.(null);
      }
    }
    if (this.statusTimer > 0) {
      this.statusTimer -= safeDt;
      if (this.statusTimer <= 0) {
        this.statusMessage = null;
        this.callbacks.onStatusMessage?.(null);
      }
    }

    // Update leap trajectory & knockback velocity
    if (this.leapTimer > 0) {
      this.leapTimer = Math.max(0, this.leapTimer - safeDt);
      const t = 1 - this.leapTimer / this.leapDuration;
      const smooth = t * t * (3 - 2 * t);
      this.position.lerpVectors(this.leapStartPos, this.targetPosition, smooth);
      this.position.y += Math.sin(t * Math.PI) * this.leapArcHeight;
    } else if (this.knockbackVel.lengthSq() > 0.05) {
      this.position.addScaledVector(this.knockbackVel, safeDt);
      this.knockbackVel.multiplyScalar(Math.exp(-5.5 * safeDt));
      // Keep within Shinjuku combat bounds
      const maxR = BATTLE_BALANCE.destruction.arenaRadius * 0.72;
      const r = Math.hypot(this.position.x, this.position.z);
      if (r > maxR) {
        this.position.x *= maxR / r;
        this.position.z *= maxR / r;
      }
    }

    // Sync 3D model transform & face Gojo
    this.model.anchors.root.position.copy(this.position);
    if (this.stage !== 'DEFEAT' && this.stage !== 'VICTORY') {
      this.tmpLook.set(ctx.playerPos.x, this.position.y, ctx.playerPos.z);
      this.model.anchors.root.lookAt(this.tmpLook);
    }

    // Run stage-specific AI logic
    switch (this.stage) {
      case 'TITLE':
      case 'PROLOGUE':
      case 'VICTORY':
      case 'DEFEAT':
        break;

      case 'PHASE_1':
        this.updateStandardCombat(safeDt, ctx, 1);
        break;

      case 'PHASE_2':
        this.updateStandardCombat(safeDt, ctx, 2);
        this.domainCooldown -= safeDt;
        if (this.domainCooldown <= 0 && this.staggerTimer <= 0) {
          this.enterDomainClash();
        }
        break;

      case 'DOMAIN_CLASH':
        this.updateDomainClash(safeDt, ctx);
        break;

      case 'VOID_STUN':
        this.voidStunTimer -= safeDt;
        this.model.setPose('STAGGER');
        if (this.voidStunTimer <= 0) {
          this.callbacks.onDomainModeChange?.('SHINJUKU');
          this.model.setPose('IDLE');
          const returnStage: GameStage =
            this.phase === 3 ? 'PHASE_3' : this.phase === 2 ? 'PHASE_2' : 'PHASE_1';
          this.setStage(returnStage);
        }
        break;

      case 'SHRINE_STORM':
        this.updateShrineStorm(safeDt, ctx);
        break;

      case 'PHASE_3':
        this.updateStandardCombat(safeDt, ctx, 3);
        this.worldSlashCooldown -= safeDt;
        if (this.worldSlashCooldown <= 0 && this.staggerTimer <= 0) {
          this.enterWorldSlashQte();
        }
        break;

      case 'WORLD_SLASH_QTE':
        this.updateWorldSlashQte(safeDt, ctx);
        break;

      case 'FINAL_COUNTER':
        this.finalCounterTimer -= safeDt;
        this.model.setPose('STAGGER');
        if (this.finalCounterTimer <= 0) {
          this.staggerTimer = 0;
          this.model.setPose('IDLE');
          this.worldSlashCooldown = BATTLE_BALANCE.sukuna.phase3.worldSlashRepeatCooldownSec;
          this.setWarning(null);
          this.setStatus('宿傩重整攻势！再次准备迎击世界斩！', 2.5);
          this.setStage('PHASE_3');
        }
        break;
    }

    this.model.update(safeDt);
  }

  private updateStandardCombat(
    dt: number,
    ctx: SukunaUpdateContext,
    phase: 1 | 2 | 3
  ): void {
    // Handle stagger pause
    if (this.staggerTimer > 0) {
      this.staggerTimer -= dt;
      this.model.setPose('STAGGER');
      return;
    }

    if (this.slashPoseTimer > 0) {
      this.slashPoseTimer -= dt;
    }

    // High-speed rooftop/street leaps between Shinjuku perches
    this.moveCooldown -= dt;
    if (this.moveCooldown <= 0 && this.leapTimer <= 0) {
      this.moveCooldown = phase === 1 ? 3.8 : 3.0;
      const nextIdx =
        (this.currentWaypointIdx + 1 + Math.floor(Math.random() * 3)) %
        SHINJUKU_WAYPOINTS.length;
      this.currentWaypointIdx = nextIdx;
      this.startLeapTo(SHINJUKU_WAYPOINTS[nextIdx], 0.62, 6.5);
      this.model.setPose('DASH');
      this.callbacks.onAudioCue?.('DASH');
    } else if (this.leapTimer <= 0 && this.slashPoseTimer <= 0) {
      this.model.setPose('IDLE');
    }

    // Dismantle flying crescent slash waves
    const dismantleInterval =
      phase === 1
        ? BATTLE_BALANCE.sukuna.phase1.dismantleIntervalSec
        : BATTLE_BALANCE.sukuna.phase2.dismantleIntervalSec;

    this.dismantleTimer -= dt;
    if (this.dismantleTimer <= 0) {
      this.dismantleTimer = dismantleInterval;
      this.fireDismantleVolley(ctx.playerPos, phase >= 2 ? 3 : 2);
    }

    // Close-range high-speed Cleave rush
    const cleaveInterval =
      phase === 1
        ? BATTLE_BALANCE.sukuna.phase1.cleaveDashIntervalSec
        : BATTLE_BALANCE.sukuna.phase2.cleaveDashIntervalSec;

    this.cleaveTimer -= dt;
    if (this.cleaveTimer <= 0) {
      this.cleaveTimer = cleaveInterval;
      this.launchCleaveCombo(ctx);
    }
  }

  private fireDismantleVolley(playerPos: THREE.Vector3, count: number): void {
    const origin = this.position.clone();
    origin.y += 2.3;
    const speed = BATTLE_BALANCE.sukuna.phase1.dismantleSpeed;

    if (count <= 1) {
      this.projectiles.spawnDismantle(origin, playerPos, speed, 0, 0.2);
    } else {
      for (let i = 0; i < count; i++) {
        const spread = (i - (count - 1) / 2) * 0.085;
        const tilt = (i % 2 === 0 ? 1 : -1) * 0.38;
        this.projectiles.spawnDismantle(origin, playerPos, speed, spread, tilt);
      }
    }

    this.slashPoseTimer = 0.45;
    this.model.setPose('SLASH');
    this.callbacks.onAudioCue?.('SLASH');
  }

  private launchCleaveCombo(ctx: SukunaUpdateContext): void {
    // Dash right in front of Gojo!
    const rushPos = ctx.playerPos
      .clone()
      .addScaledVector(ctx.playerForward, 8.2);
    rushPos.y = Math.max(0.2, ctx.playerPos.y - 2.0);
    this.startLeapTo(rushPos, 0.34, 2.2);

    this.cleaveActive = true;
    this.slashPoseTimer = 0.85;
    this.model.setPose('DASH');
    this.callbacks.onAudioCue?.('DASH');
    this.setWarning('捌！贴脸连斩 — 快「瞬移」(A/D/Shift) 或「赫」(E) 击退！', 1.3);

    this.projectiles.spawnCleave(
      ctx.playerPos,
      ctx.playerForward,
      BATTLE_BALANCE.sukuna.phase1.cleaveTelegraphSec
    );
  }

  private updateDomainClash(dt: number, ctx: SukunaUpdateContext): void {
    this.model.setPose('DOMAIN_SIGN');

    if (!this.domainClashActive) {
      // Waiting for Gojo to cast UNLIMITED_VOID within 2.8s window
      this.domainClashWindowTimer -= dt;
      if (this.domainClashWindowTimer <= 0) {
        this.enterShrineStorm();
      }
      return;
    }

    // Active 2.0s Domain Clash tug-of-war!
    this.domainClashTimer -= dt;
    const boost =
      (ctx.playerHoldingVoid ? 0.34 : 0.2) + (ctx.playerChantActive ? 0.25 : 0);
    this.domainClashProgress = THREE.MathUtils.clamp(
      this.domainClashProgress + boost * dt,
      0,
      1
    );

    if (this.domainClashProgress >= 1.0 || this.domainClashTimer <= 0) {
      if (this.domainClashProgress >= 0.55) {
        this.enterVoidStun();
      } else {
        this.enterShrineStorm();
      }
    }
  }

  private updateShrineStorm(dt: number, ctx: SukunaUpdateContext): void {
    this.shrineStormTimer -= dt;
    this.shrineStormTickTimer -= dt;

    if (this.shrineStormTickTimer <= 0) {
      this.shrineStormTickTimer = BATTLE_BALANCE.sukuna.phase2.shrineStormTickIntervalSec;
      this.callbacks.onAudioCue?.('SLASH');
      this.callbacks.onCameraShake?.(0.32, 0.16);

      // Fire visual slashing arcs around the player
      const randOrigin = ctx.playerPos
        .clone()
        .add(
          new THREE.Vector3(
            (Math.random() - 0.5) * 20,
            (Math.random() - 0.3) * 8,
            (Math.random() - 0.5) * 20
          )
        );
      this.projectiles.spawnDismantle(
        randOrigin,
        ctx.playerPos,
        68,
        0,
        Math.random() * Math.PI
      );

      // Direct shrine barrage damage (mitigated by Infinity or avoided by Dash I-frames)
      if (!ctx.playerInvulnerable) {
        const baseTick = BATTLE_BALANCE.sukuna.phase2.shrineStormTickDamage;
        const dmg = ctx.playerInfinityActive ? Math.ceil(baseTick * 0.45) : baseTick;
        this.callbacks.onShrineStormDamage?.(dmg);
      }
    }

    if (this.shrineStormTimer <= 0) {
      this.callbacks.onDomainModeChange?.('SHINJUKU');
      this.model.setPose('IDLE');
      this.setWarning(null);
      this.setStage('PHASE_2');
    }
  }

  private updateWorldSlashQte(dt: number, ctx: SukunaUpdateContext): void {
    this.model.setPose('CHANT_WORLD_SLASH');
    const chantCount = BATTLE_BALANCE.sukuna.phase3.chantWords.length;

    // Step 1: 3-word chant cadence ("龙鳞" -> "反发" -> "成双之流星")
    if (this.worldSlashChantIndex < chantCount - 1) {
      this.worldSlashChantTimer -= dt;
      if (this.worldSlashChantTimer <= 0) {
        this.worldSlashChantIndex += 1;
        this.worldSlashChantTimer = BATTLE_BALANCE.sukuna.phase3.chantStepSec;
        this.emitChantBanner(this.worldSlashChantIndex);
      }
      return;
    }

    // Step 2: Spawn horizontal violet World Cutting Slash warning line & start 1.2s dodge window
    if (!this.worldSlashRiftSpawned) {
      this.worldSlashRiftSpawned = true;
      this.worldSlashDodgeTimer = BATTLE_BALANCE.sukuna.phase3.worldSlashDodgeWindowSec;
      this.setWarning('空间切断 — 不可侵无效！快挥手瞬移 (A/D/Shift)！', 2.0);
      this.projectiles.spawnWorldSlash(
        ctx.playerPos,
        ctx.playerForward,
        BATTLE_BALANCE.sukuna.phase3.worldSlashDodgeWindowSec
      );
      return;
    }

    // Step 3: Countdown dodge window while SpellProjectiles resolves the snap in exact visual sync
    this.worldSlashDodgeTimer = Math.max(-0.5, this.worldSlashDodgeTimer - dt);

    // Safety fallback if projectile update was skipped for any reason after a confirmed dash
    if (this.worldSlashDodgedThisQte && this.worldSlashDodgeTimer <= -0.35) {
      this.enterFinalCounter();
    }
  }

  /**
   * Read-only snapshot of Boss / Stage / QTE state for building `HudSnapshot`.
   */
  getHudState(): SukunaHudState {
    return {
      stage: this.stage,
      bossHp: Math.ceil(this.hp),
      bossMaxHp: this.maxHp,
      bossName:
        this.phase === 1
          ? '両面宿儺（伏黒恵受肉）'
          : this.phase === 2
          ? '両面宿儺 · 魔虚羅法輪'
          : '両面宿儺 · 世界を断つ斬撃',
      bossPhase: this.phase,
      adaptation: { ...this.adaptation },
      domainClashProgress:
        this.stage === 'DOMAIN_CLASH' ? this.domainClashProgress : undefined,
      domainClashTimeLeft:
        this.stage === 'DOMAIN_CLASH'
          ? this.domainClashActive
            ? this.domainClashTimer
            : this.domainClashWindowTimer
          : undefined,
      worldSlashTimeLeft:
        this.stage === 'WORLD_SLASH_QTE'
          ? Math.max(0, this.worldSlashDodgeTimer)
          : undefined,
      worldSlashChantIndex:
        this.stage === 'WORLD_SLASH_QTE' ? this.worldSlashChantIndex : undefined,
      finalCounterTimeLeft:
        this.stage === 'FINAL_COUNTER' ? this.finalCounterTimer : undefined,
      warningText: this.warningText,
      statusMessage: this.statusMessage,
    };
  }

  /**
   * Utility helper for external consumers needing current boss pose.
   */
  setPoseOverride(pose: BossPoseState): void {
    this.model.setPose(pose);
  }

  dispose(): void {
    this.model.dispose();
  }
}
