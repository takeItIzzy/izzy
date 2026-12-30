import { describe, expect, it } from 'vitest';
import {
  BOT_GREET_DURATION_MS,
  BOT_SETTLE_DURATION_MS,
  BOT_UNREAD_ALERT_DURATION_MS,
  BOT_UNREAD_NUDGE_DURATION_MS,
  evaluateBotGreetPose,
  evaluateBotSettlePose,
  evaluateBotUnreadAlertPose,
  evaluateBotUnreadNudgePose,
  evaluateBotWorkingPose,
  lerpBotPose,
  NEUTRAL_BOT_POSE,
  UNREAD_REST_BOT_POSE,
  type BotPose,
} from '../botMotion';

function expectFiniteBoundedPose(pose: BotPose): void {
  for (const [key, value] of Object.entries(pose)) {
    expect(Number.isFinite(value), `${key} must be finite`).toBe(true);
  }
  expect(pose.blink).toBeGreaterThanOrEqual(0);
  expect(pose.blink).toBeLessThanOrEqual(1);
  expect(pose.scaleX).toBeGreaterThan(0.8);
  expect(pose.scaleX).toBeLessThan(1.2);
  expect(pose.scaleY).toBeGreaterThan(0.8);
  expect(pose.scaleY).toBeLessThan(1.2);
  expect(Math.abs(pose.headRoll)).toBeLessThan(0.35);
  expect(Math.abs(pose.headYaw)).toBeLessThan(0.4);
  expect(Math.abs(pose.headPitch)).toBeLessThan(0.3);
  expect(Math.abs(pose.lookX)).toBeLessThanOrEqual(1);
  expect(Math.abs(pose.lookY)).toBeLessThanOrEqual(1);
  expect(pose.glowPulse).toBeGreaterThanOrEqual(0);
  expect(pose.glowPulse).toBeLessThanOrEqual(1);
  expect(pose.smile).toBeGreaterThanOrEqual(0);
  expect(pose.smile).toBeLessThanOrEqual(1);
  expect(pose.unreadTint).toBeGreaterThanOrEqual(0);
  expect(pose.unreadTint).toBeLessThanOrEqual(1);
}

