import * as THREE from 'three';
import { BATTLE_BALANCE } from '../config/battleBalance';
import type { DestructionForce } from '../types';
import { createBuildingWindowMaterial } from '../vfx/Shaders';

export interface BuildingBlockDescriptor {
  buildingId: string;
  floorIndex: number;
  position: THREE.Vector3;
  size: THREE.Vector3;
  color: THREE.Color;
  integrity?: number;
}

export interface DestructionApplyResult {
  blocksDestroyed: number;
  debrisAffected: number;
  pulledDebrisCount: number;
  vortexDebrisDamage: number;
}

export interface BuildingBoundsSummary {
  id: string;
  center: THREE.Vector3;
  halfSize: THREE.Vector3;
  height: number;
}

interface ManagedBlock {
  index: number;
  buildingId: string;
  floorIndex: number;
  position: THREE.Vector3;
  size: THREE.Vector3;
  halfRadius: number;
  color: THREE.Color;
  maxIntegrity: number;
  integrity: number;
  intact: boolean;
  originalMatrix: THREE.Matrix4;
}

type DebrisMode = 'FREE' | 'VORTEX' | 'PURPLE_ASH';

interface DebrisPiece {
  active: boolean;
  mode: DebrisMode;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  rotation: THREE.Euler;
  angularVelocity: THREE.Vector3;
  baseScale: THREE.Vector3;
  color: THREE.Color;
  life: number;
  maxLife: number;
  vortexOrigin: THREE.Vector3;
  vortexTimer: number;
  vortexStrength: number;
}

interface AttachedDecoration {
  buildingId: string;
  floorIndex: number;
  object: THREE.Object3D;
  origPos: THREE.Vector3;
  origQuat: THREE.Quaternion;
  origScale: THREE.Vector3;
  detached: boolean;
  velocity: THREE.Vector3;
  angularVel: THREE.Vector3;
  fallTimer: number;
}

interface DustParticle {
  active: boolean;
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  color: THREE.Color;
  life: number;
  maxLife: number;
}

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const GRAVITY = -26;
const PARTICLE_POOL_SIZE = 420;

/**
 * High-FPS modular building destruction & 300-piece InstancedMesh debris object pool
 * supporting Gojo's Blue (vortex pull), Red (radial blast), and Hollow Purple (corridor erasure + collapse).
 */
export class DestructibleSystem {
  public readonly group = new THREE.Group();

  private readonly maxDebris: number;
  private blocks: ManagedBlock[] = [];
  private buildingFloors = new Map<string, Map<number, ManagedBlock[]>>();
  private buildingBounds = new Map<string, { min: THREE.Vector3; max: THREE.Vector3 }>();
  private blockInstancedMesh: THREE.InstancedMesh | null = null;
  private blockMaterial: THREE.ShaderMaterial;
  private blockGeometry: THREE.BoxGeometry;
  private blocksDirty = false;

  private readonly debrisPool: DebrisPiece[] = [];
  private debrisCursor = 0;
  private readonly debrisMesh: THREE.InstancedMesh;
  private readonly debrisGeometry: THREE.DodecahedronGeometry;
  private readonly debrisMaterial: THREE.MeshStandardMaterial;

  private readonly particles: DustParticle[] = [];
  private particleCursor = 0;
  private readonly particleGeometry: THREE.BufferGeometry;
  private readonly particlePositions: Float32Array;
  private readonly particleColors: Float32Array;
  private readonly particleMaterial: THREE.PointsMaterial;
  private readonly particlePoints: THREE.Points;

  private readonly attachedDecorations: AttachedDecoration[] = [];

  private totalDestroyedBlocks = 0;
  private elapsed = 0;

  // Pre-allocated scratch math objects (zero GC per frame)
  private readonly tmpMat = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpVecC = new THREE.Vector3();
  private readonly tmpColor = new THREE.Color();

  constructor(scene: THREE.Scene, maxDebris = BATTLE_BALANCE.destruction.maxDebrisPool) {
    this.maxDebris = maxDebris;
    this.group.name = 'DestructibleSystemGroup';
    scene.add(this.group);

    this.blockGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.blockMaterial = createBuildingWindowMaterial({
      fogColor: '#220e2e',
      fogNear: 120,
      fogFar: 360,
      windowScale: 0.42,
      emissiveBoost: 0.92,
    });

    // 300-piece InstancedMesh concrete/facade rubble pool
    this.debrisGeometry = new THREE.DodecahedronGeometry(0.68, 0);
    this.debrisMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.82,
      metalness: 0.16,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeometry, this.debrisMaterial, this.maxDebris);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;

