import * as THREE from 'three';
import { BATTLE_BALANCE } from '../config/battleBalance';
import type { AudioCueType, DestructionForce } from '../types';

export interface SpellMaterialFactories {
  createBlueMaterial?: () => THREE.Material;
  createRedMaterial?: () => THREE.Material;
  createPurpleMaterial?: () => THREE.Material;
  createSlashMaterial?: () => THREE.Material;
}

export type SukunaAttackKind = 'DISMANTLE' | 'CLEAVE' | 'WORLD_SLASH';

export interface ProjectileUpdateContext {
  playerPos: THREE.Vector3;
  playerForward: THREE.Vector3;
  playerInfinityActive: boolean;
  playerInvulnerable: boolean;
  bossPos: THREE.Vector3;
  bossHitRadius?: number;
  onBossHit?: (
    spell: 'BLUE' | 'RED' | 'PURPLE',
    damage: number,
    knockbackDir?: THREE.Vector3
  ) => void;
  onPlayerHit?: (
    attack: SukunaAttackKind,
    damage: number,
    bypassesInfinity: boolean
  ) => void;
  onPlayerInfinityBlock?: (hitPos: THREE.Vector3) => void;
  onPlayerPerfectDodge?: (attack: SukunaAttackKind) => void;
  onWorldSlashDodged?: () => void;
  onProloguePurpleImpact?: (impactPos: THREE.Vector3) => void;
  onDestructionForce?: (force: DestructionForce) => void;
  onAudioCue?: (cue: AudioCueType) => void;
}

interface PlayerSpellEntity {
  kind: 'BLUE' | 'RED' | 'PURPLE';
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  direction: THREE.Vector3;
  radius: number;
  age: number;
  maxAge: number;
  powerMultiplier: number;
  isPrologue200: boolean;
  // Blue ticking & hover state
  targetHoverPos?: THREE.Vector3;
  tickTimer: number;
  hasHitBoss: boolean;
  // Red shockwave detonation state
  detonated: boolean;
  detonateTimer: number;
  shockwaveMesh?: THREE.Mesh;
  shockwaveRing?: THREE.Mesh;
  coreMesh?: THREE.Mesh;
  shaderMat?: THREE.ShaderMaterial;
  orbitRing?: THREE.Mesh;
}

interface DismantleEntity {
  group: THREE.Group;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  maxAge: number;
  damage: number;
  intercepted: boolean;
  interceptTimer: number;
  resolvedPlayerHit: boolean;
  bladeMat: THREE.MeshBasicMaterial;
  shards: Array<{ mesh: THREE.Mesh; vel: THREE.Vector3; spin: THREE.Vector3 }>;
}

interface CleaveEntity {
  group: THREE.Group;
  age: number;
  telegraphSec: number;
  totalSec: number;
  damage: number;
  snapped: boolean;
  slashA: THREE.Mesh;
  slashB: THREE.Mesh;
  matA: THREE.MeshBasicMaterial;
  matB: THREE.MeshBasicMaterial;
}

interface WorldSlashEntity {
  group: THREE.Group;
  lockedPlayerPos: THREE.Vector3;
  lockedForward: THREE.Vector3;
  age: number;
  warningSec: number;
  totalSec: number;
  snapped: boolean;
  playerDashedDuringWarning: boolean;
  warningLine: THREE.Mesh;
  riftPlane: THREE.Mesh;
  warningMat: THREE.MeshBasicMaterial;
  riftMat: THREE.ShaderMaterial;
}

/**
 * Manages all active 3D Gojo spells (Blue, Red, Hollow Purple / 200% Prologue)
 * and Sukuna attacks (Dismantle with Limitless slow-mo shatter, close-range Cleave,
 * and Phase 3 Infinity-piercing World Cutting Slash).
 */
export class SpellProjectiles {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();
  private readonly factories: SpellMaterialFactories;

  private readonly playerSpells: PlayerSpellEntity[] = [];
  private readonly dismantles: DismantleEntity[] = [];
  private readonly cleaves: CleaveEntity[] = [];
  private readonly worldSlashes: WorldSlashEntity[] = [];

  // Shared geometries for efficient reuse
  private readonly sphereGeo = new THREE.SphereGeometry(1, 28, 22);
  private readonly ringGeo = new THREE.TorusGeometry(1.35, 0.08, 10, 36);
  private readonly shockRingGeo = new THREE.RingGeometry(0.75, 1.0, 36);
  private readonly shardGeo = new THREE.OctahedronGeometry(0.24, 0);

  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpVec2 = new THREE.Vector3();
  private readonly tmpRight = new THREE.Vector3();
  private readonly tmpUp = new THREE.Vector3(0, 1, 0);

