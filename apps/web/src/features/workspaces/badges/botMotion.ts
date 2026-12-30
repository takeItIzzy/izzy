export interface BotPose {
  readonly headYaw: number;
  readonly headPitch: number;
  readonly headRoll: number;
  readonly bobY: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly lookX: number;
  readonly lookY: number;
  readonly blink: number;
  readonly glowPulse: number;
  readonly smile: number;
  readonly unreadTint: number;
}

export const NEUTRAL_BOT_POSE: BotPose = {
  headYaw: 0,
  headPitch: 0,
  headRoll: 0,
  bobY: 0,
  scaleX: 1,
  scaleY: 1,
  lookX: 0,
  lookY: 0,
  blink: 0,
  glowPulse: 0,
  smile: 0,
  unreadTint: 0,
};

export const UNREAD_REST_BOT_POSE: BotPose = {
  headYaw: 0.08,
  headPitch: 0.06,
  headRoll: -0.085,
  bobY: 0,
  scaleX: 1,
  scaleY: 1,
  lookX: 0.14,
  lookY: 0.16,
  blink: 0,
  glowPulse: 0.72,
  smile: 1,
  unreadTint: 1,
};

export const BOT_GREET_DURATION_MS = 1150;
export const BOT_SETTLE_DURATION_MS = 460;
export const BOT_UNREAD_ALERT_DURATION_MS = 920;
export const BOT_UNREAD_NUDGE_DURATION_MS = 900;
export const BOT_UNREAD_NUDGE_INTERVAL_MS = 6500;
export const BOT_TRANSITION_DURATION_MS = 320;

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpBotPose(from: BotPose, to: BotPose, t: number): BotPose {
  const k = clamp01(t);
  return {
    headYaw: lerp(from.headYaw, to.headYaw, k),
    headPitch: lerp(from.headPitch, to.headPitch, k),
    headRoll: lerp(from.headRoll, to.headRoll, k),
    bobY: lerp(from.bobY, to.bobY, k),
    scaleX: lerp(from.scaleX, to.scaleX, k),
    scaleY: lerp(from.scaleY, to.scaleY, k),
    lookX: lerp(from.lookX, to.lookX, k),
    lookY: lerp(from.lookY, to.lookY, k),
    blink: lerp(from.blink, to.blink, k),
    glowPulse: lerp(from.glowPulse, to.glowPulse, k),
    smile: lerp(from.smile, to.smile, k),
    unreadTint: lerp(from.unreadTint, to.unreadTint, k),
  };
}

function blinkEnvelope(t: number, start: number, peak: number, end: number): number {
  if (t <= start || t >= end) return 0;
  if (t < peak) {
    return smoothstep(start, peak, t);
  }
  return 1 - smoothstep(peak, end, t);
}

interface Keyframe {
  readonly t: number;
  readonly x: number;
  readonly y: number;
}

const WORKING_GAZE_KEYS: readonly Keyframe[] = [
  { t: 0.0, x: 0.0, y: 0.0 },
  { t: 0.18, x: -0.82, y: 0.1 },
  { t: 0.34, x: -0.76, y: 0.14 },
  { t: 0.56, x: 0.82, y: 0.08 },
  { t: 0.72, x: 0.7, y: -0.08 },
  { t: 0.86, x: -0.26, y: 0.42 },
  { t: 1.0, x: 0.0, y: 0.0 },
];

function sampleGaze(phase: number): { x: number; y: number } {
  const p = ((phase % 1) + 1) % 1;
  for (let i = 0; i < WORKING_GAZE_KEYS.length - 1; i++) {
    const a = WORKING_GAZE_KEYS[i]!;
    const b = WORKING_GAZE_KEYS[i + 1]!;
    if (p >= a.t && p <= b.t) {
      const local = smoothstep(a.t, b.t, p);
      return {
        x: lerp(a.x, b.x, local),
        y: lerp(a.y, b.y, local),
      };
    }
  }
  return { x: 0, y: 0 };
}

/**
 * Playful living greeting choreography on hover/tap:
 * perky hop + curious head tilt -> crisp greeting blink + glow lift ->
 * gentle counter-tilt -> elastic settle back to resting pose.
 */
