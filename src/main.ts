import './style.css';
import * as THREE from 'three';

import { BATTLE_BALANCE } from './config/battleBalance';
import type {
  AudioCueType,
  DestructionForce,
  DomainVisualMode,
  GameStage,
  GestureSnapshot,
  GestureType,
  HudSnapshot,
  SpellType,
} from './types';

// Vision & First-Person Hands
import { WebcamManager } from './vision/WebcamManager';
import { HandTracker } from './vision/HandTracker';
import { GestureClassifier } from './vision/GestureClassifier';
import { VoiceChantManager } from './vision/VoiceChantManager';
import { FirstPersonHands } from './scene/FirstPersonHands';

// World, Destruction, Domain, Shaders & Post-Processing
import { DestructibleSystem } from './scene/DestructibleSystem';
import { ShinjukuCityBuilder } from './scene/ShinjukuCityBuilder';
import { DomainEnvironments } from './scene/DomainEnvironments';
import {
  createBlueOrbMaterial,
  createHollowPurpleMaterial,
  createInfinityBarrierMaterial,
  createRedOrbMaterial,
} from './vfx/Shaders';
import { PostProcessingPipeline } from './vfx/PostProcessing';

// Combat & Boss
import { LockOnCamera } from './combat/LockOnCamera';
import { BossModelAdapter } from './combat/BossModelAdapter';
import { SpellProjectiles } from './combat/SpellProjectiles';
import { GojoController, type GojoActionEvent } from './combat/GojoController';
import { SukunaBoss } from './combat/SukunaBoss';

// Presentation, Audio, Impact VFX, HUD & Prologue
import { CursedAudioEngine } from './audio/CursedAudioEngine';
import { IMPACT_BANNER_PRESETS, ImpactFrames } from './vfx/ImpactFrames';
import { SixEyesHUD } from './ui/SixEyesHUD';
import { PrologueDirector, type PrologueHudState } from './ui/PrologueDirector';

export interface ShinjukuDebugAPI {
  getStage: () => GameStage;
  getHudSnapshot: () => HudSnapshot;
  startPrologue: () => void;
  startPhase1: () => void;
  triggerPhase2: () => void;
  triggerDomainClash: () => void;
  triggerPhase3: () => void;
  triggerWorldSlash: () => void;
  triggerFinalCounter: () => void;
  triggerVictory: () => void;
  triggerDefeat: () => void;
  castSpell: (spell: SpellType) => void;
  dash: (dir?: -1 | 1) => void;
  setDomainMode: (mode: DomainVisualMode) => void;
  demoMahoragaAdaptation: () => void;
  demolishPrologueTower: () => void;
  getStats: () => {
    fps: number;
    destroyedBlocks: number;
    totalBlocks: number;
    activeProjectiles: number;
    cameraActive: boolean;
    handTrackerReady: boolean;
  };
}

declare global {
  interface Window {
    __SHINJUKU_DEBUG__?: ShinjukuDebugAPI;
  }
}

/**
 * Main application coordinator wiring Vision, Shinjuku World & Destruction,
 * Gojo vs 3-Phase Sukuna Combat, Procedural Audio, Impact Frames, Post-Processing,
 * and Six Eyes HUD into a unified 60fps experience.
 */
class ShinjukuGojoApp {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly postProcessing: PostProcessingPipeline;

  // World
  private readonly destructibles: DestructibleSystem;
  private readonly cityBuilder: ShinjukuCityBuilder;
  private readonly domainEnvironments: DomainEnvironments;
  private readonly firstPersonHands: FirstPersonHands;

  // Camera-attached Limitless: Infinity spatial distortion shield
  private readonly infinityBarrierMesh: THREE.Mesh;
  private readonly infinityBarrierMat: THREE.ShaderMaterial;
  private infinityBarrierOpacity = 0;
  private infinityImpactPulse = 0;

  // Combat
  private readonly lockOnCamera: LockOnCamera;
  private readonly bossModel: BossModelAdapter;
  private readonly spellProjectiles: SpellProjectiles;
  private readonly gojoController: GojoController;
  private readonly sukunaBoss: SukunaBoss;

  // Presentation & Audio
  private readonly audio: CursedAudioEngine;
  private readonly impactFrames: ImpactFrames;
  private readonly prologueDirector: PrologueDirector;
  private readonly hud: SixEyesHUD;

  // Vision & Voice
  private readonly webcam: WebcamManager;
  private readonly handTracker: HandTracker;
  private readonly gestureClassifier: GestureClassifier;
  private readonly voiceChant: VoiceChantManager;

  // Runtime state
  private cameraEnabled = false;
  private cameraStarting = false;
  private handTrackerInitPromise: Promise<boolean> | null = null;
  private prevCameraGesture: GestureType = 'NONE';

  private prologueTowerDemolished = false;
  private battleStartMs = 0;
  private titleOrbitAngle = 0.25;
  private shaderElapsedSec = 0;

  // Transient local status toast (e.g., camera/voice notifications)
  private localStatusText: string | null = null;
  private localStatusTimer = 0;

  // Timing & FPS
  private rafId = 0;
  private lastFrameMs = performance.now();
  private fpsAccumTime = 0;
  private fpsAccumFrames = 0;
  private currentFps = 60;
  private lastHudSnapshot: HudSnapshot;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpPlayerPos = new THREE.Vector3();
  private readonly tmpPlayerForward = new THREE.Vector3();
  private readonly tmpBossPos = new THREE.Vector3();
  private readonly tmpMuzzlePos = new THREE.Vector3();
  private readonly tmpAimDir = new THREE.Vector3();
  private readonly tmpAimPoint = new THREE.Vector3();
  private readonly tmpLookTarget = new THREE.Vector3();
  private readonly tmpScreenVec = new THREE.Vector3();

  private readonly onResizeBound: () => void;
  private readonly onFirstGestureBound: () => void;

