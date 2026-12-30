export interface AuraOrbConfig {
  readonly viscosity: number;
  readonly speed: number;
  readonly grain: number;
}

export const AURA_ORB_CONFIG: AuraOrbConfig = {
  viscosity: 0.36,
  speed: 1.25,
  grain: 0,
};

export const AURA_VERTEX_SHADER = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

export const AURA_GLSL_COMMON = `
  vec3 srgbToLinear(vec3 c) {
    return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
  }

  vec3 linearToSrgb(vec3 c) {
    c = max(c, 0.0);
    return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  }

  vec3 linearToOklab(vec3 c) {
    float l = 0.4122214708 * c.r + 0.5363325363 * c.g + 0.0514459929 * c.b;
    float m = 0.2119034982 * c.r + 0.6806995451 * c.g + 0.1073969566 * c.b;
    float s = 0.0883024619 * c.r + 0.2817188376 * c.g + 0.6299787005 * c.b;
    float l_ = pow(max(l, 0.0), 1.0 / 3.0);
    float m_ = pow(max(m, 0.0), 1.0 / 3.0);
    float s_ = pow(max(s, 0.0), 1.0 / 3.0);
    return vec3(
      0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
      1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
      0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_
    );
  }

  vec3 oklabToLinear(vec3 c) {
    float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
    float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
    float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
    float l = l_ * l_ * l_;
    float m = m_ * m_ * m_;
    float s = s_ * s_ * s_;
    return vec3(
      +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    );
  }

  vec3 mixOklab3(vec3 a, vec3 b, vec3 c, float t) {
    vec3 la = linearToOklab(srgbToLinear(a));
    vec3 lb = linearToOklab(srgbToLinear(b));
    vec3 lc = linearToOklab(srgbToLinear(c));
    vec3 res = t < 0.5
      ? mix(la, lb, smoothstep(0.0, 0.5, t))
      : mix(lb, lc, smoothstep(0.5, 1.0, t));
    return clamp(linearToSrgb(oklabToLinear(res)), 0.0, 1.0);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  const mat2 FBM_ROT = mat2(0.80, -0.60, 0.60, 0.80);

  float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      sum += amp * valueNoise(p);
      p = FBM_ROT * p * 2.04 + vec2(11.3, 7.1);
      amp *= 0.5;
    }
    return sum;
  }
`;