export function evaluateBotGreetPose(
  elapsedMs: number,
  unread = false,
): { pose: BotPose; done: boolean } {
  const rest = unread ? UNREAD_REST_BOT_POSE : NEUTRAL_BOT_POSE;
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { pose: rest, done: false };
  }
  if (elapsedMs >= BOT_GREET_DURATION_MS) {
    return { pose: rest, done: true };
  }

  const p = elapsedMs / BOT_GREET_DURATION_MS;
  const hopRise = smoothstep(0.0, 0.22, p);
  const hopFall = 1 - smoothstep(0.28, 0.76, p);
  const settleWave = Math.sin(clamp01((p - 0.68) / 0.32) * Math.PI * 2) * (1 - p) * 0.012;
  const bobY = hopRise * hopFall * 0.072 + settleWave;

  // Volume-preserving squash & stretch coupled with launch and landing.
  const launchStretch = Math.sin(clamp01(p / 0.24) * Math.PI) * 0.048;
  const landSquash = Math.sin(clamp01((p - 0.56) / 0.26) * Math.PI) * 0.036;
  const scaleY = 1 + launchStretch - landSquash;
  const scaleX = 1 - launchStretch * 0.65 + landSquash * 0.72;

  // Affectionate curious tilt (-0.14 rad) followed by a playful counter-tilt (+0.055 rad).
  const firstTilt = smoothstep(0.0, 0.22, p) * (1 - smoothstep(0.32, 0.56, p));
  const counterTilt = smoothstep(0.38, 0.58, p) * (1 - smoothstep(0.68, 0.96, p));
  const restRoll = unread ? lerp(rest.headRoll, 0, firstTilt + counterTilt * 0.5) : 0;
  const headRoll = restRoll - 0.14 * firstTilt + 0.055 * counterTilt;

  const pitchUp = smoothstep(0.02, 0.22, p) * (1 - smoothstep(0.42, 0.78, p));
  const headPitch = lerp(rest.headPitch, 0.085 + rest.headPitch * 0.4, pitchUp);

  const yawSweep =
    rest.headYaw +
    smoothstep(0.0, 0.2, p) * (1 - smoothstep(0.38, 0.72, p)) * 0.14 -
    smoothstep(0.45, 0.68, p) * (1 - smoothstep(0.75, 1.0, p)) * 0.05;

  const glanceEnvelope = smoothstep(0.06, 0.22, p) * (1 - smoothstep(0.48, 0.78, p));
  const lookX = lerp(rest.lookX, 0.28, glanceEnvelope);
  const lookY = lerp(rest.lookY, 0.24, glanceEnvelope);

  const blink = unread ? 0 : blinkEnvelope(p, 0.24, 0.305, 0.385);
  const glowPulse = clamp01(
    rest.glowPulse + smoothstep(0.04, 0.24, p) * (1 - smoothstep(0.42, 0.92, p)) * 0.85,
  );

  return {
    done: false,
    pose: {
      headYaw: yawSweep,
      headPitch,
      headRoll,
      bobY,
      scaleX,
      scaleY,
      lookX,
      lookY,
      blink,
      glowPulse,
      smile: unread ? 1 : 0,
      unreadTint: unread ? 1 : 0,
    },
  };
}

/**
 * One-shot cheerful hop when new unread replies arrive while away from Butler,
 * settling seamlessly into the smiling unread rest pose.
 */
export function evaluateBotUnreadAlertPose(elapsedMs: number): { pose: BotPose; done: boolean } {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { pose: NEUTRAL_BOT_POSE, done: false };
  }
  if (elapsedMs >= BOT_UNREAD_ALERT_DURATION_MS) {
    return { pose: UNREAD_REST_BOT_POSE, done: true };
  }

  const p = elapsedMs / BOT_UNREAD_ALERT_DURATION_MS;
  const moodIn = smoothstep(0.0, 0.32, p);
  const hopRise = smoothstep(0.0, 0.26, p);
  const hopFall = 1 - smoothstep(0.32, 0.82, p);
  const bounce = Math.sin(clamp01((p - 0.66) / 0.34) * Math.PI * 2) * (1 - p) * 0.015;
  const bobY = hopRise * hopFall * 0.088 + bounce;

  const launchStretch = Math.sin(clamp01(p / 0.28) * Math.PI) * 0.052;
  const landSquash = Math.sin(clamp01((p - 0.56) / 0.28) * Math.PI) * 0.04;
  const scaleY = 1 + launchStretch - landSquash;
  const scaleX = 1 - launchStretch * 0.62 + landSquash * 0.7;

  const tiltWave = Math.sin(clamp01(p / 0.6) * Math.PI) * -0.055;
  const headRoll = lerp(0, UNREAD_REST_BOT_POSE.headRoll, moodIn) + tiltWave;
  const headYaw = lerp(0, UNREAD_REST_BOT_POSE.headYaw, moodIn);
  const headPitch = lerp(0, UNREAD_REST_BOT_POSE.headPitch, moodIn);
  const lookX = lerp(0, UNREAD_REST_BOT_POSE.lookX, moodIn);
  const lookY = lerp(0, UNREAD_REST_BOT_POSE.lookY, moodIn);
  const glowPeak = Math.sin(clamp01(p / 0.75) * Math.PI) * 0.28;
  const glowPulse = clamp01(lerp(0, UNREAD_REST_BOT_POSE.glowPulse, moodIn) + glowPeak);

  return {
    done: false,
    pose: {
      headYaw,
      headPitch,
      headRoll,
      bobY,
      scaleX,
      scaleY,
      lookX,
      lookY,
      blink: 0,
      glowPulse,
      smile: moodIn,
      unreadTint: moodIn,
    },
  };
}

