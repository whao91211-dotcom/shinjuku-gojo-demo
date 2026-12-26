import * as THREE from 'three';
import { createBuildingWindowMaterial, createShinjukuSkyMaterial } from '../vfx/Shaders';
import type { BuildingBlockDescriptor, DestructibleSystem } from './DestructibleSystem';

export const PROLOGUE_TOWER_ID = 'sukuna_prologue_tower';

interface NeonSignSpec {
  text: string;
  bg: string;
  fg: string;
  border: string;
  vertical: boolean;
}

const NEON_SIGN_CATALOG: readonly NeonSignSpec[] = [
  { text: '新宿', bg: '#16041e', fg: '#ff2b8a', border: '#ff5ab0', vertical: true },
  { text: '歌舞伎町', bg: '#1c0512', fg: '#ff304f', border: '#ff9642', vertical: true },
  { text: '特級警戒', bg: '#200404', fg: '#ffdd22', border: '#ff2e2e', vertical: false },
  { text: '立入禁止', bg: '#1e0406', fg: '#ff3636', border: '#ffdd33', vertical: false },
  { text: '一番街', bg: '#041724', fg: '#2ee8ff', border: '#80f4ff', vertical: false },
  { text: '新宿西口', bg: '#0b0e24', fg: '#62b6ff', border: '#2ee8ff', vertical: true },
  { text: '決戦12.24', bg: '#1a0626', fg: '#d474ff', border: '#ff42a1', vertical: false },
  { text: '緊急避難', bg: '#1f0d02', fg: '#ff9c1a', border: '#ff3b3b', vertical: true },
  { text: '24H 営業', bg: '#061a14', fg: '#39ff9c', border: '#2ef2ff', vertical: true },
  { text: '東京都庁', bg: '#091224', fg: '#78d2ff', border: '#ffffff', vertical: true },
  { text: 'カラオケ', bg: '#210620', fg: '#ff52d9', border: '#46f0ff', vertical: true },
  { text: 'ラーメン', bg: '#240905', fg: '#ffbc36', border: '#ff4238', vertical: true },
  { text: '電脳街', bg: '#041621', fg: '#3ef4ff', border: '#a36bff', vertical: true },
  { text: '封鎖区域', bg: '#240409', fg: '#ff4757', border: '#ffdd59', vertical: false },
  { text: '新宿東口', bg: '#0f0b24', fg: '#88d8ff', border: '#ff66c4', vertical: true },
  { text: '高圧危険', bg: '#211902', fg: '#ffe12b', border: '#ff4b2b', vertical: false },
  { text: 'パチンコ', bg: '#240520', fg: '#ff70e0', border: '#ffe042', vertical: true },
  { text: '焼肉横丁', bg: '#240a05', fg: '#ff6b35', border: '#ffd166', vertical: true },
];

interface CoreBuildingBlueprint {
  id: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  floors: number;
  floorHeight: number;
  colsX: number;
  colsZ: number;
  tint: string;
  neonCount: number;
}

