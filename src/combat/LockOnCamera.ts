import * as THREE from 'three';
import { BATTLE_BALANCE } from '../config/battleBalance';

export interface CameraChoreographyOptions {
  fovDelta?: number;
  durationSec: number;
  timeScale?: number;
  rollRad?: number;
  distanceDelta?: number;
  lookTargetOverride?: THREE.Vector3;
}

export interface LockOnCameraOptions {
  baseFov?: number;
  orbitRadius?: number;
  orbitHeight?: number;
  minGroundY?: number;
}

/**
 * First-person spherical-orbit lock-on camera tracking Sukuna smoothly.
 * Supports hand/mouse aimOffset fine-tuning, high-speed arc teleport dashes
 * with cyan speed-streak afterimages & FOV punch, nonlinear camera shake,
 * and brief slow-mo/zoom choreography hooks.
 */
export class LockOnCamera {
  readonly camera: THREE.PerspectiveCamera;

  private readonly baseFov: number;
  private readonly defaultOrbitRadius: number;
  private readonly defaultOrbitHeight: number;
  private readonly minGroundY: number;

  // Spherical orbit state around lock-on target
  private orbitAngle = 0;
  private targetOrbitAngle = 0;
  private orbitRadius: number;
  private orbitHeight: number;

  // Smoothed vectors
  private readonly currentPos = new THREE.Vector3(0, 8, 28);
  private readonly desiredPos = new THREE.Vector3(0, 8, 28);
  private readonly currentLookAt = new THREE.Vector3(0, 4, 0);
  private readonly desiredLookAt = new THREE.Vector3(0, 4, 0);
  private readonly aimOffset = { x: 0, y: 0 };
  private readonly smoothedAim = { x: 0, y: 0 };

  // Dash arc & FOV punch state
  private dashTimer = 0;
  private dashDuration = 0.28;
  private dashDirection: -1 | 1 = 1;
  private dashFovBoost = 0;
  private dashRoll = 0;

  // Nonlinear trauma-based camera shake
  private shakeTrauma = 0;
  private shakeDecayRate = 2.6;
  private shakeClock = 0;

  // Choreography (slow-mo / zoom / tilt)
  private choreoTimer = 0;
  private choreoDuration = 0;
  private choreoFovDelta = 0;
  private choreoDistanceDelta = 0;
  private choreoRollRad = 0;
  private choreoTimeScale = 1;
  private choreoLookOverride: THREE.Vector3 | null = null;

  // Prologue rooftop vantage mode (Chapter 223)
  private prologueMode = false;
  private readonly prologueCamPos = new THREE.Vector3(0, 38, 86);
  private readonly prologueLookPos = new THREE.Vector3(0, 36, -68);
  private idleClock = 0;

  // First-person cyan afterimage dash streaks attached directly to camera
  private readonly afterimageGroup = new THREE.Group();
  private readonly streakMaterials: THREE.MeshBasicMaterial[] = [];
  private dashFlashIntensity = 0;

