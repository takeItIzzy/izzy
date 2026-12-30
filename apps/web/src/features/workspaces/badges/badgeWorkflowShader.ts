export const BADGE_FRAG_WORKFLOWS = `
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

  float sdRoundBox2D(vec2 p, vec2 b, vec4 r) {
    r.xy = (p.x > 0.0) ? r.xy : r.zw;
    r.x = (p.y > 0.0) ? r.x : r.y;
    vec2 q = abs(p) - b + r.x;
    return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r.x;
  }

  float sdSegment2D(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }

  float opSmoothUnion(float d1, float d2, float k) {
    float h = clamp(0.5 + 0.5 * (d2 - d1) / k, 0.0, 1.0);
    return mix(d2, d1, h) - k * h * (1.0 - h);
  }

  const float X0 = 0.375;
  const float Z_BEND = 0.22;
  const float Z_TIP = 0.65;
  const float W2D = 0.122;
  const float R_CAP = 0.052;
  const float R3 = 0.094;
  const float HY = 0.205;

  float sdArmTopRight(vec2 q) {
    vec2 c = vec2(-X0, 0.5 * (-Z_TIP + Z_BEND));
    vec2 b = vec2(W2D, 0.5 * (Z_BEND + Z_TIP));
    return sdRoundBox2D(q - c, b, vec4(0.0, R_CAP, 0.0, R_CAP));
  }

  float sdS2D(vec2 q) {
    vec2 B = vec2(-X0, Z_BEND);
    vec2 C = vec2(X0, -Z_BEND);
    float dArm1 = sdArmTopRight(q);
    float dArm3 = sdArmTopRight(-q);
    float dMid = sdSegment2D(q, B, C) - W2D;
    float dArms = min(dArm1, dArm3);
    return opSmoothUnion(dArms, dMid, 0.036);
  }

  float opExtrudeRound(vec3 p, float d2d, float hY, float r3) {
    vec2 w = vec2(d2d, abs(p.y) - hY);
    return min(max(w.x, w.y), 0.0) + length(max(w, 0.0)) - r3;
  }

  vec3 toLocal(vec3 p) {
    p /= uScale;
    p.xy = rot2(-uTiltZ) * p.xy;
    p.yz = rot2(0.57 + uTiltX) * p.yz;
    p.xz = rot2(0.7854 + uSpin) * p.xz;
    return p;
  }

  float mapScene(vec3 pWorld) {
    vec3 p = toLocal(pWorld);
    float d2d = sdS2D(p.xz);
    return opExtrudeRound(p, d2d, HY, R3) * uScale;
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
    return clamp(1.0 - 1.60 * occ, 0.28, 1.0);
  }

  vec4 groundShadow(vec2 uv) {
    vec2 d = (uv - vec2(-0.01, -0.79)) / vec2(0.38, 0.088);
    float a = exp(-dot(d, d) * 1.9) * 0.28;
    if (a < 0.002) return vec4(0.0);
    return vec4(vec3(0.06, 0.68, 0.48), a);
  }

  vec4 shadeSample(vec2 uv) {
    vec3 ro = vec3(uv.x * 0.90, uv.y * 0.90 - 0.03, 3.0);
    vec3 rd = vec3(0.0, 0.0, -1.0);
    float t = 1.60;
    bool hit = false;
    for (int i = 0; i < 128; i++) {
      float d = mapScene(ro + rd * t);
      if (d < 0.0011) {
        hit = true;
        break;
      }
      t += d * 0.65;
      if (t > 4.6) break;
    }
    if (!hit) return groundShadow(uv);

    vec3 pos = ro + rd * t;
    vec3 pLoc = toLocal(pos);
    vec3 nor = calcNormal(pos);
    vec3 norLoc = normalize(toLocal(pos + nor * 0.004) - pLoc);
    float ao = calcAO(pos, nor);

    vec3 microBump = vec3(
      noise3(pLoc * 210.0 + vec3(2.1, 0.0, 0.0)) - 0.5,
      noise3(pLoc * 210.0 + vec3(0.0, 4.7, 0.0)) - 0.5,
      noise3(pLoc * 210.0 + vec3(0.0, 0.0, 8.3)) - 0.5
    );
    vec3 nRough = normalize(nor + microBump * 0.044);
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    float ndv = max(dot(nRough, viewDir), 0.0);

    vec3 fw = pow(abs(norLoc) + vec3(0.001), vec3(3.8));
    fw /= (fw.x + fw.y + fw.z);
    float topMask = fw.y * smoothstep(-0.2, 0.6, norLoc.y);

    // Top flat face: pastel mint-green, brighter toward top-right bar A and front ridges
    float backBright = clamp((-pLoc.z + 0.55) * 0.55, 0.0, 1.0);
    float ridgeBright = clamp((-pLoc.x * 0.45 - pLoc.z * 0.35) * 0.48 + 0.52, 0.0, 1.0);
    vec3 topCol = mix(
      vec3(0.50, 0.96, 0.72),
      vec3(0.68, 0.995, 0.82),
      clamp(backBright * 0.55 + ridgeBright * 0.45, 0.0, 1.0)
    );

    // Side walls: front-left/outer-left vibrant emerald; right/underside deeper emerald-teal
    float heightT = clamp((pLoc.y + HY + R3 * 0.55) / (2.0 * (HY + R3 * 0.45)), 0.0, 1.0);
    vec3 leftWall = mix(vec3(0.08, 0.78, 0.44), vec3(0.22, 0.88, 0.55), heightT);
    vec3 rightWall = mix(vec3(0.02, 0.50, 0.40), vec3(0.07, 0.70, 0.48), heightT);
    float leftFacing = clamp((-norLoc.x * 0.58 + norLoc.z * 0.72) * 0.65 + 0.5, 0.0, 1.0);
    vec3 wallCol = mix(rightWall, leftWall, leftFacing);

    // Luminous cyan-aqua glow near the front-bottom nose of the bottom-left arm D
    vec3 dNose = (pLoc - vec3(X0 + 0.03, -HY, Z_TIP)) / vec3(0.38, 0.31, 0.40);
    float noseGlow = exp(-dot(dNose, dNose) * 1.45);
    wallCol = mix(wallCol, vec3(0.02, 0.89, 0.78), clamp(noseGlow * 0.86, 0.0, 0.9));

    // Gently deepen underside faces
    float underMask = smoothstep(-0.15, -0.75, norLoc.y);
    wallCol = mix(wallCol, vec3(0.02, 0.46, 0.42), underMask * 0.45);

    vec3 baseCol = mix(wallCol, topCol, topMask);

    float topEdgeMask = pow(clamp(abs(norLoc.y) * max(abs(norLoc.x), abs(norLoc.z)) * 2.0, 0.0, 1.0), 4.0);
    vec3 keyDir = normalize(vec3(-0.20, 0.80, 0.56));
    float diffKey = smoothstep(0.0, 1.0, clamp((dot(nRough, keyDir) + 0.85) / 1.85, 0.0, 1.0));
    float edgeDepth = mix(0.96, 1.03, smoothstep(0.18, 0.90, ndv));
    float g3d = (hash31(floor(pLoc * 195.0)) - 0.5) * 0.015 + (noise3(pLoc * 120.0) - 0.5) * 0.009;

    vec3 lit = baseCol * (0.93 + 0.09 * diffKey) * edgeDepth;
    lit = mix(vec3(0.02, 0.34, 0.32), lit, 0.45 + 0.55 * ao);
    lit += vec3(0.84, 1.0, 0.92) * (topEdgeMask * 0.036 * (0.55 + 0.45 * ao));
    lit += vec3(g3d);
    return vec4(clamp(lit, 0.0, 1.0), 1.0);
  }

  void main() {
    float px = 1.0 / uPxSize;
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
    float stipple = (hash21(gl_FragCoord.xy) - 0.5) * 0.022 * bodyMask;
    acc.rgb = clamp(acc.rgb + vec3(stipple) * acc.a, vec3(0.0), vec3(acc.a));
    gl_FragColor = acc;
  }
`;
