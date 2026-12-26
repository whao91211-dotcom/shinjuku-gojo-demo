import * as THREE from 'three';

/**
 * Shared GLSL 2D/3D procedural value noise & fBm helpers for Shinjuku anime VFX.
 */
const GLSL_NOISE_CHUNK = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise2D(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm2D(vec2 p) {
  float v = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
  for (int i = 0; i < 4; i++) {
    v += amp * noise2D(p);
    p = rot * p * 2.02 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return v;
}
`;

/**
 * 1. Shinjuku Crimson-Violet Dusk SkyDome Shader
 * Supports smooth blood-red Malevolent Shrine override (uBloodOverlay) and
 * darkening fade (uDarkness) for Unlimited Void domain transitions.
 */
export function createShinjukuSkyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uBloodOverlay: { value: 0 },
      uDarkness: { value: 0 },
      uZenithColor: { value: new THREE.Color('#090516') },
      uMidColor: { value: new THREE.Color('#280f38') },
      uHorizonColor: { value: new THREE.Color('#9e2545') },
      uCloudGlowColor: { value: new THREE.Color('#ff5e6c') },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uBloodOverlay;
      uniform float uDarkness;
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uCloudGlowColor;

      varying vec3 vWorldDir;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -0.2, 1.0);
        float up = clamp(dir.y, 0.0, 1.0);

        // Dusk sky gradient: burning crimson horizon -> deep violet mid -> abyssal indigo zenith
        vec3 baseSky = mix(uHorizonColor, uMidColor, smoothstep(0.0, 0.34, up));
        baseSky = mix(baseSky, uZenithColor, smoothstep(0.28, 0.85, up));

        // Subtle western sunset glow behind Tokyo Metropolitan Twin Towers (-X, -Z)
        vec3 sunDir = normalize(vec3(-0.72, 0.12, -0.55));
        float sunDot = max(dot(dir, sunDir), 0.0);
        float sunGlow = pow(sunDot, 5.0) * 0.65 + pow(sunDot, 28.0) * 0.55;
        baseSky += vec3(1.0, 0.34, 0.28) * sunGlow * (1.0 - uBloodOverlay * 0.5);

        // Projected animated anime storm-dusk clouds
        vec2 cloudUV = dir.xz / (abs(dir.y) + 0.24);
        float c1 = fbm2D(cloudUV * 0.85 + vec2(uTime * 0.014, -uTime * 0.008));
        float c2 = fbm2D(cloudUV * 1.9 - vec2(uTime * 0.022, uTime * 0.011) + c1 * 0.7);
        float cloudMask = smoothstep(0.42, 0.78, c1 * 0.65 + c2 * 0.45) * smoothstep(0.0, 0.16, up) * (1.0 - smoothstep(0.7, 0.98, up));

        // Rim-lit anime cloud edges
        float rim = smoothstep(0.55, 0.82, c2) * cloudMask;
        vec3 darkCloud = mix(vec3(0.09, 0.04, 0.15), vec3(0.18, 0.01, 0.03), uBloodOverlay);
        vec3 litCloud = mix(uCloudGlowColor, vec3(1.0, 0.12, 0.14), uBloodOverlay);
        vec3 col = mix(baseSky, darkCloud, cloudMask * 0.68);
        col += litCloud * rim * (0.48 + 0.35 * sunDot);

        // City horizon light pollution band
        float horizonGlow = exp(-abs(h) * 14.0);
        col += mix(vec3(0.85, 0.22, 0.46), vec3(0.95, 0.06, 0.08), uBloodOverlay) * horizonGlow * 0.38;

        // Malevolent Shrine blood-sky override & pulsing cursed crimson veins
        if (uBloodOverlay > 0.001) {
          float veins = smoothstep(0.68, 0.92, fbm2D(cloudUV * 2.8 + vec2(0.0, uTime * 0.09)));
          vec3 bloodSky = mix(vec3(0.06, 0.0, 0.01), vec3(0.62, 0.03, 0.06), horizonGlow + 0.25 * (1.0 - up));
          bloodSky += vec3(1.0, 0.12, 0.08) * veins * 0.45 * (0.75 + 0.25 * sin(uTime * 3.0));
          col = mix(col, bloodSky, clamp(uBloodOverlay, 0.0, 1.0));
        }

        // Fade to void blackness during Unlimited Void transitions
        col *= (1.0 - clamp(uDarkness, 0.0, 1.0));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * 2. Procedural Anime Skyscraper Glowing Window Shader
 * Works with both regular Meshes and InstancedMeshes (reads instanceColor if enabled).
 */
export function createBuildingWindowMaterial(options?: {
  fogColor?: THREE.ColorRepresentation;
  fogNear?: number;
  fogFar?: number;
  windowScale?: number;
  emissiveBoost?: number;
}): THREE.ShaderMaterial {
  const fogColor = new THREE.Color(options?.fogColor ?? '#220e2e');
  const fogNear = options?.fogNear ?? 110;
  const fogFar = options?.fogFar ?? 340;
  const windowScale = options?.windowScale ?? 0.38;
  const emissiveBoost = options?.emissiveBoost ?? 0.92;

  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uFogColor: { value: fogColor },
      uFogNear: { value: fogNear },
      uFogFar: { value: fogFar },
      uWindowScale: { value: windowScale },
      uEmissiveBoost: { value: emissiveBoost },
      uShrineTint: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTint;
      varying float vFogDepth;

      void main() {
        vec4 localPos = vec4(position, 1.0);
        vec3 n = normal;
        #ifdef USE_INSTANCING
          localPos = instanceMatrix * localPos;
          n = mat3(instanceMatrix) * n;
        #endif

        vec4 worldPos = modelMatrix * localPos;
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * n);

        #ifdef USE_INSTANCING_COLOR
          vTint = instanceColor;
        #else
          vTint = vec3(0.12, 0.11, 0.18);
        #endif

        vec4 mvPosition = viewMatrix * worldPos;
        vFogDepth = -mvPosition.z;
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uWindowScale;
      uniform float uEmissiveBoost;
      uniform float uShrineTint;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vTint;
      varying float vFogDepth;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 n = normalize(vWorldNormal);
        float isSide = 1.0 - smoothstep(0.55, 0.85, abs(n.y));

        // Anime two-tone directional shading
        vec3 lightDir = normalize(vec3(-0.6, 0.5, -0.45));
        float ndl = dot(n, lightDir);
        float toonBand = smoothstep(-0.1, 0.25, ndl) * 0.45 + 0.55;
        vec3 baseColor = vTint * toonBand;

        // Subtle rim light from dusk horizon
        baseColor += vec3(0.24, 0.08, 0.22) * (1.0 - abs(n.y)) * 0.35;

        // Procedural glowing window grid on vertical facades
        vec2 facadeUV = abs(n.x) > abs(n.z) ? vWorldPos.zy : vWorldPos.xy;
        vec2 grid = facadeUV * vec2(uWindowScale, uWindowScale * 0.85);
        vec2 cell = floor(grid);
        vec2 local = fract(grid);

        float frameX = step(0.18, local.x) * step(local.x, 0.82);
        float frameY = step(0.24, local.y) * step(local.y, 0.78);
        float pane = frameX * frameY * isSide * step(2.2, vWorldPos.y);

        float seed = hash21(cell + floor(vWorldPos.xz * 0.05));
        float floorBand = hash21(vec2(cell.y, floor(vWorldPos.x * 0.04) + floor(vWorldPos.z * 0.04)));
        float litChance = step(0.52, seed * 0.75 + floorBand * 0.45);

        // Occasional subtle anime flicker
        float flicker = 0.88 + 0.12 * sin(uTime * (1.5 + seed * 4.0) + seed * 40.0);

        // Warm sodium amber, cool office cyan, rare Kabukicho magenta accent
        vec3 winCol = mix(vec3(1.0, 0.78, 0.42), vec3(0.42, 0.86, 1.0), step(0.62, seed));
        winCol = mix(winCol, vec3(1.0, 0.30, 0.68), step(0.92, seed));
        winCol = mix(winCol, vec3(1.0, 0.16, 0.14), uShrineTint * 0.75);

        vec3 color = baseColor + winCol * pane * litChance * flicker * uEmissiveBoost;

        // Distance atmospheric fog
        float fogFactor = smoothstep(uFogNear, uFogFar, vFogDepth);
        vec3 finalFog = mix(uFogColor, vec3(0.18, 0.02, 0.04), uShrineTint);
        color = mix(color, finalFog, fogFactor);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}

/**
 * 3. Cursed Technique Lapse: Blue (苍) Swirling Gravitational Accretion Orb
 */
export function createBlueOrbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float wobble = sin(position.x * 5.0 + uTime * 9.0) * cos(position.y * 5.0 - uTime * 7.0) * 0.035;
        vec3 displaced = position * (1.0 + wobble);
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.2);

        // Swirling polar accretion streams pulling inward
        vec3 p = normalize(vLocalPos);
        float angle = atan(p.z, p.x);
        float polar = acos(clamp(p.y, -1.0, 1.0));
        vec2 swirlUV = vec2(angle * 2.2 + polar * 3.0 - uTime * 5.5, polar * 3.5 + uTime * 2.4);
        float vortex = fbm2D(swirlUV);
        float filaments = pow(smoothstep(0.32, 0.86, vortex), 1.6);

        // Dark gravitational singularity pinch at dead center, incandescent cyan rim
        float coreRing = smoothstep(0.18, 0.58, 1.0 - ndv);
        float hotCore = pow(ndv, 6.0) * 0.65;

        vec3 deepCobalt = vec3(0.03, 0.25, 0.95);
        vec3 electricCyan = vec3(0.15, 0.88, 1.0);
        vec3 whiteHot = vec3(0.85, 0.98, 1.0);

        vec3 col = mix(deepCobalt, electricCyan, filaments * 0.85 + fresnel * 0.6);
        col += whiteHot * (pow(fresnel, 2.0) * 1.1 + filaments * coreRing * 0.75 + hotCore);

        float alpha = clamp((fresnel * 0.95 + filaments * 0.65 + 0.25) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col * (1.35 * uIntensity), alpha);
      }
    `,
  });
}

