import * as THREE from 'three';
import type { DomainVisualMode } from '../types';
import {
  createShrineFloorGridMaterial,
  createUnlimitedVoidDomeMaterial,
} from '../vfx/Shaders';
import type { PostProcessingPipeline } from '../vfx/PostProcessing';

export interface DomainEnvironmentOptions {
  cityGroup?: THREE.Object3D;
  destructibleGroup?: THREE.Object3D;
  skyMaterial?: THREE.ShaderMaterial;
  shinjukuLights?: THREE.Light[];
  postProcessing?: PostProcessingPipeline;
  onShrineTintChange?: (tint: number) => void;
}

const SHINJUKU_FOG_COLOR = new THREE.Color('#1f0e2c');
const VOID_FOG_COLOR = new THREE.Color('#020208');
const SHRINE_FOG_COLOR = new THREE.Color('#280309');

/**
 * Orchestrates smooth cinematic visual transitions across all 4 DomainVisualModes:
 * - SHINJUKU: Crimson-violet Shinjuku battleground
 * - UNLIMITED_VOID: Deep cosmic black-hole singularity + white info-stream dome + light ribbons + starfield
 * - MALEVOLENT_SHRINE: Blood-red sky override + towering obsidian/crimson bull-skull Buddhist shrine + red slash-grid floor
 * - DOMAIN_CLASH: Split-space cosmic-vs-shrine visual tension driven by clashProgress (0..1)
 */
export class DomainEnvironments {
  private readonly scene: THREE.Scene;
  private readonly cityGroup?: THREE.Object3D;
  private readonly destructibleGroup?: THREE.Object3D;
  private readonly skyMaterial?: THREE.ShaderMaterial;
  private readonly shinjukuLights: THREE.Light[];
  private readonly shinjukuLightBaseIntensity: number[];
  private readonly postProcessing?: PostProcessingPipeline;
  private readonly onShrineTintChange?: (tint: number) => void;

  private mode: DomainVisualMode = 'SHINJUKU';
  private voidWeight = 0;
  private shrineWeight = 0;
  private clashWeight = 0;
  private clashProgress = 0.5;
  private targetClashProgress = 0.5;
  private elapsed = 0;

  // Unlimited Void visual rig
  private readonly voidGroup = new THREE.Group();
  private readonly voidDomeMat: THREE.ShaderMaterial;
  private readonly voidRibbons: THREE.Mesh[] = [];
  private readonly voidStars: THREE.Points;
  private readonly voidFloorMat: THREE.MeshBasicMaterial;
  private readonly voidLight: THREE.PointLight;

  // Malevolent Shrine visual rig
  private readonly shrineGroup = new THREE.Group();
  private readonly shrineStructure = new THREE.Group();
  private readonly shrineFloorMat: THREE.ShaderMaterial;
  private readonly shrineAuraRings: THREE.Mesh[] = [];
  private readonly shrineLight: THREE.PointLight;

  // Domain Clash center rift & opposing energy shells
  private readonly clashGroup = new THREE.Group();
  private readonly clashVoidArc: THREE.Mesh;
  private readonly clashShrineArc: THREE.Mesh;
  private readonly clashBolts: THREE.Mesh[] = [];

  private readonly anchorBossPos = new THREE.Vector3(0, 0, -24);
  private readonly anchorPlayerPos = new THREE.Vector3(0, 2, 12);
  private readonly tmpColor = new THREE.Color();
  private readonly tmpDir = new THREE.Vector3();

