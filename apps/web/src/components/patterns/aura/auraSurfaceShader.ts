import { AURA_GLSL_COMMON, AURA_VERTEX_SHADER } from './auraShaders';

export type AuraSurfaceTone = 'idle' | 'running' | 'waiting' | 'done' | 'error' | 'paused';

export interface AuraSurfaceProfile {
  readonly viscosity: number;
  readonly speed: number;
  readonly intensityLight: number;
  readonly intensityDark: number;
  readonly topGlow: number;
  readonly grain: number;
  readonly softWash: number;
}

export const AURA_SURFACE_PROFILES: Record<AuraSurfaceTone, AuraSurfaceProfile> = {
  running: {
    viscosity: 0.42,
    speed: 0.92,
    intensityLight: 0.42,
    intensityDark: 0.62,
    topGlow: 0,
    grain: 0.095,
    softWash: 0,
  },
  waiting: {
    viscosity: 0.34,
    speed: 0.48,
    intensityLight: 0.38,
    intensityDark: 0.54,
    topGlow: 0,
    grain: 0.088,
    softWash: 0,
  },
  done: {
    viscosity: 0.26,
    speed: 0,
    intensityLight: 0.42,
    intensityDark: 0.44,
    topGlow: 0,
    grain: 0.072,
    softWash: 1,
  },
  error: {
    viscosity: 0.26,
    speed: 0,
    intensityLight: 0.42,
    intensityDark: 0.44,
    topGlow: 0,
    grain: 0.072,
    softWash: 1,
  },
  paused: {
    viscosity: 0,
    speed: 0,
    intensityLight: 0,
    intensityDark: 0,
    topGlow: 0,
    grain: 0,
    softWash: 0,
  },
  idle: {
    viscosity: 0,
    speed: 0,
    intensityLight: 0,
    intensityDark: 0,
    topGlow: 0,
    grain: 0,
    softWash: 0,
  },
};

export { AURA_VERTEX_SHADER as AURA_SURFACE_VERTEX_SHADER };