/**
 * 4. Cursed Technique Reversal: Red (赫) Intense Crimson Repulsion Core
 */
export function createRedOrbMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float pulse = sin(uTime * 22.0 + length(position.xy) * 8.0) * 0.045;
        vec3 displaced = position * (1.0 + pulse);
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 2.0);

        vec3 p = normalize(vLocalPos);
        vec2 burstUV = vec2(atan(p.y, p.x) * 3.0, p.z * 3.0 - uTime * 7.5);
        float plasma = fbm2D(burstUV + vec2(uTime * 2.0, -uTime * 4.0));

        // Blinding white-hot unstable core exploding outward into scorching crimson
        float core = pow(ndv, 2.4);
        vec3 scarlet = vec3(1.0, 0.06, 0.12);
        vec3 brightRed = vec3(1.0, 0.32, 0.18);
        vec3 whiteCore = vec3(1.0, 0.94, 0.90);

        vec3 col = mix(scarlet, brightRed, plasma);
        col += whiteCore * (core * 1.45 + pow(plasma, 3.0) * 0.65);
        col += vec3(1.0, 0.15, 0.25) * fresnel * 1.25;

        float alpha = clamp((core + fresnel * 0.9 + plasma * 0.5) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col * (1.6 * uIntensity), alpha);
      }
    `,
  });
}

/**
 * 5. Hollow Technique: Purple (虚式·茈) Chaotic Blue-Red-Violet Annihilation Sphere
 */
export function createHollowPurpleMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 1.0 },
      uChaos: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uChaos;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        float ridge = sin(position.x * 6.0 + uTime * 11.0)
                    * cos(position.y * 6.5 - uTime * 9.5)
                    * sin(position.z * 5.5 + uTime * 13.0);
        vec3 displaced = position + normal * (ridge * 0.085 * uChaos);
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform float uChaos;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vViewDir);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.85);

        vec3 p = normalize(vLocalPos);
        float a1 = atan(p.z, p.x);
        float a2 = atan(p.y, p.x);

        // Colliding Blue (cyan) and Red (crimson) streams fusing into violent magenta-violet lightning
        float blueStream = fbm2D(vec2(a1 * 2.5 + uTime * 4.5, p.y * 4.0 - uTime * 3.0));
        float redStream  = fbm2D(vec2(a2 * 2.5 - uTime * 4.8, p.z * 4.0 + uTime * 3.3));
        float clashArc = 1.0 - abs(blueStream - redStream) * 4.2;
        clashArc = pow(clamp(clashArc, 0.0, 1.0), 3.0);

        vec3 violetBase = vec3(0.56, 0.12, 1.0);
        vec3 blueAccent = vec3(0.12, 0.72, 1.0);
        vec3 redAccent  = vec3(1.0, 0.14, 0.36);
        vec3 whiteFlash = vec3(1.0, 0.95, 1.0);

        vec3 col = violetBase * (0.7 + 0.48 * (blueStream + redStream));
        col += blueAccent * smoothstep(0.54, 0.86, blueStream) * 0.68 * uChaos;
        col += redAccent * smoothstep(0.54, 0.86, redStream) * 0.68 * uChaos;
        col += whiteFlash * (clashArc * 0.95 + pow(ndv, 3.6) * 0.65 + pow(fresnel, 2.4) * 0.85);

        float alpha = clamp((0.45 + fresnel * 0.85 + clashArc * 0.65) * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col * (1.12 * uIntensity), alpha);
      }
    `,
  });
}

