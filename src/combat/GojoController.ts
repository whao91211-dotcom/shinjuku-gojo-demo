import { BATTLE_BALANCE } from '../config/battleBalance';
import type {
  GameStage,
  GestureSnapshot,
  GestureType,
  SpellCooldowns,
  SpellType,
  VoiceChantEvent,
} from '../types';

export type GojoActionEvent =
  | {
      type: 'CAST_BLUE' | 'CAST_RED' | 'CAST_PURPLE' | 'CAST_UNLIMITED_VOID';
      powerMultiplier: number;
      isChantBoosted: boolean;
      chantKeyword?: string;
    }
  | {
      type: 'DASH';
      direction: -1 | 1;
    }
  | {
      type: 'INFINITY_START' | 'INFINITY_END' | 'ENERGY_EXHAUSTED';
    };

export interface GojoStateSnapshot {
  hp: number;
  maxHp: number;
  cursedEnergy: number;
  maxCursedEnergy: number;
  energyExhausted: boolean;
  domainGauge: number;
  infinityActive: boolean;
  isInvulnerable: boolean;
  cooldowns: SpellCooldowns;
  activeChantBuff: VoiceChantEvent | null;
  controlMode: 'CAMERA' | 'KEYBOARD' | 'HYBRID';
}

/**
 * Gojo Satoru player combat state, Cursed Energy / Limitless economy,
 * RCT out-of-combat auto-regen, dash I-frames, voice-chant 1.2x buff,
 * and full keyboard/mouse fallback controller.
 *
 * Keyboard Fallback Controls:
 *  - Space (hold): Limitless: Infinity
 *  - Q: Lapse Blue
 *  - E: Reversal Red
 *  - R: Hollow Purple
 *  - F: Domain Expansion: Unlimited Void
 *  - A / D / Shift: High-speed Orbit Teleport Dash Left/Right
 *  - Mouse move: Fine-tune aim reticle offset
 */
export class GojoController {
  private hp: number = BATTLE_BALANCE.gojo.maxHp;
  private readonly maxHp: number = BATTLE_BALANCE.gojo.maxHp;
  private cursedEnergy: number = BATTLE_BALANCE.gojo.maxCursedEnergy;
  private readonly maxCursedEnergy: number = BATTLE_BALANCE.gojo.maxCursedEnergy;
  private domainGauge = 35;

  private energyExhausted = false;
  private exhaustedTimer = 0;

  private infinityActive = false;
  private infinityActivatedAtSec = -999;
  private elapsedSec = 0;

  // Dash invulnerability & RCT out-of-combat regen
  private dashInvulnTimer = 0;
  private timeSinceLastHit = 10;

  private readonly cooldowns: SpellCooldowns = {
    blue: 0,
    red: 0,
    purple: 0,
    domain: 0,
    dash: 0,
  };

  // Edge detection for discrete gesture triggers
  private prevGesture: GestureType = 'NONE';
  private purpleFiredThisGesture = false;
  private blueFiredThisGesture = false;
  private redFiredThisGesture = false;
  private voidFiredThisGesture = false;

  // Optional Voice Chant 1.2x buff
  private activeChantBuff: VoiceChantEvent | null = null;

  // Keyboard & Mouse fallback state
  private readonly pressedKeys = new Set<string>();
  private queuedKeyGesture: GestureType | null = null;
  private lastDashDir: -1 | 1 = 1;
  private readonly mouseAim = { x: 0, y: 0 };
  private lastMouseMoveMs = 0;
  private lastKeyboardEventMs = 0;
  private lastCameraHandMs = 0;

  private readonly handleKeyDownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyUpBound: (e: KeyboardEvent) => void;
  private readonly handleMouseMoveBound: (e: MouseEvent) => void;
  private readonly handleBlurBound: () => void;