  constructor(scene: THREE.Scene, materialFactories: SpellMaterialFactories = {}) {
    this.scene = scene;
    this.factories = materialFactories;
    this.root.name = 'SpellProjectilesRoot';
    this.scene.add(this.root);
  }

  /**
   * Cursed Technique Lapse: Blue — persistent 3.2s swirling gravity singularity
   * emitting continuous BLUE DestructionForce and ticking gravitational damage.
   */
  spawnBlue(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    powerMultiplier = 1,
    targetPos?: THREE.Vector3
  ): void {
    const cfg = BATTLE_BALANCE.spells.blue;
    const dir = direction.clone().normalize();
    const group = new THREE.Group();
    group.position.copy(origin);

    let coreMat: THREE.Material;
    let shaderMat: THREE.ShaderMaterial | undefined;
    if (this.factories.createBlueMaterial) {
      coreMat = this.factories.createBlueMaterial();
      if (coreMat instanceof THREE.ShaderMaterial && coreMat.uniforms?.uTime) {
        shaderMat = coreMat;
      }
    } else {
      shaderMat = this.createEnergyOrbShader(0x0284c7, 0x38bdf8, 0xe0f2fe, 5.5);
      coreMat = shaderMat;
    }

    const coreMesh = new THREE.Mesh(this.sphereGeo, coreMat);
    coreMesh.scale.setScalar(cfg.radius * 0.48);
    group.add(coreMesh);

    // Swirling accretion disk ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orbitRing = new THREE.Mesh(this.ringGeo, ringMat);
    orbitRing.scale.setScalar(cfg.radius * 0.72);
    orbitRing.rotation.x = Math.PI * 0.35;
    group.add(orbitRing);

    const light = new THREE.PointLight(0x38bdf8, 6, 36);
    group.add(light);

    this.root.add(group);
    this.playerSpells.push({
      kind: 'BLUE',
      group,
      position: group.position,
      velocity: dir.clone().multiplyScalar(cfg.speed),
      direction: dir,
      radius: cfg.radius,
      age: 0,
      maxAge: cfg.lifetimeSec,
      powerMultiplier,
      isPrologue200: false,
      targetHoverPos: targetPos ? targetPos.clone() : undefined,
      tickTimer: 0.05,
      hasHitBoss: false,
      detonated: false,
      detonateTimer: 0,
      coreMesh,
      shaderMat,
      orbitRing,
    });
  }

  /**
   * Cursed Technique Reversal: Red — high-velocity crimson blast with expanding
   * shockwave, knockback, and RED DestructionForce burst.
   */
  spawnRed(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    powerMultiplier = 1
  ): void {
    const cfg = BATTLE_BALANCE.spells.red;
    const dir = direction.clone().normalize();
    const group = new THREE.Group();
    group.position.copy(origin);

    let coreMat: THREE.Material;
    let shaderMat: THREE.ShaderMaterial | undefined;
    if (this.factories.createRedMaterial) {
      coreMat = this.factories.createRedMaterial();
      if (coreMat instanceof THREE.ShaderMaterial && coreMat.uniforms?.uTime) {
        shaderMat = coreMat;
      }
    } else {
      shaderMat = this.createEnergyOrbShader(0x991b1b, 0xff2244, 0xffedd5, 8.0);
      coreMat = shaderMat;
    }

    const coreMesh = new THREE.Mesh(this.sphereGeo, coreMat);
    coreMesh.scale.setScalar(cfg.radius * 0.36);
    group.add(coreMesh);

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xff3b5c,
      transparent: true,
      opacity: 0.75,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orbitRing = new THREE.Mesh(this.ringGeo, haloMat);
    orbitRing.scale.setScalar(cfg.radius * 0.45);
    group.add(orbitRing);

    const light = new THREE.PointLight(0xff2a44, 8, 38);
    group.add(light);

    this.root.add(group);
    this.playerSpells.push({
      kind: 'RED',
      group,
      position: group.position,
      velocity: dir.clone().multiplyScalar(cfg.speed),
      direction: dir,
      radius: cfg.radius,
      age: 0,
      maxAge: cfg.lifetimeSec,
      powerMultiplier,
      isPrologue200: false,
      tickTimer: 0,
      hasHitBoss: false,
      detonated: false,
      detonateTimer: 0,
      coreMesh,
      shaderMat,
      orbitRing,
    });
  }