/**
 * Gentle intermittent reminder peek/hop while unread and resting,
 * anchored at UNREAD_REST_BOT_POSE so sleep transitions stay seamless.
 */
export function evaluateBotUnreadNudgePose(elapsedMs: number): { pose: BotPose; done: boolean } {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { pose: UNREAD_REST_BOT_POSE, done: false };
  }
  if (elapsedMs >= BOT_UNREAD_NUDGE_DURATION_MS) {
    return { pose: UNREAD_REST_BOT_POSE, done: true };
  }

  const p = elapsedMs / BOT_UNREAD_NUDGE_DURATION_MS;
  const hopRise = smoothstep(0.0, 0.28, p);
  const hopFall = 1 - smoothstep(0.32, 0.8, p);
  const settle = Math.sin(clamp01((p - 0.68) / 0.32) * Math.PI * 2) * (1 - p) * 0.009;
  const bobY = hopRise * hopFall * 0.056 + settle;

  const launchStretch = Math.sin(clamp01(p / 0.28) * Math.PI) * 0.036;
  const landSquash = Math.sin(clamp01((p - 0.56) / 0.28) * Math.PI) * 0.028;
  const scaleY = 1 + launchStretch - landSquash;
  const scaleX = 1 - launchStretch * 0.65 + landSquash * 0.72;

  const peekTilt =
    Math.sin(clamp01(p / 0.78) * Math.PI * 1.5) * (1 - smoothstep(0.55, 1.0, p)) * 0.09;
  const peekLift = Math.sin(clamp01(p / 0.72) * Math.PI);
  const headRoll = UNREAD_REST_BOT_POSE.headRoll + peekTilt;
  const headPitch = UNREAD_REST_BOT_POSE.headPitch + peekLift * 0.045;
  const headYaw = UNREAD_REST_BOT_POSE.headYaw + Math.sin(p * Math.PI) * 0.06;
  const lookX = UNREAD_REST_BOT_POSE.lookX + Math.sin(p * Math.PI) * 0.12;
  const lookY = UNREAD_REST_BOT_POSE.lookY + peekLift * 0.08;
  const glowPulse = clamp01(UNREAD_REST_BOT_POSE.glowPulse + Math.sin(p * Math.PI) * 0.28);

  return {
    done: false,
    pose: {
      headYaw,
      headPitch,
      headRoll,
      bobY,
      scaleX,
      scaleY,
      lookX,
      lookY,
      blink: 0,
      glowPulse,
      smile: 1,
      unreadTint: 1,
    },
  };
}

/**
 * Continuous organic thinking/scanning cycle while the Bot is actively executing:
 * weightless breathing hover, scanning gaze with coupled head follow, natural blinks
 * (including an occasional crisp double-blink), and soft violet aura breathing.
 */
