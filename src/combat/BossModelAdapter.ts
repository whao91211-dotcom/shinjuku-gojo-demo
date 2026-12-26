import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { BossPoseState, BossRigAnchors } from '../types';

/**
 * Stylized procedural anime 3D Megumi-Sukuna built with MeshToonMaterial,
 * inverted-hull comic black outlines, Canvas-drawn 4-eye face & cursed tattoos,
 * spiky hair silhouette, flowing kimono sleeves, crimson cursed aura, and
 * an 8-spoked golden Mahoraga Adaptation Wheel above his head.
 *
 * Also exposes `loadExternalModel(url)` via Three.js GLTFLoader for seamless
 * external GLB/VRM boss hot-swapping while preserving `BossRigAnchors`.
 */
export class BossModelAdapter {
  readonly anchors: BossRigAnchors;

  private readonly proceduralGroup = new THREE.Group();
  private externalGroup: THREE.Group | null = null;
  private externalMixer: THREE.AnimationMixer | null = null;

  // Articulated procedural limbs
  private readonly bodyPivot = new THREE.Group();
  private readonly torsoGroup = new THREE.Group();
  private readonly headGroup = new THREE.Group();
  private readonly leftArmPivot = new THREE.Group();
  private readonly rightArmPivot = new THREE.Group();
  private readonly leftForearmPivot = new THREE.Group();
  private readonly rightForearmPivot = new THREE.Group();
  private readonly leftLegPivot = new THREE.Group();
  private readonly rightLegPivot = new THREE.Group();
  private readonly leftSleeveMesh: THREE.Mesh;
  private readonly rightSleeveMesh: THREE.Mesh;
  private readonly haoriSkirtMesh: THREE.Mesh;

  // Mahoraga Adaptation Wheel
  private readonly wheelGroup = new THREE.Group();
  private readonly wheelSpinNode = new THREE.Group();
  private readonly wheelPulseRing: THREE.Mesh;
  private readonly wheelPulseMat: THREE.MeshBasicMaterial;
  private wheelVisible = false;
  private wheelScale = 0;
  private wheelTargetAngle = 0;
  private wheelCurrentAngle = 0;
  private wheelPulseTimer = 0;

  // Crimson Cursed Aura & hit flash
  private readonly auraMaterial: THREE.ShaderMaterial;
  private readonly auraMesh: THREE.Mesh;
  private readonly toonMaterials: THREE.MeshToonMaterial[] = [];
  private readonly originalEmissives: THREE.Color[] = [];
  private hitFlashTimer = 0;
  private readonly hitFlashColor = new THREE.Color(0xffffff);

  // Animation state
  private pose: BossPoseState = 'IDLE';
  private poseTimer = 0;
  private clock = 0;
  private phase: 1 | 2 | 3 = 1;

  // Disposable resources
  private readonly disposables: Array<{ dispose: () => void }> = [];