/**
 * 6. Limitless: Infinity (无下限·不可侵) Hexagonal Spatial Distortion Barrier
 */
export function createInfinityBarrierMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.85 },
      uImpactPoint: { value: new THREE.Vector3(0, 0, 1) },
      uImpactPulse: { value: 0 },
      uBaseColor: { value: new THREE.Color('#38e8ff') },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uImpactPoint;
      uniform float uImpactPulse;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vUv = uv;
        vLocalPos = position;

        // Subtle spatial ripple from blocked slash impact point
        float dist = distance(normalize(position), normalize(uImpactPoint));
        float wave = sin(dist * 24.0 - uTime * 18.0) * exp(-dist * 3.5) * uImpactPulse * 0.06;
        vec3 displaced = position + normal * wave;

        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uImpactPoint;
      uniform float uImpactPulse;
      uniform vec3 uBaseColor;

      varying vec2 vUv;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      // Exact hexagonal distance field
      float hexDist(vec2 p) {
        p = abs(p);
        return max(dot(p, normalize(vec2(1.0, 1.7320508))), p.x);
      }

      float hexEdge(vec2 uv, float scale) {
        vec2 p = uv * scale;
        vec2 r = vec2(1.0, 1.7320508);
        vec2 h = r * 0.5;
        vec2 a = mod(p, r) - h;
        vec2 b = mod(p - h, r) - h;
        vec2 gv = dot(a, a) < dot(b, b) ? a : b;
        float d = 0.5 - hexDist(gv);
        return smoothstep(0.055, 0.012, d);
      }

      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vViewDir);
        float fresnel = pow(1.0 - abs(dot(n, v)), 1.7);

        // Radial fade for planar/curved barrier discs + Fresnel edge shimmer
        float radial = length(vUv - 0.5) * 2.0;
        float discFade = 1.0 - smoothstep(0.75, 1.0, radial);

        float hex = hexEdge(vUv + vec2(0.0, uTime * 0.03), 11.0);
        float scanWave = 0.5 + 0.5 * sin(radial * 12.0 - uTime * 5.0);

        // Concentric shock ring when intercepting Dismantle slashes
        float impDist = distance(normalize(vLocalPos), normalize(uImpactPoint));
        float impRing = smoothstep(0.18, 0.0, abs(impDist - (1.0 - uImpactPulse) * 1.15)) * uImpactPulse;

        vec3 col = mix(uBaseColor, vec3(0.86, 0.98, 1.0), hex * 0.65 + impRing);
        float intensity = hex * (0.55 + 0.45 * scanWave) + fresnel * 0.65 + impRing * 1.4;
        float alpha = clamp(intensity * discFade * uOpacity, 0.0, 0.95);

        gl_FragColor = vec4(col * (1.25 + impRing * 1.2), alpha);
      }
    `,
  });
}

/**
 * 7. Domain Expansion: Unlimited Void (无量空处) Cosmic Singularity & White Info-Stream Dome
 */
export function createUnlimitedVoidDomeMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    transparent: true,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 1.0 },
      uSingularityDir: { value: new THREE.Vector3(0, 0.16, -1).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uSingularityDir;

      varying vec3 vDir;

      ${GLSL_NOISE_CHUNK}

      void main() {
        vec3 dir = normalize(vDir);
        vec3 sDir = normalize(uSingularityDir);

        // Build orthonormal basis around the black-hole singularity direction
        vec3 upRef = abs(sDir.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
        vec3 right = normalize(cross(upRef, sDir));
        vec3 up = cross(sDir, right);

        float cosAng = dot(dir, sDir);
        float ang = acos(clamp(cosAng, -1.0, 1.0)); // 0 at black hole center, PI behind
        vec2 localPlane = vec2(dot(dir, right), dot(dir, up));
        float theta = atan(localPlane.y, localPlane.x);

        // Pitch-black event horizon disc + blinding pure-white photon ring
        float eventHorizon = 1.0 - smoothstep(0.16, 0.20, ang);
        float photonRing = exp(-pow((ang - 0.21) * 28.0, 2.0)) * 2.1;
        float outerHalo = exp(-pow((ang - 0.30) * 6.5, 2.0)) * 0.72;

        // Infinite sweeping white information streams spiraling out of the singularity
        float swirlTheta = theta + 1.6 / (ang + 0.32) - uTime * 0.35;
        float stream1 = fbm2D(vec2(swirlTheta * 3.5, log(ang + 0.15) * 4.0 - uTime * 0.55));
        float stream2 = fbm2D(vec2(swirlTheta * 7.0 + 3.1, ang * 5.0 - uTime * 0.85));
        float ribbons = pow(smoothstep(0.44, 0.84, stream1 * 0.65 + stream2 * 0.5), 2.0);
        ribbons *= smoothstep(0.18, 0.38, ang);

        // Deep cosmic indigo/violet nebula + crisp distant star specks
        vec2 starCell = floor(vec2(theta * 36.0, dir.y * 55.0));
        float starSeed = hash21(starCell);
        float starTwinkle = 0.65 + 0.35 * sin(uTime * 3.5 + starSeed * 60.0);
        float stars = step(0.987, starSeed) * starTwinkle * smoothstep(0.24, 0.45, ang);

        vec3 abyss = vec3(0.012, 0.012, 0.032);
        vec3 cosmicTint = mix(vec3(0.28, 0.46, 0.92), vec3(0.75, 0.55, 1.0), stream2);
        vec3 infoWhite = vec3(0.95, 0.98, 1.0);

        vec3 col = abyss;
        col += cosmicTint * outerHalo * 0.85;
        col += mix(cosmicTint, infoWhite, 0.78) * ribbons * 1.15;
        col += infoWhite * photonRing;
        col += vec3(0.9, 0.96, 1.0) * stars * 1.6;

        // Carve absolute black void inside event horizon
        col = mix(col, vec3(0.0), eventHorizon);

        gl_FragColor = vec4(col, clamp(uOpacity, 0.0, 1.0));
      }
    `,
  });
}