    for (let i = 0; i < this.maxDebris; i++) {
      this.debrisPool.push({
        active: false,
        mode: 'FREE',
        position: new THREE.Vector3(),
        velocity: new THREE.Vector3(),
        rotation: new THREE.Euler(),
        angularVelocity: new THREE.Vector3(),
        baseScale: new THREE.Vector3(1, 1, 1),
        color: new THREE.Color('#6b667a'),
        life: 0,
        maxLife: 4,
        vortexOrigin: new THREE.Vector3(),
        vortexTimer: 0,
        vortexStrength: 25,
      });
      this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
      this.debrisMesh.setColorAt(i, new THREE.Color('#6b667a'));
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
    this.group.add(this.debrisMesh);

    // Pooled additive dust / violet disintegration sparks
    this.particlePositions = new Float32Array(PARTICLE_POOL_SIZE * 3);
    this.particleColors = new Float32Array(PARTICLE_POOL_SIZE * 3);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particles.push({
        active: false,
        position: new THREE.Vector3(0, -999, 0),
        velocity: new THREE.Vector3(),
        color: new THREE.Color('#b64cff'),
        life: 0,
        maxLife: 1,
      });
      this.particlePositions[i * 3 + 1] = -999;
    }
    this.particleGeometry = new THREE.BufferGeometry();
    this.particleGeometry.setAttribute(
      'position',
      new THREE.BufferAttribute(this.particlePositions, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.particleGeometry.setAttribute(
      'color',
      new THREE.BufferAttribute(this.particleColors, 3).setUsage(THREE.DynamicDrawUsage),
    );
    this.particleMaterial = new THREE.PointsMaterial({
      size: 1.55,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    this.particlePoints = new THREE.Points(this.particleGeometry, this.particleMaterial);
    this.particlePoints.frustumCulled = false;
    this.group.add(this.particlePoints);
  }

  /**
   * Registers all modular destructible building blocks in one batched InstancedMesh.
   */
  public registerBuildingBlocks(descriptors: BuildingBlockDescriptor[]): void {
    if (this.blockInstancedMesh) {
      this.group.remove(this.blockInstancedMesh);
      this.blockInstancedMesh.dispose();
    }

    this.blocks = [];
    this.buildingFloors.clear();
    this.buildingBounds.clear();
    this.totalDestroyedBlocks = 0;

    const count = Math.max(1, descriptors.length);
    const mesh = new THREE.InstancedMesh(this.blockGeometry, this.blockMaterial, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;

    for (let i = 0; i < descriptors.length; i++) {
      const desc = descriptors[i];
      const mat = new THREE.Matrix4().compose(
        desc.position,
        new THREE.Quaternion(),
        desc.size,
      );
      mesh.setMatrixAt(i, mat);
      mesh.setColorAt(i, desc.color);

      const block: ManagedBlock = {
        index: i,
        buildingId: desc.buildingId,
        floorIndex: desc.floorIndex,
        position: desc.position.clone(),
        size: desc.size.clone(),
        halfRadius: desc.size.length() * 0.5,
        color: desc.color.clone(),
        maxIntegrity: desc.integrity ?? 24,
        integrity: desc.integrity ?? 24,
        intact: true,
        originalMatrix: mat,
      };
      this.blocks.push(block);

      let floorMap = this.buildingFloors.get(desc.buildingId);
      if (!floorMap) {
        floorMap = new Map<number, ManagedBlock[]>();
        this.buildingFloors.set(desc.buildingId, floorMap);
      }
      let floorList = floorMap.get(desc.floorIndex);
      if (!floorList) {
        floorList = [];
        floorMap.set(desc.floorIndex, floorList);
      }
      floorList.push(block);

      let bounds = this.buildingBounds.get(desc.buildingId);
      if (!bounds) {
        bounds = {
          min: new THREE.Vector3(Infinity, Infinity, Infinity),
          max: new THREE.Vector3(-Infinity, -Infinity, -Infinity),
        };
        this.buildingBounds.set(desc.buildingId, bounds);
      }
      bounds.min.x = Math.min(bounds.min.x, desc.position.x - desc.size.x * 0.5);
      bounds.min.y = Math.min(bounds.min.y, desc.position.y - desc.size.y * 0.5);
      bounds.min.z = Math.min(bounds.min.z, desc.position.z - desc.size.z * 0.5);
      bounds.max.x = Math.max(bounds.max.x, desc.position.x + desc.size.x * 0.5);
      bounds.max.y = Math.max(bounds.max.y, desc.position.y + desc.size.y * 0.5);
      bounds.max.z = Math.max(bounds.max.z, desc.position.z + desc.size.z * 0.5);
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.blockInstancedMesh = mesh;
    this.group.add(mesh);
  }

  /**
   * Registers a neon signboard or rooftop prop attached to a destructible building so it falls when broken.
   */
  public registerAttachedDecoration(
    buildingId: string,
    floorIndex: number,
    object: THREE.Object3D,
  ): void {
    this.attachedDecorations.push({
      buildingId,
      floorIndex,
      object,
      origPos: object.position.clone(),
      origQuat: object.quaternion.clone(),
      origScale: object.scale.clone(),
      detached: false,
      velocity: new THREE.Vector3(),
      angularVel: new THREE.Vector3(),
      fallTimer: 0,
    });
  }

  /**
   * Applies Gojo's BLUE / RED / PURPLE destruction physics to nearby buildings and active debris.
   */
  public applyForce(force: DestructionForce): DestructionApplyResult {
    const result: DestructionApplyResult = {
      blocksDestroyed: 0,
      debrisAffected: 0,
      pulledDebrisCount: 0,
      vortexDebrisDamage: 0,
    };

    const dt = Math.max(force.dt, 0.016);
    const affectedBuildings = new Set<string>();

    if (force.type === 'BLUE') {
      // Tear loose building facades within pull radius (capped per call for dramatic gradual peel)
      let tornThisTick = 0;
      const maxTornPerTick = 5;

      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        if (!block.intact) continue;
        const dist = block.position.distanceTo(force.origin);
        if (dist > force.radius + block.halfRadius) continue;

        const falloff = 1 - THREE.MathUtils.clamp(dist / (force.radius + block.halfRadius), 0, 1);
        block.integrity -= force.strength * dt * (1.2 + falloff * 2.6);

        if (block.integrity <= 0 && tornThisTick < maxTornPerTick) {
          this.shatterBlock(block, 'BLUE', force.origin, force.strength);
          affectedBuildings.add(block.buildingId);
          tornThisTick++;
          result.blocksDestroyed++;
        }
      }

      // Spiral nearby debris inward along a logarithmic vortex toward force.origin
      const captureRadius = force.radius * 1.4;
      for (let i = 0; i < this.debrisPool.length; i++) {
        const d = this.debrisPool[i];
        if (!d.active) continue;
        const dist = d.position.distanceTo(force.origin);
        if (dist <= captureRadius) {
          d.mode = 'VORTEX';
          d.vortexOrigin.copy(force.origin);
          d.vortexTimer = 0.24;
          d.vortexStrength = force.strength;
          d.life = Math.min(d.life, d.maxLife * 0.55); // keep orbiting while Blue persists
          result.debrisAffected++;
          result.pulledDebrisCount++;
        }
      }

      // Ambient blue vacuum sparks spiraling toward origin
      if (Math.random() < 0.7) {
        const ang = Math.random() * Math.PI * 2;
        const rad = force.radius * (0.45 + Math.random() * 0.45);
        this.tmpVecA.set(
          force.origin.x + Math.cos(ang) * rad,
          force.origin.y + (Math.random() - 0.5) * 10,
          force.origin.z + Math.sin(ang) * rad,
        );
        this.tmpVecB.subVectors(force.origin, this.tmpVecA).normalize().multiplyScalar(18);
        this.spawnParticle(this.tmpVecA, this.tmpVecB, this.tmpColor.set('#38e8ff'), 0.65);
      }

      result.vortexDebrisDamage = Math.min(28, result.pulledDebrisCount * 0.85);
    } else if (force.type === 'RED') {
      // Instant radial blast impulse shattering facades and flinging chunks outward
      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        if (!block.intact) continue;
        const dist = block.position.distanceTo(force.origin);
        if (dist > force.radius + block.halfRadius) continue;

        const falloff = 1 - THREE.MathUtils.clamp(dist / (force.radius + block.halfRadius), 0, 1);
        block.integrity -= force.strength * (0.45 + falloff * 1.4);
        if (block.integrity <= 0) {
          this.shatterBlock(block, 'RED', force.origin, force.strength);
          affectedBuildings.add(block.buildingId);
          result.blocksDestroyed++;
        }
      }

      // Fling all existing debris radially outward
      const blastRadius = force.radius * 1.5;
      for (let i = 0; i < this.debrisPool.length; i++) {
        const d = this.debrisPool[i];
        if (!d.active) continue;
        this.tmpVecA.subVectors(d.position, force.origin);
        const dist = this.tmpVecA.length();
        if (dist <= blastRadius && dist > 0.01) {
          const falloff = 1 - dist / blastRadius;
          this.tmpVecA.divideScalar(dist);
          d.mode = 'FREE';
          d.vortexTimer = 0;
          d.velocity.addScaledVector(this.tmpVecA, force.strength * (0.65 + falloff * 1.1));
          d.velocity.y += 8 + falloff * 14;
          d.angularVelocity.set(
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 14,
            (Math.random() - 0.5) * 14,
          );
          result.debrisAffected++;
        }
      }

      // Crimson-dust radial burst
      for (let p = 0; p < 18; p++) {
        const theta = Math.random() * Math.PI * 2;
        const phi = (Math.random() - 0.3) * Math.PI * 0.7;
        const speed = 16 + Math.random() * 24;
        this.tmpVecB.set(
          Math.cos(theta) * Math.cos(phi) * speed,
          Math.abs(Math.sin(phi)) * speed * 0.7 + 4,
          Math.sin(theta) * Math.cos(phi) * speed,
        );
        this.tmpColor.set(p % 3 === 0 ? '#ff3a48' : '#b89ca8');
        this.spawnParticle(force.origin, this.tmpVecB, this.tmpColor, 0.75 + Math.random() * 0.45);
      }
    } else if (force.type === 'PURPLE') {
      // Annihilates ALL blocks along a swept cylinder path and collapses upper floors
      const dir = this.tmpVecC.copy(force.direction ?? new THREE.Vector3(0, 0, -1));
      if (dir.lengthSq() < 0.0001) dir.set(0, 0, -1);
      dir.normalize();
      const halfSegmentLen = Math.max(force.radius * 0.8, 12);

      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        if (!block.intact) continue;

        // Distance from block center to swept cylinder segment [origin - dir*L, origin + dir*L]
        this.tmpVecA.subVectors(block.position, force.origin);
        const proj = THREE.MathUtils.clamp(this.tmpVecA.dot(dir), -halfSegmentLen, halfSegmentLen);
        this.tmpVecB.copy(force.origin).addScaledVector(dir, proj);
        const perpDist = block.position.distanceTo(this.tmpVecB);

        if (perpDist <= force.radius + block.halfRadius * 0.85) {
          this.shatterBlock(block, 'PURPLE', force.origin, force.strength);
          affectedBuildings.add(block.buildingId);
          result.blocksDestroyed++;
        }
      }

      // Vaporize & violently scatter existing debris in path
      for (let i = 0; i < this.debrisPool.length; i++) {
        const d = this.debrisPool[i];
        if (!d.active) continue;
        this.tmpVecA.subVectors(d.position, force.origin);
        const dist = this.tmpVecA.length();
        if (dist <= force.radius * 1.45 && dist > 0.01) {
          this.tmpVecA.divideScalar(dist);
          d.mode = 'PURPLE_ASH';
          d.color.set('#c45cff');
          this.debrisMesh.setColorAt(i, d.color);
          if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
          d.velocity.copy(this.tmpVecA).multiplyScalar(32 + Math.random() * 18);
          d.velocity.y += 10;
          d.life = Math.max(d.life, d.maxLife - 1.1);
          result.debrisAffected++;
        }
      }
    }

    // Structural cascade: if lower floors are hollowed out, collapse upper floors!
    for (const buildingId of affectedBuildings) {
      result.blocksDestroyed += this.checkStructuralCollapse(buildingId, force.origin, force.type);
    }

    if (this.blocksDirty && this.blockInstancedMesh) {
      this.blockInstancedMesh.instanceMatrix.needsUpdate = true;
      this.blocksDirty = false;
    }

    return result;
  }

  /**
   * Obliterates an entire building (used for Ch.223 prologue 200% Hollow Purple tower collapse).
   */
  public demolishBuilding(buildingId: string, origin: THREE.Vector3): number {
    const floorMap = this.buildingFloors.get(buildingId);
    if (!floorMap) return 0;

    let destroyed = 0;
    for (const [, floorBlocks] of floorMap) {
      for (let i = 0; i < floorBlocks.length; i++) {
        const block = floorBlocks[i];
        if (!block.intact) continue;
        this.shatterBlock(block, 'PURPLE', origin, 140);
        destroyed++;
      }
    }

    this.detachBuildingDecorations(buildingId, -1, origin, 32);

    if (this.blocksDirty && this.blockInstancedMesh) {
      this.blockInstancedMesh.instanceMatrix.needsUpdate = true;
      this.blocksDirty = false;
    }
    return destroyed;
  }

  /**
   * Advances debris physics, logarithmic Blue vortices, falling signs, and disintegration particles.
   */
  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.elapsed += safeDt;
    this.blockMaterial.uniforms.uTime.value = this.elapsed;

    // 1. Update 300-piece InstancedMesh debris pool
    let debrisUpdated = false;
    for (let i = 0; i < this.debrisPool.length; i++) {
      const d = this.debrisPool[i];
      if (!d.active) continue;
      debrisUpdated = true;

      d.life += safeDt;
      if (d.life >= d.maxLife) {
        d.active = false;
        this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
        continue;
      }

      if (d.mode === 'VORTEX') {
        d.vortexTimer -= safeDt;
        if (d.vortexTimer <= 0) {
          d.mode = 'FREE';
        } else {
          // Logarithmic spiral toward vortexOrigin: inward pull + strong tangent swirl + slight lift
          this.tmpVecA.subVectors(d.vortexOrigin, d.position);
          const dist = this.tmpVecA.length();
          if (dist > 0.25) {
            this.tmpVecA.divideScalar(dist);
            // Tangent around Y axis
            this.tmpVecB.set(-this.tmpVecA.z, 0.16, this.tmpVecA.x).normalize();
            const inwardPull = Math.min(52, d.vortexStrength * 1.45);
            const swirlSpeed = Math.min(48, d.vortexStrength * 1.35 + (14 / (dist + 1.5)));
            d.velocity.x = THREE.MathUtils.lerp(
              d.velocity.x,
              this.tmpVecA.x * inwardPull + this.tmpVecB.x * swirlSpeed,
              1 - Math.exp(-safeDt * 7.5),
            );
            d.velocity.y = THREE.MathUtils.lerp(
              d.velocity.y,
              this.tmpVecA.y * inwardPull + 2.5 * Math.sin(this.elapsed * 5 + i),
              1 - Math.exp(-safeDt * 6.5),
            );
            d.velocity.z = THREE.MathUtils.lerp(
              d.velocity.z,
              this.tmpVecA.z * inwardPull + this.tmpVecB.z * swirlSpeed,
              1 - Math.exp(-safeDt * 7.5),
            );
          } else {
            // Orbit tightly around singularity core
            d.velocity.multiplyScalar(0.92);
          }
        }
      } else {
        // Gravity + subtle air drag
        d.velocity.y += (d.mode === 'PURPLE_ASH' ? GRAVITY * 0.45 : GRAVITY) * safeDt;
        d.velocity.multiplyScalar(1 - safeDt * 0.28);
      }

      d.position.addScaledVector(d.velocity, safeDt);
      d.rotation.x += d.angularVelocity.x * safeDt;
      d.rotation.y += d.angularVelocity.y * safeDt;
      d.rotation.z += d.angularVelocity.z * safeDt;

      // Ground bounce with realistic restitution & friction
      const floorY = d.baseScale.y * 0.48;
      if (d.position.y < floorY) {
        d.position.y = floorY;
        if (Math.abs(d.velocity.y) > 2.2) {
          d.velocity.y = -d.velocity.y * 0.34;
          d.velocity.x *= 0.74;
          d.velocity.z *= 0.74;
          d.angularVelocity.multiplyScalar(0.7);
        } else {
          d.velocity.y = 0;
          d.velocity.x *= 0.82;
          d.velocity.z *= 0.82;
          d.angularVelocity.multiplyScalar(0.75);
        }
      }

      // Smoothly shrink into pool during final 0.85s
      const remain = d.maxLife - d.life;
      const fadeScale = remain < 0.85 ? Math.max(0.001, remain / 0.85) : 1.0;
      this.tmpScale.copy(d.baseScale).multiplyScalar(fadeScale);
      this.tmpQuat.setFromEuler(d.rotation);
      this.tmpMat.compose(d.position, this.tmpQuat, this.tmpScale);
      this.debrisMesh.setMatrixAt(i, this.tmpMat);
    }

    if (debrisUpdated) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
    }

    // 2. Update detached falling neon signs / rooftop props
    for (let i = 0; i < this.attachedDecorations.length; i++) {
      const dec = this.attachedDecorations[i];
      if (!dec.detached || !dec.object.visible) continue;
      dec.fallTimer += safeDt;
      dec.velocity.y += GRAVITY * safeDt;
      dec.object.position.addScaledVector(dec.velocity, safeDt);
      dec.object.rotation.x += dec.angularVel.x * safeDt;
      dec.object.rotation.y += dec.angularVel.y * safeDt;
      dec.object.rotation.z += dec.angularVel.z * safeDt;

      if (dec.object.position.y < 0.6) {
        dec.object.position.y = 0.6;
        dec.velocity.y = Math.abs(dec.velocity.y) * 0.25;
        dec.velocity.x *= 0.65;
        dec.velocity.z *= 0.65;
      }
      if (dec.fallTimer > 3.2) {
        const s = Math.max(0, 1 - (dec.fallTimer - 3.2) * 1.4);
        dec.object.scale.copy(dec.origScale).multiplyScalar(s);
        if (s <= 0.01) dec.object.visible = false;
      }
    }

    // 3. Update additive disintegration & dust particles
    let particlesDirty = false;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      particlesDirty = true;

      p.life += safeDt;
      if (p.life >= p.maxLife) {
        p.active = false;
        this.particlePositions[i * 3 + 1] = -999;
        continue;
      }

      p.velocity.multiplyScalar(1 - safeDt * 1.35);
      p.velocity.y += 2.2 * safeDt;
      p.position.addScaledVector(p.velocity, safeDt);

      const fade = 1 - p.life / p.maxLife;
      const idx = i * 3;
      this.particlePositions[idx] = p.position.x;
      this.particlePositions[idx + 1] = p.position.y;
      this.particlePositions[idx + 2] = p.position.z;
      this.particleColors[idx] = p.color.r * fade;
      this.particleColors[idx + 1] = p.color.g * fade;
      this.particleColors[idx + 2] = p.color.b * fade;
    }