const CORE_BUILDING_BLUEPRINTS: readonly CoreBuildingBlueprint[] = [
  // Designated Prologue Landmark Tower (straight north of intersection)
  {
    id: PROLOGUE_TOWER_ID,
    x: 0,
    z: -68,
    width: 18,
    depth: 18,
    floors: 7,
    floorHeight: 6.4,
    colsX: 2,
    colsZ: 2,
    tint: '#231e36',
    neonCount: 4,
  },
  // North-West Kabukicho block
  { id: 'building_01', x: -38, z: -42, width: 16, depth: 16, floors: 6, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#1f1b2e', neonCount: 3 },
  { id: 'building_02', x: -66, z: -36, width: 18, depth: 15, floors: 5, floorHeight: 5.4, colsX: 2, colsZ: 2, tint: '#262038', neonCount: 2 },
  { id: 'building_03', x: -42, z: -74, width: 18, depth: 16, floors: 7, floorHeight: 5.6, colsX: 2, colsZ: 2, tint: '#1c182c', neonCount: 2 },
  // North-East Kabukicho block
  { id: 'building_04', x: 38, z: -42, width: 17, depth: 16, floors: 6, floorHeight: 5.6, colsX: 2, colsZ: 2, tint: '#231b30', neonCount: 4 },
  { id: 'building_05', x: 68, z: -38, width: 18, depth: 16, floors: 5, floorHeight: 5.4, colsX: 2, colsZ: 2, tint: '#1f1b32', neonCount: 2 },
  { id: 'building_06', x: 42, z: -74, width: 18, depth: 16, floors: 7, floorHeight: 5.8, colsX: 2, colsZ: 2, tint: '#271e38', neonCount: 3 },
  // West Shinjuku avenue flanking buildings
  { id: 'building_07', x: -46, z: 0, width: 16, depth: 20, floors: 5, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#221c33', neonCount: 3 },
  { id: 'building_08', x: -74, z: 8, width: 16, depth: 18, floors: 6, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#1d192b', neonCount: 2 },
  // East Shinjuku avenue flanking buildings
  { id: 'building_09', x: 46, z: 0, width: 16, depth: 20, floors: 5, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#241c34', neonCount: 3 },
  { id: 'building_10', x: 74, z: 8, width: 16, depth: 18, floors: 6, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#1b172a', neonCount: 2 },
  // South-West & South-East commercial towers
  { id: 'building_11', x: -40, z: 42, width: 16, depth: 16, floors: 6, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#231d34', neonCount: 3 },
  { id: 'building_12', x: 40, z: 42, width: 16, depth: 16, floors: 6, floorHeight: 5.5, colsX: 2, colsZ: 2, tint: '#201a30', neonCount: 3 },
  { id: 'building_13', x: -34, z: 74, width: 17, depth: 15, floors: 5, floorHeight: 5.4, colsX: 2, colsZ: 2, tint: '#251e36', neonCount: 2 },
  { id: 'building_14', x: 34, z: 74, width: 17, depth: 15, floors: 5, floorHeight: 5.4, colsX: 2, colsZ: 2, tint: '#1e1a2e', neonCount: 2 },
];

/**
 * Procedurally constructs the 600m x 600m anime-styled Shinjuku Dec 24 battleground:
 * - Crimson-violet dusk SkyDome + atmospheric lighting & fog
 * - Distant Tokyo Metropolitan Government Twin Towers + single-draw-call InstancedMesh skyline
 * - Core 180m x 180m Kabukicho/Shinjuku intersection with crosswalks, railway overpass, street lamps, wrecked cars
 * - 35+ procedural Canvas Japanese neon signboards + glitching emergency corner jumbotron
 * - 14 core modular destructible buildings + Sukuna's prologue landmark tower registered in DestructibleSystem
 */
export class ShinjukuCityBuilder {
  public readonly cityGroup = new THREE.Group();
  public readonly skyMesh: THREE.Mesh;
  public readonly skyMaterial: THREE.ShaderMaterial;
  public readonly lights: THREE.Light[] = [];

  private readonly distantWindowMaterial: THREE.ShaderMaterial;
  private readonly beaconMeshes: THREE.Mesh[] = [];
  private readonly neonTextures: THREE.CanvasTexture[] = [];
  private readonly jumbotronCanvas: HTMLCanvasElement;
  private readonly jumbotronCtx: CanvasRenderingContext2D;
  private readonly jumbotronTexture: THREE.CanvasTexture;
  private jumbotronTimer = 0;

  private readonly emberGeometry: THREE.BufferGeometry;
  private readonly emberPositions: Float32Array;
  private readonly emberSpeeds: Float32Array;
  private readonly emberCount = 420;

  private readonly prologueTowerPerch: THREE.Vector3;
  private readonly prologuePlayerPerch: THREE.Vector3;
  private elapsed = 0;

  constructor(scene: THREE.Scene, destructibles: DestructibleSystem) {
    this.cityGroup.name = 'ShinjukuCityGroup';
    scene.add(this.cityGroup);

    // Default Shinjuku twilight fog
    scene.fog = new THREE.FogExp2('#1f0e2c', 0.0038);

    // 1. Crimson-Violet Dusk SkyDome
    this.skyMaterial = createShinjukuSkyMaterial();
    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(430, 32, 20), this.skyMaterial);
    this.skyMesh.name = 'ShinjukuSkyDome';
    scene.add(this.skyMesh);

    // 2. Distant window shader shared by InstancedMesh skyline & Tokyo Metro Twin Towers
    this.distantWindowMaterial = createBuildingWindowMaterial({
      fogColor: '#220e2e',
      fogNear: 120,
      fogFar: 350,
      windowScale: 0.34,
      emissiveBoost: 0.85,
    });

    // 3. Dusk + Neon Lighting Rig
    this.buildLights(scene);

    // 4. Ground Plane + Asphalt Shinjuku Crosswalk Intersection
    this.buildGroundAndIntersection();

    // 5. Elevated Railway Overpass Bridge (Shinjuku O-Guard)
    this.buildOverpassBridge();

    // 6. Core Modular Destructible Buildings + Prologue Landmark Tower + 35+ Neon Signboards
    const blockDescriptors = this.buildCoreDestructibleBuildings(destructibles);
    destructibles.registerBuildingBlocks(blockDescriptors);

    // 7. Gojo's Ch.223 South Rooftop Vantage Platform (solid perch for prologue opening)
    this.prologuePlayerPerch = this.buildGojoProloguePerch();
    const towerBlueprint = CORE_BUILDING_BLUEPRINTS[0];
    this.prologueTowerPerch = new THREE.Vector3(
      towerBlueprint.x,
      towerBlueprint.floors * towerBlueprint.floorHeight + 0.6,
      towerBlueprint.z,
    );

    // 8. Flickering Corner Jumbotron (Emergency 12.24 Broadcast)
    const jumbo = this.buildCornerJumbotron();
    this.jumbotronCanvas = jumbo.canvas;
    this.jumbotronCtx = jumbo.ctx;
    this.jumbotronTexture = jumbo.texture;

    // 9. Street Lamps & Wrecked Cars
    this.buildStreetLamps();
    this.buildWreckedCars();

    // 10. Distant Skyline + Iconic Tokyo Metropolitan Government Twin Towers
    this.buildTokyoMetroTwinTowers();
    this.buildDistantSkyline();

    // 11. Floating Dusk Embers & Ash
    const embers = this.buildFloatingEmbers();
    this.emberGeometry = embers.geometry;
    this.emberPositions = embers.positions;
    this.emberSpeeds = embers.speeds;
  }

  public getPrologueTowerId(): string {
    return PROLOGUE_TOWER_ID;
  }

  /** World position on top of Sukuna's prologue landmark tower. */
  public getPrologueTowerPerch(): THREE.Vector3 {
    return this.prologueTowerPerch.clone();
  }

  /** World position on Gojo's south rooftop overlooking Sukuna in Ch.223 prologue. */
  public getProloguePlayerPerch(): THREE.Vector3 {
    return this.prologuePlayerPerch.clone();
  }

  /** Sets blood-red shrine tint on distant skyline windows. */
  public setShrineTint(tint: number): void {
    this.distantWindowMaterial.uniforms.uShrineTint.value = THREE.MathUtils.clamp(tint, 0, 1);
  }

  /**
   * Animates sky clouds, window shimmer, flickering jumbotron, aviation beacons, and dusk embers.
   */
  public update(dt: number, cursedIntensity = 0.35): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.05);
    this.elapsed += safeDt;

    this.skyMaterial.uniforms.uTime.value = this.elapsed;
    this.distantWindowMaterial.uniforms.uTime.value = this.elapsed;

    // Blinking red aircraft warning lights on Tokyo Metro Twin Towers & tall buildings
    const blink = Math.sin(this.elapsed * 3.4) > 0.15 ? 1.0 : 0.18;
    for (let i = 0; i < this.beaconMeshes.length; i++) {
      const mat = this.beaconMeshes[i].material as THREE.MeshBasicMaterial;
      mat.color.setRGB(1.8 * blink, 0.14 * blink, 0.18 * blink);
    }

    // Flickering cursed-energy jumbotron (~9Hz canvas refresh for near-zero CPU overhead)
    this.jumbotronTimer += safeDt;
    if (this.jumbotronTimer >= 0.11) {
      this.jumbotronTimer = 0;
      this.drawJumbotronFrame(cursedIntensity);
    }

    // Floating dusk embers drifting upward & swirling slightly in the wind
    for (let i = 0; i < this.emberCount; i++) {
      const idx = i * 3;
      const spd = this.emberSpeeds[i];
      this.emberPositions[idx] += Math.sin(this.elapsed * 0.7 + i) * safeDt * 1.4;
      this.emberPositions[idx + 1] += spd * safeDt;
      this.emberPositions[idx + 2] += Math.cos(this.elapsed * 0.6 + i * 1.3) * safeDt * 1.2;

      if (this.emberPositions[idx + 1] > 62) {
        this.emberPositions[idx + 1] = 0.5;
        this.emberPositions[idx] = (Math.random() - 0.5) * 190;
        this.emberPositions[idx + 2] = (Math.random() - 0.5) * 190;
      }
    }
    this.emberGeometry.attributes.position.needsUpdate = true;
  }

  public dispose(): void {
    this.skyMaterial.dispose();
    this.distantWindowMaterial.dispose();
    this.jumbotronTexture.dispose();
    this.emberGeometry.dispose();
    for (const tex of this.neonTextures) {
      tex.dispose();
    }
  }

  private buildLights(scene: THREE.Scene): void {
    const hemi = new THREE.HemisphereLight('#b06be8', '#1c1228', 0.95);
    scene.add(hemi);
    this.lights.push(hemi);

    // Warm crimson-amber dusk sun casting strong anime rim from West Shinjuku
    const duskSun = new THREE.DirectionalLight('#ff7e6b', 1.45);
    duskSun.position.set(-90, 75, -60);
    scene.add(duskSun);
    this.lights.push(duskSun);

    // Cool cyan backlight from Kabukicho neons
    const neonFill = new THREE.DirectionalLight('#47c8ff', 0.65);
    neonFill.position.set(70, 42, 65);
    scene.add(neonFill);
    this.lights.push(neonFill);

    // Local magenta & cyan intersection neon glow pools
    const magentaPool = new THREE.PointLight('#ff2e93', 28, 78, 1.5);
    magentaPool.position.set(-24, 14, -24);
    scene.add(magentaPool);
    this.lights.push(magentaPool);

    const cyanPool = new THREE.PointLight('#2ee8ff', 28, 78, 1.5);
    cyanPool.position.set(24, 14, 24);
    scene.add(cyanPool);
    this.lights.push(cyanPool);
  }

  private buildGroundAndIntersection(): void {
    // Base 600m x 600m dark urban ground plane
    const outerGround = new THREE.Mesh(
      new THREE.PlaneGeometry(620, 620),
      new THREE.MeshStandardMaterial({
        color: '#110f1a',
        roughness: 0.92,
        metalness: 0.08,
      }),
    );
    outerGround.rotation.x = -Math.PI / 2;
    outerGround.position.y = -0.06;
    this.cityGroup.add(outerGround);

    // Core 180m x 180m detailed Shinjuku intersection canvas texture
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 1024;
    const ctx = canvas.getContext('2d')!;

    // Dark wet anime asphalt base
    ctx.fillStyle = '#181622';
    ctx.fillRect(0, 0, 1024, 1024);

    // Subtle asphalt speckle grain
    ctx.fillStyle = 'rgba(255,255,255,0.03)';
    for (let i = 0; i < 2400; i++) {
      ctx.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
    }

    // Sidewalk corner blocks (darker slate with pale concrete curb borders)
    const roadHalf = 148;
    const mid = 512;
    const corners: Array<[number, number, number, number]> = [
      [0, 0, mid - roadHalf, mid - roadHalf],
      [mid + roadHalf, 0, 1024 - (mid + roadHalf), mid - roadHalf],
      [0, mid + roadHalf, mid - roadHalf, 1024 - (mid + roadHalf)],
      [mid + roadHalf, mid + roadHalf, 1024 - (mid + roadHalf), 1024 - (mid + roadHalf)],
    ];
    for (const [x, y, w, h] of corners) {
      ctx.fillStyle = '#242131';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#48435e';
      ctx.lineWidth = 6;
      ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    }

    // Double yellow center road lines (N-S & E-W)
    ctx.fillStyle = '#e8aa2c';
    const drawCenterStripes = (vertical: boolean) => {
      for (const offset of [-7, 3]) {
        if (vertical) {
          ctx.fillRect(mid + offset, 0, 4, mid - roadHalf - 55);
          ctx.fillRect(mid + offset, mid + roadHalf + 55, 4, 1024 - (mid + roadHalf + 55));
        } else {
          ctx.fillRect(0, mid + offset, mid - roadHalf - 55, 4);
          ctx.fillRect(mid + roadHalf + 55, mid + offset, 1024 - (mid + roadHalf + 55), 4);
        }
      }
    };
    drawCenterStripes(true);
    drawCenterStripes(false);

    // Dashed white lane dividers
    ctx.fillStyle = 'rgba(235, 240, 255, 0.72)';
    for (const laneOffset of [-76, 76]) {
      for (let t = 0; t < mid - roadHalf - 65; t += 44) {
        ctx.fillRect(mid + laneOffset - 2, t, 4, 22);
        ctx.fillRect(mid + laneOffset - 2, 1024 - t - 22, 4, 22);
        ctx.fillRect(t, mid + laneOffset - 2, 22, 4);
        ctx.fillRect(1024 - t - 22, mid + laneOffset - 2, 22, 4);
      }
    }

    // Iconic Shinjuku white zebra crosswalks on all 4 intersection approaches
    ctx.fillStyle = '#eef2ff';
    const stripeCount = 11;
    const stripeSpan = roadHalf * 1.85;
    for (let i = 0; i < stripeCount; i++) {
      const offset = -stripeSpan * 0.5 + (i / (stripeCount - 1)) * stripeSpan;
      // North & South crosswalks
      ctx.fillRect(mid + offset - 7, mid - roadHalf - 46, 14, 42);
      ctx.fillRect(mid + offset - 7, mid + roadHalf + 4, 14, 42);
      // West & East crosswalks
      ctx.fillRect(mid - roadHalf - 46, mid + offset - 7, 42, 14);
      ctx.fillRect(mid + roadHalf + 4, mid + offset - 7, 42, 14);
    }

    // Diagonal scramble crossing bars (Shinjuku/Shibuya style)
    ctx.save();
    ctx.translate(mid, mid);
    ctx.strokeStyle = 'rgba(235, 242, 255, 0.34)';
    ctx.lineWidth = 10;
    ctx.setLineDash([16, 18]);
    ctx.beginPath();
    ctx.moveTo(-roadHalf + 18, -roadHalf + 18);
    ctx.lineTo(roadHalf - 18, roadHalf - 18);
    ctx.moveTo(roadHalf - 18, -roadHalf + 18);
    ctx.lineTo(-roadHalf + 18, roadHalf - 18);
    ctx.stroke();
    ctx.restore();

    const roadTex = new THREE.CanvasTexture(canvas);
    roadTex.colorSpace = THREE.SRGBColorSpace;
    roadTex.anisotropy = 8;
    this.neonTextures.push(roadTex);

    const coreRoad = new THREE.Mesh(
      new THREE.PlaneGeometry(180, 180),
      new THREE.MeshStandardMaterial({
        map: roadTex,
        roughness: 0.72,
        metalness: 0.16,
      }),
    );
    coreRoad.rotation.x = -Math.PI / 2;
    coreRoad.position.y = 0;
    this.cityGroup.add(coreRoad);
  }

  private buildOverpassBridge(): void {
    // Classic Shinjuku elevated railway overpass crossing the southern avenue (z = 56)
    const overpass = new THREE.Group();
    const steelMat = new THREE.MeshStandardMaterial({ color: '#2b2938', roughness: 0.65, metalness: 0.55 });
    const concreteMat = new THREE.MeshStandardMaterial({ color: '#353142', roughness: 0.88, metalness: 0.1 });
    const railGlowMat = new THREE.MeshBasicMaterial({ color: '#ffae42' });

    const deck = new THREE.Mesh(new THREE.BoxGeometry(220, 2.2, 11), steelMat);
    deck.position.set(0, 11.2, 56);
    overpass.add(deck);

    // Side truss guardrails
    for (const dz of [-5.2, 5.2]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(220, 1.8, 0.6), steelMat);
      rail.position.set(0, 13.0, 56 + dz);
      overpass.add(rail);

      const trim = new THREE.Mesh(new THREE.BoxGeometry(220, 0.25, 0.7), railGlowMat);
      trim.position.set(0, 10.2, 56 + dz);
      overpass.add(trim);
    }

    // Supporting concrete bridge piers framing the main road
    const pierXs = [-78, -50, -24, 24, 50, 78];
    for (const px of pierXs) {
      const pier = new THREE.Mesh(new THREE.BoxGeometry(2.8, 10.6, 8.6), concreteMat);
      pier.position.set(px, 5.3, 56);
      overpass.add(pier);
    }

    this.cityGroup.add(overpass);
  }

  private buildCoreDestructibleBuildings(destructibles: DestructibleSystem): BuildingBlockDescriptor[] {
    const descriptors: BuildingBlockDescriptor[] = [];
    let signIndex = 0;

    const podiumMat = new THREE.MeshStandardMaterial({ color: '#1b1826', roughness: 0.88, metalness: 0.15 });
    const beaconGeo = new THREE.SphereGeometry(0.45, 8, 8);

    for (const bp of CORE_BUILDING_BLUEPRINTS) {
      // Static ground concrete slab / foundation shadow under each building
      const slab = new THREE.Mesh(new THREE.BoxGeometry(bp.width + 1.4, 0.5, bp.depth + 1.4), podiumMat);
      slab.position.set(bp.x, 0.25, bp.z);
      this.cityGroup.add(slab);

      const cellW = bp.width / bp.colsX;
      const cellD = bp.depth / bp.colsZ;
      const baseColor = new THREE.Color(bp.tint);

      for (let f = 0; f < bp.floors; f++) {
        const y = f * bp.floorHeight + bp.floorHeight * 0.5 + 0.5;
        for (let ix = 0; ix < bp.colsX; ix++) {
          for (let iz = 0; iz < bp.colsZ; iz++) {
            const bx = bp.x - bp.width * 0.5 + (ix + 0.5) * cellW;
            const bz = bp.z - bp.depth * 0.5 + (iz + 0.5) * cellD;
            const col = baseColor.clone().offsetHSL(0, 0, (f % 2 === 0 ? 0.015 : -0.01));
            descriptors.push({
              buildingId: bp.id,
              floorIndex: f,
              position: new THREE.Vector3(bx, y, bz),
              size: new THREE.Vector3(cellW - 0.12, bp.floorHeight - 0.1, cellD - 0.12),
              color: col,
              integrity: bp.id === PROLOGUE_TOWER_ID ? 28 : 22,
            });
          }
        }
      }

      // Attach procedural Canvas Japanese neon signboards to street-facing facades
      const totalHeight = bp.floors * bp.floorHeight + 0.5;
      const faceToCenterX = bp.x === 0 ? 0 : -Math.sign(bp.x);
      const faceToCenterZ = bp.z === 0 ? 0 : -Math.sign(bp.z);

      for (let s = 0; s < bp.neonCount; s++) {
        const spec = NEON_SIGN_CATALOG[signIndex % NEON_SIGN_CATALOG.length];
        signIndex++;
        const signMesh = this.createNeonSignMesh(spec);

        const floorIdx = Math.min(bp.floors - 1, Math.max(1, 1 + ((s * 2) % Math.max(1, bp.floors - 1))));
        const sy = floorIdx * bp.floorHeight + bp.floorHeight * 0.55;
        const spread = (s - (bp.neonCount - 1) * 0.5) * 4.2;

        // Place sign facing toward the central Shinjuku intersection
        if (Math.abs(bp.x) > Math.abs(bp.z)) {
          signMesh.position.set(
            bp.x + faceToCenterX * (bp.width * 0.5 + 0.55),
            sy,
            bp.z + THREE.MathUtils.clamp(spread, -bp.depth * 0.38, bp.depth * 0.38),
          );
          signMesh.rotation.y = faceToCenterX > 0 ? Math.PI / 2 : -Math.PI / 2;
        } else {
          signMesh.position.set(
            bp.x + THREE.MathUtils.clamp(spread, -bp.width * 0.38, bp.width * 0.38),
            sy,
            bp.z + faceToCenterZ * (bp.depth * 0.5 + 0.55),
          );
          signMesh.rotation.y = faceToCenterZ > 0 ? 0 : Math.PI;
        }

        this.cityGroup.add(signMesh);
        destructibles.registerAttachedDecoration(bp.id, floorIdx, signMesh);
      }

      // Rooftop glowing neon crown / blinking red aviation beacon
      if (bp.floors >= 6) {
        const beacon = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: '#ff2233' }));
        beacon.position.set(bp.x + bp.width * 0.35, totalHeight + 2.2, bp.z + bp.depth * 0.35);
        this.cityGroup.add(beacon);
        this.beaconMeshes.push(beacon);
        destructibles.registerAttachedDecoration(bp.id, bp.floors - 1, beacon);
      }

      // Extra iconic penthouse neon sign atop Sukuna's prologue tower
      if (bp.id === PROLOGUE_TOWER_ID) {
        const crownSpec: NeonSignSpec = {
          text: '新宿決戦・特級警戒',
          bg: '#16041a',
          fg: '#ff3870',
          border: '#3ee8ff',
          vertical: false,
        };
        const crownSign = this.createNeonSignMesh(crownSpec, 14, 3.6);
        crownSign.position.set(bp.x, totalHeight - 2.2, bp.z + bp.depth * 0.5 + 0.7);
        this.cityGroup.add(crownSign);
        destructibles.registerAttachedDecoration(bp.id, bp.floors - 1, crownSign);
      }
    }

    // Additional street-level Kabukicho neon gateway arch near North-East avenue
    const archSign = this.createNeonSignMesh(
      { text: '歌舞伎町一番街', bg: '#26030d', fg: '#ff4252', border: '#ffd54f', vertical: false },
      18,
      3.8,
    );
    archSign.position.set(0, 12.5, -34);
    this.cityGroup.add(archSign);

    const archPillarMat = new THREE.MeshStandardMaterial({ color: '#261e30', roughness: 0.7, metalness: 0.35 });
    for (const px of [-9.4, 9.4]) {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.1, 13.5, 1.1), archPillarMat);
      pillar.position.set(px, 6.75, -34);
      this.cityGroup.add(pillar);
    }

    return descriptors;
  }

  private buildGojoProloguePerch(): THREE.Vector3 {
    // Solid rooftop tower on south avenue so Gojo stands dramatically high during Ch.223 warm-up
    const mat = new THREE.MeshStandardMaterial({ color: '#1b1829', roughness: 0.85, metalness: 0.15 });
    const roofTower = new THREE.Mesh(new THREE.BoxGeometry(16, 30, 16), mat);
    roofTower.position.set(0, 15, 76);
    this.cityGroup.add(roofTower);

    // Rooftop safety railing
    const railMat = new THREE.MeshStandardMaterial({ color: '#45405c', roughness: 0.6, metalness: 0.5 });
    const rail = new THREE.Mesh(new THREE.BoxGeometry(15.6, 1.1, 0.35), railMat);
    rail.position.set(0, 30.55, 68.3);
    this.cityGroup.add(rail);

    return new THREE.Vector3(0, 31.8, 72);
  }

  private createNeonSignMesh(spec: NeonSignSpec, customW?: number, customH?: number): THREE.Mesh {
    const canvas = document.createElement('canvas');
    canvas.width = spec.vertical ? 192 : 512;
    canvas.height = spec.vertical ? 512 : 160;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = spec.bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Outer neon border tube
    ctx.strokeStyle = spec.border;
    ctx.lineWidth = 10;
    ctx.shadowColor = spec.border;
    ctx.shadowBlur = 18;
    ctx.strokeRect(10, 10, canvas.width - 20, canvas.height - 20);

    // Glowing Japanese typography
    ctx.fillStyle = spec.fg;
    ctx.shadowColor = spec.fg;
    ctx.shadowBlur = 22;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (spec.vertical) {
      const chars = Array.from(spec.text);
      const fontSize = Math.min(82, Math.floor((canvas.height - 64) / Math.max(1, chars.length)));
      ctx.font = `900 ${fontSize}px "Noto Sans JP", "Microsoft YaHei", sans-serif`;
      const stepY = (canvas.height - 72) / Math.max(1, chars.length);
      for (let i = 0; i < chars.length; i++) {
        ctx.fillText(chars[i], canvas.width * 0.5, 42 + stepY * (i + 0.5));
      }
    } else {
      const fontSize = Math.min(72, Math.floor((canvas.width - 64) / Math.max(2, spec.text.length)));
      ctx.font = `900 ${fontSize}px "Noto Sans JP", "Microsoft YaHei", sans-serif`;
      ctx.fillText(spec.text, canvas.width * 0.5, canvas.height * 0.52);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.neonTextures.push(tex);

    const w = customW ?? (spec.vertical ? 2.4 : 7.2);
    const h = customH ?? (spec.vertical ? 7.6 : 2.3);
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      toneMapped: false,
    });
    return new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.35), mat);
  }

  private buildCornerJumbotron(): {
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    texture: THREE.CanvasTexture;
  } {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;

    // Frame + giant LED screen angled toward the central intersection
    const jumboGroup = new THREE.Group();
    jumboGroup.position.set(28, 17, -28);
    jumboGroup.rotation.y = -Math.PI * 0.25;

    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(17.2, 9.2, 0.9),
      new THREE.MeshStandardMaterial({ color: '#14121c', roughness: 0.6, metalness: 0.5 }),
    );
    jumboGroup.add(frame);

    const screen = new THREE.Mesh(
      new THREE.PlaneGeometry(16, 8),
      new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }),
    );
    screen.position.z = 0.5;
    jumboGroup.add(screen);

    this.cityGroup.add(jumboGroup);

    const holder = { canvas, ctx, texture };
    this.drawJumbotronFrame(0.25, holder);
    return holder;
  }

  private drawJumbotronFrame(
    cursedIntensity: number,
    override?: { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; texture: THREE.CanvasTexture },
  ): void {
    const canvas = override?.canvas ?? this.jumbotronCanvas;
    const ctx = override?.ctx ?? this.jumbotronCtx;
    const texture = override?.texture ?? this.jumbotronTexture;

    const w = canvas.width;
    const h = canvas.height;
    const glitch = Math.random() < 0.28 + cursedIntensity * 0.45;

    ctx.fillStyle = glitch ? '#1e030d' : '#080e20';
    ctx.fillRect(0, 0, w, h);

    // Hazard top & bottom bars
    ctx.fillStyle = glitch ? '#ff1e42' : '#ffaa1e';
    ctx.fillRect(0, 0, w, 28);
    ctx.fillRect(0, h - 28, w, 28);

    ctx.fillStyle = '#090912';
    ctx.font = '900 18px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('EMERGENCY ALERT // SHINJUKU SECTOR 12.24', w * 0.5, 14);
    ctx.fillText('SPECIAL GRADE CURSED ENERGY DETECTED', w * 0.5, h - 14);

    // Center alert text with cursed glitch jitter
    const jitterX = glitch ? (Math.random() - 0.5) * 18 : 0;
    ctx.fillStyle = glitch ? '#ff3358' : '#3eeeff';
    ctx.font = '900 52px "Noto Sans JP", "Microsoft YaHei", sans-serif';
    ctx.fillText(glitch ? '特級警戒・立入禁止' : '新宿決戦 12.24', w * 0.5 + jitterX, h * 0.44);

    ctx.fillStyle = '#ffffff';
    ctx.font = '700 24px "Noto Sans JP", "Microsoft YaHei", sans-serif';
    ctx.fillText(glitch ? '呪力干渉 // SIGNAL LOST' : '五条悟 VS 両面宿儺', w * 0.5 - jitterX * 0.5, h * 0.72);

    // CRT scanlines & cursed static snow slices
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 0; y < h; y += 6) {
      ctx.fillRect(0, y, w, 2);
    }
    if (glitch) {
      for (let i = 0; i < 10; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 40, 120, 0.55)' : 'rgba(70, 240, 255, 0.55)';
        ctx.fillRect(Math.random() * w * 0.4, Math.random() * h, w * (0.25 + Math.random() * 0.5), 4 + Math.random() * 10);
      }
    }

    texture.needsUpdate = true;
  }

  private buildStreetLamps(): void {
    const positions: Array<[number, number]> = [
      [-18, -18], [18, -18], [-18, 18], [18, 18],
      [-18, -42], [18, -42], [-18, 42], [18, 42],
      [-42, -18], [-42, 18], [42, -18], [42, 18],
    ];

    const poleGeo = new THREE.CylinderGeometry(0.14, 0.2, 8.2, 6);
    const poleMat = new THREE.MeshStandardMaterial({ color: '#3b374d', roughness: 0.55, metalness: 0.7 });
    const headGeo = new THREE.BoxGeometry(1.1, 0.28, 0.45);
    const headMat = new THREE.MeshBasicMaterial({ color: '#ffe5a8' });

    const poles = new THREE.InstancedMesh(poleGeo, poleMat, positions.length);
    const heads = new THREE.InstancedMesh(headGeo, headMat, positions.length);
    const dummy = new THREE.Object3D();

    positions.forEach(([x, z], i) => {
      dummy.position.set(x, 4.1, z);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(i, dummy.matrix);

      dummy.position.set(x - Math.sign(x) * 0.65, 8.15, z);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
    });

    poles.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    this.cityGroup.add(poles, heads);
  }

  private buildWreckedCars(): void {
    const carConfigs: Array<{ x: number; z: number; yaw: number; tilt: number; color: string }> = [
      { x: -12, z: -26, yaw: 0.35, tilt: 0.08, color: '#2b2d3c' },
      { x: 14, z: -22, yaw: -0.6, tilt: -0.12, color: '#451d2a' },
      { x: -24, z: 12, yaw: 1.4, tilt: 0.14, color: '#2a3342' },
      { x: 25, z: 15, yaw: -1.2, tilt: -0.05, color: '#3b362a' },
      { x: -9, z: 32, yaw: 2.6, tilt: 0.22, color: '#262936' },
      { x: 11, z: 36, yaw: -2.2, tilt: 0.04, color: '#3a2229' },
      { x: -34, z: -12, yaw: 0.18, tilt: -0.1, color: '#212736' },
      { x: 35, z: -11, yaw: 2.9, tilt: 0.15, color: '#2f293b' },
      { x: -16, z: -50, yaw: -0.45, tilt: 0.06, color: '#332b2b' },
      { x: 17, z: -48, yaw: 0.85, tilt: -0.18, color: '#242b38' },
    ];

    const bodyGeo = new THREE.BoxGeometry(2.1, 0.95, 4.5);
    const cabinGeo = new THREE.BoxGeometry(1.85, 0.72, 2.2);
    const tailMat = new THREE.MeshBasicMaterial({ color: '#ff2b3a' });
    const tailGeo = new THREE.BoxGeometry(1.7, 0.2, 0.1);

    for (const c of carConfigs) {
      const car = new THREE.Group();
      const mat = new THREE.MeshStandardMaterial({ color: c.color, roughness: 0.52, metalness: 0.45 });
      const body = new THREE.Mesh(bodyGeo, mat);
      body.position.y = 0.65;
      car.add(body);

      const cabin = new THREE.Mesh(cabinGeo, mat);
      cabin.position.set(0, 1.38, -0.2);
      car.add(cabin);

      const taillights = new THREE.Mesh(tailGeo, tailMat);
      taillights.position.set(0, 0.72, 2.26);
      car.add(taillights);

      car.position.set(c.x, 0, c.z);
      car.rotation.set(c.tilt * 0.5, c.yaw, c.tilt);
      this.cityGroup.add(car);
    }
  }

  private buildTokyoMetroTwinTowers(): void {
    // Iconic West Shinjuku Tokyo Metropolitan Government Building No.1 (Twin Towers silhouette)
    const tm = new THREE.Group();
    tm.position.set(-188, 0, -128);
    tm.rotation.y = Math.PI * 0.22;

    // Stepped gothic-modernist base + central bridge + split twin upper spires
    const base = new THREE.Mesh(new THREE.BoxGeometry(58, 92, 28), this.distantWindowMaterial);
    base.position.y = 46;
    tm.add(base);

    const northSpire = new THREE.Mesh(new THREE.BoxGeometry(22, 86, 24), this.distantWindowMaterial);
    northSpire.position.set(-16, 134, 0);
    tm.add(northSpire);

    const southSpire = new THREE.Mesh(new THREE.BoxGeometry(22, 86, 24), this.distantWindowMaterial);
    southSpire.position.set(16, 134, 0);
    tm.add(southSpire);

    const northCrown = new THREE.Mesh(new THREE.BoxGeometry(16, 20, 18), this.distantWindowMaterial);
    northCrown.position.set(-16, 187, 0);
    tm.add(northCrown);

    const southCrown = new THREE.Mesh(new THREE.BoxGeometry(16, 20, 18), this.distantWindowMaterial);
    southCrown.position.set(16, 187, 0);
    tm.add(southCrown);

    // Iconic red aviation beacons atop both twin towers
    const beaconGeo = new THREE.SphereGeometry(1.2, 8, 8);
    for (const bx of [-16, 16]) {
      const b = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: '#ff2233' }));
      b.position.set(bx, 200, 0);
      tm.add(b);
      this.beaconMeshes.push(b);
    }

    this.cityGroup.add(tm);
  }

  private buildDistantSkyline(): void {
    // Single-draw-call InstancedMesh ring of 150 towering Shinjuku skyscrapers (radius 112m..285m)
    const count = 150;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const instanced = new THREE.InstancedMesh(geo, this.distantWindowMaterial, count);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    // Deterministic seeded PRNG so skyline silhouette is consistently cinematic
    let seed = 20181224;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const angle = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.09;
      const dist = 112 + rand() * 172;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist;

      // Taller cluster on the West Shinjuku skyscraper district side
      const westBoost = x < -40 ? 44 : 0;
      const w = 14 + rand() * 22;
      const d = 14 + rand() * 22;
      const h = 42 + rand() * 98 + westBoost * rand();

      dummy.position.set(x, h * 0.5, z);
      dummy.rotation.set(0, rand() * Math.PI * 0.5, 0);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      instanced.setMatrixAt(i, dummy.matrix);

      color.setHSL(0.72 + (rand() - 0.5) * 0.08, 0.24, 0.1 + rand() * 0.08);
      instanced.setColorAt(i, color);
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    this.cityGroup.add(instanced);
  }

  private buildFloatingEmbers(): {
    geometry: THREE.BufferGeometry;
    positions: Float32Array;
    speeds: Float32Array;
  } {
    const positions = new Float32Array(this.emberCount * 3);
    const colors = new Float32Array(this.emberCount * 3);
    const speeds = new Float32Array(this.emberCount);
    const c = new THREE.Color();

    for (let i = 0; i < this.emberCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 200;
      positions[i * 3 + 1] = Math.random() * 60;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 200;
      speeds[i] = 1.2 + Math.random() * 2.6;

      c.set(i % 4 === 0 ? '#ff467e' : i % 3 === 0 ? '#ff9442' : '#7ae8ff');
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 0.62,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    this.cityGroup.add(points);

    return { geometry, positions, speeds };
  }
}
