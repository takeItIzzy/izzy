export const BADGE_VERTEX_SHADER = `
  attribute vec2 aPos;
  varying vec2 vUv;
  void main() {
    vUv = aPos;
    gl_Position = vec4(aPos, 0.0, 1.0);
  }
`;

const FRAG_COMMON = `
  precision highp float;
  varying vec2 vUv;
  uniform float uSpin;
  uniform float uTiltX;
  uniform float uTiltZ;
  uniform float uScale;
  uniform float uPxSize;

  mat2 rot2(float a) {
    float s = sin(a);
    float c = cos(a);
    return mat2(c, -s, s, c);
  }

  float hash31(vec3 p) {
    p = fract(p * vec3(443.8975, 397.2973, 491.1871));
    p += dot(p, p.yxz + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash31(i + vec3(0.0, 0.0, 0.0)), hash31(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 0.0)), hash31(i + vec3(1.0, 1.0, 0.0)), f.x),
        f.y
      ),
      mix(
        mix(hash31(i + vec3(0.0, 0.0, 1.0)), hash31(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash31(i + vec3(0.0, 1.0, 1.0)), hash31(i + vec3(1.0, 1.0, 1.0)), f.x),
        f.y
      ),
      f.z
    );
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float sdRoundBox(vec3 p, vec3 b, float r) {
    vec3 q = abs(p) - b;
    return length(max(q, 0.0)) + min(max(q.x, max(q.y, q.z)), 0.0) - r;
  }

  float opSmoothSub(float d1, float d2, float k) {
    float h = clamp(0.5 - 0.5 * (d2 + d1) / k, 0.0, 1.0);
    return mix(d2, -d1, h) + k * h * (1.0 - h);
  }
`;

