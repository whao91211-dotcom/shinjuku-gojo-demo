import type * as THREE from 'three';

/**
 * Recognized player gestures (camera MediaPipe or keyboard fallback).
 */
export type GestureType =
  | 'NONE'
  | 'INFINITY'
  | 'BLUE'
  | 'RED'
  | 'PURPLE_CHARGE'
  | 'PURPLE_FIRE'
  | 'UNLIMITED_VOID'
  | 'DASH_LEFT'
  | 'DASH_RIGHT';

/**
 * Castable cursed techniques.
 */
export type SpellType = 'BLUE' | 'RED' | 'PURPLE' | 'UNLIMITED_VOID';

/**
 * Single normalized 3D hand landmark from MediaPipe (x, y in [0, 1], z relative depth).
 */
export interface HandLandmark3D {
  x: number;
  y: number;
  z: number;
}

/**
 * Filtered hand tracking output for one detected hand.
 */
export interface TrackedHand {
  handedness: 'Left' | 'Right';
  landmarks: HandLandmark3D[];
  worldLandmarks?: HandLandmark3D[];
  score: number;
  /** Optional palm centroid in normalized image space. */
  palmCenter?: HandLandmark3D;
  /** Optional palm baseline length ||p9 - p0|| used for scale normalization. */
  palmScale?: number;
}

/**
 * Unified per-frame gesture recognition output consumed by GojoController,
 * FirstPersonHands, LockOnCamera, and SixEyesHUD.
 */
export interface GestureSnapshot {
  activeGesture: GestureType;
  /** Normalized charge / hold progress in [0, 1] for BLUE, RED, PURPLE, UNLIMITED_VOID. */
  chargeProgress: number;
  /** Fine-grain reticle offset in [-1, 1] x [-1, 1] derived from hand position or mouse. */
  aimOffset: { x: number; y: number };
  hands: TrackedHand[];
  /** Distance between two palms during Hollow Purple convergence (normalized screen units). */
  purpleChargeDistance: number;
  /** Whether Limitless: Infinity defensive barrier is currently held. */
  infinityActive: boolean;
  /** Monotonic timestamp in milliseconds (performance.now()). */
  timestamp: number;
  /** Optional raw pre-FSM gesture for HUD debug or visual feedback. */
  rawGesture?: GestureType;
  /** Input source that produced this snapshot. */
  source?: 'CAMERA' | 'KEYBOARD';
}

/**
 * Optional Web Speech API voice chant recognition event (+120% spell power buff).
 */
export interface VoiceChantEvent {
  keyword: string;
  spellHint: SpellType | 'ANY';
  multiplier: number;
  timestamp: number;
}

/**
 * Top-level Shinjuku battle flow state machine.
 */
export type GameStage =
  | 'TITLE'
  | 'PROLOGUE'
  | 'PHASE_1'
  | 'PHASE_2'
  | 'DOMAIN_CLASH'
  | 'VOID_STUN'
  | 'SHRINE_STORM'
  | 'PHASE_3'
  | 'WORLD_SLASH_QTE'
  | 'FINAL_COUNTER'
  | 'VICTORY'
  | 'DEFEAT';

/**
 * Phase 2 Mahoraga Wheel adaptation state on Sukuna.
 */
export interface AdaptationState {
  blueStacks: number;
  redStacks: number;
  adaptedBlue: boolean;
  adaptedRed: boolean;
  /** Cumulative wheel rotation angle in radians (rotates pi/4 per stack). */
  wheelAngle: number;
}

/**
 * Cooldown snapshot (seconds remaining; 0 means ready).
 */
export interface SpellCooldowns {
  blue: number;
  red: number;
  purple: number;
  domain: number;
  dash: number;
}

/**
 * Read-only HUD render snapshot pushed each frame to SixEyesHUD.
 */