/**
 * 8. World Cutting Slash (世界斩) Spatial Rift Tear Shader
 */
export function createWorldSlashRiftMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uProgress: { value: 0.5 },
      uIntensity: { value: 1.0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uProgress;
      uniform float uIntensity;
      varying vec2 vUv;

      ${GLSL_NOISE_CHUNK}

      void main() {
        // Horizontal space-cleaving rift centered at vUv.y = 0.5
        float x = vUv.x;
        float jag = (fbm2D(vec2(x * 14.0, uTime * 8.0)) - 0.5) * 0.14;
        float distY = abs((vUv.y - 0.5) + jag);

        // Taper smoothly at both ends
        float endFade = smoothstep(0.0, 0.15, x) * smoothstep(1.0, 0.85, x);

        float width = mix(0.015, 0.11, clamp(uProgress, 0.0, 1.0));
        float coreLine = smoothstep(width * 0.45, 0.0, distY);
        float violetEdge = smoothstep(width * 2.4, width * 0.2, distY);
        float glitchStrip = step(0.76, hash21(vec2(floor(x * 48.0), floor(uTime * 24.0)))) * smoothstep(width * 3.5, 0.0, distY);

        vec3 col = vec3(0.62, 0.08, 1.0) * violetEdge * 1.25;
        col += vec3(1.0, 0.14, 0.34) * glitchStrip * 1.1;
        col += vec3(1.0, 0.98, 1.0) * coreLine * 2.2;

        float alpha = clamp((violetEdge * 0.85 + coreLine + glitchStrip * 0.6) * endFade * uIntensity, 0.0, 1.0);
        gl_FragColor = vec4(col * uIntensity, alpha);
      }
    `,
  });
}

/**
 * 9. Malevolent Shrine (伏魔御厨子) Glowing Blood-Red Floor Slash-Grid & Warning Rings
 */
export function createShrineFloorGridMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.0 },
      uOrigin: { value: new THREE.Vector2(0, 0) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec2 uOrigin;
      varying vec3 vWorldPos;

      void main() {
        vec2 p = vWorldPos.xz - uOrigin;
        float r = length(p);

        // Expanding concentric shrine warning rings
        float ringWave = abs(fract(r * 0.055 - uTime * 0.65) - 0.5);
        float rings = smoothstep(0.055, 0.008, ringWave);

        // Diagonal intersecting Dismantle/Cleave slash lattice
        vec2 rot1 = vec2(p.x + p.y, p.x - p.y) * 0.14;
        float s1 = smoothstep(0.05, 0.008, abs(fract(rot1.x + uTime * 0.45) - 0.5));
        float s2 = smoothstep(0.05, 0.008, abs(fract(rot1.y - uTime * 0.38) - 0.5));
        float slashGrid = max(s1, s2) * 0.72;

        // Radial fade within the 120m domain radius
        float radialFade = 1.0 - smoothstep(25.0, 115.0, r);
        float pulse = 0.78 + 0.22 * sin(uTime * 6.0 - r * 0.15);

        vec3 crimson = vec3(1.0, 0.08, 0.12);
        vec3 hotEdge = vec3(1.0, 0.45, 0.32);

        float mask = clamp(rings * 1.1 + slashGrid, 0.0, 1.0) * radialFade;
        vec3 col = mix(crimson, hotEdge, rings * 0.65) * pulse;

        gl_FragColor = vec4(col * 1.35, mask * uOpacity);
      }
    `,
  });
}

/**
 * Utility to tick uTime across any collection of custom ShaderMaterials.
 */
export function updateShaderTime(
  materials: Iterable<THREE.ShaderMaterial>,
  elapsedSeconds: number,
): void {
  for (const mat of materials) {
    if (mat.uniforms.uTime) {
      mat.uniforms.uTime.value = elapsedSeconds;
    }
  }
}