  constructor() {
    const root = new THREE.Group();
    root.name = 'SukunaBossRoot';

    // Scale boss slightly above realistic proportions (~3.3m tall) for dramatic readability at 25m
    this.proceduralGroup.scale.setScalar(1.55);
    root.add(this.proceduralGroup);

    const gradientMap = this.createToonGradientMap();
    const faceTex = this.createSukunaFaceTexture();
    const wristTex = this.createWristTattooTexture();

    const skinMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0xf4dcc8,
        gradientMap,
      })
    );
    const faceMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        map: faceTex,
        gradientMap,
      })
    );
    const wristMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        map: wristTex,
        gradientMap,
      })
    );
    const hairMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0x11131d,
        gradientMap,
      })
    );
    const robeMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0x1a1926,
        gradientMap,
      })
    );
    const innerRobeMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0xe6e2dc,
        gradientMap,
      })
    );
    const obiMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0x8b1626,
        gradientMap,
      })
    );

    // Body hierarchy
    this.bodyPivot.position.set(0, 0, 0);
    this.proceduralGroup.add(this.bodyPivot);

    // Legs & hakama trousers
    this.leftLegPivot.position.set(-0.18, 0.92, 0);
    this.rightLegPivot.position.set(0.18, 0.92, 0);
    this.bodyPivot.add(this.leftLegPivot, this.rightLegPivot);

    const legGeo = new THREE.CylinderGeometry(0.14, 0.11, 0.92, 8);
    this.disposables.push(legGeo);
    const leftLeg = this.createOutlinedMesh(legGeo, robeMat, 0.022);
    leftLeg.position.y = -0.46;
    this.leftLegPivot.add(leftLeg);

    const rightLeg = this.createOutlinedMesh(legGeo, robeMat, 0.022);
    rightLeg.position.y = -0.46;
    this.rightLegPivot.add(rightLeg);

    // Torso (traditional kimono + crimson obi + crossed white collar)
    this.torsoGroup.position.set(0, 1.0, 0);
    this.bodyPivot.add(this.torsoGroup);

    const chestGeo = new THREE.CylinderGeometry(0.28, 0.22, 0.78, 10);
    this.disposables.push(chestGeo);
    const chestMesh = this.createOutlinedMesh(chestGeo, robeMat, 0.024);
    chestMesh.position.y = 0.36;
    this.torsoGroup.add(chestMesh);

    // White inner kimono V-collar
    const collarGeo = new THREE.ConeGeometry(0.21, 0.36, 4);
    this.disposables.push(collarGeo);
    const collarMesh = this.createOutlinedMesh(collarGeo, innerRobeMat, 0.015);
    collarMesh.position.set(0, 0.62, 0.12);
    collarMesh.rotation.x = Math.PI;
    collarMesh.scale.set(1.0, 1.0, 0.45);
    this.torsoGroup.add(collarMesh);

    // Crimson sash / obi
    const obiGeo = new THREE.CylinderGeometry(0.235, 0.24, 0.18, 10);
    this.disposables.push(obiGeo);
    const obiMesh = this.createOutlinedMesh(obiGeo, obiMat, 0.02);
    obiMesh.position.y = 0.06;
    this.torsoGroup.add(obiMesh);

    // Flowing kimono lower skirt
    const skirtGeo = new THREE.CylinderGeometry(0.24, 0.42, 0.62, 12, 3, true);
    this.disposables.push(skirtGeo);
    const skirtMat = this.registerToonMaterial(
      new THREE.MeshToonMaterial({
        color: 0x181724,
        gradientMap,
        side: THREE.DoubleSide,
      })
    );
    this.haoriSkirtMesh = this.createOutlinedMesh(skirtGeo, skirtMat, 0.018);
    this.haoriSkirtMesh.position.y = -0.26;
    this.torsoGroup.add(this.haoriSkirtMesh);

    // Neck & Head with Canvas 4-eyes & tattoos
    this.headGroup.position.set(0, 0.84, 0);
    this.torsoGroup.add(this.headGroup);

    const neckGeo = new THREE.CylinderGeometry(0.085, 0.1, 0.14, 8);
    this.disposables.push(neckGeo);
    const neckMesh = this.createOutlinedMesh(neckGeo, skinMat, 0.015);
    neckMesh.position.y = 0.03;
    this.headGroup.add(neckMesh);

    const headGeo = new THREE.SphereGeometry(0.22, 18, 16);
    this.disposables.push(headGeo);
    // Rotate sphere so UV center faces +Z
    headGeo.rotateY(-Math.PI * 0.5);
    const headMesh = this.createOutlinedMesh(headGeo, faceMat, 0.02);
    headMesh.position.y = 0.22;
    headMesh.scale.set(0.92, 1.06, 0.96);
    this.headGroup.add(headMesh);

    // Spiky Megumi-Sukuna anime hair silhouette
    this.buildSpikyHair(hairMat);

    // Arms with wide flowing kimono sleeves & tattooed wrists
    this.leftArmPivot.position.set(-0.34, 0.68, 0);
    this.rightArmPivot.position.set(0.34, 0.68, 0);
    this.torsoGroup.add(this.leftArmPivot, this.rightArmPivot);

    const sleeveGeo = new THREE.ConeGeometry(0.22, 0.56, 8, 1, false);
    this.disposables.push(sleeveGeo);

    this.leftSleeveMesh = this.createOutlinedMesh(sleeveGeo, robeMat, 0.02);
    this.leftSleeveMesh.position.set(-0.04, -0.22, 0);
    this.leftSleeveMesh.rotation.z = -0.18;
    this.leftArmPivot.add(this.leftSleeveMesh);

    this.rightSleeveMesh = this.createOutlinedMesh(sleeveGeo, robeMat, 0.02);
    this.rightSleeveMesh.position.set(0.04, -0.22, 0);
    this.rightSleeveMesh.rotation.z = 0.18;
    this.rightArmPivot.add(this.rightSleeveMesh);

    // Forearms & hands
    this.leftForearmPivot.position.set(-0.06, -0.4, 0);
    this.rightForearmPivot.position.set(0.06, -0.4, 0);
    this.leftArmPivot.add(this.leftForearmPivot);
    this.rightArmPivot.add(this.rightForearmPivot);

    const forearmGeo = new THREE.CylinderGeometry(0.065, 0.055, 0.34, 8);
    const handGeo = new THREE.SphereGeometry(0.072, 10, 8);
    this.disposables.push(forearmGeo, handGeo);

    const leftForearm = this.createOutlinedMesh(forearmGeo, wristMat, 0.015);
    leftForearm.position.y = -0.16;
    const leftHandAnchor = new THREE.Object3D();
    leftHandAnchor.name = 'leftHand';
    leftHandAnchor.position.set(0, -0.34, 0.04);
    const leftHandMesh = this.createOutlinedMesh(handGeo, skinMat, 0.014);
    leftHandAnchor.add(leftHandMesh);
    this.leftForearmPivot.add(leftForearm, leftHandAnchor);

    const rightForearm = this.createOutlinedMesh(forearmGeo, wristMat, 0.015);
    rightForearm.position.y = -0.16;
    const rightHandAnchor = new THREE.Object3D();
    rightHandAnchor.name = 'rightHand';
    rightHandAnchor.position.set(0, -0.34, 0.04);
    const rightHandMesh = this.createOutlinedMesh(handGeo, skinMat, 0.014);
    rightHandAnchor.add(rightHandMesh);
    this.rightForearmPivot.add(rightForearm, rightHandAnchor);

    // Crimson Cursed Aura Shader shell
    this.auraMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0.7 },
        uColorInner: { value: new THREE.Color(0x991b1b) },
        uColorOuter: { value: new THREE.Color(0xff2244) },
      },
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vHeight;
        void main() {
          vec3 pos = position;
          float wave = sin(pos.y * 5.0 - uTime * 6.5 + pos.x * 4.0) * 0.06
                     + cos(pos.y * 8.0 - uTime * 9.0 + pos.z * 5.0) * 0.04;
          pos += normal * (wave * uIntensity);
          vHeight = clamp((position.y + 1.0) * 0.5, 0.0, 1.0);
          vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
          vNormal = normalize(normalMatrix * normal);
          vViewDir = normalize(-mvPos.xyz);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uIntensity;
        uniform vec3 uColorInner;
        uniform vec3 uColorOuter;
        varying vec3 vNormal;
        varying vec3 vViewDir;
        varying float vHeight;
        void main() {
          float fresnel = pow(1.0 - abs(dot(vNormal, vViewDir)), 2.2);
          float streaks = 0.55 + 0.45 * sin(vHeight * 18.0 - uTime * 11.0);
          vec3 col = mix(uColorInner, uColorOuter, fresnel);
          float alpha = fresnel * streaks * (1.0 - vHeight * 0.45) * 0.65 * uIntensity;
          gl_FragColor = vec4(col * 1.4, clamp(alpha, 0.0, 0.85));
        }
      `,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.disposables.push(this.auraMaterial);

    const auraGeo = new THREE.CylinderGeometry(0.55, 0.82, 2.25, 16, 12, true);
    this.disposables.push(auraGeo);
    this.auraMesh = new THREE.Mesh(auraGeo, this.auraMaterial);
    this.auraMesh.position.set(0, 1.15, 0);
    this.proceduralGroup.add(this.auraMesh);

    // Anchors shared between procedural and external GLB models
    const wheelAnchor = new THREE.Object3D();
    wheelAnchor.name = 'wheelAnchor';
    wheelAnchor.position.set(0, 4.15, -0.35);
    root.add(wheelAnchor);

    const shrineAnchor = new THREE.Object3D();
    shrineAnchor.name = 'shrineAnchor';
    shrineAnchor.position.set(0, 0, -9.5);
    root.add(shrineAnchor);

    // Build Golden 8-Spoked Mahoraga Adaptation Wheel
    const { pulseRing, pulseMat } = this.buildMahoragaWheel();
    this.wheelPulseRing = pulseRing;
    this.wheelPulseMat = pulseMat;
    wheelAnchor.add(this.wheelGroup);
    this.wheelGroup.visible = false;

    this.anchors = {
      root,
      head: this.headGroup,
      torso: this.torsoGroup,
      leftHand: leftHandAnchor,
      rightHand: rightHandAnchor,
      wheelAnchor,
      shrineAnchor,
    };
  }

  private createToonGradientMap(): THREE.DataTexture {
    const colors = new Uint8Array([
      75, 75, 85, 255,
      165, 165, 175, 255,
      255, 255, 255, 255,
    ]);
    const texture = new THREE.DataTexture(colors, 3, 1, THREE.RGBAFormat);
    texture.minFilter = THREE.NearestFilter;
    texture.magFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.needsUpdate = true;
    this.disposables.push(texture);
    return texture;
  }

  private createSukunaFaceTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      // Base anime skin tone
      ctx.fillStyle = '#f4dcc8';
      ctx.fillRect(0, 0, 512, 512);

      // Subtle cheekbone shadow
      ctx.fillStyle = 'rgba(180, 125, 100, 0.18)';
      ctx.fillRect(0, 310, 512, 202);

      // Center of face sits around x = 256, y = 256
      // Black cursed forehead markings
      ctx.fillStyle = '#0d0d14';
      ctx.beginPath();
      ctx.moveTo(212, 168);
      ctx.lineTo(256, 198);
      ctx.lineTo(300, 168);
      ctx.lineTo(286, 152);
      ctx.lineTo(256, 174);
      ctx.lineTo(226, 152);
      ctx.closePath();
      ctx.fill();

      // Nose bridge horizontal black cursed band
      ctx.fillRect(220, 254, 72, 14);
      // Cheek curved black tattoos
      ctx.lineWidth = 11;
      ctx.strokeStyle = '#0d0d14';
      ctx.beginPath();
      ctx.arc(174, 290, 34, -0.4, 1.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(338, 290, 34, Math.PI - 1.5, Math.PI + 0.4);
      ctx.stroke();

      // Draw iconic FOUR crimson Sukuna eyes (2 upper, 2 lower under-eyes)
      const drawEye = (cx: number, cy: number, rx: number, ry: number, tilt: number) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(tilt);

        // Eye sclera
        ctx.fillStyle = '#fff5f5';
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();

        // Crimson iris
        ctx.fillStyle = '#dc143c';
        ctx.beginPath();
        ctx.arc(0, 0, ry * 0.85, 0, Math.PI * 2);
        ctx.fill();

        // Sharp pupil
        ctx.fillStyle = '#180205';
        ctx.beginPath();
        ctx.arc(0, 0, ry * 0.42, 0, Math.PI * 2);
        ctx.fill();

        // Anime eye highlight
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ry * 0.3, -ry * 0.28, ry * 0.22, 0, Math.PI * 2);
        ctx.fill();

        // Thick black eyeliner
        ctx.strokeStyle = '#08080c';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(-rx - 4, 1);
        ctx.quadraticCurveTo(0, -ry - 5, rx + 4, -1);
        ctx.stroke();

        ctx.restore();
      };

      // Upper fierce eyes
      drawEye(212, 238, 22, 11, 0.14);
      drawEye(300, 238, 22, 11, -0.14);
      // Lower Sukuna eyes
      drawEye(206, 272, 16, 7.5, 0.08);
      drawEye(306, 272, 16, 7.5, -0.08);

      // Menacing smirk
      ctx.strokeStyle = '#240c10';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(226, 326);
      ctx.quadraticCurveTo(258, 342, 294, 316);
      ctx.stroke();
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(texture);
    return texture;
  }

  private createWristTattooTexture(): THREE.CanvasTexture {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#f4dcc8';
      ctx.fillRect(0, 0, 256, 256);

      // Sukuna double black ring cursed tattoos on forearms/wrists
      ctx.fillStyle = '#0d0d14';
      ctx.fillRect(0, 56, 256, 24);
      ctx.fillRect(0, 142, 256, 24);
      ctx.fillRect(0, 200, 256, 16);
    }

    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(texture);
    return texture;
  }

  private buildSpikyHair(hairMat: THREE.MeshToonMaterial): void {
    const capGeo = new THREE.SphereGeometry(0.23, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62);
    this.disposables.push(capGeo);
    const cap = this.createOutlinedMesh(capGeo, hairMat, 0.016);
    cap.position.set(0, 0.25, -0.02);
    this.headGroup.add(cap);

    // Megumi-style sharp radiating spikes
    const spikeConfigs: Array<[number, number, number, number, number, number, number]> = [
      // [x, y, z, rx, ry, rz, length]
      [0, 0.48, 0.04, 0.28, 0, 0, 0.34],
      [-0.14, 0.45, 0.06, 0.25, 0, 0.55, 0.32],
      [0.14, 0.45, 0.06, 0.25, 0, -0.55, 0.32],
      [-0.22, 0.36, -0.04, -0.1, 0, 1.05, 0.32],
      [0.22, 0.36, -0.04, -0.1, 0, -1.05, 0.32],
      [0, 0.43, -0.18, -0.85, 0, 0, 0.35],
      [-0.15, 0.35, -0.19, -0.95, 0, 0.5, 0.31],
      [0.15, 0.35, -0.19, -0.95, 0, -0.5, 0.31],
      [-0.18, 0.22, -0.2, -1.45, 0, 0.65, 0.28],
      [0.18, 0.22, -0.2, -1.45, 0, -0.65, 0.28],
      // Swept forehead bangs
      [-0.07, 0.34, 0.21, 1.25, 0, 0.2, 0.18],
      [0.08, 0.33, 0.21, 1.28, 0, -0.22, 0.17],
    ];

    for (const [x, y, z, rx, ry, rz, len] of spikeConfigs) {
      const spikeGeo = new THREE.ConeGeometry(0.068, len, 5);
      this.disposables.push(spikeGeo);
      const spike = this.createOutlinedMesh(spikeGeo, hairMat, 0.012);
      spike.position.set(x, y, z);
      spike.rotation.set(rx, ry, rz);
      this.headGroup.add(spike);
    }
  }

  private buildMahoragaWheel(): {
    pulseRing: THREE.Mesh;
    pulseMat: THREE.MeshBasicMaterial;
  } {
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xb45309,
      emissiveIntensity: 0.75,
      metalness: 0.85,
      roughness: 0.22,
    });
    this.disposables.push(goldMat);

    this.wheelGroup.add(this.wheelSpinNode);

    // Outer Dharma Wheel ring
    const rimGeo = new THREE.TorusGeometry(1.05, 0.085, 12, 32);
    const hubGeo = new THREE.TorusGeometry(0.28, 0.07, 10, 20);
    const spokeGeo = new THREE.CylinderGeometry(0.045, 0.045, 1.05, 8);
    const tipGeo = new THREE.SphereGeometry(0.145, 12, 10);
    this.disposables.push(rimGeo, hubGeo, spokeGeo, tipGeo);

    const rim = this.createOutlinedMesh(rimGeo, goldMat, 0.03);
    const hub = this.createOutlinedMesh(hubGeo, goldMat, 0.025);
    this.wheelSpinNode.add(rim, hub);

    // 8 spokes & iconic spherical weights (45 degrees apart)
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const spoke = this.createOutlinedMesh(spokeGeo, goldMat, 0.02);
      spoke.position.set(Math.cos(angle) * 0.56, Math.sin(angle) * 0.56, 0);
      spoke.rotation.z = angle - Math.PI * 0.5;
      this.wheelSpinNode.add(spoke);

      const tip = this.createOutlinedMesh(tipGeo, goldMat, 0.025);
      tip.position.set(Math.cos(angle) * 1.24, Math.sin(angle) * 1.24, 0);
      this.wheelSpinNode.add(tip);
    }

    // Tilt wheel slightly like a halo floating horizontally above Sukuna's crown
    this.wheelSpinNode.rotation.x = Math.PI * 0.36;

    // Golden resonance ring triggered whenever a stack turns the wheel
    const pulseGeo = new THREE.RingGeometry(1.05, 1.32, 32);
    const pulseMat = new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.disposables.push(pulseGeo, pulseMat);
    const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
    pulseRing.rotation.x = Math.PI * 0.36;
    this.wheelGroup.add(pulseRing);

    return { pulseRing, pulseMat };
  }

  private registerToonMaterial(mat: THREE.MeshToonMaterial): THREE.MeshToonMaterial {
    this.toonMaterials.push(mat);
    this.originalEmissives.push(mat.emissive.clone());
    this.disposables.push(mat);
    return mat;
  }

  /**
   * Wraps a mesh with an Inverted-Hull black comic outline using normal extrusion.
   */
  private createOutlinedMesh(
    geometry: THREE.BufferGeometry,
    material: THREE.Material,
    outlineThickness: number
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(geometry, material);

    const outlineMat = new THREE.ShaderMaterial({
      uniforms: {
        uThickness: { value: outlineThickness },
      },
      vertexShader: /* glsl */ `
        uniform float uThickness;
        void main() {
          vec3 extruded = position + normal * uThickness;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(extruded, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        void main() {
          gl_FragColor = vec4(0.02, 0.02, 0.035, 1.0);
        }
      `,
      side: THREE.BackSide,
    });
    this.disposables.push(outlineMat);

    const outlineMesh = new THREE.Mesh(geometry, outlineMat);
    outlineMesh.name = 'ComicOutline';
    mesh.add(outlineMesh);
    return mesh;
  }

  getObject3D(): THREE.Group {
    return this.anchors.root;
  }

  setPose(pose: BossPoseState): void {
    if (this.pose !== pose) {
      this.pose = pose;
      this.poseTimer = 0;
    }
  }

  setPhaseVisuals(phase: 1 | 2 | 3): void {
    this.phase = phase;
    if (phase === 1) {
      this.auraMaterial.uniforms.uColorInner.value.setHex(0x881337);
      this.auraMaterial.uniforms.uColorOuter.value.setHex(0xf43f5e);
    } else if (phase === 2) {
      this.auraMaterial.uniforms.uColorInner.value.setHex(0x991b1b);
      this.auraMaterial.uniforms.uColorOuter.value.setHex(0xff1e42);
    } else {
      // Phase 3: ominous dark crimson + violet spatial-cut overtone
      this.auraMaterial.uniforms.uColorInner.value.setHex(0x581c87);
      this.auraMaterial.uniforms.uColorOuter.value.setHex(0xff0055);
    }
  }

  setWheelVisible(visible: boolean): void {
    this.wheelVisible = visible;
    if (visible) {
      this.wheelGroup.visible = true;
    }
  }

  setWheelAngle(rad: number): void {
    if (Math.abs(rad - this.wheelTargetAngle) > 0.05) {
      this.triggerWheelPulse();
    }
    this.wheelTargetAngle = rad;
  }

  triggerWheelPulse(): void {
    this.wheelPulseTimer = 0.7;
  }

  triggerHitFlash(colorHex = 0x7dd3fc): void {
    this.hitFlashTimer = 0.14;
    this.hitFlashColor.setHex(colorHex);
  }

  /**
   * Hot-swaps the procedural Megumi-Sukuna mesh with an external `.glb`/`.gltf` model
   * while preserving `BossRigAnchors`, the Mahoraga Wheel, and Malevolent Shrine anchor.
   */
  async loadExternalModel(url: string): Promise<boolean> {
    const loader = new GLTFLoader();
    try {
      const gltf = await loader.loadAsync(url);

      if (this.externalGroup) {
        this.anchors.root.remove(this.externalGroup);
        this.externalGroup = null;
      }

      const model = gltf.scene;
      // Normalize external model height to ~3.4m to match Shinjuku arena scale
      const box = new THREE.Box3().setFromObject(model);
      const size = new THREE.Vector3();
      box.getSize(size);
      const targetHeight = 3.4;
      if (size.y > 0.01) {
        const scale = targetHeight / size.y;
        model.scale.setScalar(scale);
        box.setFromObject(model);
      }
      // Ground feet at y = 0
      model.position.y -= box.min.y;

      this.externalGroup = model;
      this.anchors.root.add(model);
      this.proceduralGroup.visible = false;

      // Re-bind anchors if standard bone names exist
      const findNode = (patterns: RegExp[]): THREE.Object3D | null => {
        let found: THREE.Object3D | null = null;
        model.traverse((obj) => {
          if (found) return;
          if (patterns.some((p) => p.test(obj.name))) {
            found = obj;
          }
        });
        return found;
      };

      const head = findNode([/head/i]);
      const torso = findNode([/spine|chest|torso/i]);
      const leftHand = findNode([/left.*hand|hand.*l/i]);
      const rightHand = findNode([/right.*hand|hand.*r/i]);

      if (head) this.anchors.head = head;
      if (torso) this.anchors.torso = torso;
      if (leftHand) this.anchors.leftHand = leftHand;
      if (rightHand) this.anchors.rightHand = rightHand;

      if (gltf.animations.length > 0) {
        this.externalMixer = new THREE.AnimationMixer(model);
        const action = this.externalMixer.clipAction(gltf.animations[0]);
        action.play();
      }

      return true;
    } catch (err) {
      console.warn('[BossModelAdapter] Failed to load external GLB, keeping procedural Sukuna:', err);
      this.proceduralGroup.visible = true;
      return false;
    }
  }

  update(dt: number): void {
    const safeDt = Math.min(0.05, Math.max(0.0001, dt));
    this.clock += safeDt;
    this.poseTimer += safeDt;

    if (this.externalMixer) {
      this.externalMixer.update(safeDt);
    }

    // Update Crimson Aura shader
    this.auraMaterial.uniforms.uTime.value = this.clock;
    const targetAuraIntensity =
      this.pose === 'DEFEATED'
        ? 0.0
        : this.pose === 'DOMAIN_SIGN' || this.pose === 'CHANT_WORLD_SLASH'
        ? 1.65
        : this.pose === 'STAGGER'
        ? 0.35
        : 0.65 + (this.phase - 1) * 0.25;

    this.auraMaterial.uniforms.uIntensity.value = THREE.MathUtils.lerp(
      this.auraMaterial.uniforms.uIntensity.value,
      targetAuraIntensity,
      1 - Math.exp(-6 * safeDt)
    );

    // Hit flash feedback on toon materials
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - safeDt);
      const flashFactor = this.hitFlashTimer / 0.14;
      for (let i = 0; i < this.toonMaterials.length; i++) {
        this.toonMaterials[i].emissive
          .copy(this.originalEmissives[i])
          .lerp(this.hitFlashColor, flashFactor * 0.85);
      }
    } else {
      for (let i = 0; i < this.toonMaterials.length; i++) {
        this.toonMaterials[i].emissive.copy(this.originalEmissives[i]);
      }
    }

    // Update Mahoraga Adaptation Wheel visibility, hover & 45-degree step turn
    const targetWheelScale = this.wheelVisible ? 1.0 : 0.0;
    this.wheelScale = THREE.MathUtils.lerp(
      this.wheelScale,
      targetWheelScale,
      1 - Math.exp(-7 * safeDt)
    );
    if (this.wheelScale < 0.01 && !this.wheelVisible) {
      this.wheelGroup.visible = false;
    } else {
      this.wheelGroup.visible = true;
      this.wheelGroup.scale.setScalar(this.wheelScale);
      this.wheelGroup.position.y = Math.sin(this.clock * 2.4) * 0.12;
      this.wheelCurrentAngle = THREE.MathUtils.lerp(
        this.wheelCurrentAngle,
        this.wheelTargetAngle,
        1 - Math.exp(-9 * safeDt)
      );
      this.wheelSpinNode.rotation.z = this.wheelCurrentAngle;
    }

    if (this.wheelPulseTimer > 0) {
      this.wheelPulseTimer = Math.max(0, this.wheelPulseTimer - safeDt);
      const progress = 1 - this.wheelPulseTimer / 0.7;
      this.wheelPulseRing.scale.setScalar(1 + progress * 2.2);
      this.wheelPulseMat.opacity = (1 - progress) * 0.9;
    } else {
      this.wheelPulseMat.opacity = 0;
    }

    // Animate procedural Sukuna limbs & flowing kimono cloth
    if (this.proceduralGroup.visible) {
      this.updateProceduralPose(safeDt);
    }
  }

  private updateProceduralPose(dt: number): void {
    const lerp = 1 - Math.exp(-10 * dt);
    const t = this.clock;

    // Default idle targets
    let bodyY = Math.sin(t * 2.3) * 0.08;
    let torsoRotX = 0.04;
    let torsoRotY = Math.sin(t * 1.1) * 0.06;
    let headRotX = 0.02;
    let lArmX = -0.15;
    let lArmZ = 0.25;
    let rArmX = -0.15;
    let rArmZ = -0.25;
    let lForeX = -0.35;
    let rForeX = -0.35;

    switch (this.pose) {
      case 'IDLE':
        break;
      case 'DASH':
        bodyY = 0.22;
        torsoRotX = 0.42;
        headRotX = -0.25;
        lArmX = 0.65;
        lArmZ = 0.48;
        rArmX = 0.65;
        rArmZ = -0.48;
        lForeX = -0.1;
        rForeX = -0.1;
        break;
      case 'SLASH': {
        const swing = Math.sin(Math.min(1, this.poseTimer * 5.5) * Math.PI);
        torsoRotY = -0.45 + swing * 0.95;
        torsoRotX = 0.16;
        rArmX = -1.35 + swing * 0.65;
        rArmZ = -0.85 + swing * 1.45;
        rForeX = -0.2;
        lArmX = -0.4;
        lArmZ = 0.55;
        break;
      }
      case 'DOMAIN_SIGN':
        // Malevolent Shrine Enmaten hands clasped in front of chest
        bodyY = 0.35 + Math.sin(t * 4) * 0.06;
        torsoRotX = 0.08;
        headRotX = 0.14;
        lArmX = -1.15;
        lArmZ = -0.52;
        rArmX = -1.15;
        rArmZ = 0.52;
        lForeX = -0.75;
        rForeX = -0.75;
        break;
      case 'CHANT_WORLD_SLASH':
        // Ominous outstretched stance + pointed fingers charging the spatial rift
        bodyY = 0.45 + Math.sin(t * 5.2) * 0.05;
        torsoRotX = -0.06;
        headRotX = -0.08;
        rArmX = -1.52;
        rArmZ = -0.18 + Math.sin(t * 14) * 0.05;
        rForeX = -0.1;
        lArmX = -1.2;
        lArmZ = 0.55;
        lForeX = -0.45;
        break;
      case 'STAGGER':
        bodyY = -0.08;
        torsoRotX = -0.34 + Math.sin(t * 16) * 0.08;
        torsoRotY = Math.sin(t * 12) * 0.18;
        headRotX = -0.32;
        lArmX = -0.75;
        lArmZ = 1.05;
        rArmX = -0.75;
        rArmZ = -1.05;
        lForeX = -0.5;
        rForeX = -0.5;
        break;
      case 'DEFEATED':
        bodyY = -0.68;
        torsoRotX = 0.58;
        headRotX = 0.45;
        lArmX = 0.25;
        lArmZ = 0.3;
        rArmX = 0.25;
        rArmZ = -0.3;
        lForeX = -0.2;
        rForeX = -0.2;
        break;
    }

    this.bodyPivot.position.y = THREE.MathUtils.lerp(this.bodyPivot.position.y, bodyY, lerp);
    this.torsoGroup.rotation.x = THREE.MathUtils.lerp(this.torsoGroup.rotation.x, torsoRotX, lerp);
    this.torsoGroup.rotation.y = THREE.MathUtils.lerp(this.torsoGroup.rotation.y, torsoRotY, lerp);
    this.headGroup.rotation.x = THREE.MathUtils.lerp(this.headGroup.rotation.x, headRotX, lerp);

    this.leftArmPivot.rotation.x = THREE.MathUtils.lerp(this.leftArmPivot.rotation.x, lArmX, lerp);
    this.leftArmPivot.rotation.z = THREE.MathUtils.lerp(this.leftArmPivot.rotation.z, lArmZ, lerp);
    this.rightArmPivot.rotation.x = THREE.MathUtils.lerp(this.rightArmPivot.rotation.x, rArmX, lerp);
    this.rightArmPivot.rotation.z = THREE.MathUtils.lerp(this.rightArmPivot.rotation.z, rArmZ, lerp);
    this.leftForearmPivot.rotation.x = THREE.MathUtils.lerp(
      this.leftForearmPivot.rotation.x,
      lForeX,
      lerp
    );
    this.rightForearmPivot.rotation.x = THREE.MathUtils.lerp(
      this.rightForearmPivot.rotation.x,
      rForeX,
      lerp
    );

    // Wind flutter on wide kimono sleeves & skirt hem
    const windSpeed = this.pose === 'DASH' || this.pose === 'DOMAIN_SIGN' ? 11 : 4.5;
    const windAmp = this.pose === 'DASH' ? 0.22 : 0.08;
    this.leftSleeveMesh.rotation.x = Math.sin(t * windSpeed) * windAmp;
    this.rightSleeveMesh.rotation.x = Math.cos(t * windSpeed + 0.7) * windAmp;
    this.haoriSkirtMesh.rotation.x = 0.06 + Math.sin(t * windSpeed * 0.85) * windAmp;
    this.haoriSkirtMesh.rotation.z = Math.cos(t * windSpeed * 0.7) * windAmp * 0.6;
  }

  dispose(): void {
    for (const item of this.disposables) {
      item.dispose();
    }
    this.disposables.length = 0;
  }
}
