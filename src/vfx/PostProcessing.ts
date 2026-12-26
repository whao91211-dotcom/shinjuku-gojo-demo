import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';

export interface PostProcessingOptions {
  bloomStrength?: number;
  bloomRadius?: number;
  bloomThreshold?: number;
  vignetteStrength?: number;
}

const ShinjukuScreenFXShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uRadialCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uRadialStrength: { value: 0 },
    uRadialRadius: { value: 0 },
    uChromaticAberration: { value: 0.0012 },
    /** 0 = normal, 1 = inverted B&W manga impact frame, 2 = high-contrast B&W manga impact frame */
    uImpactMode: { value: 0 },
    /** 0..1 overall split-screen Domain Clash warp intensity */
    uDomainClashFactor: { value: 0 },
    /** 0..1 horizontal split boundary (0.5 = center, >0.5 = Unlimited Void winning) */
    uDomainClashSplit: { value: 0.5 },
    uVignette: { value: 0.24 },
    uTintColor: { value: new THREE.Color('#00e5ff') },
    uTintStrength: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform vec2 uRadialCenter;
    uniform float uRadialStrength;
    uniform float uRadialRadius;
    uniform float uChromaticAberration;
    uniform float uImpactMode;
    uniform float uDomainClashFactor;
    uniform float uDomainClashSplit;
    uniform float uVignette;
    uniform vec3 uTintColor;
    uniform float uTintStrength;

    varying vec2 vUv;

    float hash11(float p) {
      return fract(sin(p * 127.1) * 43758.5453123);
    }

    void main() {
      vec2 uv = vUv;
      vec2 toCenter = uv - uRadialCenter;
      vec2 aspectDelta = vec2(toCenter.x * uAspect, toCenter.y);
      float dist = length(aspectDelta);

      // 1. Dynamic expanding radial shockwave distortion (Red / Hollow Purple blasts)
      if (uRadialStrength > 0.0005) {
        float ringWidth = 0.18;
        float ring = exp(-pow((dist - uRadialRadius) / ringWidth, 2.0));
        vec2 pushDir = dist > 0.0001 ? normalize(toCenter) : vec2(0.0);
        float ripple = sin((dist - uRadialRadius) * 28.0) * 0.35 + 0.65;
        uv += pushDir * ring * ripple * uRadialStrength * 0.065;
      }

      // 2. Split-screen Domain Clash space-warp (left: Unlimited Void vs right: Malevolent Shrine)
      float clashSeamGlow = 0.0;
      float clashSide = 0.0;
      if (uDomainClashFactor > 0.001) {
        float jag = sin(uv.y * 26.0 + uTime * 19.0) * 0.014
                  + sin(uv.y * 64.0 - uTime * 31.0) * 0.006;
        float splitX = clamp(uDomainClashSplit, 0.12, 0.88) + jag * uDomainClashFactor;
        float signedDist = uv.x - splitX;
        float seamDist = abs(signedDist);

        // Gravitational shear bending UVs on opposite sides of the rift
        float warpBand = exp(-seamDist * 14.0) * uDomainClashFactor;
        uv.y += sign(signedDist) * warpBand * 0.032 * sin(uTime * 15.0 + uv.y * 12.0);
        uv.x += sign(signedDist) * warpBand * 0.018;

        clashSeamGlow = exp(-seamDist * 55.0) * uDomainClashFactor;
        clashSide = smoothstep(-0.025, 0.025, signedDist); // 0 = left (Void), 1 = right (Shrine)
      }

      vec2 sampleUv = clamp(uv, 0.001, 0.999);

      // 3. Chromatic Aberration (subtle edge split + combat spikes)
      float edgeWeight = smoothstep(0.15, 0.95, length(vUv - 0.5) * 1.45);
      float ca = uChromaticAberration * (0.45 + 0.95 * edgeWeight)
               + uRadialStrength * 0.012
               + clashSeamGlow * 0.015;
      vec2 caOffset = normalize(vUv - 0.5 + vec2(0.0001)) * ca;

      float r = texture2D(tDiffuse, clamp(sampleUv + caOffset, 0.001, 0.999)).r;
      float g = texture2D(tDiffuse, sampleUv).g;
      float b = texture2D(tDiffuse, clamp(sampleUv - caOffset, 0.001, 0.999)).b;
      vec3 color = vec3(r, g, b);

      // Domain Clash color polarization & jagged crackling white-violet boundary
      if (uDomainClashFactor > 0.001) {
        vec3 voidGrade = color * vec3(0.92, 0.96, 1.18) + vec3(0.03, 0.05, 0.12) * uDomainClashFactor;
        vec3 shrineGrade = color * vec3(1.22, 0.72, 0.72) + vec3(0.14, 0.01, 0.02) * uDomainClashFactor;
        color = mix(color, mix(voidGrade, shrineGrade, clashSide), uDomainClashFactor * 0.62);
        color += mix(vec3(0.78, 0.92, 1.0), vec3(1.0, 0.35, 0.85), hash11(floor(uTime * 30.0))) * clashSeamGlow * 1.55;
      }

      // Transient screen tint pulse (dash cyan / impact crimson / purple flash)
      if (uTintStrength > 0.001) {
        color = mix(color, uTintColor, clamp(uTintStrength, 0.0, 0.65));
      }

      // Subtle atmospheric vignette
      float vig = smoothstep(0.45, 1.25, length((vUv - 0.5) * vec2(1.15, 1.0)) * 1.45);
      color *= 1.0 - vig * uVignette;

      // 4. Manga High-Contrast Monochrome Impact Frame Toggle
      if (uImpactMode > 0.5) {
        float luma = dot(color, vec3(0.299, 0.587, 0.114));
        // Sharp comic-ink threshold with crisp speed-line grain
        float ink = smoothstep(0.24, 0.52, luma);
        if (uImpactMode < 1.5) {
          // Inverted stark manga flash (white-to-black inversion)
          ink = 1.0 - ink;
        }
        color = vec3(ink);
      }

      gl_FragColor = vec4(color, 1.0);
    }
  `,
};

/**
 * Full Three.js post-processing pipeline:
 * RenderPass -> UnrealBloomPass -> OutputPass -> Custom ShinjukuScreenFX ShaderPass.
 */
export class PostProcessingPipeline {
  public readonly composer: EffectComposer;
  public readonly renderPass: RenderPass;
  public readonly bloomPass: UnrealBloomPass;
  public readonly outputPass: OutputPass;
  public readonly fxPass: ShaderPass;

  private elapsed = 0;
  private radialActive = false;
  private radialStrength = 0;
  private radialRadius = 0;
  private baseChromatic = 0.0014;
  private chromaticPulse = 0;
  private tintStrength = 0;
  private targetClashFactor = 0;
  private currentClashFactor = 0;
  private targetClashSplit = 0.5;
  private currentClashSplit = 0.5;

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    options?: PostProcessingOptions,
  ) {
    const size = new THREE.Vector2();
    renderer.getSize(size);
    const width = Math.max(1, size.x);
    const height = Math.max(1, size.y);

    this.composer = new EffectComposer(renderer);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.composer.setSize(width, height);

    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);

    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(width, height),
      options?.bloomStrength ?? 0.42,
      options?.bloomRadius ?? 0.32,
      options?.bloomThreshold ?? 0.82,
    );
    this.composer.addPass(this.bloomPass);

    this.outputPass = new OutputPass();
    this.composer.addPass(this.outputPass);

    this.fxPass = new ShaderPass(ShinjukuScreenFXShader);
    this.fxPass.uniforms.uAspect.value = width / height;
    this.fxPass.uniforms.uVignette.value = options?.vignetteStrength ?? 0.24;
    this.composer.addPass(this.fxPass);
  }

  /**
   * Triggers a dynamic expanding radial shockwave refraction pulse (Red / Hollow Purple / Domain break).
   */
  public triggerRadialPulse(
    strength = 1.0,
    center?: { x: number; y: number },
    chromaticSpike = 0.012,
  ): void {
    this.radialActive = true;
    this.radialStrength = Math.max(this.radialStrength, strength);
    this.radialRadius = 0.02;
    this.fxPass.uniforms.uRadialCenter.value.set(center?.x ?? 0.5, center?.y ?? 0.5);
    this.chromaticPulse = Math.max(this.chromaticPulse, chromaticSpike);
  }

  /**
   * Adds a transient chromatic aberration spike that decays smoothly.
   */
  public pulseChromaticAberration(amount: number): void {
    this.chromaticPulse = Math.max(this.chromaticPulse, amount);
  }

  /**
   * Sets the resting baseline chromatic aberration.
   */
  public setBaseChromaticAberration(amount: number): void {
    this.baseChromatic = Math.max(0, amount);
  }

  /**
   * Toggles monochrome comic-book impact frame inversion.
   * @param active Whether impact frame filter is active.
   * @param inverted True = stark inverted B&W flash; false = high-contrast standard B&W.
   */
  public setImpactFrame(active: boolean, inverted = true): void {
    this.fxPass.uniforms.uImpactMode.value = active ? (inverted ? 1.0 : 2.0) : 0.0;
  }

  /**
   * Direct convenience hook compatible with ImpactFrames `onImpactModeChange`.
   */
  public setImpactVisualMode(mode: 'NONE' | 'BW' | 'INVERT'): void {
    if (mode === 'INVERT') {
      this.setImpactFrame(true, true);
    } else if (mode === 'BW') {
      this.setImpactFrame(true, false);
    } else {
      this.setImpactFrame(false);
    }
  }

  /**
   * Controls split-screen Domain Clash warp factor (0..1) and horizontal split (0..1).
   */
  public setDomainClash(factor: number, clashProgress = 0.5): void {
    this.targetClashFactor = THREE.MathUtils.clamp(factor, 0, 1);
    this.targetClashSplit = THREE.MathUtils.clamp(clashProgress, 0.12, 0.88);
  }

  /**
   * Flashes a subtle screen-space color tint (decays automatically).
   */
  public pulseScreenTint(color: THREE.ColorRepresentation, strength: number): void {
    (this.fxPass.uniforms.uTintColor.value as THREE.Color).set(color);
    this.tintStrength = Math.max(this.tintStrength, THREE.MathUtils.clamp(strength, 0, 0.65));
  }

  /**
   * Dynamically adjusts UnrealBloomPass parameters (e.g. boost during Hollow Purple or Unlimited Void).
   */
  public setBloomParams(strength: number, radius?: number, threshold?: number): void {
    this.bloomPass.strength = strength;
    if (radius !== undefined) this.bloomPass.radius = radius;
    if (threshold !== undefined) this.bloomPass.threshold = threshold;
  }

  public update(dt: number): void {
    const safeDt = Math.min(Math.max(dt, 0), 0.1);
    this.elapsed += safeDt;
    this.fxPass.uniforms.uTime.value = this.elapsed;

    // Expand & decay shockwave ring
    if (this.radialActive) {
      this.radialRadius += safeDt * 2.15;
      this.radialStrength = Math.max(0, this.radialStrength - safeDt * 1.9);
      if (this.radialStrength <= 0.001 || this.radialRadius > 1.75) {
        this.radialActive = false;
        this.radialStrength = 0;
        this.radialRadius = 0;
      }
    }
    this.fxPass.uniforms.uRadialStrength.value = this.radialStrength;
    this.fxPass.uniforms.uRadialRadius.value = this.radialRadius;

    // Decay chromatic & tint spikes
    this.chromaticPulse = Math.max(0, this.chromaticPulse - safeDt * 0.032);
    this.fxPass.uniforms.uChromaticAberration.value = this.baseChromatic + this.chromaticPulse;

    this.tintStrength = Math.max(0, this.tintStrength - safeDt * 1.8);
    this.fxPass.uniforms.uTintStrength.value = this.tintStrength;

    // Smooth Domain Clash warp transitions
    const lerpRate = 1 - Math.exp(-safeDt * 8.0);
    this.currentClashFactor += (this.targetClashFactor - this.currentClashFactor) * lerpRate;
    this.currentClashSplit += (this.targetClashSplit - this.currentClashSplit) * lerpRate;
    this.fxPass.uniforms.uDomainClashFactor.value = this.currentClashFactor;
    this.fxPass.uniforms.uDomainClashSplit.value = this.currentClashSplit;
  }

  public render(): void {
    this.composer.render();
  }

  public resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.composer.setSize(w, h);
    this.bloomPass.setSize(w, h);
    this.fxPass.uniforms.uAspect.value = w / h;
  }

  public dispose(): void {
    this.bloomPass.dispose();
    this.fxPass.dispose();
    this.outputPass.dispose();
    this.composer.dispose();
  }
}
