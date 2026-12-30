export const BADGE_FRAG_BOT = `
  precision highp float;
  varying vec2 vUv;
  uniform float uHeadYaw;
  uniform float uHeadPitch;
  uniform float uHeadRoll;
  uniform float uBobY;
  uniform float uScaleX;
  uniform float uScaleY;
  uniform float uLookX;
  uniform float uLookY;
  uniform float uBlink;
  uniform float uGlowPulse;
  uniform float uSmile;
  uniform float uUnreadTint;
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

  float sdCapsule2D(vec2 p, float halfH, float r) {
    vec2 q = vec2(p.x, p.y - clamp(p.y, -halfH, halfH));
    return length(q) - r;
  }

  // Uniform-thickness upturned parabolic arch eye (◠) via 1 Newton refinement step.
  float sdSmileArc2D(vec2 p, float halfW, float archH, float r) {
    float k = archH / max(halfW * halfW, 0.0001);
    float x = clamp(p.x, -halfW, halfW);
    for (int i = 0; i < 2; i++) {
      float y = -k * x * x + archH * 0.5;
      float f = (x - p.x) + (y - p.y) * (-2.0 * k * x);
      float df = 1.0 + 4.0 * k * k * x * x - 2.0 * k * (y - p.y);
      x = clamp(x - f / max(df, 0.001), -halfW, halfW);
    }
    vec2 closest = vec2(x, -k * x * x + archH * 0.5);
    return length(p - closest) - r;
  }

  const float SPHERE_R = 0.665;

  vec3 toLocal(vec3 p) {
    p.y -= uBobY;
    p.xy /= vec2(max(uScaleX, 0.5), max(uScaleY, 0.5));
    p.xy = rot2(-uHeadRoll) * p.xy;
    p.yz = rot2(uHeadPitch) * p.yz;
    p.xz = rot2(-uHeadYaw) * p.xz;
    return p;
  }

  float mapScene(vec3 pWorld) {
    vec3 p = toLocal(pWorld);
    float minScale = min(uScaleX, uScaleY);
    return (length(p) - SPHERE_R) * max(minScale, 0.5);
  }

  vec3 calcNormal(vec3 p) {
    vec2 e = vec2(0.0014, 0.0);
    return normalize(vec3(
      mapScene(p + e.xyy) - mapScene(p - e.xyy),
      mapScene(p + e.yxy) - mapScene(p - e.yxy),
      mapScene(p + e.yyx) - mapScene(p - e.yyx)
    ));
  }

  vec4 groundShadow(vec2 uv) {
    float lift = clamp(uBobY * 3.8, -0.35, 1.0);
    float sx = 0.48 + lift * 0.07;
    float sy = 0.088 + lift * 0.015;
    vec2 d = (uv - vec2(0.0, -0.80)) / vec2(sx, sy);
    float strength = mix(0.28, 0.16, clamp(lift, 0.0, 1.0));
    float a = exp(-dot(d, d) * 1.85) * strength;
    if (a < 0.002) return vec4(0.0);
    vec3 coolSh = mix(vec3(0.46, 0.44, 0.88), vec3(0.56, 0.48, 0.98), clamp(uGlowPulse, 0.0, 1.0));
    vec3 unreadSh = mix(vec3(0.16, 0.66, 0.94), vec3(0.28, 0.78, 1.00), clamp(uGlowPulse, 0.0, 1.0));
    vec3 shCol = mix(coolSh, unreadSh, clamp(uUnreadTint, 0.0, 1.0));
    return vec4(shCol, a);
  }

  vec4 shadeSample(vec2 uv) {
    vec3 ro = vec3(uv.x * 0.92, uv.y * 0.92 - 0.02, 2.8);
    vec3 rd = vec3(0.0, 0.0, -1.0);
    float t = 1.65;
    bool hit = false;
    for (int i = 0; i < 96; i++) {
      float d = mapScene(ro + rd * t);
      if (d < 0.001) {
        hit = true;
        break;
      }
      t += d * 0.88;
      if (t > 4.2) break;
    }
    if (!hit) return groundShadow(uv);

    vec3 pos = ro + rd * t;
    vec3 pLoc = toLocal(pos);
    vec3 norLoc = normalize(pLoc);
    vec3 nor = calcNormal(pos);

    // Fine sandblasted matte micro-bump so diffused gradients feel velvety and powdery.
    vec3 microBump = vec3(
      noise3(pLoc * 240.0 + vec3(1.9, 0.0, 0.0)) - 0.5,
      noise3(pLoc * 240.0 + vec3(0.0, 5.7, 0.0)) - 0.5,
      noise3(pLoc * 240.0 + vec3(0.0, 0.0, 8.3)) - 0.5
    );
    vec3 nRough = normalize(nor + microBump * 0.036);
    vec3 viewDir = vec3(0.0, 0.0, 1.0);
    float ndv = max(dot(nRough, viewDir), 0.0);

    float unreadT = clamp(uUnreadTint, 0.0, 1.0);

    // Multi-pole velvety diffused gradient blending cool violet -> sapphire-to-aurora-cyan when unread.
    vec3 coolBot = vec3(0.155, 0.165, 0.265);
    vec3 coolTop = vec3(0.245, 0.258, 0.405);
    vec3 unreadBot = vec3(0.085, 0.215, 0.345);
    vec3 unreadTop = vec3(0.135, 0.345, 0.510);
    vec3 baseCol = mix(
      mix(coolBot, unreadBot, unreadT),
      mix(coolTop, unreadTop, unreadT),
      clamp(norLoc.y * 0.45 + 0.52, 0.0, 1.0)
    );

    // Slight deeper velvet core between lower-left and center-bottom.
    vec3 dDark = norLoc - vec3(-0.08, -0.34, 0.90);
    vec3 darkCore = mix(vec3(0.132, 0.140, 0.238), vec3(0.072, 0.185, 0.315), unreadT);
    baseCol = mix(baseCol, darkCore, exp(-dot(dDark, dDark) * 2.2) * mix(0.52, 0.42, unreadT));

    // Broad frosted mist across upper-left (lavender-pearl -> glacial ice-sky).
    vec3 dMist = normalize(vec3(-0.44, 0.48, 0.52));
    float mistBroad = pow(max(dot(norLoc, dMist), 0.0), 1.65);
    float mistCore = pow(max(dot(norLoc, normalize(vec3(-0.52, 0.56, 0.46))), 0.0), 3.4);
    baseCol = mix(baseCol, mix(vec3(0.55, 0.57, 0.80), vec3(0.46, 0.76, 0.92), unreadT), mistBroad * 0.78);
    baseCol = mix(baseCol, mix(vec3(0.84, 0.85, 0.98), vec3(0.82, 0.95, 1.00), unreadT), mistCore * 0.72);

    // Luminous subsurface bounce across lower-right (cobalt-violet -> luminous aurora cyan-azure).
    vec3 dViolet = normalize(vec3(0.46, -0.40, 0.46));
    float violetBroad = pow(max(dot(norLoc, dViolet), 0.0), 1.8);
    float violetCore = pow(max(dot(norLoc, normalize(vec3(0.56, -0.46, 0.42))), 0.0), 4.0);
    float pulseBoost = 1.0 + uGlowPulse * 0.28;
    vec3 subBroad = mix(vec3(0.39, 0.30, 0.94), vec3(0.08, 0.72, 0.96), unreadT);
    vec3 subCore = mix(vec3(0.56, 0.47, 1.00), vec3(0.34, 0.92, 0.99), unreadT);
    baseCol = mix(baseCol, subBroad, clamp(violetBroad * 0.72 * pulseBoost, 0.0, 0.92));
    baseCol = mix(baseCol, subCore, clamp(violetCore * 0.62 * pulseBoost, 0.0, 0.86));

    // Soft diffuse matte lighting + Fresnel wrap around silhouette.
    vec3 keyDir = normalize(vec3(-0.42, 0.66, 0.62));
    float diff = smoothstep(0.0, 1.0, clamp((dot(nRough, keyDir) + 0.90) / 1.90, 0.0, 1.0));
    float fresnel = pow(1.0 - ndv, 2.6);
    vec3 col = baseCol * (mix(0.86, 0.90, unreadT) + mix(0.24, 0.18, unreadT) * diff);
    vec3 rimCol = mix(vec3(0.68, 0.70, 0.92), vec3(0.64, 0.88, 1.00), unreadT);
    col = mix(col, rimCol, fresnel * (0.28 + 0.22 * mistBroad));

    // Delicate 3D pigment grain.
    float g3d = (hash31(floor(pLoc * 230.0)) - 0.5) * 0.024 + (noise3(pLoc * 140.0) - 0.5) * 0.014;
    col += vec3(g3d);

    // Luminous warm-ivory pill eyes curved onto the front hemisphere.
    if (norLoc.z > 0.02) {
      vec2 eyeSpace = norLoc.xy / max(norLoc.z * 0.25 + 0.75, 0.45);
      vec2 gazeShift = vec2(uLookX * 0.14, uLookY * 0.10);
      vec2 pFace = eyeSpace - gazeShift;

      float halfH = mix(0.115, 0.006, clamp(uBlink, 0.0, 1.0));
      float rEye = mix(0.082, 0.028, clamp(uBlink * uBlink, 0.0, 1.0));
      float dPillL = sdCapsule2D(pFace - vec2(-0.250, 0.040), halfH, rEye);
      float dPillR = sdCapsule2D(pFace - vec2(0.250, 0.040), halfH, rEye);
      float dPill = min(dPillL, dPillR);

      float dSmileL = sdSmileArc2D(pFace - vec2(-0.260, 0.055), 0.132, 0.115, 0.046);
      float dSmileR = sdSmileArc2D(pFace - vec2(0.260, 0.055), 0.132, 0.115, 0.046);
      float dSmile = min(dSmileL, dSmileR);
      float dEye = mix(dPill, dSmile, clamp(uSmile, 0.0, 1.0));

      // Soft warm-cream halo diffusing onto the matte velvet surface.
      float halo = exp(-max(dEye, 0.0) * 14.0) * (0.32 + uGlowPulse * 0.08) * smoothstep(0.02, 0.25, norLoc.z);
      vec3 haloCol = mix(vec3(0.95, 0.93, 0.96), vec3(0.92, 0.98, 1.00), unreadT);
      col = mix(col, haloCol, clamp(halo, 0.0, 0.55));

      float eyeMask = smoothstep(0.014, -0.006, dEye);
      if (eyeMask > 0.001) {
        float yGrad = clamp((pFace.y - 0.040) / max(halfH + rEye, 0.02) * 0.5 + 0.5, 0.0, 1.0);
        vec3 eyeCol = mix(vec3(0.88, 0.86, 0.82), vec3(0.996, 0.990, 0.974), yGrad);
        float innerEdge = smoothstep(-0.024, 0.002, dEye);
        eyeCol = mix(eyeCol, vec3(0.91, 0.89, 0.85), innerEdge * 0.35);
        col = mix(col, eyeCol, eyeMask);
      }
    }

    return vec4(clamp(col, 0.0, 1.0), 1.0);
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
    float stipple = (hash21(gl_FragCoord.xy) - 0.5) * 0.036 * bodyMask;
    acc.rgb = clamp(acc.rgb + vec3(stipple) * acc.a, vec3(0.0), vec3(acc.a));
    gl_FragColor = acc;
  }
`;