export function evaluateBotWorkingPose(elapsedMs: number): BotPose {
  const sec = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0) / 1000;
  const bobY = Math.sin(sec * 3.2) * 0.068;
  const breath = Math.sin(sec * 3.2 - 0.55) * 0.036;
  const scaleY = 1 + breath;
  const scaleX = 1 - breath * 0.75;

  const gaze = sampleGaze(sec / 2.4);
  const headYaw = gaze.x * 0.28;
  const headPitch = gaze.y * 0.18 + Math.sin(sec * 2.1) * 0.04;
  const headRoll = -gaze.x * 0.135 + Math.sin(sec * 1.6) * 0.045;

  // Periodic natural blink (~2.0s) + occasional crisp double-blink (~4.8s).
  const singlePhase = (sec % 2.0) / 2.0;
  const singleBlink = blinkEnvelope(singlePhase, 0.76, 0.8, 0.84);
  const doubleCycle = (sec % 4.8) / 4.8;
  const doubleBlink = Math.max(
    blinkEnvelope(doubleCycle, 0.83, 0.848, 0.868),
    blinkEnvelope(doubleCycle, 0.885, 0.902, 0.922),
  );
  const blink = Math.max(singleBlink, doubleBlink);

  const glowPulse = 0.35 + (Math.sin(sec * 3.8) * 0.5 + 0.5) * 0.65;

  return {
    headYaw,
    headPitch,
    headRoll,
    bobY,
    scaleX,
    scaleY,
    lookX: gaze.x,
    lookY: gaze.y,
    blink,
    glowPulse,
    smile: 0,
    unreadTint: 0,
  };
}

/**
 * Brief completion nod & satisfied blink when transitioning from working -> idle.
 */
export function evaluateBotSettlePose(elapsedMs: number): { pose: BotPose; done: boolean } {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { pose: NEUTRAL_BOT_POSE, done: false };
  }
  if (elapsedMs >= BOT_SETTLE_DURATION_MS) {
    return { pose: NEUTRAL_BOT_POSE, done: true };
  }

  const p = elapsedMs / BOT_SETTLE_DURATION_MS;
  const nod = Math.sin(clamp01(p / 0.72) * Math.PI);
  const blink = blinkEnvelope(p, 0.16, 0.3, 0.48);
  const bobY = -Math.sin(p * Math.PI) * 0.022;
  const squash = Math.sin(p * Math.PI) * 0.026;

  return {
    done: false,
    pose: {
      headYaw: 0,
      headPitch: -0.14 * nod,
      headRoll: 0,
      bobY,
      scaleX: 1 + squash * 0.65,
      scaleY: 1 - squash,
      lookX: 0,
      lookY: -0.12 * nod,
      blink,
      glowPulse: (1 - p) * 0.45,
      smile: 0,
      unreadTint: 0,
    },
  };
}

/**
 * Playful tap-triggered hop & happy curved-eye smile while keeping the signature violet body tint.
 */
export function evaluateBotPlayfulHopPose(elapsedMs: number): { pose: BotPose; done: boolean } {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { pose: NEUTRAL_BOT_POSE, done: false };
  }
  if (elapsedMs >= BOT_GREET_DURATION_MS) {
    return { pose: NEUTRAL_BOT_POSE, done: true };
  }

  const p = elapsedMs / BOT_GREET_DURATION_MS;
  const hopRise = smoothstep(0.0, 0.24, p);
  const hopFall = 1 - smoothstep(0.3, 0.78, p);
  const bounce = Math.sin(clamp01((p - 0.66) / 0.34) * Math.PI * 2) * (1 - p) * 0.015;
  const bobY = hopRise * hopFall * 0.095 + bounce;

  const launchStretch = Math.sin(clamp01(p / 0.26) * Math.PI) * 0.056;
  const landSquash = Math.sin(clamp01((p - 0.56) / 0.26) * Math.PI) * 0.044;
  const scaleY = 1 + launchStretch - landSquash;
  const scaleX = 1 - launchStretch * 0.66 + landSquash * 0.74;

  const tiltA = smoothstep(0.0, 0.22, p) * (1 - smoothstep(0.36, 0.62, p));
  const tiltB = smoothstep(0.42, 0.64, p) * (1 - smoothstep(0.72, 0.98, p));
  const headRoll = -0.15 * tiltA + 0.075 * tiltB;
  const headPitch = smoothstep(0.02, 0.24, p) * (1 - smoothstep(0.48, 0.86, p)) * 0.09;
  const headYaw = smoothstep(0.0, 0.2, p) * (1 - smoothstep(0.46, 0.78, p)) * 0.12;
  const smile = smoothstep(0.06, 0.2, p) * (1 - smoothstep(0.7, 0.96, p));
  const glowPulse = clamp01(
    0.25 + smoothstep(0.04, 0.26, p) * (1 - smoothstep(0.46, 0.94, p)) * 0.75,
  );

  return {
    done: false,
    pose: {
      headYaw,
      headPitch,
      headRoll,
      bobY,
      scaleX,
      scaleY,
      lookX: headYaw * 1.4,
      lookY: headPitch * 1.6,
      blink: 0,
      glowPulse,
      smile,
      unreadTint: 0,
    },
  };
}