  /**
   * Imaginary Technique: Hollow Purple — massive annihilating violet sphere
   * emitting continuous PURPLE DestructionForce along its corridor.
   * Supports 200% Chapter 223 prologue scale (`isPrologue200 = true`).
   */
  spawnPurple(
    origin: THREE.Vector3,
    direction: THREE.Vector3,
    powerMultiplier = 1,
    isPrologue200 = false
  ): void {
    const cfg = isPrologue200
      ? BATTLE_BALANCE.spells.purple200Prologue
      : BATTLE_BALANCE.spells.purple;
    const dir = direction.clone().normalize();
    const group = new THREE.Group();
    group.position.copy(origin);

    let coreMat: THREE.Material;
    let shaderMat: THREE.ShaderMaterial | undefined;
    if (this.factories.createPurpleMaterial) {
      coreMat = this.factories.createPurpleMaterial();
      if (coreMat instanceof THREE.ShaderMaterial && coreMat.uniforms?.uTime) {
        shaderMat = coreMat;
      }
    } else {
      shaderMat = this.createEnergyOrbShader(0x4c1d95, 0xa855f7, 0xf5d0fe, 9.5);
      coreMat = shaderMat;
    }

    const coreMesh = new THREE.Mesh(this.sphereGeo, coreMat);
    coreMesh.scale.setScalar(cfg.radius * 0.65);
    group.add(coreMesh);

    // Outer violet annihilation corona
    const coronaMat = new THREE.MeshBasicMaterial({
      color: 0xc084fc,
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.BackSide,
    });
    const corona = new THREE.Mesh(this.sphereGeo, coronaMat);
    corona.scale.setScalar(cfg.radius * 0.92);
    group.add(corona);

    // Crackling dual-axis ring
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe879f9,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orbitRing = new THREE.Mesh(this.ringGeo, ringMat);
    orbitRing.scale.setScalar(cfg.radius * 0.85);
    group.add(orbitRing);

    const light = new THREE.PointLight(0xa855f7, isPrologue200 ? 18 : 13, 85);
    group.add(light);

    this.root.add(group);
    this.playerSpells.push({
      kind: 'PURPLE',
      group,
      position: group.position,
      velocity: dir.clone().multiplyScalar(cfg.speed),
      direction: dir,
      radius: cfg.radius,
      age: 0,
      maxAge: cfg.lifetimeSec,
      powerMultiplier,
      isPrologue200,
      tickTimer: 0,
      hasHitBoss: false,
      detonated: false,
      detonateTimer: 0,
      coreMesh,
      shaderMat,
      orbitRing,
    });
  }

  /**
   * Sukuna's Dismantle: flying crimson-white crescent slash wave.
   * Intercepted and shattered in eerie slow-mo when Gojo's Infinity is active!
   */
  spawnDismantle(
    origin: THREE.Vector3,
    targetPos: THREE.Vector3,
    speed: number = BATTLE_BALANCE.sukuna.phase1.dismantleSpeed,
    spreadYawRad = 0,
    tiltRollRad = 0
  ): void {
    const dir = targetPos.clone().sub(origin).normalize();
    if (spreadYawRad !== 0) {
      dir.applyAxisAngle(this.tmpUp, spreadYawRad);
    }

    const group = new THREE.Group();
    group.position.copy(origin);

    const bladeGeo = new THREE.TorusGeometry(2.1, 0.14, 8, 24, Math.PI * 0.82);
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xff2a55,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.rotation.z = -Math.PI * 0.41 + tiltRollRad;
    blade.scale.set(1.25, 0.9, 1.0);
    group.add(blade);

    // Bright hot white-crimson leading edge
    const coreGeo = new THREE.TorusGeometry(2.14, 0.05, 6, 20, Math.PI * 0.72);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreBlade = new THREE.Mesh(coreGeo, coreMat);
    coreBlade.rotation.z = -Math.PI * 0.36 + tiltRollRad;
    group.add(coreBlade);

    group.lookAt(origin.clone().add(dir));
    this.root.add(group);

    this.dismantles.push({
      group,
      position: group.position,
      velocity: dir.multiplyScalar(speed),
      age: 0,
      maxAge: 3.0,
      damage: BATTLE_BALANCE.sukuna.phase1.dismantleDamage,
      intercepted: false,
      interceptTimer: 0,
      resolvedPlayerHit: false,
      bladeMat,
      shards: [],
    });
  }