    if (particlesDirty) {
      this.particleGeometry.attributes.position.needsUpdate = true;
      this.particleGeometry.attributes.color.needsUpdate = true;
    }
  }

  /**
   * Restores all destructible buildings, neon signs, debris pool, and particles for instant replay.
   */
  public reset(): void {
    this.totalDestroyedBlocks = 0;

    if (this.blockInstancedMesh) {
      for (let i = 0; i < this.blocks.length; i++) {
        const block = this.blocks[i];
        block.intact = true;
        block.integrity = block.maxIntegrity;
        this.blockInstancedMesh.setMatrixAt(block.index, block.originalMatrix);
      }
      this.blockInstancedMesh.instanceMatrix.needsUpdate = true;
    }
    this.blocksDirty = false;

    for (let i = 0; i < this.debrisPool.length; i++) {
      this.debrisPool[i].active = false;
      this.debrisMesh.setMatrixAt(i, ZERO_MATRIX);
    }
    this.debrisMesh.instanceMatrix.needsUpdate = true;

    for (let i = 0; i < this.attachedDecorations.length; i++) {
      const dec = this.attachedDecorations[i];
      dec.detached = false;
      dec.fallTimer = 0;
      dec.velocity.set(0, 0, 0);
      dec.angularVel.set(0, 0, 0);
      dec.object.position.copy(dec.origPos);
      dec.object.quaternion.copy(dec.origQuat);
      dec.object.scale.copy(dec.origScale);
      dec.object.visible = true;
    }

    for (let i = 0; i < this.particles.length; i++) {
      this.particles[i].active = false;
      this.particlePositions[i * 3 + 1] = -999;
    }
    this.particleGeometry.attributes.position.needsUpdate = true;
  }

  public setShrineTint(tint: number): void {
    this.blockMaterial.uniforms.uShrineTint.value = THREE.MathUtils.clamp(tint, 0, 1);
  }

  public getDestroyedBlockCount(): number {
    return this.totalDestroyedBlocks;
  }

  public getTotalBlockCount(): number {
    return this.blocks.length;
  }

  public getBuildingCenter(buildingId: string): THREE.Vector3 | null {
    const b = this.buildingBounds.get(buildingId);
    if (!b) return null;
    return new THREE.Vector3().addVectors(b.min, b.max).multiplyScalar(0.5);
  }

  public getBuildingRooftopPosition(buildingId: string): THREE.Vector3 | null {
    const b = this.buildingBounds.get(buildingId);
    if (!b) return null;
    return new THREE.Vector3((b.min.x + b.max.x) * 0.5, b.max.y, (b.min.z + b.max.z) * 0.5);
  }

  public getBuildingBounds(): BuildingBoundsSummary[] {
    const list: BuildingBoundsSummary[] = [];
    for (const [id, b] of this.buildingBounds) {
      const center = new THREE.Vector3().addVectors(b.min, b.max).multiplyScalar(0.5);
      const halfSize = new THREE.Vector3().subVectors(b.max, b.min).multiplyScalar(0.5);
      list.push({ id, center, halfSize, height: b.max.y - b.min.y });
    }
    return list;
  }

  public dispose(): void {
    if (this.blockInstancedMesh) {
      this.blockInstancedMesh.dispose();
    }
    this.blockGeometry.dispose();
    this.blockMaterial.dispose();
    this.debrisMesh.dispose();
    this.debrisGeometry.dispose();
    this.debrisMaterial.dispose();
    this.particleGeometry.dispose();
    this.particleMaterial.dispose();
  }

  private shatterBlock(
    block: ManagedBlock,
    cause: 'BLUE' | 'RED' | 'PURPLE',
    origin: THREE.Vector3,
    strength: number,
  ): void {
    if (!block.intact) return;
    block.intact = false;
    this.totalDestroyedBlocks++;

    if (this.blockInstancedMesh) {
      this.blockInstancedMesh.setMatrixAt(block.index, ZERO_MATRIX);
      this.blocksDirty = true;
    }

    this.detachBuildingDecorations(block.buildingId, block.floorIndex, origin, cause === 'RED' ? 24 : 14);

    // Spawn 2–3 pooled rubble chunks per shattered facade block
    const chunkCount = cause === 'PURPLE' ? 2 : 3;
    for (let c = 0; c < chunkCount; c++) {
      this.tmpVecA.set(
        block.position.x + (Math.random() - 0.5) * block.size.x * 0.7,
        block.position.y + (Math.random() - 0.5) * block.size.y * 0.7,
        block.position.z + (Math.random() - 0.5) * block.size.z * 0.7,
      );

      if (cause === 'BLUE') {
        this.tmpVecB.subVectors(origin, this.tmpVecA).normalize().multiplyScalar(14 + Math.random() * 12);
        this.tmpVecB.y += 4 + Math.random() * 5;
        this.spawnDebris(
          this.tmpVecA,
          this.tmpVecB,
          block.color,
          'VORTEX',
          origin,
          strength,
          4.5 + Math.random() * 2.5,
        );
      } else if (cause === 'RED') {
        this.tmpVecB.subVectors(this.tmpVecA, origin);
        if (this.tmpVecB.lengthSq() < 0.01) this.tmpVecB.set(Math.random() - 0.5, 1, Math.random() - 0.5);
        this.tmpVecB.normalize().multiplyScalar(24 + Math.random() * 26);
        this.tmpVecB.y += 9 + Math.random() * 12;
        this.spawnDebris(
          this.tmpVecA,
          this.tmpVecB,
          block.color,
          'FREE',
          origin,
          strength,
          3.8 + Math.random() * 2.0,
        );
      } else {
        // PURPLE: glowing violet-edged annihilation chunks + bright violet disintegration sparks
        this.tmpVecB.subVectors(this.tmpVecA, origin);
        if (this.tmpVecB.lengthSq() < 0.01) this.tmpVecB.set(Math.random() - 0.5, 0.5, Math.random() - 0.5);
        this.tmpVecB.normalize().multiplyScalar(12 + Math.random() * 22);
        this.tmpVecB.y += 5 + Math.random() * 10;
        this.tmpColor.copy(block.color).lerp(new THREE.Color('#c85aff'), 0.62);
        this.spawnDebris(
          this.tmpVecA,
          this.tmpVecB,
          this.tmpColor,
          'PURPLE_ASH',
          origin,
          strength,
          2.2 + Math.random() * 1.4,
        );
      }
    }

    // Spawn disintegration / dust particles
    const pCount = cause === 'PURPLE' ? 7 : 3;
    for (let p = 0; p < pCount; p++) {
      this.tmpVecA.set(
        block.position.x + (Math.random() - 0.5) * block.size.x,
        block.position.y + (Math.random() - 0.5) * block.size.y,
        block.position.z + (Math.random() - 0.5) * block.size.z,
      );
      this.tmpVecB.set(
        (Math.random() - 0.5) * 16,
        3 + Math.random() * 12,
        (Math.random() - 0.5) * 16,
      );
      if (cause === 'PURPLE') {
        this.tmpColor.set(p % 2 === 0 ? '#d26bff' : '#6be4ff');
      } else if (cause === 'BLUE') {
        this.tmpColor.set('#44dcff');
      } else {
        this.tmpColor.set('#d9b8b0');
      }
      this.spawnParticle(this.tmpVecA, this.tmpVecB, this.tmpColor, cause === 'PURPLE' ? 1.15 : 0.75);
    }
  }

  private checkStructuralCollapse(
    buildingId: string,
    origin: THREE.Vector3,
    cause: 'BLUE' | 'RED' | 'PURPLE',
  ): number {
    const floorMap = this.buildingFloors.get(buildingId);
    if (!floorMap) return 0;

    let lowestCollapsedFloor = Infinity;
    for (const [floorIndex, floorBlocks] of floorMap) {
      let intactCount = 0;
      for (let i = 0; i < floorBlocks.length; i++) {
        if (floorBlocks[i].intact) intactCount++;
      }
      if (floorBlocks.length > 0 && intactCount / floorBlocks.length < 0.42) {
        lowestCollapsedFloor = Math.min(lowestCollapsedFloor, floorIndex);
      }
    }

    if (!Number.isFinite(lowestCollapsedFloor)) return 0;

    let collapsed = 0;
    for (const [floorIndex, floorBlocks] of floorMap) {
      if (floorIndex <= lowestCollapsedFloor) continue;
      for (let i = 0; i < floorBlocks.length; i++) {
        const block = floorBlocks[i];
        if (!block.intact) continue;
        // Collapse upper floor into cascading rubble
        block.intact = false;
        this.totalDestroyedBlocks++;
        collapsed++;
        if (this.blockInstancedMesh) {
          this.blockInstancedMesh.setMatrixAt(block.index, ZERO_MATRIX);
          this.blocksDirty = true;
        }
        this.tmpVecB.set((Math.random() - 0.5) * 9, -4 - Math.random() * 6, (Math.random() - 0.5) * 9);
        this.spawnDebris(
          block.position,
          this.tmpVecB,
          cause === 'PURPLE' ? this.tmpColor.copy(block.color).lerp(new THREE.Color('#9c4dff'), 0.4) : block.color,
          'FREE',
          origin,
          20,
          4.0 + Math.random() * 1.8,
        );
      }
      this.detachBuildingDecorations(buildingId, floorIndex, origin, 10);
    }

    return collapsed;
  }

  private detachBuildingDecorations(
    buildingId: string,
    floorIndex: number,
    origin: THREE.Vector3,
    impulse: number,
  ): void {
    for (let i = 0; i < this.attachedDecorations.length; i++) {
      const dec = this.attachedDecorations[i];
      if (dec.detached || dec.buildingId !== buildingId) continue;
      if (floorIndex >= 0 && Math.abs(dec.floorIndex - floorIndex) > 1) continue;

      dec.detached = true;
      dec.fallTimer = 0;
      dec.velocity.subVectors(dec.object.position, origin);
      if (dec.velocity.lengthSq() < 0.01) dec.velocity.set(1, 0.5, 0);
      dec.velocity.normalize().multiplyScalar(impulse * (0.4 + Math.random() * 0.5));
      dec.velocity.y += 4 + Math.random() * 6;
      dec.angularVel.set(
        (Math.random() - 0.5) * 5,
        (Math.random() - 0.5) * 5,
        (Math.random() - 0.5) * 5,
      );
    }
  }

  private spawnDebris(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    color: THREE.Color,
    mode: DebrisMode,
    vortexOrigin: THREE.Vector3,
    vortexStrength: number,
    maxLife: number,
  ): void {
    const idx = this.debrisCursor;
    this.debrisCursor = (this.debrisCursor + 1) % this.maxDebris;

    const d = this.debrisPool[idx];
    d.active = true;
    d.mode = mode;
    d.position.copy(position);
    d.velocity.copy(velocity);
    d.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, Math.random() * Math.PI);
    d.angularVelocity.set(
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 9,
      (Math.random() - 0.5) * 9,
    );
    const s = 0.75 + Math.random() * 1.45;
    d.baseScale.set(s * (0.7 + Math.random() * 0.6), s * (0.6 + Math.random() * 0.7), s * (0.7 + Math.random() * 0.6));
    d.color.copy(color).multiplyScalar(1.35);
    d.life = 0;
    d.maxLife = maxLife;
    d.vortexOrigin.copy(vortexOrigin);
    d.vortexTimer = mode === 'VORTEX' ? 0.25 : 0;
    d.vortexStrength = vortexStrength;

    this.debrisMesh.setColorAt(idx, d.color);
    if (this.debrisMesh.instanceColor) this.debrisMesh.instanceColor.needsUpdate = true;
  }

  private spawnParticle(
    position: THREE.Vector3,
    velocity: THREE.Vector3,
    color: THREE.Color,
    maxLife: number,
  ): void {
    const idx = this.particleCursor;
    this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;

    const p = this.particles[idx];
    p.active = true;
    p.position.copy(position);
    p.velocity.copy(velocity);
    p.color.copy(color);
    p.life = 0;
    p.maxLife = maxLife;
  }
}