export const AURA_SURFACE_FRAGMENT_SHADER = `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uAspect;
  uniform vec2 uCardSize;
  uniform float uSeed;
  uniform float uIsDark;
  uniform float uAnimated;

  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform vec3 uColor3;

  uniform float uViscosity;
  uniform float uIntensity;
  uniform float uTopGlow;
  uniform float uGrain;
  uniform float uSoftWash;

  ${AURA_GLSL_COMMON}

  float fbmSmooth(vec2 p) {
    float v = 0.65 * valueNoise(p);
    p = FBM_ROT * p * 1.92 + vec2(11.3, 7.1);
    return v + 0.35 * valueNoise(p);
  }

  void main() {
    if (uIntensity <= 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float y01 = clamp(vUv.y, 0.0, 1.0);
    float t = uAnimated > 0.5 ? uTime : 4.2 + uSeed * 3.7;
    float freqScale = (uIsDark > 0.5 || uSoftWash > 0.5) ? 1.0 : 0.88;
    vec2 p = vec2(
      (vUv.x - 0.5) * max(uAspect * 1.15, 1.8) * freqScale + uSeed * 3.1,
      (vUv.y - 0.5) * 1.25 * freqScale + uSeed * 1.9
    );

    vec2 q = vec2(
      fbmSmooth(p * 1.15 + vec2(t * 0.36, -t * 0.22)),
      fbmSmooth(p * 1.15 + vec2(5.2, 1.3) + vec2(-t * 0.30, t * 0.26))
    );
    vec2 r = vec2(
      fbmSmooth(p * 1.35 + uViscosity * (q - 0.5) * 3.2 + vec2(1.7, 9.2) + vec2(t * 0.26, t * 0.20)),
      fbmSmooth(p * 1.35 + uViscosity * (q - 0.5) * 3.2 + vec2(8.3, 2.8) + vec2(-t * 0.28, -t * 0.18))
    );
    float swirl = fbmSmooth(p * 1.50 + uViscosity * (r - 0.5) * 2.8 + vec2(t * 0.18, -t * 0.16));

    float colorPhase = clamp(
      0.50 + (q.x - 0.5) * 0.96 + (r.y - 0.5) * 0.88 + (swirl - 0.5) * 0.62 +
        (vUv.x - 0.5) * 0.26 - (vUv.y - 0.5) * 0.14,
      0.0,
      1.0
    );

    vec2 grainCoord = floor(vUv * max(uCardSize, vec2(1.0)) * 1.28);
    float triGrain =
      hash21(grainCoord + vec2(uSeed * 13.7, 0.0)) +
      hash21(grainCoord + vec2(37.1, 19.3 + uSeed * 7.1)) -
      1.0;
    float effGrain = uGrain;

    float phaseForColor = uIsDark > 0.5
      ? colorPhase
      : clamp(colorPhase + triGrain * effGrain * 2.2, 0.0, 1.0);
    vec3 gasCol = mixOklab3(uColor1, uColor2, uColor3, phaseForColor);

    float ridge = 1.0 - abs(swirl * 2.0 - 1.0);
    float silkFold = pow(clamp(ridge, 0.0, 1.0), 2.6);
    if (uIsDark > 0.5) {
      gasCol += mix(uColor2, vec3(0.95, 0.97, 1.0), 0.34) * (silkFold * 0.14);
    } else {
      gasCol = mix(gasCol, vec3(0.99, 0.995, 1.0), silkFold * 0.20);
    }

    float density = 0.0;
    if (uSoftWash > 0.5) {
      vec2 origin = vec2(0.94 + (uSeed - 0.5) * 0.16, 1.08);
      vec2 dVec = vec2((vUv.x - origin.x) * 0.88, (vUv.y - origin.y) * 1.22);
      float warp = (swirl - 0.5) * 0.26 + (q.x - 0.5) * 0.16;
      float falloff = 1.0 - smoothstep(0.08, 1.18, length(dVec) + warp);
      density = falloff * falloff * mix(0.84, 1.16, smoothstep(0.20, 0.84, swirl));
    } else if (uIsDark > 0.5) {
      float macroField = fbmSmooth(
        p * 0.82 + uViscosity * (q - 0.5) * 1.9 + vec2(-t * 0.14, t * 0.12)
      );
      float fluid = clamp(swirl * 0.62 + macroField * 0.38, 0.0, 1.0);
      density = mix(0.16, 1.24, smoothstep(0.22, 0.82, fluid));
    } else {
      float carrier =
        0.5 +
        0.5 *
          sin(
            dot(p, vec2(1.45, 0.95)) +
              (q.x - 0.5) * 3.6 +
              (r.y - 0.5) * 2.8 +
              t * 0.32
          );
      float fluid = clamp(swirl * 0.58 + carrier * 0.42, 0.0, 1.0);
      density = mix(0.14, 1.02, smoothstep(0.18, 0.86, fluid));
    }

    float outAlpha = clamp((density + exp(-y01 * 4.2) * 0.10 * uTopGlow) * uIntensity, 0.0, 0.94);

    float mistBand = smoothstep(0.02, 0.24, outAlpha) * (1.0 - smoothstep(0.58, 0.94, outAlpha) * 0.30);
    if (uIsDark > 0.5) {
      outAlpha = clamp(outAlpha + triGrain * effGrain * 0.50 * mistBand, 0.0, 0.94);
      float colorMask = smoothstep(0.03, 0.28, outAlpha);
      gasCol = clamp(gasCol + vec3(triGrain * effGrain * 0.80 * colorMask), 0.0, 1.0);
    } else {
      outAlpha = clamp(outAlpha + triGrain * effGrain * 0.72 * mistBand, 0.0, 0.92);
      float colorMask = smoothstep(0.03, 0.28, outAlpha);
      if (triGrain > 0.0) {
        gasCol = mix(gasCol, vec3(1.0), clamp(triGrain * effGrain * 2.1 * colorMask, 0.0, 0.35));
      } else {
        gasCol = clamp(gasCol * (1.0 + triGrain * effGrain * 1.45 * colorMask), 0.0, 1.0);
      }
    }

    gl_FragColor = vec4(gasCol * outAlpha, outAlpha);
  }
`;
