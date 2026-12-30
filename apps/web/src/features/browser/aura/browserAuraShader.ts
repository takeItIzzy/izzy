import {
  AURA_GLSL_COMMON,
  AURA_VERTEX_SHADER,
  type AuraOrbConfig,
} from '@/components/patterns/aura/auraShaders';

export interface BrowserAuraConfig extends AuraOrbConfig {
  readonly centerReach: number;
  readonly edgeTaper: number;
  readonly irregularity: number;
  readonly edgeSoftness: number;
  readonly intensity: number;
}

export const BROWSER_AURA_CONFIG: BrowserAuraConfig = {
  centerReach: 0.4,
  edgeTaper: 0.23,
  irregularity: 0.66,
  edgeSoftness: 0.24,
  viscosity: 0.25,
  speed: 0.5,
  intensity: 0.55,
  grain: 0.036,
};

export { AURA_VERTEX_SHADER as BROWSER_AURA_VERTEX_SHADER };

export const BROWSER_AURA_FRAGMENT_SHADER = `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uAspect;
  uniform float uAppear;
  uniform float uPulse;
  uniform float uPulsePos;
  uniform float uIsDark;

  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform vec3 uColor3;

  uniform float uCenterReach;
  uniform float uEdgeTaper;
  uniform float uIrregularity;
  uniform float uEdgeSoftness;
  uniform float uViscosity;
  uniform float uIntensity;
  uniform float uGrain;

  ${AURA_GLSL_COMMON}

  void main() {
    if (uAppear <= 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float t = uTime;
    float x01 = clamp(vUv.x, 0.0, 1.0);
    float y01 = clamp(vUv.y, 0.0, 1.0);
    vec2 p = vec2((x01 - 0.5) * uAspect, y01);

    vec2 q = vec2(
      fbm(p * 0.86 + vec2(t * 0.16, -t * 0.08)),
      fbm(p * 0.86 + vec2(5.2, 1.3) + vec2(-t * 0.13, t * 0.10))
    );

    vec2 r = vec2(
      fbm(p * 1.08 + uViscosity * (q - 0.5) * 2.25 + vec2(1.7, 9.2) + vec2(t * 0.11, t * 0.06)),
      fbm(p * 1.08 + uViscosity * (q - 0.5) * 2.25 + vec2(8.3, 2.8) + vec2(-t * 0.12, -t * 0.07))
    );

    float swirl = fbm(p * 1.24 + uViscosity * (r - 0.5) * 2.10 + vec2(t * 0.05, -t * 0.04));

    float pulseDist = (x01 - uPulsePos) * 2.8;
    float pulseWave = exp(-pulseDist * pulseDist * 2.4) * uPulse;

    float bell = pow(sin(x01 * 3.14159265), 1.65);
    float edgeMask = smoothstep(0.0, 0.11, x01) * smoothstep(1.0, 0.89, x01);
    float baseReach = mix(uEdgeTaper, uCenterReach, bell) + pulseWave * 0.14;

    float bMacro = fbm(vec2(p.x * 0.78 + t * 0.12, 2.3 + t * 0.08)) - 0.5;
    float bMid = fbm(vec2(p.x * 1.72 - t * 0.17, 6.1 + (q.x - 0.5) * 1.15)) - 0.5;
    float pinch = sin(p.x * 1.38 + t * 0.24) * 0.5 + 0.5;
    float clingBias = mix(0.0, -0.20, pow(pinch, 2.6)) * uIrregularity * (0.35 + 0.65 * bell);

    float waveAmp = uIrregularity * (0.50 + 0.82 * bell);
    float reach = baseReach + (bMacro * 1.06 + bMid * 0.48) * waveAmp + clingBias;
    reach *= mix(0.68, 1.0, edgeMask);
    float appearEase = smoothstep(0.0, 1.0, uAppear);
    reach = max(0.0, reach * (0.18 + 0.82 * appearEase));

    float warpedY = y01 + (r.y - 0.5) * uIrregularity * 0.36 * (0.32 + 0.68 * bell);
    float soft = max(0.04, uEdgeSoftness);
    float bodyAlpha = 1.0 - smoothstep(-soft * 0.48, soft, warpedY - reach);
    float bottomGuard = smoothstep(1.0, 0.85, y01);

    float coreDepth = clamp(1.0 - warpedY / max(reach, 0.08), 0.0, 1.0);
    float density = mix(0.62, 1.12, smoothstep(0.18, 0.88, swirl)) * (0.72 + 0.38 * coreDepth);
    float wispFade = mix(0.68, 1.0, smoothstep(0.0, 0.22, bell + 0.08));
    float gasAlpha = clamp(bodyAlpha * bottomGuard * density * wispFade * appearEase * uIntensity, 0.0, 0.96);

    float colorPhase = clamp(
      x01 * 0.52 + (1.0 - coreDepth) * 0.28 + (q.x - 0.5) * 0.44 + (r.y - 0.5) * 0.24 + (swirl - 0.5) * 0.16 + 0.10,
      0.0,
      1.0
    );
    vec3 gasCol = mixOklab3(uColor1, uColor2, uColor3, colorPhase);

    float ridge = 1.0 - abs(swirl * 2.0 - 1.0);
    float silkFold = pow(clamp(ridge, 0.0, 1.0), 2.4);
    float rimGlow = exp(-pow((warpedY - reach * 0.78) / max(soft * 1.1, 0.08), 2.0));

    if (uIsDark > 0.5) {
      gasCol *= mix(0.76, 1.18, smoothstep(0.15, 0.86, swirl));
      gasCol += mix(uColor2, vec3(0.95, 0.97, 1.0), 0.38) * (silkFold * 0.20 + rimGlow * 0.10);
      gasCol += vec3(0.92, 0.95, 1.0) * pulseWave * 0.30;
    } else {
      gasCol = mix(gasCol, vec3(0.98, 0.985, 1.0), silkFold * 0.22 + (1.0 - coreDepth) * 0.12);
      gasCol += mix(uColor2, vec3(1.0), 0.45) * (rimGlow * 0.08 + pulseWave * 0.28);
    }

    float grainMask = smoothstep(0.06, 0.48, gasAlpha);
    float stipple = (hash21(gl_FragCoord.xy) - 0.5) * uGrain * grainMask;
    float microGrain =
      (valueNoise(p * 42.0 + (q - 0.5) * 4.0 + vec2(t * 0.22, -t * 0.16)) - 0.5) *
      (uGrain * 0.5) *
      grainMask;
    gasCol = clamp(gasCol + vec3(stipple + microGrain), 0.0, 1.0);

    gl_FragColor = vec4(gasCol * gasAlpha, gasAlpha);
  }
`;