export const AURA_ORB_FRAGMENT_SHADER = `
  precision highp float;
  varying vec2 vUv;

  uniform float uTime;
  uniform float uAppear;
  uniform float uPulse;
  uniform float uIsDark;

  uniform vec3 uColor1;
  uniform vec3 uColor2;
  uniform vec3 uColor3;

  uniform float uViscosity;
  uniform float uFresnel;

  ${AURA_GLSL_COMMON}

  void main() {
    if (uAppear <= 0.002) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float t = uTime;
    vec2 uv = vUv * 2.0 - 1.0;
    float dist = length(uv);
    float appearEase = smoothstep(0.0, 1.0, uAppear);
    float isFresnel = step(0.5, uFresnel);

    float breathe = mix(0.9, 1.0, 0.5 + 0.5 * sin(t * 2.4));
    float inlineRadius = (0.90 + uPulse * 0.03) * (0.55 + 0.45 * appearEase) * breathe;
    float radius = mix(inlineRadius, 0.985, isFresnel);
    float aa = mix(0.065, 0.022, isFresnel);
    float circleMask = 1.0 - smoothstep(radius - aa, radius + aa, dist);
    if (circleMask <= 0.001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 n = uv / max(radius, 0.001);
    float nLen = length(n);
    float coreDepth = clamp(1.0 - nLen, 0.0, 1.0);
    float nz = sqrt(max(0.0, 1.0 - min(dot(n, n), 1.0)));
    vec3 sphereNormal = vec3(n.x, -n.y, nz);

    vec2 q = vec2(
      fbm(n * 1.15 + vec2(t * 0.42, -t * 0.28)),
      fbm(n * 1.15 + vec2(4.7, 1.9) + vec2(-t * 0.34, t * 0.30))
    );
    vec2 r = vec2(
      fbm(n * 1.42 + uViscosity * (q - 0.5) * 2.2 + vec2(1.4, 8.6) + vec2(t * 0.28, t * 0.22)),
      fbm(n * 1.42 + uViscosity * (q - 0.5) * 2.2 + vec2(7.8, 2.5) + vec2(-t * 0.30, -t * 0.24))
    );
    float swirl = fbm(n * 1.55 + uViscosity * (r - 0.5) * 1.9 + vec2(t * 0.18, -t * 0.16));
    vec2 flowP = n + (q - 0.5) * 0.52 + (r - 0.5) * 0.34;
    flowP += n * (0.20 * (1.0 - nz)) * isFresnel;

    vec2 p1 = vec2(sin(t * 0.78) * 0.42, cos(t * 1.12) * 0.36);
    vec2 p2 = vec2(sin(t * 1.04 + 2.1) * 0.44, sin(t * 0.68 + 0.9) * 0.42);
    vec2 p3 = vec2(cos(t * 0.86 + 1.4) * 0.40, sin(t * 1.26 + 3.2) * 0.40);

    float d1 = length(flowP - p1);
    float d2 = length(flowP - p2);
    float d3 = length(flowP - p3);

    float w1 = exp(-d1 * d1 * 2.15) * (0.86 + 0.24 * sin(t * 0.92));
    float w2 = exp(-d2 * d2 * 2.25) * (0.86 + 0.24 * sin(t * 1.08 + 2.1));
    float w3 = exp(-d3 * d3 * 2.25) * (0.86 + 0.24 * sin(t * 0.84 + 4.2));
    float wSum = max(w1 + w2 + w3, 0.0001);

    vec3 ok1 = linearToOklab(srgbToLinear(uColor1));
    vec3 ok2 = linearToOklab(srgbToLinear(uColor2));
    vec3 ok3 = linearToOklab(srgbToLinear(uColor3));
    vec3 orbOk = (ok1 * w1 + ok2 * w2 + ok3 * w3) / wSum;
    vec3 orbCol = clamp(linearToSrgb(oklabToLinear(orbOk)), 0.0, 1.0);

    float ridge = 1.0 - abs(swirl * 2.0 - 1.0);
    float silkFold = pow(clamp(ridge, 0.0, 1.0), 2.0);
    float mergeGlow = clamp((w2 * w3 + w1 * w2) * 1.8, 0.0, 1.0);

    if (uIsDark > 0.5) {
      orbCol *= mix(0.90, 1.12, smoothstep(0.18, 0.86, swirl));
      orbCol *= mix(0.94, 1.06, coreDepth);
      orbCol += mix(uColor3, vec3(0.97, 0.98, 1.0), 0.50) * (silkFold * 0.16 + mergeGlow * 0.10);
      orbCol += vec3(0.94, 0.96, 1.0) * uPulse * 0.24;
    } else {
      orbCol = mix(orbCol, vec3(0.98, 0.99, 1.0), silkFold * 0.16 + mergeGlow * 0.12);
      orbCol *= mix(0.96, 1.06, coreDepth);
      orbCol += mix(uColor2, vec3(1.0), 0.45) * uPulse * 0.22;
    }

    if (isFresnel > 0.5) {
      vec3 keyDir = normalize(vec3(-0.46, 0.62, 0.64));
      vec3 halfVec = normalize(keyDir + vec3(0.0, 0.0, 1.0));
      float diffuse = clamp(dot(sphereNormal, keyDir) * 0.5 + 0.5, 0.0, 1.0);
      float fresnel = pow(1.0 - clamp(sphereNormal.z, 0.0, 1.0), 2.5);
      float edgeBand = smoothstep(0.50, 0.99, nLen);
      float spec = pow(max(dot(sphereNormal, halfVec), 0.0), 22.0);
      vec3 causticDir = normalize(vec3(0.45, -0.58, 0.55));
      float caustic = pow(max(dot(sphereNormal, causticDir), 0.0), 5.0);

      orbCol *= mix(0.88, 1.08, diffuse);
      vec3 rimTint = mix(uColor3, vec3(1.0), 0.72);
      orbCol = mix(orbCol, rimTint, fresnel * edgeBand * mix(0.72, 0.64, uIsDark));
      orbCol += vec3(1.0) * spec * mix(0.38, 0.30, uIsDark);
      orbCol += mix(uColor2, vec3(0.96, 0.99, 1.0), 0.35) * caustic * 0.24;
    }

    orbCol = clamp(orbCol, 0.0, 1.0);
    float alpha = clamp(circleMask * mix(appearEase, 1.0, isFresnel), 0.0, 1.0);

    gl_FragColor = vec4(orbCol * alpha, alpha);
  }
`;