  constructor() {
    const container = document.getElementById('canvas-container');
    if (!container) {
      throw new Error('Missing #canvas-container in index.html');
    }
    this.container = container;

    // 1. Core Three.js Renderer, Scene & Camera
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#090814');

    this.camera = new THREE.PerspectiveCamera(
      66,
      window.innerWidth / Math.max(1, window.innerHeight),
      0.1,
      1200,
    );
    // Attach camera to scene so FirstPersonHands, dash streaks, and Infinity shield render
    this.scene.add(this.camera);

    // 2. Post-Processing Pipeline (Bloom + Radial Pulse + Impact Frame + Domain Clash)
    this.postProcessing = new PostProcessingPipeline(
      this.renderer,
      this.scene,
      this.camera,
    );

    // 3. Procedural Shinjuku City, Real-Time Destruction & Domain Environments
    this.destructibles = new DestructibleSystem(this.scene);
    this.cityBuilder = new ShinjukuCityBuilder(this.scene, this.destructibles);
    this.domainEnvironments = new DomainEnvironments(this.scene, {
      cityGroup: this.cityBuilder.cityGroup,
      destructibleGroup: this.destructibles.group,
      skyMaterial: this.cityBuilder.skyMaterial,
      shinjukuLights: this.cityBuilder.lights,
      postProcessing: this.postProcessing,
      onShrineTintChange: (tint: number) => {
        this.cityBuilder.setShrineTint(tint);
        this.destructibles.setShrineTint(tint);
      },
    });

    // 4. First-Person 3D Glowing Cursed Hands & Limitless Infinity Shield
    this.firstPersonHands = new FirstPersonHands(this.camera);
    this.firstPersonHands.setVisible(false);

    this.infinityBarrierMat = createInfinityBarrierMaterial();
    this.infinityBarrierMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 2.9),
      this.infinityBarrierMat,
    );
    this.infinityBarrierMesh.position.set(0, -0.05, -1.75);
    this.infinityBarrierMesh.renderOrder = 25;
    this.infinityBarrierMesh.visible = false;
    this.camera.add(this.infinityBarrierMesh);

    // 5. Audio & Comic Impact Frames
    this.audio = new CursedAudioEngine();
    this.lockOnCamera = new LockOnCamera(this.camera);
    this.impactFrames = new ImpactFrames({
      onImpactModeChange: (mode) => {
        this.postProcessing.setImpactVisualMode(mode);
      },
      onCameraShake: (intensity) => {
        this.lockOnCamera.addShake(intensity);
      },
    });

    // 6. Combat Subsystems (Boss Model, Spell Projectiles, Gojo Controller, Sukuna Boss)
    this.bossModel = new BossModelAdapter();
    this.spellProjectiles = new SpellProjectiles(this.scene, {
      createBlueMaterial: createBlueOrbMaterial,
      createRedMaterial: createRedOrbMaterial,
      createPurpleMaterial: createHollowPurpleMaterial,
    });
    this.gojoController = new GojoController(true);
    this.sukunaBoss = new SukunaBoss(
      this.spellProjectiles,
      {
        onAudioCue: (cue) => this.audio.play(cue),
        onImpactBanner: (banner) => this.impactFrames.triggerBanner(banner),
        onDestructionForce: (force) => this.applyDestructionForce(force),
        onDomainModeChange: (mode) => this.applyDomainMode(mode),
        onStageChange: (stage, prevStage) => this.handleStageChange(stage, prevStage),
        onCameraShake: (intensity, durationSec) =>
          this.lockOnCamera.addShake(intensity, durationSec),
        onCameraChoreography: (opts) => this.lockOnCamera.triggerChoreography(opts),
        onShrineStormDamage: (damage) => this.handleShrineStormDamage(damage),
      },
      this.bossModel,
    );
    this.scene.add(this.sukunaBoss.getObject3D());

    // 7. Vision, Hand Tracker, Gesture Classifier & Optional Voice Chant
    this.webcam = new WebcamManager();
    this.handTracker = new HandTracker();
    this.gestureClassifier = new GestureClassifier();
    this.voiceChant = new VoiceChantManager();
    this.voiceChant.onChant((event) => {
      this.gojoController.applyVoiceChant(event);
      this.audio.play('IMPACT', 0.4);
      this.postProcessing.pulseScreenTint('#f5c84c', 0.16);
      this.setLocalStatus(`咏唱增幅 120%：「${event.keyword}」`, 2.2);
    });

    // 8. Chapter 223 Prologue Director
    this.prologueDirector = new PrologueDirector({
      onAudioCue: (cue) => this.audio.play(cue),
      onImpactBanner: (req) => this.impactFrames.triggerBanner(req),
      onCastDemoSpell: (spell) => this.handlePrologueDemoSpell(spell),
      onDemolishTargetTower: () => this.demolishPrologueTowerOnce(),
      onCameraCue: (cue) => this.handlePrologueCameraCue(cue),
      onComplete: (skipped) => this.startPhase1Battle(skipped),
    });

    // 9. Six Eyes HUD & UI Callbacks
    this.hud = new SixEyesHUD({
      onStartPrologue: () => {
        void this.audio.unlock();
        this.startPrologue();
      },
      onSkipPrologueStart: () => {
        void this.audio.unlock();
        this.startPhase1Battle(true);
      },
      onSkipActivePrologue: () => {
        void this.audio.unlock();
        this.prologueDirector.skip();
      },
      onToggleCamera: () => {
        void this.audio.unlock();
        void this.toggleCamera();
      },
      onToggleVoice: () => {
        void this.audio.unlock();
        this.toggleVoiceChant();
      },
      onToggleMute: () => {
        void this.audio.unlock();
        const muted = this.audio.toggleMute();
        this.hud.setMuted(muted);
      },
      onRetryPhase3: () => {
        void this.audio.unlock();
        this.retryPhase3();
      },
      onRestartFull: () => {
        void this.audio.unlock();
        this.startPrologue();
      },
    });
    this.hud.setMuted(this.audio.isMuted());

    // 10. Lifecycle Listeners & Initial Title Screen State
    this.onResizeBound = this.handleResize.bind(this);
    this.onFirstGestureBound = () => {
      void this.audio.unlock();
    };
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('pointerdown', this.onFirstGestureBound, { passive: true });
    window.addEventListener('keydown', this.onFirstGestureBound, { passive: true });

    this.enterTitleScreen();
    this.lastHudSnapshot = this.buildHudSnapshot(
      this.gojoController.mergeInput(null),
      this.prologueDirector.getHudState(),
    );
    this.hud.update(this.lastHudSnapshot);

    this.installDebugAPI();
    this.startLoop();
  }

  // ===========================================================================
  // Game Flow Transitions
  // ===========================================================================

  private enterTitleScreen(): void {
    this.prologueDirector.reset();
    this.spellProjectiles.clearAll();
    this.destructibles.reset();
    this.impactFrames.reset();
    this.gojoController.reset();
    this.lockOnCamera.reset();
    this.lockOnCamera.setPrologueMode(false);
    this.applyDomainMode('SHINJUKU');

    this.sukunaBoss.enterTitleMode();
    // Place Sukuna dramatically atop the landmark Shinjuku tower during Title orbit
    const towerPerch = this.cityBuilder.getPrologueTowerPerch();
    this.sukunaBoss.getObject3D().position.copy(towerPerch);
    this.firstPersonHands.setVisible(false);
    this.hud.setBattleStats(null);
  }

  private startPrologue(): void {
    this.spellProjectiles.clearAll();
    this.destructibles.reset();
    this.impactFrames.reset();
    this.gojoController.reset();
    this.lockOnCamera.reset();
    this.applyDomainMode('SHINJUKU');
    this.hud.setBattleStats(null);
    this.prologueTowerDemolished = false;

    const towerPerch = this.cityBuilder.getPrologueTowerPerch();
    const playerPerch = this.cityBuilder.getProloguePlayerPerch();

    this.sukunaBoss.enterPrologue(towerPerch);
    this.lockOnCamera.setPrologueMode(true, playerPerch, towerPerch);
    this.firstPersonHands.setVisible(true);
    this.prologueDirector.start();
  }

  private startPhase1Battle(skippedPrologue: boolean): void {
    this.prologueDirector.reset();
    this.spellProjectiles.clearAll();
    if (skippedPrologue) {
      this.destructibles.reset();
      this.impactFrames.reset();
    }
    this.gojoController.reset();
    this.lockOnCamera.setPrologueMode(false);
    this.applyDomainMode('SHINJUKU');
    this.firstPersonHands.setVisible(true);
    this.hud.setBattleStats(null);
    this.battleStartMs = performance.now();

    this.sukunaBoss.startPhase1Battle();
    if (skippedPrologue) {
      this.impactFrames.triggerBanner({
        titleJp: '新宿決戦 開幕',
        titleZh: '现代最强 vs 诅咒之王',
        color: '#5ce6ff',
        durationMs: 1450,
        impactFrames: 2,
        hitStopMs: 55,
        shakeIntensity: 0.45,
      });
    }
  }

  private retryPhase3(): void {
    this.prologueDirector.reset();
    this.spellProjectiles.clearAll();
    this.impactFrames.reset();
    this.gojoController.resetForPhase3Retry();
    this.lockOnCamera.reset();
    this.lockOnCamera.setPrologueMode(false);
    this.applyDomainMode('SHINJUKU');
    this.firstPersonHands.setVisible(true);
    this.hud.setBattleStats(null);
    this.battleStartMs = performance.now();

    this.sukunaBoss.retryPhase3();
  }

  private handleStageChange(stage: GameStage, _prevStage: GameStage): void {
    if (stage === 'VICTORY' || stage === 'DEFEAT') {
      const elapsedSec =
        this.battleStartMs > 0
          ? Math.max(1, (performance.now() - this.battleStartMs) / 1000)
          : 0;
      const gojoState = this.gojoController.getState(this.cameraEnabled);
      this.hud.setBattleStats({
        elapsedSec,
        destroyedBlocks: this.destructibles.getDestroyedBlockCount(),
        gojoHpRemaining: Math.round(gojoState.hp),
        controlMode: gojoState.controlMode,
      });

      if (stage === 'VICTORY') {
        this.postProcessing.triggerRadialPulse(0.9, { x: 0.5, y: 0.5 }, 0.014);
        this.postProcessing.pulseScreenTint('#5ce6ff', 0.28);
      } else {
        this.postProcessing.pulseScreenTint('#d91438', 0.38);
      }
    }
  }

  private handleShrineStormDamage(damage: number): void {
    if (this.gojoController.isInvulnerable()) return;
    // Limitless: Infinity mitigates part of Shrine Storm barrage
    const mitigated = this.gojoController.isInfinityActive()
      ? Math.max(1, Math.round(damage * 0.45))
      : damage;
    const died = this.gojoController.takeDamage(mitigated, false);
    this.postProcessing.pulseScreenTint('#d91438', 0.24);
    this.lockOnCamera.addShake(0.32, 0.16);
    if (died) {
      this.sukunaBoss.onGojoDefeated(false);
    }
  }

  private applyDomainMode(mode: DomainVisualMode): void {
    this.domainEnvironments.setMode(mode);
    this.audio.setDomainAmbience(mode);
  }

  private applyDestructionForce(force: DestructionForce): void {
    const result = this.destructibles.applyForce(force);
    // Bonus gravitational debris collision damage when Blue pulls chunks near Sukuna
    if (
      force.type === 'BLUE' &&
      result.vortexDebrisDamage > 0 &&
      this.sukunaBoss.getStage() !== 'PROLOGUE' &&
      this.sukunaBoss.getStage() !== 'TITLE'
    ) {
      this.sukunaBoss.getPosition(this.tmpBossPos);
      if (this.tmpBossPos.distanceTo(force.origin) < force.radius * 0.85) {
        this.sukunaBoss.applyPlayerSpellHit('BLUE', result.vortexDebrisDamage * 0.25);
      }
    }
  }

  // ===========================================================================
  // Prologue Handlers (Chapter 223 Rooftop Calibration)
  // ===========================================================================

  private handlePrologueDemoSpell(spell: 'BLUE' | 'RED' | 'PURPLE_200'): void {
    this.spawnPlayerSpellVisual(
      spell === 'PURPLE_200' ? 'PURPLE' : spell,
      spell === 'PURPLE_200' ? 2.0 : 1.0,
      spell === 'PURPLE_200',
      false,
    );
  }

  private demolishPrologueTowerOnce(): void {
    if (this.prologueTowerDemolished) return;
    this.prologueTowerDemolished = true;

    const towerId = this.cityBuilder.getPrologueTowerId();
    const towerPerch = this.cityBuilder.getPrologueTowerPerch();
    this.destructibles.demolishBuilding(towerId, towerPerch);

    this.postProcessing.triggerRadialPulse(1.05, { x: 0.5, y: 0.46 }, 0.018);
    this.postProcessing.pulseScreenTint('#b84dff', 0.35);
    this.lockOnCamera.addShake(1.2, 0.7);
  }

  private handlePrologueCameraCue(
    cue: 'ROOFTOP' | 'PURPLE_CHARGE' | 'TOWER_IMPACT' | 'COMBAT_DROP',
  ): void {
    if (cue === 'PURPLE_CHARGE') {
      this.lockOnCamera.triggerChoreography({
        fovDelta: -9,
        durationSec: 0.9,
      });
    } else if (cue === 'TOWER_IMPACT') {
      this.lockOnCamera.triggerChoreography({
        fovDelta: 12,
        durationSec: 0.65,
        timeScale: 0.48,
      });
    } else if (cue === 'COMBAT_DROP') {
      this.lockOnCamera.setPrologueMode(false);
    }
  }

  // ===========================================================================
  // Webcam, Hand Tracking & Optional Voice Chant Controls
  // ===========================================================================

  private async toggleCamera(): Promise<void> {
    if (this.cameraStarting) return;

    if (this.cameraEnabled) {
      this.webcam.stop();
      this.gestureClassifier.reset();
      this.handTracker.resetFilters();
      this.cameraEnabled = false;
      this.hud.setCameraStream(null);
      this.setLocalStatus('已关闭摄像头，切换至键盘/鼠标操控。', 2.4);
      return;
    }

    this.cameraStarting = true;
    this.setLocalStatus('正在启动摄像头与 MediaPipe 手势引擎…', 3.0);

    const started = await this.webcam.start();
    if (!started) {
      this.cameraStarting = false;
      this.cameraEnabled = false;
      this.hud.setCameraStream(null);
      this.setLocalStatus(
        this.webcam.getLastError() ?? '未检测到可用摄像头，已保持键盘保底模式。',
        3.5,
      );
      return;
    }

    this.cameraEnabled = true;
    this.hud.setCameraStream(this.webcam.getStream());

    if (!this.handTracker.isReady()) {
      if (!this.handTrackerInitPromise) {
        this.handTrackerInitPromise = this.handTracker.init();
      }
      const ready = await this.handTrackerInitPromise;
      if (!ready) {
        this.setLocalStatus(
          `手势模型加载失败，可继续使用键盘操控 (${this.handTracker.getLastError() ?? 'offline'})`,
          4.0,
        );
      } else {
        this.setLocalStatus('摄像头手势引擎已就绪！张掌不可侵 / 抓握苍 / 食指赫', 3.2);
      }
    } else {
      this.setLocalStatus('摄像头手势引擎已重新开启！', 2.2);
    }

    this.cameraStarting = false;
  }

  private toggleVoiceChant(): void {
    if (!this.voiceChant.isSupported()) {
      this.setLocalStatus('当前浏览器不支持 Web Speech API 语音咏唱。', 3.0);
      return;
    }
    const enabled = this.voiceChant.toggle();
    this.setLocalStatus(
      enabled
        ? '语音咏唱已开启！喊出「苍 / 赫 / 茈 / 无量空处 / 会赢的」触发 120% 增幅'
        : '已关闭语音咏唱。',
      2.8,
    );
  }

  private setLocalStatus(text: string, durationSec: number): void {
    this.localStatusText = text;
    this.localStatusTimer = durationSec;
  }

  // ===========================================================================
  // Gojo Action Dispatch
  // ===========================================================================

  private dispatchGojoActions(actions: GojoActionEvent[], stage: GameStage): void {
    for (const action of actions) {
      switch (action.type) {
        case 'INFINITY_START':
          this.audio.play('INFINITY_BLOCK', 0.45);
          break;

        case 'INFINITY_END':
          break;

        case 'ENERGY_EXHAUSTED':
          this.setLocalStatus('咒力枯竭！2 秒内无法维持不可侵与施法！', 2.0);
          this.postProcessing.pulseScreenTint('#ff2e55', 0.22);
          break;

        case 'DASH': {
          this.lockOnCamera.triggerDash(action.direction);
          this.audio.play('DASH');
          this.postProcessing.pulseScreenTint('#5ce6ff', 0.18);
          this.postProcessing.pulseChromaticAberration(0.008);

          // Cancel any telegraphed close-range Cleave when Gojo teleports away
          const dodgedCleave = this.spellProjectiles.cancelActiveCleaves();
          if (dodgedCleave) {
            this.gojoController.onPerfectDashDodge();
            this.setLocalStatus('极限瞬移闪避「捌」！咒力与领域槽回复！', 1.8);
          }

          this.sukunaBoss.onPlayerDash(action.direction);
          break;
        }

        case 'CAST_BLUE': {
          this.spawnPlayerSpellVisual('BLUE', action.powerMultiplier, false, action.isChantBoosted);
          if (stage === 'PROLOGUE') {
            this.prologueDirector.notifySpellCast('BLUE', true);
          } else {
            this.sukunaBoss.onPlayerCastSpell('BLUE', action.powerMultiplier, action.isChantBoosted);
          }
          break;
        }

        case 'CAST_RED': {
          this.spawnPlayerSpellVisual('RED', action.powerMultiplier, false, action.isChantBoosted);
          if (stage === 'PROLOGUE') {
            this.prologueDirector.notifySpellCast('RED', true);
          } else {
            this.sukunaBoss.onPlayerCastSpell('RED', action.powerMultiplier, action.isChantBoosted);
          }
          break;
        }

        case 'CAST_PURPLE': {
          const isPrologue200 = stage === 'PROLOGUE';
          this.spawnPlayerSpellVisual(
            'PURPLE',
            isPrologue200 ? 2.0 : action.powerMultiplier,
            isPrologue200,
            action.isChantBoosted,
          );
          if (isPrologue200) {
            this.prologueDirector.notifySpellCast('PURPLE', true);
          } else {
            this.sukunaBoss.onPlayerCastSpell(
              'PURPLE',
              action.powerMultiplier,
              action.isChantBoosted,
            );
          }
          break;
        }

        case 'CAST_UNLIMITED_VOID': {
          this.audio.play('DOMAIN_VOID');
          this.postProcessing.triggerRadialPulse(0.88, { x: 0.5, y: 0.5 }, 0.015);
          this.postProcessing.pulseScreenTint('#5ce6ff', 0.25);
          if (stage !== 'DOMAIN_CLASH') {
            this.impactFrames.triggerBanner(IMPACT_BANNER_PRESETS.UNLIMITED_VOID);
          }
          this.sukunaBoss.onPlayerCastSpell(
            'UNLIMITED_VOID',
            action.powerMultiplier,
            action.isChantBoosted,
          );
          break;
        }
      }
    }
  }

  private spawnPlayerSpellVisual(
    spell: 'BLUE' | 'RED' | 'PURPLE',
    powerMultiplier: number,
    isPrologue200: boolean,
    isChantBoosted: boolean,
  ): void {
    const stage = this.sukunaBoss.getStage();
    this.sukunaBoss.getPosition(this.tmpBossPos);

    const origin =
      spell === 'PURPLE'
        ? this.lockOnCamera.getMuzzlePosition('center', this.tmpMuzzlePos)
        : this.firstPersonHands.getCastOriginWorldPosition(this.tmpMuzzlePos);

    let aimDir: THREE.Vector3;
    if (isPrologue200) {
      const targetTowerCenter = this.cityBuilder.getPrologueTowerPerch().clone();
      targetTowerCenter.y -= 10;
      aimDir = targetTowerCenter.sub(origin).normalize();
    } else if (stage === 'PROLOGUE') {
      aimDir = this.lockOnCamera.getAimDirection(this.tmpAimDir);
    } else {
      // Softly magnetize toward Sukuna while still honoring hand/mouse aimOffset
      const rawAimPoint = this.lockOnCamera.getAimWorldPoint(32, this.tmpAimPoint);
      const bossAimTarget = this.tmpBossPos.clone();
      bossAimTarget.y += 2.2;
      rawAimPoint.lerp(bossAimTarget, 0.52);
      aimDir = rawAimPoint.sub(origin).normalize();
    }

    if (spell === 'BLUE') {
      const hoverTarget = this.tmpBossPos.clone();
      hoverTarget.y += 2.4;
      if (stage === 'PROLOGUE') {
        hoverTarget.copy(origin).addScaledVector(aimDir, 26);
      }
      this.spellProjectiles.spawnBlue(origin, aimDir, powerMultiplier, hoverTarget);
      this.audio.play('BLUE_CAST', isChantBoosted ? 1.15 : 1.0);
      this.postProcessing.pulseScreenTint('#1e90ff', 0.14);
      if (stage !== 'PROLOGUE') {
        this.impactFrames.triggerBanner(IMPACT_BANNER_PRESETS.BLUE);
      }
    } else if (spell === 'RED') {
      this.spellProjectiles.spawnRed(origin, aimDir, powerMultiplier);
      this.audio.play('RED_CAST', isChantBoosted ? 1.15 : 1.0);
      this.postProcessing.triggerRadialPulse(0.68, { x: 0.5, y: 0.5 }, 0.011);
      this.postProcessing.pulseScreenTint('#ff2e55', 0.18);
      if (stage !== 'PROLOGUE') {
        this.impactFrames.triggerBanner(IMPACT_BANNER_PRESETS.RED);
      }
    } else {
      this.spellProjectiles.spawnPurple(origin, aimDir, powerMultiplier, isPrologue200);
      this.audio.play('PURPLE_FIRE', isPrologue200 ? 1.25 : 1.05);
      this.postProcessing.triggerRadialPulse(
        isPrologue200 ? 1.0 : 0.9,
        { x: 0.5, y: 0.5 },
        0.016,
      );
      this.postProcessing.pulseScreenTint('#b84dff', 0.24);
      if (!isPrologue200) {
        this.impactFrames.triggerBanner(IMPACT_BANNER_PRESETS.PURPLE);
      }
    }
  }

  // ===========================================================================
  // Main 60fps Game Loop
  // ===========================================================================

  private startLoop(): void {
    const tick = (nowMs: number): void => {
      this.rafId = requestAnimationFrame(tick);

      const rawDt = Math.min(0.05, Math.max(0.001, (nowMs - this.lastFrameMs) / 1000));
      this.lastFrameMs = nowMs;

      // Update smoothed FPS readout
      this.fpsAccumTime += rawDt;
      this.fpsAccumFrames += 1;
      if (this.fpsAccumTime >= 0.4) {
        this.currentFps = Math.round(this.fpsAccumFrames / this.fpsAccumTime);
        this.fpsAccumTime = 0;
        this.fpsAccumFrames = 0;
      }

      if (this.localStatusTimer > 0) {
        this.localStatusTimer = Math.max(0, this.localStatusTimer - rawDt);
        if (this.localStatusTimer <= 0) {
          this.localStatusText = null;
        }
      }

      // 1. Vision & Gesture Perception (runs even during hit-stop for responsive HUD)
      const cameraSnapshot = this.pollCameraGestures(nowMs);
      const snapshot = this.gojoController.mergeInput(cameraSnapshot);

      // Play subtle audio cues when player starts charging a hand gesture
      this.handleGestureChargeAudio(snapshot);

      // 2. Impact Frames & Hit-Stop Time Scaling
      const simDt = this.impactFrames.update(rawDt);
      const timeScale = this.lockOnCamera.getTimeScale();
      const combatDt = simDt * timeScale;
      this.shaderElapsedSec += simDt;

      const stage = this.sukunaBoss.getStage();

      // 3. Stage-Specific Simulation
      let prologueState: PrologueHudState = this.prologueDirector.getHudState();

      if (stage === 'TITLE') {
        this.updateTitleShowcase(simDt);
      } else {
        if (stage === 'PROLOGUE' && this.prologueDirector.isActive()) {
          prologueState = this.prologueDirector.update(simDt, snapshot);
        }

        // Gojo player controller (CE, cooldowns, Infinity, Dash, Spell triggers)
        const actions = this.gojoController.update(combatDt, snapshot, stage);
        this.dispatchGojoActions(actions, stage);

        // Lock-on camera tracking Sukuna + hand/mouse aim offset
        this.sukunaBoss.getPosition(this.tmpBossPos);
        this.lockOnCamera.update(simDt, this.tmpBossPos, snapshot.aimOffset);

        this.lockOnCamera.getCameraPosition(this.tmpPlayerPos);
        this.lockOnCamera.getForwardDirection(this.tmpPlayerForward);

        // Spell projectiles & collision resolution
        this.spellProjectiles.update(combatDt, {
          playerPos: this.tmpPlayerPos,
          playerForward: this.tmpPlayerForward,
          playerInfinityActive: this.gojoController.isInfinityActive(),
          playerInvulnerable: this.gojoController.isInvulnerable(),
          bossPos: this.tmpBossPos,
          bossHitRadius: 3.4,
          onBossHit: (spell, damage, knockbackDir) => {
            if (this.sukunaBoss.getStage() === 'PROLOGUE') return;
            this.sukunaBoss.applyPlayerSpellHit(spell, damage, knockbackDir);
            if (spell === 'RED') {
              this.postProcessing.triggerRadialPulse(0.6, { x: 0.5, y: 0.5 }, 0.01);
            } else if (spell === 'PURPLE') {
              this.postProcessing.triggerRadialPulse(0.95, { x: 0.5, y: 0.5 }, 0.016);
            }
          },
          onPlayerHit: (attack, damage, bypassesInfinity) => {
            if (!bypassesInfinity && this.gojoController.isInfinityActive()) return;
            const died = this.gojoController.takeDamage(damage, bypassesInfinity);
            this.lockOnCamera.addShake(attack === 'WORLD_SLASH' ? 1.3 : 0.65, 0.45);
            this.postProcessing.pulseScreenTint('#d91438', attack === 'WORLD_SLASH' ? 0.55 : 0.3);
            this.postProcessing.pulseChromaticAberration(0.014);
            if (died || attack === 'WORLD_SLASH') {
              this.sukunaBoss.onGojoDefeated(attack === 'WORLD_SLASH');
            }
          },
          onPlayerInfinityBlock: (hitPos) => {
            const perfect = this.gojoController.onInfinityBlock();
            this.pulseInfinityBarrier(hitPos);
            this.postProcessing.pulseScreenTint('#5ce6ff', perfect ? 0.22 : 0.1);
            if (perfect) {
              this.setLocalStatus('完美不可侵！咒力与领域槽回复！', 1.6);
            }
          },
          onPlayerPerfectDodge: (_attack) => {
            this.gojoController.onPerfectDashDodge();
            this.postProcessing.pulseScreenTint('#5ce6ff', 0.2);
          },
          onWorldSlashDodged: () => {
            this.gojoController.onPerfectDashDodge();
            this.sukunaBoss.onWorldSlashDodged();
            this.postProcessing.triggerRadialPulse(0.85, { x: 0.5, y: 0.5 }, 0.015);
          },
          onProloguePurpleImpact: () => {
            this.demolishPrologueTowerOnce();
          },
          onDestructionForce: (force) => this.applyDestructionForce(force),
          onAudioCue: (cue) => this.audio.play(cue),
        });

        // Sukuna 3-Phase Boss AI & Animation
        const activeChantBuff = this.gojoController.getState(this.cameraEnabled).activeChantBuff;
        this.sukunaBoss.update(combatDt, {
          playerPos: this.tmpPlayerPos,
          playerForward: this.tmpPlayerForward,
          playerInfinityActive: this.gojoController.isInfinityActive(),
          playerInvulnerable: this.gojoController.isInvulnerable(),
          playerHoldingVoid: snapshot.activeGesture === 'UNLIMITED_VOID',
          playerChantActive: Boolean(activeChantBuff),
        });
      }

      // 4. World, Destruction, Domain, First-Person Hands & Post-Processing Updates
      const bossHud = this.sukunaBoss.getHudState();
      const cursedIntensity =
        stage === 'DOMAIN_CLASH' || stage === 'WORLD_SLASH_QTE'
          ? 1.0
          : stage === 'PHASE_2' || stage === 'PHASE_3'
            ? 0.65
            : 0.35;

      this.cityBuilder.update(simDt, cursedIntensity);
      this.destructibles.update(combatDt);

      this.sukunaBoss.getPosition(this.tmpBossPos);
      this.lockOnCamera.getCameraPosition(this.tmpPlayerPos);
      this.domainEnvironments.setAnchorPosition(this.tmpBossPos, this.tmpPlayerPos);
      if (typeof bossHud.domainClashProgress === 'number') {
        this.domainEnvironments.setClashProgress(bossHud.domainClashProgress);
      }
      this.domainEnvironments.update(simDt);

      if (stage !== 'TITLE') {
        this.firstPersonHands.update(simDt, snapshot);
      }

      this.updateInfinityBarrierVisual(simDt);
      this.postProcessing.update(rawDt);

      // 5. Push Consolidated Snapshot to Six Eyes HUD
      this.lastHudSnapshot = this.buildHudSnapshot(snapshot, prologueState);
      this.hud.update(this.lastHudSnapshot);

      // 6. Render WebGL Frame via EffectComposer
      this.postProcessing.render();
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private pollCameraGestures(nowMs: number): GestureSnapshot | null {
    if (!this.cameraEnabled || !this.webcam.isActive()) {
      return null;
    }
    const video = this.webcam.getVideoElement();
    if (!video || !this.handTracker.isReady()) {
      return null;
    }

    const hands = this.handTracker.detect(video, nowMs);
    const snapshot = this.gestureClassifier.update(hands, nowMs);

    // Draw mirrored hand skeleton onto SixEyesHUD collapsible PIP canvas
    const pipCanvas = this.hud.getPipCanvas();
    this.webcam.drawPipOverlay(pipCanvas, hands, {
      drawVideo: false, // <video> element sits behind canvas in SixEyesHUD PIP
      activeGesture: snapshot.activeGesture,
      chargeProgress: snapshot.chargeProgress,
      landmarksAlreadyMirrored: true,
    });

    return snapshot;
  }

  private handleGestureChargeAudio(snapshot: GestureSnapshot): void {
    const g = snapshot.activeGesture;
    if (g !== this.prevCameraGesture) {
      if (g === 'BLUE' && snapshot.source === 'CAMERA') {
        this.audio.play('BLUE_CHARGE', 0.7);
      } else if (g === 'RED' && snapshot.source === 'CAMERA') {
        this.audio.play('RED_CHARGE', 0.7);
      } else if (g === 'PURPLE_CHARGE') {
        this.audio.play('PURPLE_CHARGE', 0.9);
      }
      this.prevCameraGesture = g;
    }
  }

  private updateTitleShowcase(dt: number): void {
    this.titleOrbitAngle += dt * 0.14;
    const towerPerch = this.cityBuilder.getPrologueTowerPerch();
    const radius = 64;
    const camX = Math.sin(this.titleOrbitAngle) * radius;
    const camZ = Math.cos(this.titleOrbitAngle) * radius - 22;
    const camY = 30 + Math.sin(this.titleOrbitAngle * 0.7) * 5;

    this.camera.position.set(camX, camY, camZ);
    this.tmpLookTarget.set(towerPerch.x, towerPerch.y - 6, towerPerch.z);
    this.camera.lookAt(this.tmpLookTarget);

    this.bossModel.update(dt);
  }

  private pulseInfinityBarrier(hitWorldPos: THREE.Vector3): void {
    this.infinityImpactPulse = 1.0;
    this.tmpScreenVec.copy(hitWorldPos).project(this.camera);
    const u = THREE.MathUtils.clamp(this.tmpScreenVec.x * 0.5 + 0.5, 0.12, 0.88);
    const v = THREE.MathUtils.clamp(this.tmpScreenVec.y * 0.5 + 0.5, 0.12, 0.88);
    (this.infinityBarrierMat.uniforms.uImpactPoint.value as THREE.Vector2).set(u, v);
  }

  private updateInfinityBarrierVisual(dt: number): void {
    const targetOpacity =
      this.gojoController.isInfinityActive() && this.sukunaBoss.getStage() !== 'TITLE'
        ? 0.55
        : 0;
    this.infinityBarrierOpacity = THREE.MathUtils.lerp(
      this.infinityBarrierOpacity,
      targetOpacity,
      Math.min(1, dt * 12),
    );
    this.infinityImpactPulse = Math.max(0, this.infinityImpactPulse - dt * 3.4);

    this.infinityBarrierMesh.visible = this.infinityBarrierOpacity > 0.015;
    if (this.infinityBarrierMesh.visible) {
      this.infinityBarrierMat.uniforms.uTime.value = this.shaderElapsedSec;
      this.infinityBarrierMat.uniforms.uOpacity.value = this.infinityBarrierOpacity;
      this.infinityBarrierMat.uniforms.uImpactPulse.value = this.infinityImpactPulse;
    }
  }

  private buildHudSnapshot(
    gesture: GestureSnapshot,
    prologue: PrologueHudState,
  ): HudSnapshot {
    const gojo = this.gojoController.getState(this.cameraEnabled);
    const boss = this.sukunaBoss.getHudState();

    const statusMessage =
      this.localStatusText ??
      (prologue.active ? prologue.statusMessage : null) ??
      boss.statusMessage;

    return {
      stage: boss.stage,
      gojoHp: gojo.hp,
      gojoMaxHp: gojo.maxHp,
      cursedEnergy: gojo.cursedEnergy,
      maxCursedEnergy: gojo.maxCursedEnergy,
      energyExhausted: gojo.energyExhausted,
      domainGauge: gojo.domainGauge,
      infinityActive: gojo.infinityActive,

      bossHp: boss.bossHp,
      bossMaxHp: boss.bossMaxHp,
      bossName: boss.bossName,
      bossPhase: boss.bossPhase,
      adaptation: boss.adaptation,

      activeGesture: gesture.activeGesture,
      chargeProgress: gesture.chargeProgress,
      cooldowns: gojo.cooldowns,
      aimOffset: gesture.aimOffset,

      domainClashProgress: boss.domainClashProgress,
      domainClashTimeLeft: boss.domainClashTimeLeft,
      worldSlashTimeLeft: boss.worldSlashTimeLeft,
      worldSlashChantIndex: boss.worldSlashChantIndex,
      finalCounterTimeLeft: boss.finalCounterTimeLeft,

      prologueStep: prologue.active ? prologue.prologueStep : undefined,
      prologuePrompt: prologue.active ? prologue.prologuePrompt : undefined,
      prologueProgress: prologue.active ? prologue.prologueProgress : undefined,

      voiceEnabled: this.voiceChant.isEnabled(),
      voiceListening: this.voiceChant.isListening(),
      activeChantBuff: gojo.activeChantBuff,
      cameraAvailable: this.cameraEnabled,
      controlMode: gojo.controlMode,

      warningText: boss.warningText,
      statusMessage,
      destroyedBlocks: this.destructibles.getDestroyedBlockCount(),
      fps: this.currentFps,
    };
  }

  private handleResize(): void {
    const w = window.innerWidth;
    const h = Math.max(1, window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.postProcessing.resize(w, h);
  }

  // ===========================================================================
  // Dev & Verification Helper (window.__SHINJUKU_DEBUG__)
  // ===========================================================================

  private installDebugAPI(): void {
    const api: ShinjukuDebugAPI = {
      getStage: () => this.sukunaBoss.getStage(),
      getHudSnapshot: () => this.lastHudSnapshot,
      startPrologue: () => this.startPrologue(),
      startPhase1: () => this.startPhase1Battle(true),
      triggerPhase2: () => {
        if (this.sukunaBoss.getStage() === 'TITLE' || this.sukunaBoss.getStage() === 'PROLOGUE') {
          this.startPhase1Battle(true);
        }
        const bossHud = this.sukunaBoss.getHudState();
        const targetHp = BATTLE_BALANCE.sukuna.maxHp * BATTLE_BALANCE.sukuna.phase2ThresholdRatio;
        const delta = Math.max(0, bossHud.bossHp - targetHp + 15);
        if (delta > 0) {
          this.sukunaBoss.applyPlayerSpellHit('PURPLE', delta);
        }
      },
      triggerDomainClash: () => {
        api.triggerPhase2();
        // Advance boss timers slightly until DOMAIN_CLASH fires
        this.lockOnCamera.getCameraPosition(this.tmpPlayerPos);
        this.lockOnCamera.getForwardDirection(this.tmpPlayerForward);
        for (let i = 0; i < 60 && this.sukunaBoss.getStage() === 'PHASE_2'; i++) {
          this.sukunaBoss.update(0.1, {
            playerPos: this.tmpPlayerPos,
            playerForward: this.tmpPlayerForward,
            playerInfinityActive: false,
            playerInvulnerable: true,
          });
        }
      },
      triggerPhase3: () => this.retryPhase3(),
      triggerWorldSlash: () => {
        if (this.sukunaBoss.getStage() !== 'PHASE_3') {
          this.retryPhase3();
        }
        this.lockOnCamera.getCameraPosition(this.tmpPlayerPos);
        this.lockOnCamera.getForwardDirection(this.tmpPlayerForward);
        for (let i = 0; i < 40 && this.sukunaBoss.getStage() === 'PHASE_3'; i++) {
          this.sukunaBoss.update(0.1, {
            playerPos: this.tmpPlayerPos,
            playerForward: this.tmpPlayerForward,
            playerInfinityActive: false,
            playerInvulnerable: true,
          });
        }
      },
      triggerFinalCounter: () => {
        api.triggerWorldSlash();
        // Fast-forward through chants until dodge window & trigger dodge
        this.lockOnCamera.getCameraPosition(this.tmpPlayerPos);
        this.lockOnCamera.getForwardDirection(this.tmpPlayerForward);
        for (let i = 0; i < 30 && this.sukunaBoss.getStage() === 'WORLD_SLASH_QTE'; i++) {
          this.sukunaBoss.update(0.1, {
            playerPos: this.tmpPlayerPos,
            playerForward: this.tmpPlayerForward,
            playerInfinityActive: false,
            playerInvulnerable: true,
          });
        }
        this.sukunaBoss.onWorldSlashDodged();
      },
      triggerVictory: () => {
        api.triggerFinalCounter();
        this.spawnPlayerSpellVisual('PURPLE', 1.2, false, true);
        this.sukunaBoss.onPlayerCastSpell('PURPLE', 1.2, true);
      },
      triggerDefeat: () => {
        const curStage = this.sukunaBoss.getStage();
        if (curStage === 'TITLE' || curStage === 'VICTORY') {
          this.retryPhase3();
        }
        this.sukunaBoss.onGojoDefeated(true);
      },
      castSpell: (spell: SpellType) => {
        const stage = this.sukunaBoss.getStage();
        if (spell === 'UNLIMITED_VOID') {
          this.dispatchGojoActions(
            [{ type: 'CAST_UNLIMITED_VOID', powerMultiplier: 1.2, isChantBoosted: false }],
            stage,
          );
        } else {
          const eventType =
            spell === 'BLUE' ? 'CAST_BLUE' : spell === 'RED' ? 'CAST_RED' : 'CAST_PURPLE';
          this.dispatchGojoActions(
            [{ type: eventType, powerMultiplier: 1.0, isChantBoosted: false }],
            stage,
          );
        }
      },
      dash: (dir: -1 | 1 = 1) => {
        this.dispatchGojoActions([{ type: 'DASH', direction: dir }], this.sukunaBoss.getStage());
      },
      setDomainMode: (mode: DomainVisualMode) => this.applyDomainMode(mode),
      demoMahoragaAdaptation: () => {
        api.triggerPhase2();
        for (let i = 0; i < BATTLE_BALANCE.sukuna.adaptation.maxStacks; i++) {
          this.sukunaBoss.applyPlayerSpellHit('BLUE', 10);
        }
      },
      demolishPrologueTower: () => {
        this.prologueTowerDemolished = false;
        this.demolishPrologueTowerOnce();
      },
      getStats: () => ({
        fps: this.currentFps,
        destroyedBlocks: this.destructibles.getDestroyedBlockCount(),
        totalBlocks: this.destructibles.getTotalBlockCount(),
        activeProjectiles: this.spellProjectiles.getActiveCount(),
        cameraActive: this.cameraEnabled,
        handTrackerReady: this.handTracker.isReady(),
      }),
    };

    window.__SHINJUKU_DEBUG__ = api;
  }

  public dispose(): void {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('pointerdown', this.onFirstGestureBound);
    window.removeEventListener('keydown', this.onFirstGestureBound);

    this.webcam.dispose();
    this.handTracker.dispose();
    this.voiceChant.dispose();
    this.hud.dispose();
    this.impactFrames.dispose();
    this.audio.dispose();
    this.gojoController.dispose();
    this.sukunaBoss.dispose();
    this.spellProjectiles.dispose();
    this.lockOnCamera.dispose();
    this.firstPersonHands.dispose();
    this.domainEnvironments.dispose();
    this.cityBuilder.dispose();
    this.destructibles.dispose();
    this.postProcessing.dispose();

    this.infinityBarrierMesh.geometry.dispose();
    this.infinityBarrierMat.dispose();
    this.renderer.dispose();
  }
}

new ShinjukuGojoApp();