export const BADGE_FRAG_WORKSPACE =
  FRAG_COMMON +
  `
  vec3 toLocal(vec3 p) {
    p /= uScale;
    p.xy = rot2(-uTiltZ) * p.xy;
    p.yz = rot2(0.550 + uTiltX) * p.yz;
    p.xz = rot2(0.7854 + uSpin) * p.xz;
    return p;
  }

  float mapScene(vec3 pWorld) {
    vec3 p = toLocal(pWorld);
    return sdRoundBox(p, vec3(0.378), 0.122) * uScale;
  }

  vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.0016, 0.0);
    return normalize(vec3(
      mapScene(p + e.xyy) - mapScene(p - e.xyy),
      mapScene(p + e.yxy) - mapScene(p - e.yxy),
      mapScene(p + e.yyx) - mapScene(p - e.yyx)
    ));
  }

  vec4 groundShadow(vec2 uv) {
    vec2 d = (uv - vec2(0.0, -0.78)) / vec2(0.375, 0.088);
    float a = exp(-dot(d, d) * 1.88) * 0.30;
    if (a < 0.002) return vec4(0.0);
    return vec4(vec3(0.42, 0.44, 0.98), a);
  }

  vec4 shadeSample(vec2 uv) {
    vec3 ro = vec3(uv.x * 0.955, uv.y * 0.955 - 0.035, 3.0);
    vec3 rd = vec3(0.0, 0.0, -1.0);
    float t = 1.60;
    bool hit = false;
    for (int i = 0; i < 96; i++) {
      float d = mapScene(ro + rd * t);
      if (d < 0.001) {
        hit = true;
        break;
      }
      t += d * 0.85;
      if (t > 4.6) break;
    }
    if (!hit) return groundShadow(uv);

    vec3 pos = ro + rd * t;
    vec3 pLoc = toLocal(pos);
    vec3 nor = calcNormal(pos);
    vec3 norLoc = normalize(toLocal(pos + nor * 0.004) - pLoc);

    vec3 microBump = vec3(
      noise3(pLoc * 185.0 + vec3(1.7, 0.0, 0.0)) - 0.5,
      noise3(pLoc * 185.0 + vec3(0.0, 5.3, 0.0)) - 0.5,
      noise3(pLoc * 185.0 + vec3(0.0, 0.0, 9.1)) - 0.5
    );
    vec3 nRough = normalize(nor + microBump * 0.042);

    vec3 fw = pow(abs(norLoc) + vec3(0.001), vec3(3.6));
    fw /= (fw.x + fw.y + fw.z);

    float dL = clamp((pLoc.x * 0.58 - pLoc.y * 0.86) * 0.92 + 0.52, 0.0, 1.0);
    vec3 colZ = dL < 0.42
      ? mix(vec3(0.060, 0.160, 0.84), vec3(0.31, 0.32, 0.97), smoothstep(0.06, 0.42, dL))
      : mix(vec3(0.31, 0.32, 0.97), vec3(0.64, 0.52, 1.00), smoothstep(0.40, 0.86, dL));
    vec2 dCo = pLoc.xy - vec2(-0.19, 0.14);
    colZ = mix(colZ, vec3(0.055, 0.155, 0.80), exp(-dot(dCo, dCo) * 9.0) * 0.84);
    colZ = mix(colZ, vec3(0.27, 0.26, 0.90), smoothstep(0.00, -0.34, pLoc.x) * smoothstep(-0.12, -0.36, pLoc.y) * 0.42);

    vec3 colX = mix(vec3(0.39, 0.34, 0.96), vec3(0.19, 0.21, 0.87), smoothstep(0.30, -0.30, pLoc.y));
    float ribDist = (pLoc.y - 0.02) - (-0.42 * pLoc.z + 0.05);
    float orchidBand = exp(-ribDist * ribDist * 13.0);
    colX = mix(colX, vec3(0.58, 0.44, 0.995), orchidBand * 0.88 * smoothstep(-0.20, 0.18, pLoc.z));
    colX = mix(
      colX,
      vec3(0.31, 0.28, 0.93),
      smoothstep(-0.02, 0.34, pLoc.z) * smoothstep(-0.22, 0.22, pLoc.y) * 0.48
    );
    colX = mix(
      colX,
      vec3(0.17, 0.20, 0.86),
      smoothstep(0.22, -0.22, pLoc.z) * smoothstep(0.05, -0.28, pLoc.y) * 0.92
    );

    float topBack = clamp((-pLoc.x * 0.45 - pLoc.z * 0.45) * 0.65 + 0.35, 0.0, 1.0);
    float topRight = clamp((pLoc.x - pLoc.z) * 0.55 + 0.45, 0.0, 1.0);
    vec3 colY = mix(vec3(0.60, 0.66, 0.992), vec3(0.55, 0.59, 0.985), topBack * 0.56);
    colY = mix(colY, vec3(0.68, 0.67, 0.99), topRight * 0.32);
    vec2 dCrest = pLoc.xz - vec2(0.32, 0.32);
    colY = mix(colY, vec3(0.73, 0.74, 0.995), exp(-dot(dCrest, dCrest) * 5.8) * 0.70);

    vec3 baseCol = colX * fw.x + colY * fw.y + colZ * fw.z;

    float spineMask = pow(clamp(abs(norLoc.x) * abs(norLoc.z) * 2.0, 0.0, 1.0), 3.0) * (1.0 - fw.y);
    float corner3Mask = pow(clamp(abs(norLoc.x) * abs(norLoc.y) * abs(norLoc.z) * 5.2, 0.0, 1.0), 2.8);

    baseCol = mix(baseCol, vec3(0.46, 0.43, 0.985), spineMask * smoothstep(-0.35, 0.35, pLoc.y) * 0.52);
    vec3 dLilac = pLoc - vec3(0.32, -0.35, 0.36);
    float lilacCore = exp(-dot(dLilac, dLilac) * 7.2) * (0.35 + 0.65 * spineMask) * smoothstep(0.14, -0.28, pLoc.y) * smoothstep(-0.08, 0.34, pLoc.x);
    baseCol = mix(baseCol, vec3(0.84, 0.66, 1.00), clamp(lilacCore * 1.18, 0.0, 0.92));

    vec3 keyDir = normalize(vec3(-0.12, 0.82, 0.56));
    float diffKey = smoothstep(0.0, 1.0, clamp((dot(nRough, keyDir) + 0.92) / 1.92, 0.0, 1.0));
    float ridgeCatch = corner3Mask * 0.028 + spineMask * 0.022;
    float g3d = (hash31(floor(pLoc * 195.0)) - 0.5) * 0.016 + (noise3(pLoc * 120.0) - 0.5) * 0.009;

    vec3 lit = clamp(baseCol * (0.93 + 0.09 * diffKey) + vec3(0.84, 0.86, 1.00) * ridgeCatch + vec3(g3d), 0.0, 1.0);
    return vec4(lit, 1.0);
  }

  void main() {
    float px = 1.00 / uPxSize;
    vec4 acc = vec4(0.0);
    for (int ix = 0; ix < 2; ix++) {
      for (int iy = 0; iy < 2; iy++) {
        vec2 off = (vec2(float(ix), float(iy)) - 0.5) * px;
        vec4 s = shadeSample(vUv + off);
        acc += vec4(s.rgb * s.a, s.a);
      }
    }
    acc *= 0.25;
    float bodyMask = smoothstep(0.35, 0.92, acc.a);
    float stipple = (hash21(gl_FragCoord.xy) - 0.5) * 0.025 * bodyMask;
    acc.rgb = clamp(acc.rgb + vec3(stipple) * acc.a, vec3(0.0), vec3(acc.a));
    gl_FragColor = acc;
  }
`;