  constructor(attachWindowListeners = true) {
    this.handleKeyDownBound = this.onKeyDown.bind(this);
    this.handleKeyUpBound = this.onKeyUp.bind(this);
    this.handleMouseMoveBound = this.onMouseMove.bind(this);
    this.handleBlurBound = this.onWindowBlur.bind(this);

    if (attachWindowListeners && typeof window !== 'undefined') {
      window.addEventListener('keydown', this.handleKeyDownBound);
      window.addEventListener('keyup', this.handleKeyUpBound);
      window.addEventListener('mousemove', this.handleMouseMoveBound);
      window.addEventListener('blur', this.handleBlurBound);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    // Ignore typing in input fields
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;

    const code = e.code;
    if (code === 'Space') {
      e.preventDefault();
    }

    const isFreshPress = !this.pressedKeys.has(code);
    this.pressedKeys.add(code);
    this.lastKeyboardEventMs = performance.now();

    if (!isFreshPress) return;

    switch (code) {
      case 'KeyQ':
        this.queuedKeyGesture = 'BLUE';
        break;
      case 'KeyE':
        this.queuedKeyGesture = 'RED';
        break;
      case 'KeyR':
        this.queuedKeyGesture = 'PURPLE_FIRE';
        break;
      case 'KeyF':
        this.queuedKeyGesture = 'UNLIMITED_VOID';
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.lastDashDir = -1;
        this.queuedKeyGesture = 'DASH_LEFT';
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.lastDashDir = 1;
        this.queuedKeyGesture = 'DASH_RIGHT';
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.lastDashDir = this.lastDashDir === 1 ? -1 : 1;
        this.queuedKeyGesture = this.lastDashDir < 0 ? 'DASH_LEFT' : 'DASH_RIGHT';
        break;
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.pressedKeys.delete(e.code);
  }

  private onMouseMove(e: MouseEvent): void {
    if (window.innerWidth <= 0 || window.innerHeight <= 0) return;
    this.mouseAim.x = ((e.clientX / window.innerWidth) * 2 - 1) * 0.9;
    this.mouseAim.y = ((e.clientY / window.innerHeight) * 2 - 1) * 0.9;
    this.lastMouseMoveMs = performance.now();
  }

  private onWindowBlur(): void {
    this.pressedKeys.clear();
    this.queuedKeyGesture = null;
  }

  /**
   * Merges an optional webcam GestureSnapshot with the keyboard/mouse fallback controller.
   */
  mergeInput(cameraSnapshot: GestureSnapshot | null): GestureSnapshot {
    const now = performance.now();
    const hasCameraHands = Boolean(cameraSnapshot && cameraSnapshot.hands.length > 0);
    if (hasCameraHands) {
      this.lastCameraHandMs = now;
    }

    const keyInfinity = this.pressedKeys.has('Space');
    const queued = this.queuedKeyGesture;
    this.queuedKeyGesture = null;

    // Keyboard discrete action overrides camera for that frame
    if (queued) {
      return {
        activeGesture: queued,
        chargeProgress: 1,
        aimOffset: this.resolveAimOffset(cameraSnapshot, now),
        hands: cameraSnapshot?.hands ?? [],
        purpleChargeDistance: queued === 'PURPLE_FIRE' ? 0.1 : 1,
        infinityActive: keyInfinity,
        timestamp: now,
        rawGesture: queued,
        source: 'KEYBOARD',
      };
    }

    if (keyInfinity) {
      return {
        activeGesture: 'INFINITY',
        chargeProgress: 1,
        aimOffset: this.resolveAimOffset(cameraSnapshot, now),
        hands: cameraSnapshot?.hands ?? [],
        purpleChargeDistance: cameraSnapshot?.purpleChargeDistance ?? 1,
        infinityActive: true,
        timestamp: now,
        rawGesture: 'INFINITY',
        source: 'KEYBOARD',
      };
    }

    if (cameraSnapshot) {
      return {
        ...cameraSnapshot,
        aimOffset: this.resolveAimOffset(cameraSnapshot, now),
      };
    }

    return {
      activeGesture: 'NONE',
      chargeProgress: 0,
      aimOffset: { ...this.mouseAim },
      hands: [],
      purpleChargeDistance: 1,
      infinityActive: false,
      timestamp: now,
      rawGesture: 'NONE',
      source: 'KEYBOARD',
    };
  }

  private resolveAimOffset(
    cameraSnapshot: GestureSnapshot | null,
    now: number
  ): { x: number; y: number } {
    const mouseRecent = now - this.lastMouseMoveMs < 2500;
    const cameraHasHands = Boolean(cameraSnapshot && cameraSnapshot.hands.length > 0);
    if (cameraHasHands && !mouseRecent) {
      return cameraSnapshot!.aimOffset;
    }
    if (mouseRecent || !cameraSnapshot) {
      return { ...this.mouseAim };
    }
    return cameraSnapshot.aimOffset;
  }

  /**
   * Registers an optional Web Speech API voice chant buff (120% spell power for 2s).
   */
  applyVoiceChant(event: VoiceChantEvent): void {
    this.activeChantBuff = event;
  }

  private consumeChantMultiplier(spell: SpellType): {
    multiplier: number;
    boosted: boolean;
    keyword?: string;
  } {
    if (!this.activeChantBuff) {
      return { multiplier: 1.0, boosted: false };
    }

    const ageSec = (performance.now() - this.activeChantBuff.timestamp) / 1000;
    if (ageSec > BATTLE_BALANCE.voiceChant.matchWindowSec) {
      this.activeChantBuff = null;
      return { multiplier: 1.0, boosted: false };
    }

    if (this.activeChantBuff.spellHint === 'ANY' || this.activeChantBuff.spellHint === spell) {
      const mult = this.activeChantBuff.multiplier || BATTLE_BALANCE.voiceChant.buffMultiplier;
      const keyword = this.activeChantBuff.keyword;
      this.activeChantBuff = null;
      return { multiplier: mult, boosted: true, keyword };
    }

    return { multiplier: 1.0, boosted: false };
  }

  /**
   * Advances cooldowns, Cursed Energy, RCT regen, and converts GestureSnapshot into combat actions.
   */
  update(
    dt: number,
    snapshot: GestureSnapshot,
    stage: GameStage
  ): GojoActionEvent[] {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this.elapsedSec += safeDt;
    this.timeSinceLastHit += safeDt;

    const actions: GojoActionEvent[] = [];

    // Tick cooldowns & I-frames
    this.cooldowns.blue = Math.max(0, this.cooldowns.blue - safeDt);
    this.cooldowns.red = Math.max(0, this.cooldowns.red - safeDt);
    this.cooldowns.purple = Math.max(0, this.cooldowns.purple - safeDt);
    this.cooldowns.domain = Math.max(0, this.cooldowns.domain - safeDt);
    this.cooldowns.dash = Math.max(0, this.cooldowns.dash - safeDt);
    this.dashInvulnTimer = Math.max(0, this.dashInvulnTimer - safeDt);

    // Expire stale voice chant buff
    if (this.activeChantBuff) {
      const ageSec = (performance.now() - this.activeChantBuff.timestamp) / 1000;
      if (ageSec > BATTLE_BALANCE.voiceChant.matchWindowSec) {
        this.activeChantBuff = null;
      }
    }

    // Subtle out-of-combat Reverse Cursed Technique (RCT) HP auto-regen
    const combatActive =
      stage !== 'TITLE' && stage !== 'VICTORY' && stage !== 'DEFEAT';
    if (combatActive && this.hp > 0 && this.hp < this.maxHp && this.timeSinceLastHit > 4.5) {
      this.hp = Math.min(this.maxHp, this.hp + 3.5 * safeDt);
    }

    // Free energy & ready cooldowns during Prologue calibration
    if (stage === 'PROLOGUE') {
      this.cursedEnergy = this.maxCursedEnergy;
      this.energyExhausted = false;
      this.exhaustedTimer = 0;
    }

    // Handle Cursed Energy Exhaustion lockout (2.0s)
    if (this.energyExhausted) {
      this.exhaustedTimer -= safeDt;
      if (this.infinityActive) {
        this.infinityActive = false;
        actions.push({ type: 'INFINITY_END' });
      }
      if (this.exhaustedTimer <= 0) {
        this.energyExhausted = false;
        this.exhaustedTimer = 0;
        this.cursedEnergy = Math.max(this.cursedEnergy, 22);
      }
    }

    // Limitless: Infinity sustain & drain
    const wantsInfinity =
      combatActive &&
      !this.energyExhausted &&
      (snapshot.infinityActive || snapshot.activeGesture === 'INFINITY');

    if (wantsInfinity && this.cursedEnergy > 0.5) {
      if (!this.infinityActive) {
        this.infinityActive = true;
        this.infinityActivatedAtSec = this.elapsedSec;
        actions.push({ type: 'INFINITY_START' });
      }
      if (stage !== 'PROLOGUE') {
        this.cursedEnergy = Math.max(
          0,
          this.cursedEnergy - BATTLE_BALANCE.gojo.infinityDrainPerSec * safeDt
        );
        if (this.cursedEnergy <= 0.01) {
          this.cursedEnergy = 0;
          this.energyExhausted = true;
          this.exhaustedTimer = BATTLE_BALANCE.gojo.exhaustedDurationSec;
          this.infinityActive = false;
          actions.push({ type: 'INFINITY_END' });
          actions.push({ type: 'ENERGY_EXHAUSTED' });
        }
      }
    } else {
      if (this.infinityActive) {
        this.infinityActive = false;
        actions.push({ type: 'INFINITY_END' });
      }
      if (!this.energyExhausted) {
        this.cursedEnergy = Math.min(
          this.maxCursedEnergy,
          this.cursedEnergy + BATTLE_BALANCE.gojo.energyRegenPerSec * safeDt
        );
      }
    }

    if (!combatActive) {
      this.prevGesture = snapshot.activeGesture;
      return actions;
    }

    // Reset edge latches when gesture changes
    const gesture = snapshot.activeGesture;
    if (gesture !== 'BLUE') this.blueFiredThisGesture = false;
    if (gesture !== 'RED') this.redFiredThisGesture = false;
    if (gesture !== 'PURPLE_FIRE') this.purpleFiredThisGesture = false;
    if (gesture !== 'UNLIMITED_VOID') this.voidFiredThisGesture = false;

    const isKeyboard = snapshot.source === 'KEYBOARD';
    const chargeReady = isKeyboard || snapshot.chargeProgress >= 0.92;

    // 1. Dash Left / Right (allowed even when low energy during World Slash QTE so player is never soft-locked)
    if (
      (gesture === 'DASH_LEFT' || gesture === 'DASH_RIGHT') &&
      (this.prevGesture !== gesture || isKeyboard)
    ) {
      const freeEmergencyDash = stage === 'WORLD_SLASH_QTE';
      if (
        this.cooldowns.dash <= 0 &&
        (freeEmergencyDash || (!this.energyExhausted && this.cursedEnergy >= BATTLE_BALANCE.gojo.dashEnergyCost))
      ) {
        if (!freeEmergencyDash && stage !== 'PROLOGUE') {
          this.cursedEnergy = Math.max(
            0,
            this.cursedEnergy - BATTLE_BALANCE.gojo.dashEnergyCost
          );
        }
        this.cooldowns.dash = BATTLE_BALANCE.gojo.dashCooldownSec;
        this.dashInvulnTimer = BATTLE_BALANCE.gojo.dashInvulnSec;
        actions.push({
          type: 'DASH',
          direction: gesture === 'DASH_LEFT' ? -1 : 1,
        });
      }
    }

    // 2. Domain Expansion: Unlimited Void
    if (gesture === 'UNLIMITED_VOID' && chargeReady && !this.voidFiredThisGesture) {
      const canCounterDomain = stage === 'DOMAIN_CLASH' || stage === 'FINAL_COUNTER';
      const canNormalCast =
        !this.energyExhausted &&
        this.cooldowns.domain <= 0 &&
        this.domainGauge >= BATTLE_BALANCE.spells.unlimitedVoid.domainGaugeRequired &&
        this.cursedEnergy >= BATTLE_BALANCE.spells.unlimitedVoid.energyCost;

      if (canCounterDomain || canNormalCast) {
        this.voidFiredThisGesture = true;
        if (!canCounterDomain) {
          this.cursedEnergy = Math.max(
            0,
            this.cursedEnergy - BATTLE_BALANCE.spells.unlimitedVoid.energyCost
          );
          this.domainGauge = 0;
          this.cooldowns.domain = BATTLE_BALANCE.spells.unlimitedVoid.cooldownSec;
        } else {
          this.domainGauge = 0;
          this.cooldowns.domain = BATTLE_BALANCE.spells.unlimitedVoid.cooldownSec * 0.65;
        }
        const chant = this.consumeChantMultiplier('UNLIMITED_VOID');
        actions.push({
          type: 'CAST_UNLIMITED_VOID',
          powerMultiplier: chant.multiplier,
          isChantBoosted: chant.boosted,
          chantKeyword: chant.keyword,
        });
      }
    }

    // 3. Hollow Purple (always available in PROLOGUE & FINAL_COUNTER for dramatic finish!)
    if (gesture === 'PURPLE_FIRE' && !this.purpleFiredThisGesture) {
      const freeDramaticCast = stage === 'PROLOGUE' || stage === 'FINAL_COUNTER';
      if (
        freeDramaticCast ||
        (!this.energyExhausted &&
          this.cooldowns.purple <= 0 &&
          this.cursedEnergy >= BATTLE_BALANCE.spells.purple.energyCost)
      ) {
        this.purpleFiredThisGesture = true;
        if (!freeDramaticCast) {
          this.cursedEnergy = Math.max(
            0,
            this.cursedEnergy - BATTLE_BALANCE.spells.purple.energyCost
          );
          this.cooldowns.purple = BATTLE_BALANCE.spells.purple.cooldownSec;
          this.addDomainGauge(BATTLE_BALANCE.spells.purple.domainGain);
        }
        const chant = this.consumeChantMultiplier('PURPLE');
        actions.push({
          type: 'CAST_PURPLE',
          powerMultiplier: chant.multiplier,
          isChantBoosted: chant.boosted,
          chantKeyword: chant.keyword,
        });
      }
    }

    // 4. Reversal Red
    if (gesture === 'RED' && chargeReady && !this.redFiredThisGesture) {
      const freePrologue = stage === 'PROLOGUE';
      if (
        freePrologue ||
        (!this.energyExhausted &&
          this.cooldowns.red <= 0 &&
          this.cursedEnergy >= BATTLE_BALANCE.spells.red.energyCost)
      ) {
        this.redFiredThisGesture = true;
        if (!freePrologue) {
          this.cursedEnergy = Math.max(
            0,
            this.cursedEnergy - BATTLE_BALANCE.spells.red.energyCost
          );
          this.cooldowns.red = BATTLE_BALANCE.spells.red.cooldownSec;
          this.addDomainGauge(BATTLE_BALANCE.spells.red.domainGain);
        }
        const chant = this.consumeChantMultiplier('RED');
        actions.push({
          type: 'CAST_RED',
          powerMultiplier: chant.multiplier,
          isChantBoosted: chant.boosted,
          chantKeyword: chant.keyword,
        });
      }
    }

    // 5. Lapse Blue
    if (gesture === 'BLUE' && chargeReady && !this.blueFiredThisGesture) {
      const freePrologue = stage === 'PROLOGUE';
      if (
        freePrologue ||
        (!this.energyExhausted &&
          this.cooldowns.blue <= 0 &&
          this.cursedEnergy >= BATTLE_BALANCE.spells.blue.energyCost)
      ) {
        this.blueFiredThisGesture = true;
        if (!freePrologue) {
          this.cursedEnergy = Math.max(
            0,
            this.cursedEnergy - BATTLE_BALANCE.spells.blue.energyCost
          );
          this.cooldowns.blue = BATTLE_BALANCE.spells.blue.cooldownSec;
          this.addDomainGauge(BATTLE_BALANCE.spells.blue.domainGain);
        }
        const chant = this.consumeChantMultiplier('BLUE');
        actions.push({
          type: 'CAST_BLUE',
          powerMultiplier: chant.multiplier,
          isChantBoosted: chant.boosted,
          chantKeyword: chant.keyword,
        });
      }
    }

    this.prevGesture = gesture;
    return actions;
  }

  /**
   * True if Infinity was raised within the 0.28s Perfect Parry window.
   */
  isPerfectInfinityWindow(): boolean {
    return (
      this.infinityActive &&
      this.elapsedSec - this.infinityActivatedAtSec <=
        BATTLE_BALANCE.gojo.perfectInfinityWindowSec
    );
  }

  isInfinityActive(): boolean {
    return this.infinityActive;
  }

  isInvulnerable(): boolean {
    return this.dashInvulnTimer > 0;
  }

  /**
   * Rewards player when Infinity intercepts a Dismantle wave.
   * Returns true if it qualified as a Perfect Infinity parry.
   */
  onInfinityBlock(): boolean {
    const perfect = this.isPerfectInfinityWindow();
    if (perfect) {
      this.cursedEnergy = Math.min(
        this.maxCursedEnergy,
        this.cursedEnergy + BATTLE_BALANCE.gojo.perfectInfinityEnergyRefund
      );
      this.addDomainGauge(BATTLE_BALANCE.gojo.perfectInfinityDomainGain);
    }
    return perfect;
  }

  /**
   * Rewards player when dashing through Cleave, Dismantle, or World Cutting Slash.
   */
  onPerfectDashDodge(): void {
    this.cursedEnergy = Math.min(
      this.maxCursedEnergy,
      this.cursedEnergy + BATTLE_BALANCE.gojo.dashDodgeEnergyRefund
    );
    this.addDomainGauge(BATTLE_BALANCE.gojo.dashDodgeDomainGain);
  }

  addDomainGauge(amount: number): void {
    this.domainGauge = Math.min(100, Math.max(0, this.domainGauge + amount));
  }

  /**
   * Applies damage to Gojo (respecting dash I-frames unless `ignoreInvuln` is true).
   * Returns true if Gojo's HP reached 0.
   */
  takeDamage(amount: number, ignoreInvuln = false): boolean {
    if (!ignoreInvuln && this.dashInvulnTimer > 0) {
      return false;
    }
    this.hp = Math.max(0, this.hp - amount);
    this.timeSinceLastHit = 0;
    return this.hp <= 0;
  }

  /**
   * Full reset for new battle.
   */
  reset(): void {
    this.hp = this.maxHp;
    this.cursedEnergy = this.maxCursedEnergy;
    this.domainGauge = 35;
    this.energyExhausted = false;
    this.exhaustedTimer = 0;
    this.infinityActive = false;
    this.dashInvulnTimer = 0;
    this.timeSinceLastHit = 10;
    this.cooldowns.blue = 0;
    this.cooldowns.red = 0;
    this.cooldowns.purple = 0;
    this.cooldowns.domain = 0;
    this.cooldowns.dash = 0;
    this.activeChantBuff = null;
    this.queuedKeyGesture = null;
    this.prevGesture = 'NONE';
  }

  /**
   * Restores Gojo to combat-ready state for instant Phase 3 (World Slash) retry.
   */
  resetForPhase3Retry(): void {
    this.reset();
    this.domainGauge = 100;
  }

  getControlMode(cameraAvailable: boolean): 'CAMERA' | 'KEYBOARD' | 'HYBRID' {
    const now = performance.now();
    const camRecent = cameraAvailable && now - this.lastCameraHandMs < 4000;
    const keyRecent = now - this.lastKeyboardEventMs < 6000;
    if (camRecent && keyRecent) return 'HYBRID';
    if (camRecent) return 'CAMERA';
    return cameraAvailable ? 'HYBRID' : 'KEYBOARD';
  }

  getState(cameraAvailable = false): GojoStateSnapshot {
    return {
      hp: this.hp,
      maxHp: this.maxHp,
      cursedEnergy: this.cursedEnergy,
      maxCursedEnergy: this.maxCursedEnergy,
      energyExhausted: this.energyExhausted,
      domainGauge: this.domainGauge,
      infinityActive: this.infinityActive,
      isInvulnerable: this.dashInvulnTimer > 0,
      cooldowns: { ...this.cooldowns },
      activeChantBuff: this.activeChantBuff,
      controlMode: this.getControlMode(cameraAvailable),
    };
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.handleKeyDownBound);
      window.removeEventListener('keyup', this.handleKeyUpBound);
      window.removeEventListener('mousemove', this.handleMouseMoveBound);
      window.removeEventListener('blur', this.handleBlurBound);
    }
  }
}
