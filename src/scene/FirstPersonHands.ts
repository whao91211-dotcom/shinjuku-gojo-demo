import * as THREE from 'three';
import type {
  GestureSnapshot,
  GestureType,
  HandLandmark3D,
  TrackedHand,
} from '../types';
import { HAND_BONE_CONNECTIONS } from '../vision/WebcamManager';

/* ============================================================================
 * Custom Shaders for Cyan-White Fresnel Cursed-Energy Hands & Technique VFX
 * ========================================================================== */

const FRESNEL_HAND_VERTEX = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRESNEL_HAND_FRAGMENT = /* glsl */ `
  uniform vec3 uColorCore;
  uniform vec3 uColorRim;
  uniform float uTime;
  uniform float uIntensity;
  uniform float uOpacity;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vLocalPos;

  void main() {
    float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 2.15);

    // Subtle upward cursed-energy flow waves
    float wave = 0.5 + 0.5 * sin(vLocalPos.y * 28.0 - uTime * 6.5 + vLocalPos.x * 12.0);
    float coreMix = 0.24 + 0.22 * wave;

    vec3 col = mix(uColorCore, uColorRim, clamp(fresnel * 1.25 + 0.15 * wave, 0.0, 1.0));
    col *= uIntensity * (0.75 + 0.65 * fresnel);

    float alpha = clamp((coreMix + fresnel * 0.85) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col, alpha);
  }
`;

const INFINITY_HEX_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const INFINITY_HEX_FRAGMENT = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

  float hexDist(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(1.0, 1.73205))), p.x);
  }

  float hexGrid(vec2 uv, float scale) {
    vec2 r = vec2(1.0, 1.73205);
    vec2 h = r * 0.5;
    vec2 p = uv * scale;
    vec2 a = mod(p, r) - h;
    vec2 b = mod(p - h, r) - h;
    vec2 gv = dot(a, a) < dot(b, b) ? a : b;
    float d = 0.5 - hexDist(gv);
    return smoothstep(0.05, 0.015, d);
  }

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;

    float grid = hexGrid(p, 5.2);
    float ripple = sin(r * 18.0 - uTime * 7.0) * 0.5 + 0.5;
    float ring = smoothstep(0.06, 0.0, abs(r - 0.86));
    float falloff = smoothstep(1.0, 0.25, r);

    vec3 col = mix(vec3(0.22, 0.85, 1.0), vec3(0.95, 1.0, 1.0), ring + grid * 0.6);
    float alpha = (grid * 0.55 + ripple * 0.22 + ring * 0.9) * falloff * uOpacity;
    gl_FragColor = vec4(col * 1.45, clamp(alpha, 0.0, 1.0));
  }
`;

const VORTEX_ORB_VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const VORTEX_ORB_FRAGMENT = /* glsl */ `
  uniform vec3 uInnerColor;
  uniform vec3 uOuterColor;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpinSpeed;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;

  void main() {
    float ndotv = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
    float fresnel = pow(1.0 - ndotv, 1.8);
    float angle = atan(vUv.y - 0.5, vUv.x - 0.5);
    float radius = length(vUv - 0.5);
    float swirl = 0.5 + 0.5 * sin(angle * 5.0 + radius * 22.0 - uTime * uSpinSpeed);

    vec3 col = mix(uInnerColor, uOuterColor, clamp(fresnel * 1.15 + swirl * 0.35, 0.0, 1.0));
    col += vec3(1.0) * pow(ndotv, 4.0) * 0.9;
    float alpha = clamp((0.55 + fresnel * 0.45) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col * 1.7, alpha);
  }