export const BADGE_FRAG_TASKS =
  FRAG_COMMON +
  `
  vec3 toLocal(vec3 p) {
    p /= uScale;
    p.xy = rot2(-uTiltZ) * p.xy;
    p.yz = rot2(0.580 + uTiltX) * p.yz;
    p.xz = rot2(0.7854 + uSpin) * p.xz;
    return p;
  }

  float mapScene(vec3 pWorld) {
    vec3 p = toLocal(pWorld);
    float dCube = sdRoundBox(p, vec3(0.331, 0.390, 0.455), 0.120);
    float dCut = sdRoundBox(p - vec3(0.0, 0.535, 0.598), vec3(0.95, 0.377, 0.387), 0.086);
    return opSmoothSub(dCut, dCube, 0.082) * uScale;
  }

  vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.0016, 0.0);
    return normalize(vec3(
      mapScene(p + e.xyy) - mapScene(p - e.xyy),
      mapScene(p + e.yxy) - mapScene(p - e.yxy),
      mapScene(p + e.yyx) - mapScene(p - e.yyx)
    ));
  }

  float calcAO(vec3 pos, vec3 nor) {
    float occ = 0.0;
    float sca = 1.0;
    for (int i = 0; i < 5; i++) {
      float h = 0.015 + 0.044 * float(i);
      float d = mapScene(pos + h * nor);
      occ += (h - d) * sca;
      sca *= 0.65;
    }
    return clamp(1.0 - 1.60 * occ, 0.30, 1.0);
  }

  vec4 groundShadow(vec2 uv) {
    vec2 d = (uv - vec2(-0.02, -0.78)) / vec2(0.37, 0.088);
    float a = exp(-dot(d, d) * 1.85) * 0.28;
    if (a < 0.002) return vec4(0.0);
    return vec4(vec3(0.88, 0.26, 0.22), a);
  }

  vec4 shadeSample(vec2 uv) {
    vec3 ro = vec3(uv.x * 0.98, uv.y * 0.98 - 0.03, 3.0);
    vec3 rd = vec3(0.0, 0.0, -1.0);
    float t = 1.60;
    bool hit = false;
    for (int i = 0; i < 136; i++) {
      float d = mapScene(ro + rd * t);
      if (d < 0.0012) {
        hit = true;
        break;
      }
      t += d * 0.50;
      if (t > 4.6) break;
    }
    if (!hit) return groundShadow(uv);

    vec3 pos = ro + rd * t;
    vec3 pLoc = toLocal(pos);
    vec3 nor = calcNormal(pos);
    vec3 norLoc = normalize(toLocal(pos + nor * 0.004) - pLoc);
    float ao = calcAO(pos, nor);

    vec3 microBump = vec3(
      noise3(pLoc * 220.0 + vec3(1.7, 0.0, 0.0)) - 0.5,
      noise3(pLoc * 220.0 + vec3(0.0, 5.3, 0.0)) - 0.5,
      noise3(pLoc * 220.0 + vec3(0.0, 0.0, 9.1)) - 0.5
    );
    vec3 nRough = normalize(nor + microBump * 0.048);
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    float ndv = max(dot(nRough, viewDir), 0.0);

    vec3 fw = pow(abs(norLoc) + vec3(0.001), vec3(3.8));
    fw /= (fw.x + fw.y + fw.z);
    float topMask = fw.y;

    vec3 d1 = pLoc - vec3(-0.10, -0.12, 0.59);
    vec3 d1b = pLoc - vec3(-0.34, -0.04, 0.54);
    vec3 d2 = pLoc - vec3(-0.08, 0.20, 0.08);
    vec3 d3 = pLoc - vec3(0.45, 0.26, -0.06);
    vec3 d4 = pLoc - vec3(0.45, -0.28, -0.04);
    vec3 d5 = pLoc - vec3(0.42, -0.34, 0.50);
    vec3 d6 = pLoc - vec3(0.18, -0.20, 0.58);

    float w1 = exp(-dot(d1, d1) * 10.5);
    float w1b = exp(-dot(d1b, d1b) * 10.0);
    float w2 = exp(-dot(d2, d2) * 10.5);
    float w3 = exp(-dot(d3, d3) * 9.5);
    float w4 = exp(-dot(d4, d4) * 9.5);
    float w5 = exp(-dot(d5, d5) * 10.5);
    float w6 = exp(-dot(d6, d6) * 10.0);
    float w0 = 0.004;

    vec3 num =
      w1 * vec3(1.00, 0.56, 0.18) +
      w1b * vec3(1.00, 0.67, 0.21) +
      w2 * vec3(1.00, 0.44, 0.14) +
      w3 * vec3(0.99, 0.39, 0.14) +
      w4 * vec3(0.97, 0.22, 0.34) +
      w5 * vec3(0.92, 0.16, 0.24) +
      w6 * vec3(1.00, 0.36, 0.22) +
      w0 * vec3(1.00, 0.44, 0.18);
    vec3 rbfCol = num / (w1 + w1b + w2 + w3 + w4 + w5 + w6 + w0);

    vec3 colLeftWall = mix(rbfCol, vec3(1.00, 0.56, 0.22), 0.14 * smoothstep(-0.35, 0.30, pLoc.y)) + vec3(0.015, 0.02, 0.005);
    vec3 colRightWall = rbfCol;
    colRightWall = mix(
      colRightWall,
      vec3(0.97, 0.24, 0.30),
      smoothstep(0.04, 0.46, pLoc.z) * smoothstep(0.08, -0.32, pLoc.y) * 0.24
    );

    float ridgeBright = clamp((-pLoc.x * 0.55 + pLoc.z * 0.45) * 0.55 + 0.55, 0.0, 1.0);
    vec3 upperTread = mix(vec3(1.00, 0.78, 0.49), vec3(1.00, 0.87, 0.66), ridgeBright);
    vec3 lowerTread = mix(vec3(1.00, 0.72, 0.48), vec3(1.00, 0.85, 0.66), clamp((pLoc.z - 0.12) * 1.45, 0.0, 1.0));
    float isUpper = smoothstep(0.18, 0.36, pLoc.y);
    vec3 treadCol = mix(lowerTread, upperTread, isUpper);

    float wallSum = max(fw.x + fw.z, 0.0001);
    vec3 wallCol = (colRightWall * fw.x + colLeftWall * fw.z) / wallSum;
    vec3 baseCol = mix(wallCol, treadCol, topMask);

    float spineMask = pow(clamp(abs(norLoc.x) * abs(norLoc.z) * 2.0, 0.0, 1.0), 3.4) * (1.0 - topMask);
    float topEdgeMask = pow(clamp(abs(norLoc.y) * max(abs(norLoc.x), abs(norLoc.z)) * 2.0, 0.0, 1.0), 4.0);

    vec3 keyDir = normalize(vec3(-0.18, 0.78, 0.60));
    float diffKey = smoothstep(0.0, 1.0, clamp((dot(nRough, keyDir) + 0.85) / 1.85, 0.0, 1.0));
    float edgeDepth = mix(0.97, 1.03, smoothstep(0.18, 0.90, ndv));
    float g3d = (hash31(floor(pLoc * 195.0)) - 0.5) * 0.016 + (noise3(pLoc * 120.0) - 0.5) * 0.010;

    vec3 lit = baseCol * (0.94 + 0.08 * diffKey) * edgeDepth;
    lit = mix(vec3(0.995, 0.54, 0.28), lit, 0.55 + 0.45 * ao);
    lit += vec3(1.00, 0.86, 0.72) * (topEdgeMask * 0.032 * (0.55 + 0.45 * ao) + spineMask * 0.070);
    lit += vec3(g3d);
    lit = clamp(lit, 0.0, 1.0);
    return vec4(lit, 1.0);
  }

  void main() {
    float px = 1.00 / uPxSize;
    vec4 acc = vec4(0.0);
    for (int ix = 0; ix < 2; ix++) {
      for (int iy = 0; iy < 2; iy++) {
        vec2 off = (vec2(float(ix), float(iy)) - 0.5) * px;
        vec4 s = shadeSample(vUv + off);
        acc += vec4(s.rgb * s.a, s.a);
      }
    }
    acc *= 0.25;
    float bodyMask = smoothstep(0.35, 0.92, acc.a);
    float stipple = (hash21(gl_FragCoord.xy) - 0.5) * 0.026 * bodyMask;
    acc.rgb = clamp(acc.rgb + vec3(stipple) * acc.a, vec3(0.0), vec3(acc.a));
    gl_FragColor = acc;
  }
`;