  constructor(scene: THREE.Scene, options: DomainEnvironmentOptions = {}) {
    this.scene = scene;
    this.cityGroup = options.cityGroup;
    this.destructibleGroup = options.destructibleGroup;
    this.skyMaterial = options.skyMaterial;
    this.shinjukuLights = options.shinjukuLights ?? [];
    this.shinjukuLightBaseIntensity = this.shinjukuLights.map((l) => l.intensity);
    this.postProcessing = options.postProcessing;
    this.onShrineTintChange = options.onShrineTintChange;

    // 1. Build Unlimited Void cosmic space
    this.voidGroup.name = 'UnlimitedVoidEnvironment';
    this.voidGroup.visible = false;
    this.voidDomeMat = createUnlimitedVoidDomeMaterial();
    const voidDome = new THREE.Mesh(new THREE.SphereGeometry(360, 40, 24), this.voidDomeMat);
    this.voidGroup.add(voidDome);

    this.voidStars = this.buildVoidStarfield();
    this.voidGroup.add(this.voidStars);

    this.buildVoidLightRibbons();

    // Dark cosmic mirror floor ring so spatial depth remains readable in Void
    this.voidFloorMat = new THREE.MeshBasicMaterial({
      color: '#1b264d',
      transparent: true,
      opacity: 0,
      wireframe: true,
      depthWrite: false,
    });
    const voidFloor = new THREE.Mesh(new THREE.RingGeometry(4, 150, 48, 12), this.voidFloorMat);
    voidFloor.rotation.x = -Math.PI / 2;
    voidFloor.position.y = 0.08;
    this.voidGroup.add(voidFloor);

    this.voidLight = new THREE.PointLight('#d8ebff', 0, 180, 1.2);
    this.voidLight.position.set(0, 28, -28);
    this.voidGroup.add(this.voidLight);
    scene.add(this.voidGroup);

    // 2. Build Malevolent Shrine (obsidian/crimson bull-skull Buddhist shrine + floor slash grid)
    this.shrineGroup.name = 'MalevolentShrineEnvironment';
    this.shrineGroup.visible = false;

    this.shrineFloorMat = createShrineFloorGridMaterial();
    const floorGrid = new THREE.Mesh(new THREE.PlaneGeometry(260, 260), this.shrineFloorMat);
    floorGrid.rotation.x = -Math.PI / 2;
    floorGrid.position.y = 0.12;
    this.shrineGroup.add(floorGrid);

    this.buildProceduralMalevolentShrine();
    this.shrineGroup.add(this.shrineStructure);

    this.shrineLight = new THREE.PointLight('#ff1424', 0, 160, 1.3);
    this.shrineLight.position.set(0, 22, -32);
    this.shrineGroup.add(this.shrineLight);
    scene.add(this.shrineGroup);

    // 3. Build Domain Clash split-space spectacle
    this.clashGroup.name = 'DomainClashEnvironment';
    this.clashGroup.visible = false;

    const arcGeo = new THREE.SphereGeometry(54, 24, 16, 0, Math.PI);
    this.clashVoidArc = new THREE.Mesh(
      arcGeo,
      new THREE.MeshBasicMaterial({
        color: '#a8d4ff',
        transparent: true,
        opacity: 0.24,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.clashVoidArc.rotation.y = Math.PI * 0.5;
    this.clashGroup.add(this.clashVoidArc);

    this.clashShrineArc = new THREE.Mesh(
      arcGeo,
      new THREE.MeshBasicMaterial({
        color: '#ff1a32',
        transparent: true,
        opacity: 0.26,
        side: THREE.BackSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.clashShrineArc.rotation.y = -Math.PI * 0.5;
    this.clashGroup.add(this.clashShrineArc);

    const boltGeo = new THREE.CylinderGeometry(0.14, 0.14, 34, 6);
    for (let i = 0; i < 6; i++) {
      const bolt = new THREE.Mesh(
        boltGeo,
        new THREE.MeshBasicMaterial({
          color: i % 2 === 0 ? '#e6f7ff' : '#ff4090',
          transparent: true,
          opacity: 0.85,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      this.clashBolts.push(bolt);
      this.clashGroup.add(bolt);
    }
    scene.add(this.clashGroup);
  }

  public setMode(mode: DomainVisualMode): void {
    this.mode = mode;
  }

  public getMode(): DomainVisualMode {
    return this.mode;
  }

  /**
   * Drives the split-screen & spatial tug-of-war during DOMAIN_CLASH (0 = Shrine winning, 1 = Void winning).
   */
  public setClashProgress(progress: number): void {
    this.targetClashProgress = THREE.MathUtils.clamp(progress, 0, 1);
  }

  /**
   * Aligns Malevolent Shrine majestically behind Sukuna and aims Unlimited Void's singularity behind him.
   */
  public setAnchorPosition(bossPosition: THREE.Vector3, playerPosition?: THREE.Vector3): void {
    this.anchorBossPos.copy(bossPosition);
    if (playerPosition) {
      this.anchorPlayerPos.copy(playerPosition);
    }
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.elapsed += safeDt;

    const targetVoid = this.mode === 'UNLIMITED_VOID' ? 1 : 0;
    const targetShrine = this.mode === 'MALEVOLENT_SHRINE' ? 1 : this.mode === 'DOMAIN_CLASH' ? 0.82 : 0;
    const targetClash = this.mode === 'DOMAIN_CLASH' ? 1 : 0;

    const voidRate = this.mode === 'UNLIMITED_VOID' ? 7.2 : 5.0;
    const shrineRate = this.mode === 'UNLIMITED_VOID' ? 10.5 : 4.8;
    const clashRate = this.mode === 'UNLIMITED_VOID' ? 10.5 : 5.5;

    this.voidWeight = THREE.MathUtils.lerp(this.voidWeight, targetVoid, 1 - Math.exp(-safeDt * voidRate));
    this.shrineWeight = THREE.MathUtils.lerp(this.shrineWeight, targetShrine, 1 - Math.exp(-safeDt * shrineRate));
    this.clashWeight = THREE.MathUtils.lerp(this.clashWeight, targetClash, 1 - Math.exp(-safeDt * clashRate));
    if (this.mode === 'UNLIMITED_VOID' && this.shrineWeight < 0.04) {
      this.shrineWeight = 0;
    }
    this.clashProgress = THREE.MathUtils.lerp(this.clashProgress, this.targetClashProgress, 1 - Math.exp(-safeDt * 7.0));

    // 1. Shinjuku City visibility & SkyDome tinting
    const hideCity = this.voidWeight > 0.72;
    if (this.cityGroup) this.cityGroup.visible = !hideCity;
    if (this.destructibleGroup) this.destructibleGroup.visible = !hideCity;

    if (this.skyMaterial) {
      this.skyMaterial.uniforms.uBloodOverlay.value = this.shrineWeight;
      this.skyMaterial.uniforms.uDarkness.value = this.voidWeight;
    }

    if (this.onShrineTintChange) {
      this.onShrineTintChange(this.shrineWeight);
    }

    // Blend scene fog smoothly between Shinjuku dusk, Blood Shrine, and Cosmic Void
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.tmpColor.copy(SHINJUKU_FOG_COLOR);
      if (this.shrineWeight > 0.005) {
        this.tmpColor.lerp(SHRINE_FOG_COLOR, this.shrineWeight);
      }
      if (this.voidWeight > 0.005) {
        this.tmpColor.lerp(VOID_FOG_COLOR, this.voidWeight);
      }
      this.scene.fog.color.copy(this.tmpColor);
      this.scene.fog.density = THREE.MathUtils.lerp(
        THREE.MathUtils.lerp(0.0038, 0.0055, this.shrineWeight),
        0.0014,
        this.voidWeight,
      );
    }

    // Dim Shinjuku lights when inside Unlimited Void
    const cityLightFactor = 1 - this.voidWeight * 0.78;
    for (let i = 0; i < this.shinjukuLights.length; i++) {
      this.shinjukuLights[i].intensity = this.shinjukuLightBaseIntensity[i] * cityLightFactor;
    }

    // 2. Unlimited Void Animation
    const voidVisualWeight = Math.max(this.voidWeight, this.clashWeight * 0.45);
    this.voidGroup.visible = voidVisualWeight > 0.01;
    if (this.voidGroup.visible) {
      this.voidDomeMat.uniforms.uTime.value = this.elapsed;
      this.voidDomeMat.uniforms.uOpacity.value = this.voidWeight;

      // Orient black-hole singularity directly behind Sukuna relative to player
      this.tmpDir.subVectors(this.anchorBossPos, this.anchorPlayerPos);
      this.tmpDir.y = Math.max(8, this.tmpDir.y + 10);
      if (this.tmpDir.lengthSq() > 0.01) {
        this.tmpDir.normalize();
        (this.voidDomeMat.uniforms.uSingularityDir.value as THREE.Vector3).copy(this.tmpDir);
      }

      this.voidStars.rotation.y = this.elapsed * 0.035;
      this.voidStars.rotation.x = Math.sin(this.elapsed * 0.12) * 0.08;
      (this.voidStars.material as THREE.PointsMaterial).opacity = voidVisualWeight * 0.92;
      this.voidFloorMat.opacity = this.voidWeight * 0.24;
      this.voidLight.intensity = this.voidWeight * 36;

      for (let i = 0; i < this.voidRibbons.length; i++) {
        const ribbon = this.voidRibbons[i];
        ribbon.rotation.y = this.elapsed * (0.18 + i * 0.05) * (i % 2 === 0 ? 1 : -1);
        ribbon.rotation.z = Math.sin(this.elapsed * 0.4 + i) * 0.28;
        const mat = ribbon.material as THREE.MeshBasicMaterial;
        mat.opacity = voidVisualWeight * (0.36 + 0.18 * Math.sin(this.elapsed * 2.2 + i));
      }
    }

    // 3. Malevolent Shrine Emergence & Slash-Grid Animation
    this.shrineGroup.visible = this.shrineWeight > 0.02 && this.voidWeight < 0.65;
    if (this.shrineGroup.visible) {
      this.shrineFloorMat.uniforms.uTime.value = this.elapsed;
      this.shrineFloorMat.uniforms.uOpacity.value = this.shrineWeight * 0.85;
      (this.shrineFloorMat.uniforms.uOrigin.value as THREE.Vector2).set(
        this.anchorBossPos.x,
        this.anchorBossPos.z,
      );

      // Position shrine 24m behind Sukuna facing Gojo and rise dramatically out of the earth
      this.tmpDir.subVectors(this.anchorBossPos, this.anchorPlayerPos);
      this.tmpDir.y = 0;
      if (this.tmpDir.lengthSq() < 0.01) this.tmpDir.set(0, 0, -1);
      this.tmpDir.normalize();

      const shrineX = this.anchorBossPos.x + this.tmpDir.x * 24;
      const shrineZ = this.anchorBossPos.z + this.tmpDir.z * 24;
      const riseY = THREE.MathUtils.lerp(-28, 0, Math.pow(this.shrineWeight, 0.72));
      this.shrineStructure.position.set(shrineX, riseY, shrineZ);
      this.shrineStructure.lookAt(this.anchorPlayerPos.x, riseY, this.anchorPlayerPos.z);

      this.shrineLight.position.set(shrineX, 18, shrineZ);
      this.shrineLight.intensity = this.shrineWeight * 58 * (0.85 + 0.15 * Math.sin(this.elapsed * 7));

      for (let i = 0; i < this.shrineAuraRings.length; i++) {
        const ring = this.shrineAuraRings[i];
        ring.rotation.z = this.elapsed * (1.2 + i * 0.55) * (i % 2 === 0 ? 1 : -1);
      }
    }

    // 4. Domain Clash Split-Space Tension
    this.clashGroup.visible = this.clashWeight > 0.01;
    if (this.clashGroup.visible) {
      const midX = (this.anchorBossPos.x + this.anchorPlayerPos.x) * 0.5;
      const midZ = (this.anchorBossPos.z + this.anchorPlayerPos.z) * 0.5;
      this.clashGroup.position.set(midX, 8, midZ);
      this.clashGroup.lookAt(this.anchorBossPos.x, 8, this.anchorBossPos.z);

      // Shift opposing hemispheres according to clashProgress (0..1)
      const shift = (this.clashProgress - 0.5) * 18;
      this.clashVoidArc.position.x = -8 + shift;
      this.clashShrineArc.position.x = 8 + shift;
      (this.clashVoidArc.material as THREE.MeshBasicMaterial).opacity = this.clashWeight * (0.16 + this.clashProgress * 0.24);
      (this.clashShrineArc.material as THREE.MeshBasicMaterial).opacity = this.clashWeight * (0.16 + (1 - this.clashProgress) * 0.24);

      for (let i = 0; i < this.clashBolts.length; i++) {
        const b = this.clashBolts[i];
        b.position.set(
          shift + Math.sin(this.elapsed * 24 + i * 2.1) * 1.6,
          Math.cos(this.elapsed * 14 + i) * 4,
          Math.cos(this.elapsed * 19 + i * 1.7) * 5,
        );
        b.rotation.set(
          Math.sin(this.elapsed * 12 + i) * 0.45,
          this.elapsed * 3 + i,
          Math.cos(this.elapsed * 16 + i) * 0.35,
        );
        (b.material as THREE.MeshBasicMaterial).opacity = this.clashWeight * (0.45 + 0.55 * Math.abs(Math.sin(this.elapsed * 22 + i)));
      }
    }

    // Forward Domain Clash split-screen warp & bloom intensity cleanly to PostProcessing if wired
    if (this.postProcessing) {
      this.postProcessing.setDomainClash(this.clashWeight, this.clashProgress);
    }
  }

  public reset(): void {
    this.mode = 'SHINJUKU';
    this.voidWeight = 0;
    this.shrineWeight = 0;
    this.clashWeight = 0;
    this.clashProgress = 0.5;
    this.targetClashProgress = 0.5;
    this.voidGroup.visible = false;
    this.shrineGroup.visible = false;
    this.clashGroup.visible = false;
    if (this.cityGroup) this.cityGroup.visible = true;
    if (this.destructibleGroup) this.destructibleGroup.visible = true;
    if (this.skyMaterial) {
      this.skyMaterial.uniforms.uBloodOverlay.value = 0;
      this.skyMaterial.uniforms.uDarkness.value = 0;
    }
    if (this.postProcessing) {
      this.postProcessing.setDomainClash(0, 0.5);
    }
  }

  public dispose(): void {
    this.voidDomeMat.dispose();
    this.voidFloorMat.dispose();
    this.shrineFloorMat.dispose();
    this.voidStars.geometry.dispose();
    (this.voidStars.material as THREE.Material).dispose();
  }

  private buildVoidStarfield(): THREE.Points {
    const count = 1200;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < count; i++) {
      const r = 65 + Math.random() * 210;
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(2 * Math.random() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      c.set(i % 5 === 0 ? '#9cc8ff' : i % 7 === 0 ? '#d8b4ff' : '#ffffff');
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 1.35,
      vertexColors: true,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    return new THREE.Points(geo, mat);
  }

  private buildVoidLightRibbons(): void {
    // Sweeping white & violet luminous information-stream rings orbiting in Unlimited Void
    const colors = ['#ffffff', '#ccecff', '#d2a8ff', '#9be2ff', '#ffffff'];
    for (let i = 0; i < 5; i++) {
      const radius = 34 + i * 18;
      const geo = new THREE.TorusGeometry(radius, 0.28 + i * 0.06, 8, 96);
      const mat = new THREE.MeshBasicMaterial({
        color: colors[i],
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 14 + i * 4, 0);
      mesh.rotation.set(Math.PI * (0.28 + i * 0.14), i * 0.7, i * 0.4);
      this.voidRibbons.push(mesh);
      this.voidGroup.add(mesh);
    }
  }

  private buildProceduralMalevolentShrine(): void {
    // Towering obsidian & crimson Buddhist demon-shrine with horned bull-skull silhouettes
    const obsidianMat = new THREE.MeshStandardMaterial({
      color: '#12090d',
      roughness: 0.62,
      metalness: 0.35,
    });
    const crimsonWoodMat = new THREE.MeshStandardMaterial({
      color: '#520811',
      roughness: 0.55,
      metalness: 0.2,
      emissive: '#380208',
    });
    const boneMat = new THREE.MeshStandardMaterial({
      color: '#d9cfc5',
      roughness: 0.75,
      metalness: 0.08,
    });
    const glowCrimsonMat = new THREE.MeshBasicMaterial({
      color: '#ff1f32',
      toneMapped: false,
    });

    // Stepped obsidian foundation plinth
    const plinth1 = new THREE.Mesh(new THREE.BoxGeometry(26, 3.2, 20), obsidianMat);
    plinth1.position.y = 1.6;
    this.shrineStructure.add(plinth1);

    const plinth2 = new THREE.Mesh(new THREE.BoxGeometry(20, 2.4, 15), crimsonWoodMat);
    plinth2.position.y = 4.4;
    this.shrineStructure.add(plinth2);

    // Four massive demonic sanctuary pillars + gaping crimson mouth core
    const pillarPositions: Array<[number, number]> = [[-7.2, 5.2], [7.2, 5.2], [-7.2, -5.2], [7.2, -5.2]];
    const pillarGeo = new THREE.CylinderGeometry(1.15, 1.4, 13, 8);
    for (const [px, pz] of pillarPositions) {
      const p = new THREE.Mesh(pillarGeo, crimsonWoodMat);
      p.position.set(px, 12, pz);
      this.shrineStructure.add(p);
    }

    // Central shrine sanctuary body & glowing crimson demonic maw
    const coreSanctuary = new THREE.Mesh(new THREE.BoxGeometry(12, 11.5, 9), obsidianMat);
    coreSanctuary.position.y = 11.5;
    this.shrineStructure.add(coreSanctuary);

    const mawGlow = new THREE.Mesh(new THREE.BoxGeometry(6.2, 7.2, 1.2), glowCrimsonMat);
    mawGlow.position.set(0, 10.6, 4.4);
    this.shrineStructure.add(mawGlow);

    // Jagged fang silhouettes lining the shrine mouth
    const fangGeo = new THREE.ConeGeometry(0.42, 1.6, 4);
    for (let i = -2; i <= 2; i++) {
      const upperFang = new THREE.Mesh(fangGeo, boneMat);
      upperFang.position.set(i * 1.15, 13.6, 4.9);
      upperFang.rotation.x = Math.PI;
      this.shrineStructure.add(upperFang);

      const lowerFang = new THREE.Mesh(fangGeo, boneMat);
      lowerFang.position.set(i * 1.15, 7.6, 4.9);
      this.shrineStructure.add(lowerFang);
    }

    // Two-tier upturned Japanese pagoda roofs with blood-red glowing eaves
    const tierConfigs = [
      { y: 18.8, w: 28, d: 20, h: 3.4 },
      { y: 24.4, w: 20, d: 15, h: 3.2 },
    ];
    for (const t of tierConfigs) {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(t.w * 0.62, t.h, 4), obsidianMat);
      roof.position.y = t.y;
      roof.rotation.y = Math.PI * 0.25;
      roof.scale.set(1.15, 1, t.d / t.w);
      this.shrineStructure.add(roof);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(t.w * 0.92, 0.45, t.d * 0.88), glowCrimsonMat);
      trim.position.y = t.y - t.h * 0.46;
      this.shrineStructure.add(trim);
    }

    // Iconic horned bull-skull crest mounted on the front gable
    const skullGroup = new THREE.Group();
    skullGroup.position.set(0, 21.8, 7.6);
    const skullCranium = new THREE.Mesh(new THREE.DodecahedronGeometry(2.5, 0), boneMat);
    skullCranium.scale.set(1.15, 1.35, 0.85);
    skullGroup.add(skullCranium);

    // Glowing crimson bull-skull eyes
    const eyeGeo = new THREE.SphereGeometry(0.45, 8, 8);
    for (const ex of [-1.0, 1.0]) {
      const eye = new THREE.Mesh(eyeGeo, glowCrimsonMat);
      eye.position.set(ex, 0.35, 1.75);
      skullGroup.add(eye);
    }

    // Sweeping curved bull horns
    const hornGeo = new THREE.TorusGeometry(4.2, 0.52, 8, 18, Math.PI * 0.72);
    const leftHorn = new THREE.Mesh(hornGeo, boneMat);
    leftHorn.position.set(-4.2, 2.2, 0);
    leftHorn.rotation.z = Math.PI * 0.9;
    skullGroup.add(leftHorn);

    const rightHorn = new THREE.Mesh(hornGeo, boneMat);
    rightHorn.position.set(4.2, 2.2, 0);
    rightHorn.rotation.z = -Math.PI * 0.62;
    skullGroup.add(rightHorn);

    this.shrineStructure.add(skullGroup);

    // Orbiting crimson slash-aura rings circling the shrine base
    for (let i = 0; i < 2; i++) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(16 + i * 5.5, 0.24, 8, 64),
        new THREE.MeshBasicMaterial({
          color: i === 0 ? '#ff1830' : '#ff6852',
          transparent: true,
          opacity: 0.72,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 2.4 + i * 4.5;
      this.shrineAuraRings.push(ring);
      this.shrineStructure.add(ring);
    }
  }
}