`;

/* ============================================================================
 * Hand Rig Types & Gesture Color Palettes
 * ========================================================================== */

interface HandRig {
  side: 'Left' | 'Right';
  root: THREE.Group;
  joints: THREE.Mesh[];
  bones: THREE.Mesh[];
  palmWeb: THREE.Mesh;
  palmWebPosAttr: THREE.BufferAttribute;
  wristRing: THREE.Mesh;
  currentLandmarks: THREE.Vector3[];
  visibilityAlpha: number;
}

const PALM_FAN_TRIANGLES: readonly number[] = [
  0, 1, 5,
  0, 5, 9,
  0, 9, 13,
  0, 13, 17,
];

const UP_AXIS = new THREE.Vector3(0, 1, 0);

interface GesturePalette {
  core: THREE.Color;
  rim: THREE.Color;
  intensity: number;
}

const GESTURE_PALETTES: Record<GestureType, GesturePalette> = {
  NONE: {
    core: new THREE.Color(0x0d5c8c),
    rim: new THREE.Color(0x88f4ff),
    intensity: 1.15,
  },
  INFINITY: {
    core: new THREE.Color(0x1db8ff),
    rim: new THREE.Color(0xffffff),
    intensity: 1.55,
  },
  BLUE: {
    core: new THREE.Color(0x0066ff),
    rim: new THREE.Color(0x6be8ff),
    intensity: 1.7,
  },
  RED: {
    core: new THREE.Color(0xc80f3c),
    rim: new THREE.Color(0xff7899),
    intensity: 1.85,
  },
  PURPLE_CHARGE: {
    core: new THREE.Color(0x7c2cff),
    rim: new THREE.Color(0xf0b5ff),
    intensity: 1.9,
  },
  PURPLE_FIRE: {
    core: new THREE.Color(0xa63dff),
    rim: new THREE.Color(0xffffff),
    intensity: 2.3,
  },
  UNLIMITED_VOID: {
    core: new THREE.Color(0x3a2080),
    rim: new THREE.Color(0xffffff),
    intensity: 2.0,
  },
  DASH_LEFT: {
    core: new THREE.Color(0x00c8ff),
    rim: new THREE.Color(0xffffff),
    intensity: 1.7,
  },
  DASH_RIGHT: {
    core: new THREE.Color(0x00c8ff),
    rim: new THREE.Color(0xffffff),
    intensity: 1.7,
  },
};

/**
 * Renders live 3D glowing cyan-white Fresnel cursed-energy hands attached to the
 * Three.js Camera foreground space, synced from TrackedHand[] with stylized procedural
 * fallback poses when no webcam hands are active, plus technique-specific palm/fingertip VFX.
 */
export class FirstPersonHands {
  private readonly camera: THREE.Camera;
  private readonly root = new THREE.Group();

  private readonly sharedHandMaterial: THREE.ShaderMaterial;
  private readonly sharedCoreMaterial: THREE.MeshBasicMaterial;
  private readonly jointGeo: THREE.SphereGeometry;
  private readonly boneGeo: THREE.CylinderGeometry;
  private readonly wristRingGeo: THREE.TorusGeometry;

  private readonly leftHand: HandRig;
  private readonly rightHand: HandRig;

  // Distinct per-gesture VFX assemblies (camera-local space)
  private readonly infinityGroup = new THREE.Group();
  private readonly infinityHexMat: THREE.ShaderMaterial;
  private readonly infinityRing: THREE.Mesh;

  private readonly blueGroup = new THREE.Group();
  private readonly blueOrbMat: THREE.ShaderMaterial;
  private readonly blueOrbitRing: THREE.Mesh;
  private readonly blueSparks: THREE.Points;

  private readonly redGroup = new THREE.Group();
  private readonly redOrbMat: THREE.ShaderMaterial;
  private readonly redArcLines: THREE.Line[] = [];

  private readonly purpleGroup = new THREE.Group();
  private readonly purpleLeftOrb: THREE.Mesh;
  private readonly purpleRightOrb: THREE.Mesh;
  private readonly purpleCoreOrb: THREE.Mesh;
  private readonly purpleCoreMat: THREE.ShaderMaterial;
  private readonly purpleArcLines: THREE.Line[] = [];

  private readonly voidGroup = new THREE.Group();
  private readonly voidBlackCore: THREE.Mesh;
  private readonly voidWhiteRingA: THREE.Mesh;
  private readonly voidVioletRingB: THREE.Mesh;
  private readonly voidStarHalo: THREE.Points;

  private readonly disposableGeometries: THREE.BufferGeometry[] = [];
  private readonly disposableMaterials: THREE.Material[] = [];

  private elapsedSec = 0;
  private smoothedCoreColor = new THREE.Color(0x0d5c8c);
  private smoothedRimColor = new THREE.Color(0x88f4ff);
  private smoothedIntensity = 1.15;
  private lastCastOriginLocal = new THREE.Vector3(0, -0.15, -0.78);

  // Scratch vectors to avoid per-frame GC churn
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpMid = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpVecA = new THREE.Vector3();
  private readonly tmpVecB = new THREE.Vector3();
  private readonly tmpNormal = new THREE.Vector3();

  constructor(camera: THREE.Camera) {
    this.camera = camera;
    this.root.name = 'FirstPersonCursedHands';
    this.camera.add(this.root);

    this.sharedHandMaterial = new THREE.ShaderMaterial({
      vertexShader: FRESNEL_HAND_VERTEX,
      fragmentShader: FRESNEL_HAND_FRAGMENT,
      uniforms: {
        uColorCore: { value: this.smoothedCoreColor.clone() },
        uColorRim: { value: this.smoothedRimColor.clone() },
        uTime: { value: 0 },
        uIntensity: { value: 1.15 },
        uOpacity: { value: 0.92 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposableMaterials.push(this.sharedHandMaterial);

    this.sharedCoreMaterial = new THREE.MeshBasicMaterial({
      color: 0x051a2e,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this.disposableMaterials.push(this.sharedCoreMaterial);

    this.jointGeo = new THREE.SphereGeometry(1, 10, 10);
    this.boneGeo = new THREE.CylinderGeometry(0.75, 1.0, 1, 8, 1, false);
    this.wristRingGeo = new THREE.TorusGeometry(0.055, 0.0045, 8, 28);
    this.disposableGeometries.push(this.jointGeo, this.boneGeo, this.wristRingGeo);

    this.leftHand = this.createHandRig('Left');
    this.rightHand = this.createHandRig('Right');
    this.root.add(this.leftHand.root, this.rightHand.root);

    // Build all 5 technique VFX groups
    const inf = this.buildInfinityVfx();
    this.infinityHexMat = inf.mat;
    this.infinityRing = inf.ring;
    this.root.add(this.infinityGroup);

    const blue = this.buildBlueVfx();
    this.blueOrbMat = blue.mat;
    this.blueOrbitRing = blue.ring;
    this.blueSparks = blue.sparks;
    this.root.add(this.blueGroup);

    const red = this.buildRedVfx();
    this.redOrbMat = red.mat;
    this.redArcLines = red.arcs;
    this.root.add(this.redGroup);

    const purple = this.buildPurpleVfx();
    this.purpleLeftOrb = purple.leftOrb;
    this.purpleRightOrb = purple.rightOrb;
    this.purpleCoreOrb = purple.coreOrb;
    this.purpleCoreMat = purple.coreMat;
    this.purpleArcLines = purple.arcs;
    this.root.add(this.purpleGroup);

    const voidVfx = this.buildUnlimitedVoidVfx();
    this.voidBlackCore = voidVfx.core;
    this.voidWhiteRingA = voidVfx.ringA;
    this.voidVioletRingB = voidVfx.ringB;
    this.voidStarHalo = voidVfx.stars;
    this.root.add(this.voidGroup);
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  /**
   * Returns world-space palm center of the Left or Right hand for VFX/projectile anchoring.
   */
  public getHandWorldPosition(
    handedness: 'Left' | 'Right',
    out: THREE.Vector3 = new THREE.Vector3(),
  ): THREE.Vector3 {
    const rig = handedness === 'Left' ? this.leftHand : this.rightHand;
    computePalmCenterVec(rig.currentLandmarks, out);
    return this.root.localToWorld(out);
  }

  /**
   * Returns world-space origin of the currently charging/casting technique (palm, index tip, or dual-hand midpoint).
   */
  public getCastOriginWorldPosition(
    out: THREE.Vector3 = new THREE.Vector3(),
  ): THREE.Vector3 {
    out.copy(this.lastCastOriginLocal);
    return this.root.localToWorld(out);
  }

  /**
   * Syncs 3D cursed hands from live TrackedHand[] (or stylized procedural poses in keyboard/no-camera mode)
   * and updates per-gesture palm/fingertip VFX.
   */
  public update(dt: number, snapshot: GestureSnapshot): void {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    this.elapsedSec += safeDt;

    // 1. Tint cursed-energy Fresnel shader toward active technique
    const palette = GESTURE_PALETTES[snapshot.activeGesture] ?? GESTURE_PALETTES.NONE;
    const colorLerp = Math.min(1, safeDt * 10);
    this.smoothedCoreColor.lerp(palette.core, colorLerp);
    this.smoothedRimColor.lerp(palette.rim, colorLerp);
    this.smoothedIntensity += (palette.intensity - this.smoothedIntensity) * colorLerp;

    this.sharedHandMaterial.uniforms.uColorCore.value.copy(this.smoothedCoreColor);
    this.sharedHandMaterial.uniforms.uColorRim.value.copy(this.smoothedRimColor);
    this.sharedHandMaterial.uniforms.uTime.value = this.elapsedSec;
    this.sharedHandMaterial.uniforms.uIntensity.value = this.smoothedIntensity;

    // 2. Drive Left & Right hand landmarks (live webcam OR stylized fallback poses)
    const liveLeft = snapshot.hands.find((h) => h.handedness === 'Left') ?? null;
    const liveRight = snapshot.hands.find((h) => h.handedness === 'Right') ?? null;
    const useLiveCameraHands = liveLeft !== null || liveRight !== null;

    if (useLiveCameraHands) {
      this.syncHandFromTracked(this.leftHand, liveLeft, safeDt);
      this.syncHandFromTracked(this.rightHand, liveRight, safeDt);
    } else {
      const synth = buildSyntheticFallbackPoses(
        snapshot.activeGesture,
        snapshot.chargeProgress,
        snapshot.aimOffset,
        this.elapsedSec,
      );
      this.syncHandFromCameraPoints(this.leftHand, synth.left, safeDt, 1);
      this.syncHandFromCameraPoints(this.rightHand, synth.right, safeDt, 1);
    }

    // 3. Determine active primary casting hand for single-hand VFX
    const primaryRig =
      this.rightHand.visibilityAlpha >= this.leftHand.visibilityAlpha
        ? this.rightHand
        : this.leftHand;

    // 4. Update all 5 gesture-specific VFX
    this.updateGestureVfx(snapshot, primaryRig, safeDt);
  }

  public dispose(): void {
    this.camera.remove(this.root);
    for (const geo of this.disposableGeometries) {
      geo.dispose();
    }
    for (const mat of this.disposableMaterials) {
      mat.dispose();
    }
    this.disposableGeometries.length = 0;
    this.disposableMaterials.length = 0;
  }

  /* --------------------------------------------------------------------------
   * Hand Rig Construction & Landmark Sync
   * ------------------------------------------------------------------------ */

  private createHandRig(side: 'Left' | 'Right'): HandRig {
    const root = new THREE.Group();
    root.name = `CursedHand_${side}`;

    const joints: THREE.Mesh[] = [];
    for (let i = 0; i < 21; i++) {
      const mesh = new THREE.Mesh(this.jointGeo, this.sharedHandMaterial);
      const radius = getJointRadius(i);
      mesh.scale.setScalar(radius);

      // Subtle inner core sphere on palm/knuckles for silhouette contrast
      if (i === 0 || i === 5 || i === 9 || i === 13 || i === 17) {
        const inner = new THREE.Mesh(this.jointGeo, this.sharedCoreMaterial);
        inner.scale.setScalar(0.65);
        mesh.add(inner);
      }

      root.add(mesh);
      joints.push(mesh);
    }

    const bones: THREE.Mesh[] = [];
    for (let i = 0; i < HAND_BONE_CONNECTIONS.length; i++) {
      const bone = new THREE.Mesh(this.boneGeo, this.sharedHandMaterial);
      root.add(bone);
      bones.push(bone);
    }

    // Dynamic palm web fan mesh (4 triangles = 12 vertices)
    const palmPositions = new Float32Array(PALM_FAN_TRIANGLES.length * 3);
    const palmGeo = new THREE.BufferGeometry();
    const palmWebPosAttr = new THREE.BufferAttribute(palmPositions, 3);
    palmGeo.setAttribute('position', palmWebPosAttr);
    palmGeo.computeVertexNormals();
    this.disposableGeometries.push(palmGeo);

    const palmWeb = new THREE.Mesh(palmGeo, this.sharedHandMaterial);
    palmWeb.frustumCulled = false;
    root.add(palmWeb);

    // Wrist cursed-energy cuff ring
    const wristRing = new THREE.Mesh(this.wristRingGeo, this.sharedHandMaterial);
    root.add(wristRing);

    const initialLandmarks = Array.from({ length: 21 }, () => new THREE.Vector3(0, -0.4, -0.8));

    return {
      side,
      root,
      joints,
      bones,
      palmWeb,
      palmWebPosAttr,
      wristRing,
      currentLandmarks: initialLandmarks,
      visibilityAlpha: 1,
    };
  }

  private syncHandFromTracked(
    rig: HandRig,
    tracked: TrackedHand | null,
    dt: number,
  ): void {
    if (!tracked || tracked.landmarks.length < 21) {
      rig.visibilityAlpha = Math.max(0, rig.visibilityAlpha - dt * 6);
      rig.root.visible = rig.visibilityAlpha > 0.02;
      return;
    }

    const mapped = tracked.landmarks.map(mapNormalizedLandmarkToCamera);
    this.syncHandFromCameraPoints(rig, mapped, dt, 1);
  }

  private syncHandFromCameraPoints(
    rig: HandRig,
    targetPoints: readonly THREE.Vector3[],
    dt: number,
    targetAlpha: number,
  ): void {
    rig.visibilityAlpha += (targetAlpha - rig.visibilityAlpha) * Math.min(1, dt * 10);
    rig.root.visible = rig.visibilityAlpha > 0.02;
    if (!rig.root.visible) return;

    const smooth = Math.min(1, dt * 22);
    for (let i = 0; i < 21; i++) {
      rig.currentLandmarks[i].lerp(targetPoints[i], smooth);
      rig.joints[i].position.copy(rig.currentLandmarks[i]);
    }

    // Orient & stretch tapered bone cylinders
    for (let i = 0; i < HAND_BONE_CONNECTIONS.length; i++) {
      const [startIdx, endIdx] = HAND_BONE_CONNECTIONS[i];
      const a = rig.currentLandmarks[startIdx];
      const b = rig.currentLandmarks[endIdx];
      const bone = rig.bones[i];

      this.tmpDir.subVectors(b, a);
      const len = this.tmpDir.length();
      if (len < 1e-4) {
        bone.visible = false;
        continue;
      }
      bone.visible = true;
      this.tmpMid.addVectors(a, b).multiplyScalar(0.5);
      bone.position.copy(this.tmpMid);

      this.tmpDir.divideScalar(len);
      this.tmpQuat.setFromUnitVectors(UP_AXIS, this.tmpDir);
      bone.quaternion.copy(this.tmpQuat);

      const thickness = getBoneRadius(startIdx, endIdx);
      bone.scale.set(thickness, len, thickness);
    }

    // Update dynamic palm web triangles
    const arr = rig.palmWebPosAttr.array as Float32Array;
    for (let i = 0; i < PALM_FAN_TRIANGLES.length; i++) {
      const p = rig.currentLandmarks[PALM_FAN_TRIANGLES[i]];
      const o = i * 3;
      arr[o] = p.x;
      arr[o + 1] = p.y;
      arr[o + 2] = p.z;
    }
    rig.palmWebPosAttr.needsUpdate = true;
    rig.palmWeb.geometry.computeVertexNormals();

    // Position & rotate wrist cursed-energy cuff
    const wrist = rig.currentLandmarks[0];
    const midMcp = rig.currentLandmarks[9];
    rig.wristRing.position.copy(wrist);
    this.tmpDir.subVectors(midMcp, wrist).normalize();
    rig.wristRing.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), this.tmpDir);
    rig.wristRing.rotateZ(this.elapsedSec * 2.2 * (rig.side === 'Left' ? -1 : 1));
  }

  /* --------------------------------------------------------------------------
   * Per-Gesture Palm & Fingertip VFX Builders
   * ------------------------------------------------------------------------ */

  private buildInfinityVfx(): { mat: THREE.ShaderMaterial; ring: THREE.Mesh } {
    const planeGeo = new THREE.PlaneGeometry(0.42, 0.42);
    const mat = new THREE.ShaderMaterial({
      vertexShader: INFINITY_HEX_VERTEX,
      fragmentShader: INFINITY_HEX_FRAGMENT,
      uniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const disc = new THREE.Mesh(planeGeo, mat);

    const ringGeo = new THREE.RingGeometry(0.16, 0.175, 6);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x9ef7ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.z = 0.005;

    this.disposableGeometries.push(planeGeo, ringGeo);
    this.disposableMaterials.push(mat, ringMat);

    this.infinityGroup.add(disc, ring);
    this.infinityGroup.visible = false;
    return { mat, ring };
  }

  private buildBlueVfx(): {
    mat: THREE.ShaderMaterial;
    ring: THREE.Mesh;
    sparks: THREE.Points;
  } {
    const orbGeo = new THREE.SphereGeometry(0.062, 20, 20);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VORTEX_ORB_VERTEX,
      fragmentShader: VORTEX_ORB_FRAGMENT,
      uniforms: {
        uInnerColor: { value: new THREE.Color(0xc8f4ff) },
        uOuterColor: { value: new THREE.Color(0x0077ff) },
        uTime: { value: 0 },
        uOpacity: { value: 0.95 },
        uSpinSpeed: { value: 11.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orb = new THREE.Mesh(orbGeo, mat);

    const ringGeo = new THREE.TorusGeometry(0.095, 0.005, 8, 36);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x38c4ff,
      transparent: true,
      opacity: 0.8,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);

    const sparkCount = 42;
    const sparkPos = new Float32Array(sparkCount * 3);
    for (let i = 0; i < sparkCount; i++) {
      const a = (i / sparkCount) * Math.PI * 2;
      const r = 0.05 + (i % 7) * 0.02;
      sparkPos[i * 3] = Math.cos(a) * r;
      sparkPos[i * 3 + 1] = Math.sin(a) * r;
      sparkPos[i * 3 + 2] = ((i % 5) - 2) * 0.015;
    }
    const sparkGeo = new THREE.BufferGeometry();
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    const sparkMat = new THREE.PointsMaterial({
      color: 0x70e4ff,
      size: 0.014,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparks = new THREE.Points(sparkGeo, sparkMat);

    this.disposableGeometries.push(orbGeo, ringGeo, sparkGeo);
    this.disposableMaterials.push(mat, ringMat, sparkMat);

    this.blueGroup.add(orb, ring, sparks);
    this.blueGroup.visible = false;
    return { mat, ring, sparks };
  }

  private buildRedVfx(): { mat: THREE.ShaderMaterial; arcs: THREE.Line[] } {
    const orbGeo = new THREE.SphereGeometry(0.042, 18, 18);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VORTEX_ORB_VERTEX,
      fragmentShader: VORTEX_ORB_FRAGMENT,
      uniforms: {
        uInnerColor: { value: new THREE.Color(0xfff0f5) },
        uOuterColor: { value: new THREE.Color(0xff1442) },
        uTime: { value: 0 },
        uOpacity: { value: 1.0 },
        uSpinSpeed: { value: -14.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const orb = new THREE.Mesh(orbGeo, mat);
    this.redGroup.add(orb);
    this.disposableGeometries.push(orbGeo);
    this.disposableMaterials.push(mat);

    const arcMat = new THREE.LineBasicMaterial({
      color: 0xff4066,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.disposableMaterials.push(arcMat);

    const arcs: THREE.Line[] = [];
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(7 * 3), 3));
      this.disposableGeometries.push(geo);
      const line = new THREE.Line(geo, arcMat);
      this.redGroup.add(line);
      arcs.push(line);
    }

    this.redGroup.visible = false;
    return { mat, arcs };
  }

  private buildPurpleVfx(): {
    leftOrb: THREE.Mesh;
    rightOrb: THREE.Mesh;
    coreOrb: THREE.Mesh;
    coreMat: THREE.ShaderMaterial;
    arcs: THREE.Line[];
  } {
    const sideGeo = new THREE.SphereGeometry(0.052, 16, 16);
    const leftMat = new THREE.MeshBasicMaterial({
      color: 0x269eff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const rightMat = new THREE.MeshBasicMaterial({
      color: 0xff2855,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const leftOrb = new THREE.Mesh(sideGeo, leftMat);
    const rightOrb = new THREE.Mesh(sideGeo, rightMat);

    const coreGeo = new THREE.SphereGeometry(0.095, 22, 22);
    const coreMat = new THREE.ShaderMaterial({
      vertexShader: VORTEX_ORB_VERTEX,
      fragmentShader: VORTEX_ORB_FRAGMENT,
      uniforms: {
        uInnerColor: { value: new THREE.Color(0xffffff) },
        uOuterColor: { value: new THREE.Color(0xb43dff) },
        uTime: { value: 0 },
        uOpacity: { value: 0.95 },
        uSpinSpeed: { value: 18.0 },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const coreOrb = new THREE.Mesh(coreGeo, coreMat);

    this.disposableGeometries.push(sideGeo, coreGeo);
    this.disposableMaterials.push(leftMat, rightMat, coreMat);

    const arcColors = [0x4cc9ff, 0xff3b6b, 0xc766ff, 0xffffff];
    const arcs: THREE.Line[] = [];
    for (let i = 0; i < arcColors.length; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12 * 3), 3));
      const mat = new THREE.LineBasicMaterial({
        color: arcColors[i],
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      this.disposableGeometries.push(geo);
      this.disposableMaterials.push(mat);
      const line = new THREE.Line(geo, mat);
      this.purpleGroup.add(line);
      arcs.push(line);
    }

    this.purpleGroup.add(leftOrb, rightOrb, coreOrb);
    this.purpleGroup.visible = false;
    return { leftOrb, rightOrb, coreOrb, coreMat, arcs };
  }

  private buildUnlimitedVoidVfx(): {
    core: THREE.Mesh;
    ringA: THREE.Mesh;
    ringB: THREE.Mesh;
    stars: THREE.Points;
  } {
    const coreGeo = new THREE.SphereGeometry(0.032, 16, 16);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0x030308,
    });
    const core = new THREE.Mesh(coreGeo, coreMat);

    const ringAGeo = new THREE.TorusGeometry(0.088, 0.0045, 10, 48);
    const ringAMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringA = new THREE.Mesh(ringAGeo, ringAMat);

    const ringBGeo = new THREE.TorusGeometry(0.112, 0.0038, 10, 48);
    const ringBMat = new THREE.MeshBasicMaterial({
      color: 0xb078ff,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringB = new THREE.Mesh(ringBGeo, ringBMat);

    const starCount = 56;
    const starPos = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const a = (i / starCount) * Math.PI * 2;
      const r = 0.07 + (i % 5) * 0.022;
      starPos[i * 3] = Math.cos(a) * r;
      starPos[i * 3 + 1] = Math.sin(a) * r;
      starPos[i * 3 + 2] = Math.sin(a * 3) * 0.02;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    const starMat = new THREE.PointsMaterial({
      color: 0xf4f9ff,
      size: 0.013,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const stars = new THREE.Points(starGeo, starMat);

    this.disposableGeometries.push(coreGeo, ringAGeo, ringBGeo, starGeo);
    this.disposableMaterials.push(coreMat, ringAMat, ringBMat, starMat);

    this.voidGroup.add(core, ringA, ringB, stars);
    this.voidGroup.visible = false;
    return { core, ringA, ringB, stars };
  }

  /* --------------------------------------------------------------------------
   * Per-Frame VFX Updates
   * ------------------------------------------------------------------------ */

  private updateGestureVfx(
    snapshot: GestureSnapshot,
    primaryRig: HandRig,
    dt: number,
  ): void {
    const g = snapshot.activeGesture;
    const charge = Math.max(0.15, snapshot.chargeProgress);

    this.infinityGroup.visible = false;
    this.blueGroup.visible = false;
    this.redGroup.visible = false;
    this.purpleGroup.visible = false;
    this.voidGroup.visible = false;

    const palmCenter = computePalmCenterVec(primaryRig.currentLandmarks, this.tmpVecA);

    // Default cast origin to primary palm
    this.lastCastOriginLocal.copy(palmCenter);

    if (snapshot.infinityActive || g === 'INFINITY') {
      this.infinityGroup.visible = true;
      this.infinityGroup.position.copy(palmCenter);
      this.infinityGroup.position.z -= 0.075;
      this.infinityHexMat.uniforms.uTime.value = this.elapsedSec;
      this.infinityHexMat.uniforms.uOpacity.value = 0.92;
      this.infinityRing.rotation.z = this.elapsedSec * 0.8;
      const pulse = 0.96 + 0.06 * Math.sin(this.elapsedSec * 6);
      this.infinityGroup.scale.setScalar(pulse);
    }

    if (g === 'BLUE') {
      this.blueGroup.visible = true;
      this.blueGroup.position.copy(palmCenter);
      this.blueGroup.position.z -= 0.04;
      this.lastCastOriginLocal.copy(this.blueGroup.position);

      const scale = 0.45 + charge * 0.95;
      this.blueGroup.scale.setScalar(scale);
      this.blueOrbMat.uniforms.uTime.value = this.elapsedSec;
      this.blueOrbitRing.rotation.x = this.elapsedSec * 5.2;
      this.blueOrbitRing.rotation.y = this.elapsedSec * 3.8;
      this.blueSparks.rotation.z = -this.elapsedSec * 6.5;
    } else if (g === 'RED') {
      this.redGroup.visible = true;
      const indexTip = primaryRig.currentLandmarks[8];
      this.redGroup.position.copy(indexTip);
      this.redGroup.position.z -= 0.03;
      this.lastCastOriginLocal.copy(this.redGroup.position);

      const scale = 0.5 + charge * 1.1;
      this.redGroup.scale.setScalar(scale);
      this.redOrbMat.uniforms.uTime.value = this.elapsedSec;
      this.animateRadialRedArcs(charge);
    } else if (g === 'PURPLE_CHARGE' || g === 'PURPLE_FIRE') {
      this.purpleGroup.visible = true;
      const leftPalm = computePalmCenterVec(this.leftHand.currentLandmarks, this.tmpVecA);
      const rightPalm = computePalmCenterVec(this.rightHand.currentLandmarks, this.tmpVecB);
      this.tmpMid.addVectors(leftPalm, rightPalm).multiplyScalar(0.5);
      this.lastCastOriginLocal.copy(this.tmpMid);

      this.purpleLeftOrb.position.copy(leftPalm);
      this.purpleRightOrb.position.copy(rightPalm);
      this.purpleCoreOrb.position.copy(this.tmpMid);

      const isFire = g === 'PURPLE_FIRE';
      const sideScale = isFire ? 0.35 : 0.75 + 0.35 * Math.sin(this.elapsedSec * 12);
      this.purpleLeftOrb.scale.setScalar(sideScale);
      this.purpleRightOrb.scale.setScalar(sideScale);

      const coreScale = isFire ? 2.2 : 0.25 + charge * 1.35;
      this.purpleCoreOrb.scale.setScalar(coreScale);
      this.purpleCoreMat.uniforms.uTime.value = this.elapsedSec;

      this.animatePurpleBridgeArcs(leftPalm, rightPalm, isFire ? 1 : charge);
    } else if (g === 'UNLIMITED_VOID') {
      this.voidGroup.visible = true;
      const tip8 = primaryRig.currentLandmarks[8];
      const tip12 = primaryRig.currentLandmarks[12];
      this.voidGroup.position.addVectors(tip8, tip12).multiplyScalar(0.5);
      this.voidGroup.position.y += 0.015;
      this.lastCastOriginLocal.copy(this.voidGroup.position);

      const scale = 0.55 + charge * 0.95;
      this.voidGroup.scale.setScalar(scale);
      this.voidBlackCore.scale.setScalar(0.75 + 0.25 * Math.sin(this.elapsedSec * 8));
      this.voidWhiteRingA.rotation.x = Math.PI * 0.32 + this.elapsedSec * 2.8;
      this.voidWhiteRingA.rotation.y = this.elapsedSec * 2.1;
      this.voidVioletRingB.rotation.x = -Math.PI * 0.28 - this.elapsedSec * 2.2;
      this.voidVioletRingB.rotation.z = this.elapsedSec * 3.1;
      this.voidStarHalo.rotation.z += dt * 2.4;
    }
  }

  private animateRadialRedArcs(intensity: number): void {
    const t = this.elapsedSec * 26;
    for (let i = 0; i < this.redArcLines.length; i++) {
      const line = this.redArcLines[i];
      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const baseAngle = (i / this.redArcLines.length) * Math.PI * 2 + Math.sin(t + i) * 0.35;
      const tilt = Math.cos(t * 0.7 + i * 1.9) * 0.6;
      const maxLen = 0.095 + intensity * 0.08;

      for (let s = 0; s < 7; s++) {
        const frac = s / 6;
        const jitter = frac > 0 && frac < 1 ? 0.018 * Math.sin(t * 1.9 + s * 4.1 + i * 3.7) : 0;
        const r = frac * maxLen;
        arr[s * 3] = Math.cos(baseAngle) * r + jitter;
        arr[s * 3 + 1] = Math.sin(baseAngle) * r + jitter * 0.8;
        arr[s * 3 + 2] = tilt * r * 0.45 + jitter * 0.5;
      }
      posAttr.needsUpdate = true;
    }
  }

  private animatePurpleBridgeArcs(
    leftPos: THREE.Vector3,
    rightPos: THREE.Vector3,
    charge: number,
  ): void {
    const t = this.elapsedSec * 32;
    this.tmpNormal.subVectors(rightPos, leftPos);
    const span = this.tmpNormal.length();

    for (let i = 0; i < this.purpleArcLines.length; i++) {
      const line = this.purpleArcLines[i];
      const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const jitterAmp = Math.max(0.018, span * 0.14) * (0.65 + charge * 0.85);

      for (let s = 0; s < 12; s++) {
        const frac = s / 11;
        const envelope = Math.sin(frac * Math.PI);
        const bx = leftPos.x + (rightPos.x - leftPos.x) * frac;
        const by = leftPos.y + (rightPos.y - leftPos.y) * frac;
        const bz = leftPos.z + (rightPos.z - leftPos.z) * frac;

        const jx = Math.sin(t + s * 2.7 + i * 5.3) * jitterAmp * envelope * 0.45;
        const jy = Math.cos(t * 1.15 + s * 3.1 + i * 2.9) * jitterAmp * envelope;
        const jz = Math.sin(t * 0.9 + s * 4.3 + i * 1.7) * jitterAmp * envelope * 0.7;

        arr[s * 3] = bx + jx;
        arr[s * 3 + 1] = by + jy;
        arr[s * 3 + 2] = bz + jz;
      }
      posAttr.needsUpdate = true;
    }
  }
}

/* ============================================================================
 * Landmark Mapping & Stylized Procedural Fallback Pose Generator
 * ========================================================================== */

function mapNormalizedLandmarkToCamera(lm: HandLandmark3D): THREE.Vector3 {
  const x = (lm.x - 0.5) * 1.12;
  const y = -(lm.y - 0.5) * 0.82 - 0.12;
  const z = Math.min(-0.36, Math.max(-1.22, -0.78 - lm.z * 0.48));
  return new THREE.Vector3(x, y, z);
}

function computePalmCenterVec(
  landmarks: readonly THREE.Vector3[],
  out: THREE.Vector3,
): THREE.Vector3 {
  out.set(0, 0, 0);
  const indices = [0, 5, 9, 13, 17] as const;
  for (const idx of indices) {
    out.add(landmarks[idx]);
  }
  return out.multiplyScalar(1 / indices.length);
}

function getJointRadius(index: number): number {
  if (index === 0) return 0.017;
  if (index === 5 || index === 9 || index === 13 || index === 17) return 0.013;
  if (index === 4 || index === 8 || index === 12 || index === 16 || index === 20) {
    return 0.0105;
  }
  return 0.0105;
}

function getBoneRadius(startIdx: number, endIdx: number): number {
  if (startIdx === 0) return 0.011;
  if ((startIdx === 5 && endIdx === 9) || (startIdx === 9 && endIdx === 13) || (startIdx === 13 && endIdx === 17)) {
    return 0.0105;
  }
  return 0.0082;
}

interface FingerCurlProfile {
  thumb: number; // 0 = straight, 1 = curled/folded
  index: number;
  middle: number;
  ring: number;
  pinky: number;
  spread: number;
  crossMiddleOverIndex?: boolean;
}

function buildSyntheticFallbackPoses(
  gesture: GestureType,
  chargeProgress: number,
  aimOffset: { x: number; y: number },
  timeSec: number,
): { left: THREE.Vector3[]; right: THREE.Vector3[] } {
  const bobL = Math.sin(timeSec * 2.1) * 0.012;
  const bobR = Math.cos(timeSec * 2.3) * 0.012;
  const aimX = aimOffset.x * 0.14;
  const aimY = aimOffset.y * 0.09;

  // Defaults: relaxed combat idle hands at lower-left and lower-right foreground
  let leftOrigin = new THREE.Vector3(-0.33 + aimX * 0.45, -0.30 + bobL + aimY * 0.4, -0.78);
  let rightOrigin = new THREE.Vector3(0.31 + aimX * 0.65, -0.29 + bobR + aimY * 0.5, -0.76);
  let leftPitch = 0.22;
  let rightPitch = 0.22;
  let leftYaw = 0.28;
  let rightYaw = -0.28;

  let leftProfile: FingerCurlProfile = {
    thumb: 0.25,
    index: 0.25,
    middle: 0.3,
    ring: 0.38,
    pinky: 0.45,
    spread: 0.35,
  };
  let rightProfile: FingerCurlProfile = {
    thumb: 0.25,
    index: 0.25,
    middle: 0.3,
    ring: 0.38,
    pinky: 0.45,
    spread: 0.35,
  };

  switch (gesture) {
    case 'INFINITY': {
      rightOrigin.set(0.08 + aimX, -0.14 + aimY, -0.68);
      rightPitch = 0.04;
      rightYaw = -0.05;
      rightProfile = { thumb: 0.05, index: 0.0, middle: 0.0, ring: 0.0, pinky: 0.0, spread: 1.0 };
      break;
    }
    case 'BLUE': {
      rightOrigin.set(0.14 + aimX, -0.16 + aimY, -0.70);
      rightPitch = -0.15;
      rightYaw = -0.12;
      rightProfile = { thumb: 0.45, index: 0.52, middle: 0.56, ring: 0.58, pinky: 0.6, spread: 0.55 };
      break;
    }
    case 'RED': {
      rightOrigin.set(0.11 + aimX, -0.15 + aimY, -0.66);
      rightPitch = -0.22;
      rightYaw = -0.06;
      rightProfile = { thumb: 0.72, index: 0.0, middle: 0.95, ring: 0.98, pinky: 0.98, spread: 0.2 };
      break;
    }
    case 'PURPLE_CHARGE':
    case 'PURPLE_FIRE': {
      const c = gesture === 'PURPLE_FIRE' ? 1 : chargeProgress;
      const halfSep = THREE.MathUtils.lerp(0.28, 0.065, c);
      const pushZ = gesture === 'PURPLE_FIRE' ? -0.58 : THREE.MathUtils.lerp(-0.75, -0.65, c);
      leftOrigin.set(-halfSep + aimX * 0.7, -0.14 + aimY * 0.7, pushZ);
      rightOrigin.set(halfSep + aimX * 0.7, -0.14 + aimY * 0.7, pushZ);
      leftYaw = 0.55 - c * 0.35;
      rightYaw = -0.55 + c * 0.35;
      leftPitch = -0.1;
      rightPitch = -0.1;
      leftProfile = { thumb: 0.4, index: 0.45, middle: 0.48, ring: 0.52, pinky: 0.55, spread: 0.6 };
      rightProfile = { thumb: 0.6, index: 0.05, middle: 0.85, ring: 0.9, pinky: 0.9, spread: 0.25 };
      break;
    }
    case 'UNLIMITED_VOID': {
      rightOrigin.set(0.05 + aimX * 0.5, -0.17 + aimY * 0.4, -0.66);
      leftOrigin.set(-0.36, -0.38, -0.82);
      rightPitch = 0.02;
      rightYaw = -0.08;
      rightProfile = {
        thumb: 0.82,
        index: 0.02,
        middle: 0.06,
        ring: 0.96,
        pinky: 0.98,
        spread: 0.05,
        crossMiddleOverIndex: true,
      };
      break;
    }
    case 'DASH_LEFT': {
      rightOrigin.set(-0.22, -0.18, -0.72);
      rightYaw = 0.55;
      rightProfile = { thumb: 0.1, index: 0.05, middle: 0.05, ring: 0.1, pinky: 0.15, spread: 0.7 };
      break;
    }
    case 'DASH_RIGHT': {
      rightOrigin.set(0.36, -0.18, -0.72);
      rightYaw = -0.55;
      rightProfile = { thumb: 0.1, index: 0.05, middle: 0.05, ring: 0.1, pinky: 0.15, spread: 0.7 };
      break;
    }
    case 'NONE':
    default:
      break;
  }

  return {
    left: buildSyntheticHand21('Left', leftOrigin, leftPitch, leftYaw, leftProfile),
    right: buildSyntheticHand21('Right', rightOrigin, rightPitch, rightYaw, rightProfile),
  };
}

function buildSyntheticHand21(
  side: 'Left' | 'Right',
  wristOrigin: THREE.Vector3,
  pitchRad: number,
  yawRad: number,
  profile: FingerCurlProfile,
): THREE.Vector3[] {
  const mirror = side === 'Left' ? -1 : 1;
  const rot = new THREE.Euler(pitchRad, yawRad, 0, 'YXZ');
  const pts: THREE.Vector3[] = new Array(21);

  const localToWorld = (x: number, y: number, z: number): THREE.Vector3 => {
    const v = new THREE.Vector3(x * mirror, y, z).applyEuler(rot).add(wristOrigin);
    return v;
  };

  // Wrist (0)
  pts[0] = localToWorld(0, 0, 0);

  // Thumb (1, 2, 3, 4)
  const tc = profile.thumb;
  pts[1] = localToWorld(-0.036, 0.024, 0.008);
  pts[2] = localToWorld(-0.058 + tc * 0.025, 0.054, 0.012 - tc * 0.018);
  pts[3] = localToWorld(-0.072 + tc * 0.055, 0.082 - tc * 0.015, 0.012 - tc * 0.032);
  pts[4] = localToWorld(-0.082 + tc * 0.082, 0.104 - tc * 0.032, 0.01 - tc * 0.04);

  // Four main fingers: [mcpIndex, baseX, baseY, len1, len2, len3, curl, spreadBias]
  const fingerDefs: Array<[number, number, number, number, number, number, number, number]> = [
    [5, -0.034, 0.102, 0.042, 0.028, 0.022, profile.index, -1.2],
    [9, -0.010, 0.108, 0.046, 0.031, 0.024, profile.middle, -0.35],
    [13, 0.014, 0.102, 0.043, 0.029, 0.022, profile.ring, 0.45],
    [17, 0.036, 0.091, 0.034, 0.023, 0.018, profile.pinky, 1.25],
  ];

  for (const [mcpIdx, bx, by, l1, l2, l3, curl, spreadBias] of fingerDefs) {
    const spreadX = spreadBias * profile.spread * 0.016;
    pts[mcpIdx] = localToWorld(bx, by, 0);

    // Curl angles curl fingers forward (-Z toward opponent / inward)
    const a1 = curl * 1.15;
    const a2 = curl * 1.95;
    const a3 = curl * 2.45;

    let x1 = bx + spreadX * 0.4;
    let y1 = by + Math.cos(a1) * l1;
    let z1 = -Math.sin(a1) * l1;

    let x2 = x1 + spreadX * 0.35;
    let y2 = y1 + Math.cos(a2) * l2;
    let z2 = z1 - Math.sin(a2) * l2;

    let x3 = x2 + spreadX * 0.25;
    let y3 = y2 + Math.cos(a3) * l3;
    let z3 = z2 - Math.sin(a3) * l3;

    // Unlimited Void iconic middle-finger crossing behind index finger!
    if (profile.crossMiddleOverIndex && mcpIdx === 9) {
      x1 -= 0.012;
      x2 -= 0.026;
      x3 -= 0.036;
      z1 += 0.012;
      z2 += 0.018;
      z3 += 0.016;
    }

    pts[mcpIdx + 1] = localToWorld(x1, y1, z1);
    pts[mcpIdx + 2] = localToWorld(x2, y2, z2);
    pts[mcpIdx + 3] = localToWorld(x3, y3, z3);
  }

  return pts;
}