export interface HudSnapshot {
  stage: GameStage;
  gojoHp: number;
  gojoMaxHp: number;
  cursedEnergy: number;
  maxCursedEnergy: number;
  energyExhausted: boolean;
  /** 0..100 Domain Expansion gauge. */
  domainGauge: number;
  infinityActive: boolean;

  bossHp: number;
  bossMaxHp: number;
  bossName: string;
  bossPhase: 1 | 2 | 3;
  adaptation: AdaptationState;

  activeGesture: GestureType;
  chargeProgress: number;
  cooldowns: SpellCooldowns;
  aimOffset: { x: number; y: number };

  /** Domain Clash QTE state (active during DOMAIN_CLASH). */
  domainClashProgress?: number;
  domainClashTimeLeft?: number;

  /** World Slash QTE state (active during WORLD_SLASH_QTE). */
  worldSlashTimeLeft?: number;
  worldSlashChantIndex?: number;

  /** Final counter window after dodging World Slash. */
  finalCounterTimeLeft?: number;

  /** Chapter 223 Prologue calibration guide state. */
  prologueStep?: number;
  prologuePrompt?: string;
  prologueProgress?: number;

  /** Voice chant & input mode status. */
  voiceEnabled: boolean;
  voiceListening: boolean;
  activeChantBuff?: VoiceChantEvent | null;
  cameraAvailable: boolean;
  controlMode: 'CAMERA' | 'KEYBOARD' | 'HYBRID';

  /** Transient combat warnings / prompts. */
  warningText?: string | null;
  statusMessage?: string | null;
  destroyedBlocks?: number;
  fps?: number;
}

/**
 * Physical force descriptor applied by Gojo's techniques onto DestructibleSystem.
 */
export interface DestructionForce {
  type: 'BLUE' | 'RED' | 'PURPLE';
  origin: THREE.Vector3;
  direction?: THREE.Vector3;
  radius: number;
  strength: number;
  dt: number;
}

/**
 * Procedural Web Audio cue identifiers for CursedAudioEngine.
 */
export type AudioCueType =
  | 'BLUE_CHARGE'
  | 'BLUE_CAST'
  | 'RED_CHARGE'
  | 'RED_CAST'
  | 'PURPLE_CHARGE'
  | 'PURPLE_FIRE'
  | 'INFINITY_BLOCK'
  | 'DASH'
  | 'DOMAIN_VOID'
  | 'DOMAIN_SHRINE'
  | 'DOMAIN_CLASH'
  | 'WHEEL_TURN'
  | 'SLASH'
  | 'WORLD_SLASH_CHANT'
  | 'WORLD_SLASH_CUT'
  | 'IMPACT'
  | 'VICTORY'
  | 'DEFEAT';

/**
 * Request payload for ImpactFrames (vertical brush calligraphy + B&W frames + hit-stop + shake).
 */
export interface ImpactBannerRequest {
  titleJp: string;
  titleZh: string;
  color: string;
  durationMs: number;
  impactFrames?: number;
  hitStopMs?: number;
  shakeIntensity?: number;
}

/**
 * High-level pose/animation state for SukunaBoss and BossModelAdapter.
 */
export type BossPoseState =
  | 'IDLE'
  | 'DASH'
  | 'SLASH'
  | 'DOMAIN_SIGN'
  | 'CHANT_WORLD_SLASH'
  | 'STAGGER'
  | 'DEFEATED';

/**
 * Hot-swappable 3D rig anchor contract shared by procedural Sukuna and external GLB/VRM models.
 */
export interface BossRigAnchors {
  root: THREE.Group;
  head: THREE.Object3D;
  torso: THREE.Object3D;
  leftHand: THREE.Object3D;
  rightHand: THREE.Object3D;
  wheelAnchor: THREE.Object3D;
  shrineAnchor: THREE.Object3D;
}

/**
 * Domain visual mode for DomainEnvironments.
 */
export type DomainVisualMode = 'SHINJUKU' | 'DOMAIN_CLASH' | 'UNLIMITED_VOID' | 'MALEVOLENT_SHRINE';