  // Scratch vectors to avoid per-frame allocations
  private readonly tmpForward = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);
  private readonly tmpOffset = new THREE.Vector3();
  private readonly tmpTarget = new THREE.Vector3();
  private readonly tmpShakeOffset = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpRollQuat = new THREE.Quaternion();

  constructor(camera: THREE.PerspectiveCamera, options: LockOnCameraOptions = {}) {
    this.camera = camera;
    this.baseFov = options.baseFov ?? 66;
    this.defaultOrbitRadius = options.orbitRadius ?? 26;
    this.defaultOrbitHeight = options.orbitHeight ?? 6.5;
    this.minGroundY = options.minGroundY ?? 2.6;

    this.orbitRadius = this.defaultOrbitRadius;
    this.orbitHeight = this.defaultOrbitHeight;

    this.camera.fov = this.baseFov;
    this.camera.updateProjectionMatrix();

    this.buildDashAfterimageRig();
    this.camera.add(this.afterimageGroup);
  }

  private buildDashAfterimageRig(): void {
    this.afterimageGroup.name = 'GojoDashAfterimages';
    const streakCount = 14;

    for (let i = 0; i < streakCount; i++) {
      const angle = (i / streakCount) * Math.PI * 2;
      const radius = 1.55 + (i % 3) * 0.28;
      const geo = new THREE.PlaneGeometry(0.055, 2.4 + (i % 2) * 0.8);
      const mat = new THREE.MeshBasicMaterial({
        color: i % 2 === 0 ? 0x38bdf8 : 0xe0f2fe,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        Math.cos(angle) * radius,
        Math.sin(angle) * radius * 0.62,
        -2.2 - (i % 3) * 0.35
      );
      mesh.rotation.z = angle + Math.PI * 0.5;
      mesh.rotation.x = Math.PI * 0.38;

      this.streakMaterials.push(mat);
      this.afterimageGroup.add(mesh);
    }

    this.afterimageGroup.visible = false;
  }

  /**
   * Toggle Chapter 223 rooftop prologue mode (overlooking Sukuna on the distant tower).
   */
  setPrologueMode(
    enabled: boolean,
    playerPos?: THREE.Vector3,
    targetPos?: THREE.Vector3
  ): void {
    this.prologueMode = enabled;
    if (playerPos) this.prologueCamPos.copy(playerPos);
    if (targetPos) this.prologueLookPos.copy(targetPos);

    if (enabled) {
      this.currentPos.copy(this.prologueCamPos);
      this.currentLookAt.copy(this.prologueLookPos);
      this.camera.position.copy(this.currentPos);
      this.camera.lookAt(this.currentLookAt);
    }
  }

  /**
   * High-speed spherical-orbit teleport dash around Sukuna (-1 = left, +1 = right).
   */
  triggerDash(direction: -1 | 1): void {
    this.dashDirection = direction;
    this.targetOrbitAngle += direction * BATTLE_BALANCE.gojo.orbitDashAngleRad;
    this.dashDuration = 0.28;
    this.dashTimer = this.dashDuration;
    this.dashFovBoost = 15;
    this.dashRoll = -direction * 0.14;
    this.dashFlashIntensity = 1.0;
  }

  /**
   * Add nonlinear trauma-based camera shake (intensity typically 0.15 .. 1.2).
   */
  addShake(intensity: number, durationSec = 0.35): void {
    const clamped = Math.min(1.5, Math.max(0, intensity));
    this.shakeTrauma = Math.min(1.5, Math.max(this.shakeTrauma, clamped));
    this.shakeDecayRate = durationSec > 0.05 ? clamped / durationSec : 4.0;
  }

  /**
   * Trigger a temporary cinematic zoom / tilt / slow-mo choreography hook
   * (used for 223 prologue 200% Purple, Domain Clash, and World Slash dodge).
   */
  triggerChoreography(options: CameraChoreographyOptions): void {
    this.choreoDuration = Math.max(0.1, options.durationSec);
    this.choreoTimer = this.choreoDuration;
    this.choreoFovDelta = options.fovDelta ?? 0;
    this.choreoDistanceDelta = options.distanceDelta ?? 0;
    this.choreoRollRad = options.rollRad ?? 0;
    this.choreoTimeScale = options.timeScale ?? 1;
    this.choreoLookOverride = options.lookTargetOverride
      ? options.lookTargetOverride.clone()
      : null;
  }

  /**
   * Returns current choreography time scale (e.g. 0.25 during bullet-time dodge, 1.0 normally).
   */
  getTimeScale(): number {
    if (this.choreoTimer <= 0) return 1;
    const t = this.choreoTimer / Math.max(0.001, this.choreoDuration);
    // Ease back to 1.0 during final 30% of choreography
    const hold = Math.min(1, t / 0.3);
    return THREE.MathUtils.lerp(1, this.choreoTimeScale, hold);
  }

  /**
   * Current cyan dash flash strength in [0, 1] for optional HUD/post-fx syncing.
   */
  getDashFlashIntensity(): number {
    return this.dashFlashIntensity;
  }

  getOrbitAngle(): number {
    return this.orbitAngle;
  }

  getCameraPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(this.camera.position);
  }

  getForwardDirection(out = new THREE.Vector3()): THREE.Vector3 {
    return this.camera.getWorldDirection(out);
  }

  /**
   * Computes world-space aiming direction incorporating hand/mouse aimOffset.
   */
  getAimDirection(out = new THREE.Vector3()): THREE.Vector3 {
    this.camera.getWorldDirection(this.tmpForward);
    this.tmpRight.crossVectors(this.tmpForward, this.tmpUp).normalize();
    const localUp = this.tmpOffset.crossVectors(this.tmpRight, this.tmpForward).normalize();

    const yawScale = 0.24;
    const pitchScale = 0.17;
    out
      .copy(this.tmpForward)
      .addScaledVector(this.tmpRight, this.smoothedAim.x * yawScale)
      .addScaledVector(localUp, -this.smoothedAim.y * pitchScale)
      .normalize();
    return out;
  }

  /**
   * Computes a world-space point along the reticle ray.
   */
  getAimWorldPoint(distance = 40, out = new THREE.Vector3()): THREE.Vector3 {
    const dir = this.getAimDirection(this.tmpTarget);
    return out.copy(this.camera.position).addScaledVector(dir, distance);
  }

  /**
   * Returns a first-person spell spawn origin just in front of Gojo's hands.
   */
  getMuzzlePosition(
    hand: 'left' | 'right' | 'center' = 'center',
    out = new THREE.Vector3()
  ): THREE.Vector3 {
    this.camera.getWorldDirection(this.tmpForward);
    this.tmpRight.crossVectors(this.tmpForward, this.tmpUp).normalize();
    const localUp = this.tmpOffset.crossVectors(this.tmpRight, this.tmpForward).normalize();

    const side = hand === 'left' ? -0.95 : hand === 'right' ? 0.95 : 0;
    return out
      .copy(this.camera.position)
      .addScaledVector(this.tmpForward, 2.4)
      .addScaledVector(this.tmpRight, side)
      .addScaledVector(localUp, -0.45);
  }

  setOrbitParameters(radius: number, height: number): void {
    this.orbitRadius = radius;
    this.orbitHeight = height;
  }

  reset(): void {
    this.orbitAngle = 0;
    this.targetOrbitAngle = 0;
    this.orbitRadius = this.defaultOrbitRadius;
    this.orbitHeight = this.defaultOrbitHeight;
    this.dashTimer = 0;
    this.dashFovBoost = 0;
    this.dashRoll = 0;
    this.dashFlashIntensity = 0;
    this.shakeTrauma = 0;
    this.choreoTimer = 0;
    this.choreoTimeScale = 1;
    this.choreoLookOverride = null;
    this.aimOffset.x = 0;
    this.aimOffset.y = 0;
    this.smoothedAim.x = 0;
    this.smoothedAim.y = 0;
    this.afterimageGroup.visible = false;
  }

  /**
   * Updates camera transform each frame (pass unscaled/raw dt so camera stays buttery during slow-mo).
   */
  update(
    dt: number,
    targetPosition: THREE.Vector3,
    aimOffset?: { x: number; y: number }
  ): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this.idleClock += safeDt;
    this.shakeClock += safeDt;

    if (aimOffset) {
      this.aimOffset.x = THREE.MathUtils.clamp(aimOffset.x, -1, 1);
      this.aimOffset.y = THREE.MathUtils.clamp(aimOffset.y, -1, 1);
    }

    const aimAlpha = 1 - Math.exp(-12 * safeDt);
    this.smoothedAim.x = THREE.MathUtils.lerp(this.smoothedAim.x, this.aimOffset.x, aimAlpha);
    this.smoothedAim.y = THREE.MathUtils.lerp(this.smoothedAim.y, this.aimOffset.y, aimAlpha);

    // Update dash state
    let activeRoll = 0;
    let activeFovDelta = 0;
    let activeDistanceDelta = 0;

    if (this.dashTimer > 0) {
      this.dashTimer = Math.max(0, this.dashTimer - safeDt);
      const t = this.dashTimer / this.dashDuration;
      const easeOut = t * t;
      activeFovDelta += this.dashFovBoost * Math.sin(t * Math.PI);
      activeRoll += this.dashRoll * easeOut;
      this.dashFlashIntensity = easeOut;
    } else {
      this.dashFlashIntensity = Math.max(0, this.dashFlashIntensity - safeDt * 5);
    }

    // Update choreography state
    if (this.choreoTimer > 0) {
      this.choreoTimer = Math.max(0, this.choreoTimer - safeDt);
      const norm = this.choreoTimer / Math.max(0.001, this.choreoDuration);
      const envelope = Math.sin(Math.min(1, norm * 1.4) * Math.PI * 0.5);
      activeFovDelta += this.choreoFovDelta * envelope;
      activeDistanceDelta += this.choreoDistanceDelta * envelope;
      activeRoll += this.choreoRollRad * envelope;
    } else {
      this.choreoLookOverride = null;
      this.choreoTimeScale = 1;
    }

    // Update orbit angle with snap-fast lerp during dash
    const angleResponsiveness = this.dashTimer > 0 ? 18 : 7.5;
    this.orbitAngle = THREE.MathUtils.lerp(
      this.orbitAngle,
      this.targetOrbitAngle,
      1 - Math.exp(-angleResponsiveness * safeDt)
    );

    if (this.prologueMode) {
      // Chapter 223 rooftop vantage: gentle breathing + slight horizontal sway from aimOffset
      const swayX = Math.sin(this.idleClock * 0.7) * 0.35 + this.smoothedAim.x * 1.6;
      const swayY = Math.cos(this.idleClock * 1.1) * 0.22 - this.smoothedAim.y * 0.8;
      this.desiredPos.set(
        this.prologueCamPos.x + swayX,
        this.prologueCamPos.y + swayY,
        this.prologueCamPos.z + activeDistanceDelta
      );
      this.desiredLookAt.copy(this.choreoLookOverride ?? this.prologueLookPos);
    } else {
      // Combat spherical orbit tracking Sukuna
      const effectiveRadius = Math.max(12, this.orbitRadius + activeDistanceDelta);
      const breathY = Math.sin(this.idleClock * 1.4) * 0.28;

      this.desiredPos.set(
        targetPosition.x + Math.sin(this.orbitAngle) * effectiveRadius,
        Math.max(
          this.minGroundY,
          targetPosition.y + this.orbitHeight + breathY - this.smoothedAim.y * 1.4
        ),
        targetPosition.z + Math.cos(this.orbitAngle) * effectiveRadius
      );

      // Keep camera inside Shinjuku core arena bounds
      const maxArenaR = BATTLE_BALANCE.destruction.arenaRadius * 0.92;
      const radialLen = Math.hypot(this.desiredPos.x, this.desiredPos.z);
      if (radialLen > maxArenaR) {
        const scale = maxArenaR / radialLen;
        this.desiredPos.x *= scale;
        this.desiredPos.z *= scale;
      }

      this.desiredLookAt.copy(this.choreoLookOverride ?? targetPosition);
      this.desiredLookAt.y += 2.2;
    }

    // Smooth camera position & look target
    const posLerp = 1 - Math.exp(-(this.dashTimer > 0 ? 16 : 6.8) * safeDt);
    const lookLerp = 1 - Math.exp(-10.5 * safeDt);
    this.currentPos.lerp(this.desiredPos, posLerp);
    this.currentLookAt.lerp(this.desiredLookAt, lookLerp);

    // Apply aimOffset fine-tuning to look target
    this.tmpForward.subVectors(this.currentLookAt, this.currentPos);
    const lookDist = Math.max(6, this.tmpForward.length());
    this.tmpForward.normalize();
    this.tmpRight.crossVectors(this.tmpForward, this.tmpUp).normalize();
    const localUp = this.tmpOffset.crossVectors(this.tmpRight, this.tmpForward).normalize();

    this.tmpTarget
      .copy(this.currentLookAt)
      .addScaledVector(this.tmpRight, this.smoothedAim.x * lookDist * 0.12)
      .addScaledVector(localUp, -this.smoothedAim.y * lookDist * 0.09);

    // Nonlinear camera shake
    this.tmpShakeOffset.set(0, 0, 0);
    let shakeRoll = 0;
    if (this.shakeTrauma > 0.001) {
      const shakePower = this.shakeTrauma * this.shakeTrauma;
      const t = this.shakeClock * 42;
      this.tmpShakeOffset.set(
        (Math.sin(t * 1.13) + Math.cos(t * 2.37) * 0.5) * 0.45 * shakePower,
        (Math.cos(t * 1.41) + Math.sin(t * 2.83) * 0.5) * 0.45 * shakePower,
        Math.sin(t * 1.79) * 0.25 * shakePower
      );
      shakeRoll = Math.sin(t * 1.63) * 0.045 * shakePower;
      this.shakeTrauma = Math.max(0, this.shakeTrauma - this.shakeDecayRate * safeDt);
    }

    this.camera.position.copy(this.currentPos).add(this.tmpShakeOffset);
    this.camera.lookAt(this.tmpTarget);

    // Apply banking roll & shake roll
    const totalRoll = activeRoll + shakeRoll;
    if (Math.abs(totalRoll) > 0.0005) {
      this.tmpRollQuat.setFromAxisAngle(new THREE.Vector3(0, 0, 1), totalRoll);
      this.tmpQuat.copy(this.camera.quaternion).multiply(this.tmpRollQuat);
      this.camera.quaternion.copy(this.tmpQuat);
    }

    // Update FOV smoothly
    const targetFov = THREE.MathUtils.clamp(this.baseFov + activeFovDelta, 44, 92);
    if (Math.abs(this.camera.fov - targetFov) > 0.05) {
      this.camera.fov = THREE.MathUtils.lerp(
        this.camera.fov,
        targetFov,
        1 - Math.exp(-14 * safeDt)
      );
      this.camera.updateProjectionMatrix();
    }

    // Update cyan speed-streak afterimages on dash
    if (this.dashFlashIntensity > 0.02) {
      this.afterimageGroup.visible = true;
      this.afterimageGroup.rotation.z += safeDt * this.dashDirection * 4.5;
      for (let i = 0; i < this.streakMaterials.length; i++) {
        this.streakMaterials[i].opacity = this.dashFlashIntensity * (i % 2 === 0 ? 0.65 : 0.45);
      }
    } else {
      this.afterimageGroup.visible = false;
    }
  }

  dispose(): void {
    this.camera.remove(this.afterimageGroup);
    this.afterimageGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }
}