describe('botMotion', () => {
  it('produces a lively hop, head tilt, and greeting blink before settling neutrally', () => {
    let maxBob = 0;
    let maxAbsRoll = 0;
    let maxBlink = 0;

    for (let t = 0; t < BOT_GREET_DURATION_MS; t += 25) {
      const { pose, done } = evaluateBotGreetPose(t);
      expect(done).toBe(false);
      expectFiniteBoundedPose(pose);
      maxBob = Math.max(maxBob, pose.bobY);
      maxAbsRoll = Math.max(maxAbsRoll, Math.abs(pose.headRoll));
      maxBlink = Math.max(maxBlink, pose.blink);
    }

    expect(maxBob).toBeGreaterThan(0.04);
    expect(maxAbsRoll).toBeGreaterThan(0.1);
    expect(maxBlink).toBeGreaterThan(0.85);

    const end = evaluateBotGreetPose(BOT_GREET_DURATION_MS);
    expect(end.done).toBe(true);
    expect(end.pose).toEqual(NEUTRAL_BOT_POSE);
  });

  it('produces bounded scanning gaze, breathing hover, and periodic blinks while working', () => {
    let minLookX = Infinity;
    let maxLookX = -Infinity;
    let minBob = Infinity;
    let maxBob = -Infinity;
    let maxBlink = 0;

    for (let t = 0; t <= 6000; t += 40) {
      const pose = evaluateBotWorkingPose(t);
      expectFiniteBoundedPose(pose);
      minLookX = Math.min(minLookX, pose.lookX);
      maxLookX = Math.max(maxLookX, pose.lookX);
      minBob = Math.min(minBob, pose.bobY);
      maxBob = Math.max(maxBob, pose.bobY);
      maxBlink = Math.max(maxBlink, pose.blink);
    }

    expect(minLookX).toBeLessThan(-0.4);
    expect(maxLookX).toBeGreaterThan(0.4);
    expect(maxBob - minBob).toBeGreaterThan(0.06);
    expect(maxBlink).toBeGreaterThan(0.75);
  });

  it('completes a smooth nod settle back to neutral pose', () => {
    let minPitch = 0;
    for (let t = 0; t < BOT_SETTLE_DURATION_MS; t += 20) {
      const { pose, done } = evaluateBotSettlePose(t);
      expect(done).toBe(false);
      expectFiniteBoundedPose(pose);
      minPitch = Math.min(minPitch, pose.headPitch);
    }
    expect(minPitch).toBeLessThan(-0.1);

    const end = evaluateBotSettlePose(BOT_SETTLE_DURATION_MS);
    expect(end.done).toBe(true);
    expect(end.pose).toEqual(NEUTRAL_BOT_POSE);
  });

  it('hops cheerfully and settles into warm smiling UNREAD_REST_BOT_POSE on unread alert', () => {
    let maxBob = 0;
    for (let t = 0; t < BOT_UNREAD_ALERT_DURATION_MS; t += 25) {
      const { pose, done } = evaluateBotUnreadAlertPose(t);
      expect(done).toBe(false);
      expectFiniteBoundedPose(pose);
      maxBob = Math.max(maxBob, pose.bobY);
    }
    expect(maxBob).toBeGreaterThan(0.05);

    const end = evaluateBotUnreadAlertPose(BOT_UNREAD_ALERT_DURATION_MS);
    expect(end.done).toBe(true);
    expect(end.pose).toEqual(UNREAD_REST_BOT_POSE);
    expect(end.pose.smile).toBe(1);
    expect(end.pose.unreadTint).toBe(1);
  });

  it('preserves smile and unreadTint throughout hover greeting when unread is true', () => {
    for (let t = 1; t < BOT_GREET_DURATION_MS; t += 40) {
      const { pose, done } = evaluateBotGreetPose(t, true);
      expect(done).toBe(false);
      expectFiniteBoundedPose(pose);
      expect(pose.smile).toBe(1);
      expect(pose.unreadTint).toBe(1);
    }
    const end = evaluateBotGreetPose(BOT_GREET_DURATION_MS, true);
    expect(end.done).toBe(true);
    expect(end.pose).toEqual(UNREAD_REST_BOT_POSE);
  });

  it('plays a gentle unread reminder nudge while preserving smile and unreadTint', () => {
    let maxBob = 0;
    for (let t = 1; t < BOT_UNREAD_NUDGE_DURATION_MS; t += 25) {
      const { pose, done } = evaluateBotUnreadNudgePose(t);
      expect(done).toBe(false);
      expectFiniteBoundedPose(pose);
      expect(pose.smile).toBe(1);
      expect(pose.unreadTint).toBe(1);
      maxBob = Math.max(maxBob, pose.bobY);
    }
    expect(maxBob).toBeGreaterThan(0.03);
    expect(maxBob).toBeLessThan(0.075);

    const end = evaluateBotUnreadNudgePose(BOT_UNREAD_NUDGE_DURATION_MS);
    expect(end.done).toBe(true);
    expect(end.pose).toEqual(UNREAD_REST_BOT_POSE);
  });

  it('interpolates all pose scalars cleanly across endpoints and midpoint with lerpBotPose', () => {
    expect(lerpBotPose(NEUTRAL_BOT_POSE, UNREAD_REST_BOT_POSE, 0)).toEqual(NEUTRAL_BOT_POSE);
    expect(lerpBotPose(NEUTRAL_BOT_POSE, UNREAD_REST_BOT_POSE, 1)).toEqual(UNREAD_REST_BOT_POSE);
    expect(lerpBotPose(NEUTRAL_BOT_POSE, UNREAD_REST_BOT_POSE, -0.5)).toEqual(NEUTRAL_BOT_POSE);
    expect(lerpBotPose(NEUTRAL_BOT_POSE, UNREAD_REST_BOT_POSE, 1.5)).toEqual(UNREAD_REST_BOT_POSE);

    const mid = lerpBotPose(NEUTRAL_BOT_POSE, UNREAD_REST_BOT_POSE, 0.5);
    expectFiniteBoundedPose(mid);
    expect(mid.smile).toBeCloseTo(0.5);
    expect(mid.unreadTint).toBeCloseTo(0.5);
    expect(mid.headRoll).toBeCloseTo(UNREAD_REST_BOT_POSE.headRoll / 2);
  });
});