  /**
   * Sukuna's Cleave: fast close-range crimson cross-slashes telegraphed in front of Gojo.
   * Requires Dash I-frames or Red interrupt (bypasses passive Infinity).
   */
  spawnCleave(
    playerPos: THREE.Vector3,
    playerForward: THREE.Vector3,
    telegraphSec: number = BATTLE_BALANCE.sukuna.phase1.cleaveTelegraphSec
  ): void {
    const group = new THREE.Group();
    const spawnPos = playerPos.clone().addScaledVector(playerForward, 4.6);
    group.position.copy(spawnPos);
    group.lookAt(playerPos);

    const slashGeo = new THREE.PlaneGeometry(5.8, 0.24);
    const matA = new THREE.MeshBasicMaterial({
      color: 0xff1e42,
      transparent: true,
      opacity: 0.5,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const matB = matA.clone();

    const slashA = new THREE.Mesh(slashGeo, matA);
    slashA.rotation.z = Math.PI * 0.24;
    const slashB = new THREE.Mesh(slashGeo, matB);
    slashB.rotation.z = -Math.PI * 0.24;
    group.add(slashA, slashB);

    this.root.add(group);
    this.cleaves.push({
      group,
      age: 0,
      telegraphSec,
      totalSec: telegraphSec + 0.32,
      damage: BATTLE_BALANCE.sukuna.phase1.cleaveDamage,
      snapped: false,
      slashA,
      slashB,
      matA,
      matB,
    });
  }

  /**
   * Cancels any telegraphed Cleave (e.g. when Gojo blasts Sukuna with Red mid-dash).
   */
  cancelActiveCleaves(): boolean {
    if (this.cleaves.length === 0) return false;
    for (const c of this.cleaves) {
      this.disposeGroup(c.group);
    }
    this.cleaves.length = 0;
    return true;
  }

  /**
   * Phase 3 World Cutting Slash: violet space-tearing horizontal warning line
   * that explicitly bypasses Limitless: Infinity and slices through space!
   */
  spawnWorldSlash(
    lockedPlayerPos: THREE.Vector3,
    lockedPlayerForward: THREE.Vector3,
    warningDurationSec: number
  ): void {
    const group = new THREE.Group();
    const planeCenter = lockedPlayerPos
      .clone()
      .addScaledVector(lockedPlayerForward, 7.5);
    group.position.copy(planeCenter);
    group.lookAt(lockedPlayerPos);

    // Narrow converging violet warning line
    const lineGeo = new THREE.PlaneGeometry(70, 0.35);
    const warningMat = new THREE.MeshBasicMaterial({
      color: 0xd946ef,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const warningLine = new THREE.Mesh(lineGeo, warningMat);
    group.add(warningLine);

    // Space-tearing planar rift shader (erupts when cut snaps!)
    const riftGeo = new THREE.PlaneGeometry(80, 4.2, 24, 4);
    const riftMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vec3 p = position;
          p.y += sin(p.x * 0.7 + uTime * 35.0) * 0.16 * uIntensity;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec2 vUv;
        void main() {
          float centerDist = abs(vUv.y - 0.5) * 2.0;
          float core = smoothstep(0.28, 0.0, centerDist);
          float edge = smoothstep(1.0, 0.12, centerDist);
          float crackle = 0.7 + 0.3 * sin(vUv.x * 60.0 - uTime * 40.0);
          vec3 violet = vec3(0.75, 0.15, 1.0);
          vec3 white = vec3(1.0, 0.96, 1.0);
          vec3 col = mix(violet, white, core) * (1.2 + crackle * 0.8);
          float alpha = edge * uIntensity;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const riftPlane = new THREE.Mesh(riftGeo, riftMat);
    riftPlane.visible = false;
    group.add(riftPlane);

    this.root.add(group);
    this.worldSlashes.push({
      group,
      lockedPlayerPos: lockedPlayerPos.clone(),
      lockedForward: lockedPlayerForward.clone().normalize(),
      age: 0,
      warningSec: warningDurationSec,
      totalSec: warningDurationSec + 0.65,
      snapped: false,
      playerDashedDuringWarning: false,
      warningLine,
      riftPlane,
      warningMat,
      riftMat,
    });
  }

  private createEnergyOrbShader(
    deepColorHex: number,
    midColorHex: number,
    coreColorHex: number,
    speed: number
  ): THREE.ShaderMaterial {
    return new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uDeepColor: { value: new THREE.Color(deepColorHex) },
        uMidColor: { value: new THREE.Color(midColorHex) },
        uCoreColor: { value: new THREE.Color(coreColorHex) },
        uSpeed: { value: speed },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpeed;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          vLocalPos = position;
          float pulse = 1.0 + 0.06 * sin(position.x * 7.0 + uTime * uSpeed)
                            * cos(position.y * 7.0 - uTime * uSpeed * 0.8);
          vec3 p = position * pulse;
          vec4 mvPos = modelViewMatrix * vec4(p, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uSpeed;
        uniform vec3 uDeepColor;
        uniform vec3 uMidColor;
        uniform vec3 uCoreColor;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying vec3 vLocalPos;
        void main() {
          float ndotv = clamp(abs(dot(vNormal, vViewDir)), 0.0, 1.0);
          float swirl = 0.5 + 0.5 * sin(
            atan(vLocalPos.z, vLocalPos.x) * 4.0 + vLocalPos.y * 5.0 - uTime * uSpeed
          );
          vec3 col = mix(uDeepColor, uMidColor, swirl * 0.7 + (1.0 - ndotv) * 0.5);
          col = mix(col, uCoreColor, pow(ndotv, 2.2) * 0.85);
          gl_FragColor = vec4(col * 1.45, 0.94);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
  }

  update(dt: number, ctx: ProjectileUpdateContext): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    const bossHitRadius = ctx.bossHitRadius ?? 3.6;

    this.updatePlayerSpells(safeDt, ctx, bossHitRadius);
    this.updateDismantles(safeDt, ctx);
    this.updateCleaves(safeDt, ctx);
    this.updateWorldSlashes(safeDt, ctx);
  }

  private updatePlayerSpells(
    dt: number,
    ctx: ProjectileUpdateContext,
    bossHitRadius: number
  ): void {
    for (let i = this.playerSpells.length - 1; i >= 0; i--) {
      const s = this.playerSpells[i];
      s.age += dt;

      if (s.shaderMat) {
        s.shaderMat.uniforms.uTime.value = s.age;
      }
      if (s.orbitRing) {
        s.orbitRing.rotation.z += dt * (s.kind === 'PURPLE' ? 7.5 : 5.2);
        s.orbitRing.rotation.x += dt * 2.1;
      }

      if (s.kind === 'BLUE') {
        const cfg = BATTLE_BALANCE.spells.blue;
        // Fly briskly then decelerate into hovering gravity singularity near target
        const distToTarget = s.targetHoverPos
          ? s.position.distanceTo(s.targetHoverPos)
          : 999;
        if (s.age < 0.65 && distToTarget > 3.5) {
          s.position.addScaledVector(s.velocity, dt);
        } else {
          s.velocity.multiplyScalar(Math.exp(-5 * dt));
          s.position.addScaledVector(s.velocity, dt);
        }
        s.position.y = Math.max(2.2, s.position.y);

        // Continuous gravitational destruction pull
        ctx.onDestructionForce?.({
          type: 'BLUE',
          origin: s.position.clone(),
          radius: cfg.pullRadius,
          strength: cfg.destructionStrength * s.powerMultiplier,
          dt,
        });

        // Ticking gravitational crush damage on Sukuna
        s.tickTimer -= dt;
        if (s.tickTimer <= 0) {
          s.tickTimer = 0.45;
          const bossCenter = this.tmpVec.copy(ctx.bossPos);
          bossCenter.y += 2.0;
          if (s.position.distanceTo(bossCenter) <= cfg.pullRadius * 0.72) {
            const tickDmg = (cfg.damage / 5) * s.powerMultiplier;
            ctx.onBossHit?.('BLUE', tickDmg);
          }
        }

        // Collapse shrink at end of lifetime
        const remain = s.maxAge - s.age;
        if (remain < 0.35) {
          s.group.scale.setScalar(Math.max(0.01, remain / 0.35));
        }

        if (s.age >= s.maxAge) {
          this.disposeGroup(s.group);
          this.playerSpells.splice(i, 1);
        }
      } else if (s.kind === 'RED') {
        const cfg = BATTLE_BALANCE.spells.red;
        if (!s.detonated) {
          s.position.addScaledVector(s.velocity, dt);
          const bossCenter = this.tmpVec.copy(ctx.bossPos);
          bossCenter.y += 2.0;
          const distBoss = s.position.distanceTo(bossCenter);
          const hitBoss = distBoss <= s.radius + bossHitRadius;
          const hitGround = s.position.y <= 0.8;
          const expiredFlight = s.age >= s.maxAge * 0.78;

          if (hitBoss || hitGround || expiredFlight) {
            this.detonateRed(s, hitBoss, ctx);
          }
        } else {
          s.detonateTimer += dt;
          const p = Math.min(1, s.detonateTimer / 0.42);
          if (s.shockwaveMesh) {
            const mat = s.shockwaveMesh.material as THREE.MeshBasicMaterial;
            s.shockwaveMesh.scale.setScalar(1 + p * cfg.blastRadius * 0.72);
            mat.opacity = (1 - p) * 0.72;
          }
          if (s.shockwaveRing) {
            const mat = s.shockwaveRing.material as THREE.MeshBasicMaterial;
            s.shockwaveRing.scale.setScalar(1 + p * cfg.blastRadius * 0.95);
            mat.opacity = (1 - p) * 0.85;
          }
          if (s.detonateTimer >= 0.44) {
            this.disposeGroup(s.group);
            this.playerSpells.splice(i, 1);
          }
        }
      } else if (s.kind === 'PURPLE') {
        const cfg = s.isPrologue200
          ? BATTLE_BALANCE.spells.purple200Prologue
          : BATTLE_BALANCE.spells.purple;

        s.position.addScaledVector(s.velocity, dt);

        // Continuous corridor annihilation force
        ctx.onDestructionForce?.({
          type: 'PURPLE',
          origin: s.position.clone(),
          direction: s.direction.clone(),
          radius: cfg.eraseRadius,
          strength: cfg.destructionStrength * s.powerMultiplier,
          dt,
        });

        // Boss / Prologue Tower impact check
        if (!s.hasHitBoss) {
          const bossCenter = this.tmpVec.copy(ctx.bossPos);
          bossCenter.y += 2.0;
          const hitDist = s.radius + bossHitRadius + (s.isPrologue200 ? 6.0 : 1.5);
          if (s.position.distanceTo(bossCenter) <= hitDist) {
            s.hasHitBoss = true;
            if (s.isPrologue200) {
              ctx.onProloguePurpleImpact?.(s.position.clone());
            } else {
              const dmg = BATTLE_BALANCE.spells.purple.damage * s.powerMultiplier;
              ctx.onBossHit?.('PURPLE', dmg, s.direction.clone());
            }
          }
        }

        // Fade out gently in final 0.4s
        const remain = s.maxAge - s.age;
        if (remain < 0.4) {
          s.group.scale.setScalar(Math.max(0.05, remain / 0.4));
        }

        if (s.age >= s.maxAge) {
          this.disposeGroup(s.group);
          this.playerSpells.splice(i, 1);
        }
      }
    }
  }

  private detonateRed(
    s: PlayerSpellEntity,
    hitBossDirectly: boolean,
    ctx: ProjectileUpdateContext
  ): void {
    const cfg = BATTLE_BALANCE.spells.red;
    s.detonated = true;
    s.detonateTimer = 0;

    if (s.coreMesh) s.coreMesh.visible = false;
    if (s.orbitRing) s.orbitRing.visible = false;

    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xff2a55,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shockwaveMesh = new THREE.Mesh(this.sphereGeo, shockMat);
    s.group.add(shockwaveMesh);
    s.shockwaveMesh = shockwaveMesh;

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffb4a2,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shockwaveRing = new THREE.Mesh(this.shockRingGeo, ringMat);
    shockwaveRing.lookAt(ctx.playerPos);
    s.group.add(shockwaveRing);
    s.shockwaveRing = shockwaveRing;

    ctx.onDestructionForce?.({
      type: 'RED',
      origin: s.position.clone(),
      direction: s.direction.clone(),
      radius: cfg.blastRadius,
      strength: cfg.destructionStrength * s.powerMultiplier,
      dt: 1,
    });
    ctx.onAudioCue?.('IMPACT');

    // Direct or splash hit on Sukuna
    const bossCenter = this.tmpVec2.copy(ctx.bossPos);
    bossCenter.y += 2.0;
    if (hitBossDirectly || s.position.distanceTo(bossCenter) <= cfg.blastRadius * 0.55) {
      const dmg = cfg.damage * s.powerMultiplier;
      ctx.onBossHit?.('RED', dmg, s.direction.clone());
    }
  }

  private updateDismantles(dt: number, ctx: ProjectileUpdateContext): void {
    for (let i = this.dismantles.length - 1; i >= 0; i--) {
      const d = this.dismantles[i];
      d.age += dt;

      if (d.intercepted) {
        // Eerie Limitless slow-mo deceleration & crystalline shatter!
        d.interceptTimer += dt;
        d.velocity.multiplyScalar(Math.exp(-16 * dt));
        d.position.addScaledVector(d.velocity, dt);
        d.bladeMat.opacity = Math.max(0, 1 - d.interceptTimer / 0.35);

        for (const shard of d.shards) {
          shard.mesh.position.addScaledVector(shard.vel, dt);
          shard.mesh.rotation.x += shard.spin.x * dt;
          shard.mesh.rotation.y += shard.spin.y * dt;
          const scale = Math.max(0.01, 1 - d.interceptTimer / 0.45);
          shard.mesh.scale.setScalar(scale);
        }

        if (d.interceptTimer >= 0.48) {
          this.disposeGroup(d.group);
          this.dismantles.splice(i, 1);
        }
        continue;
      }

      d.position.addScaledVector(d.velocity, dt);
      const dist = d.position.distanceTo(ctx.playerPos);

      // Check Limitless: Infinity interception shell (~5.8m in front of Gojo)
      if (!d.resolvedPlayerHit && ctx.playerInfinityActive && dist <= 6.2 && dist >= 1.6) {
        d.intercepted = true;
        d.interceptTimer = 0;
        d.resolvedPlayerHit = true;
        d.velocity.multiplyScalar(0.08);
        d.bladeMat.color.setHex(0x7dd3fc);
        this.spawnInfinityShatterShards(d);
        ctx.onPlayerInfinityBlock?.(d.position.clone());
        continue;
      }

      // Check direct hit / dash dodge at Gojo
      if (!d.resolvedPlayerHit && dist <= 2.7) {
        d.resolvedPlayerHit = true;
        if (ctx.playerInvulnerable) {
          ctx.onPlayerPerfectDodge?.('DISMANTLE');
        } else {
          ctx.onPlayerHit?.('DISMANTLE', d.damage, false);
        }
        this.disposeGroup(d.group);
        this.dismantles.splice(i, 1);
        continue;
      }

      if (d.age >= d.maxAge) {
        this.disposeGroup(d.group);
        this.dismantles.splice(i, 1);
      }
    }
  }

  private spawnInfinityShatterShards(d: DismantleEntity): void {
    const shardMat = new THREE.MeshBasicMaterial({
      color: 0xe0f2fe,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    for (let k = 0; k < 6; k++) {
      const mesh = new THREE.Mesh(this.shardGeo, shardMat);
      const angle = (k / 6) * Math.PI * 2;
      mesh.position.set(Math.cos(angle) * 0.9, Math.sin(angle) * 0.9, 0);
      d.group.add(mesh);
      d.shards.push({
        mesh,
        vel: new THREE.Vector3(
          Math.cos(angle) * (4.5 + (k % 2) * 2),
          Math.sin(angle) * (4.5 + (k % 3) * 1.5),
          (k % 2 === 0 ? 1 : -1) * 2.5
        ),
        spin: new THREE.Vector3(8 + k, 11 - k, 6),
      });
    }
  }

  private updateCleaves(dt: number, ctx: ProjectileUpdateContext): void {
    for (let i = this.cleaves.length - 1; i >= 0; i--) {
      const c = this.cleaves[i];
      c.age += dt;

      // Track slightly in front of player during telegraph so close-range pressure stays readable
      if (!c.snapped) {
        c.group.position.copy(ctx.playerPos).addScaledVector(ctx.playerForward, 4.4);
        c.group.lookAt(ctx.playerPos);

        const p = Math.min(1, c.age / c.telegraphSec);
        const pulse = 0.45 + 0.55 * Math.sin(c.age * 28);
        c.matA.opacity = 0.35 + p * 0.55 * pulse;
        c.matB.opacity = c.matA.opacity;
        const scale = 0.55 + p * 0.65;
        c.slashA.scale.set(scale, 0.5 + p * 0.7, 1);
        c.slashB.scale.set(scale, 0.5 + p * 0.7, 1);

        if (c.age >= c.telegraphSec) {
          c.snapped = true;
          c.matA.color.setHex(0xffffff);
          c.matB.color.setHex(0xffffff);
          c.matA.opacity = 1;
          c.matB.opacity = 1;
          c.slashA.scale.set(1.6, 2.2, 1);
          c.slashB.scale.set(1.6, 2.2, 1);
          ctx.onAudioCue?.('SLASH');

          if (ctx.playerInvulnerable) {
            ctx.onPlayerPerfectDodge?.('CLEAVE');
          } else {
            // Cleave at point-blank pierces passive Infinity — requires Dash or Red!
            ctx.onPlayerHit?.('CLEAVE', c.damage, true);
          }
        }
      } else {
        const after = (c.age - c.telegraphSec) / Math.max(0.05, c.totalSec - c.telegraphSec);
        c.matA.opacity = Math.max(0, 1 - after);
        c.matB.opacity = Math.max(0, 1 - after);
      }

      if (c.age >= c.totalSec) {
        this.disposeGroup(c.group);
        this.cleaves.splice(i, 1);
      }
    }
  }

  private updateWorldSlashes(dt: number, ctx: ProjectileUpdateContext): void {
    for (let i = this.worldSlashes.length - 1; i >= 0; i--) {
      const ws = this.worldSlashes[i];
      ws.age += dt;
      ws.riftMat.uniforms.uTime.value = ws.age;

      if (!ws.snapped) {
        if (ctx.playerInvulnerable || ctx.playerPos.distanceTo(ws.lockedPlayerPos) >= 4.5) {
          ws.playerDashedDuringWarning = true;
        }
        const progress = Math.min(1, ws.age / Math.max(0.05, ws.warningSec));
        // Warning horizontal line tightens to a razor-thin blinding violet beam
        const thickness = THREE.MathUtils.lerp(2.4, 0.14, progress);
        ws.warningLine.scale.set(1, thickness, 1);
        ws.warningMat.opacity = 0.55 + 0.45 * Math.sin(ws.age * 24);
        ws.warningMat.color.setHSL(0.82 - progress * 0.06, 0.95, 0.58 + progress * 0.35);

        if (ws.age >= ws.warningSec) {
          ws.snapped = true;
          ws.warningLine.visible = false;
          ws.riftPlane.visible = true;
          ws.riftMat.uniforms.uIntensity.value = 1.0;

          ctx.onAudioCue?.('WORLD_SLASH_CUT');

          // Slice buildings behind Gojo for dramatic Shinjuku destruction!
          this.tmpRight.crossVectors(ws.lockedForward, this.tmpUp).normalize();
          ctx.onDestructionForce?.({
            type: 'PURPLE',
            origin: ws.lockedPlayerPos.clone().addScaledVector(ws.lockedForward, -14),
            direction: this.tmpRight.clone(),
            radius: 22,
            strength: 160,
            dt: 0.4,
          });

          // World Cutting Slash bypasses Infinity — ONLY dash I-frames or lateral displacement dodges it!
          const lateralDist = ctx.playerPos.distanceTo(ws.lockedPlayerPos);
          const dodged =
            ws.playerDashedDuringWarning ||
            ctx.playerInvulnerable ||
            lateralDist >= 4.5;
          if (dodged) {
            ctx.onPlayerPerfectDodge?.('WORLD_SLASH');
            ctx.onWorldSlashDodged?.();
          } else {
            ctx.onPlayerHit?.(
              'WORLD_SLASH',
              BATTLE_BALANCE.sukuna.phase3.worldSlashDamage,
              true
            );
          }
        }
      } else {
        const after = (ws.age - ws.warningSec) / Math.max(0.05, ws.totalSec - ws.warningSec);
        ws.riftMat.uniforms.uIntensity.value = Math.max(0, 1 - after);
        ws.riftPlane.scale.y = 1 + after * 1.4;
      }

      if (ws.age >= ws.totalSec) {
        this.disposeGroup(ws.group);
        this.worldSlashes.splice(i, 1);
      }
    }
  }

  getActiveCount(): number {
    return (
      this.playerSpells.length +
      this.dismantles.length +
      this.cleaves.length +
      this.worldSlashes.length
    );
  }

  clearAll(): void {
    for (const s of this.playerSpells) this.disposeGroup(s.group);
    for (const d of this.dismantles) this.disposeGroup(d.group);
    for (const c of this.cleaves) this.disposeGroup(c.group);
    for (const w of this.worldSlashes) this.disposeGroup(w.group);
    this.playerSpells.length = 0;
    this.dismantles.length = 0;
    this.cleaves.length = 0;
    this.worldSlashes.length = 0;
  }

  private disposeGroup(group: THREE.Group): void {
    this.root.remove(group);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        // Keep shared geometries intact; dispose only per-entity geometries & materials
        if (
          obj.geometry !== this.sphereGeo &&
          obj.geometry !== this.ringGeo &&
          obj.geometry !== this.shockRingGeo &&
          obj.geometry !== this.shardGeo
        ) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });
  }

  dispose(): void {
    this.clearAll();
    this.scene.remove(this.root);
    this.sphereGeo.dispose();
    this.ringGeo.dispose();
    this.shockRingGeo.dispose();
    this.shardGeo.dispose();
  }
}
