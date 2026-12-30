import { describe, expect, it } from 'vitest';
import {
  applyBotTargetFlags,
  createInitialBotAnimState,
  shouldScheduleUnreadNudge,
  stepBotAnimation,
  triggerBotGreetState,
  triggerBotUnreadNudgeState,
} from '../badgeBotController';
import {
  BOT_GREET_DURATION_MS,
  BOT_TRANSITION_DURATION_MS,
  BOT_UNREAD_ALERT_DURATION_MS,
  BOT_UNREAD_NUDGE_DURATION_MS,
  NEUTRAL_BOT_POSE,
  UNREAD_REST_BOT_POSE,
} from '../botMotion';

describe('badgeBotController unread nudge lifecycle', () => {
  it('transitions unread on -> unread_alert -> unread_rest and enables nudge scheduling', () => {
    const state = createInitialBotAnimState(false, false);
    expect(shouldScheduleUnreadNudge(state)).toBe(false);

    const res = applyBotTargetFlags(state, false, true, {
      now: 100,
      reduced: false,
      hidden: false,
    });
    expect(res).toEqual({ needsLoop: true, needsRender: false });
    expect(state.mode).toBe('unread_alert');
    expect(shouldScheduleUnreadNudge(state)).toBe(false);

    const moreMid = stepBotAnimation(state, 100 + BOT_UNREAD_ALERT_DURATION_MS / 2, false);
    expect(moreMid).toBe(true);
    expect(state.mode).toBe('unread_alert');

    const moreEnd = stepBotAnimation(state, 100 + BOT_UNREAD_ALERT_DURATION_MS, false);
    expect(moreEnd).toBe(false);
    expect(state.mode).toBe('unread_rest');
    expect(state.pose).toEqual(UNREAD_REST_BOT_POSE);
    expect(shouldScheduleUnreadNudge(state)).toBe(true);
  });

  it('triggers unread_nudge only from unread_rest and returns to unread_rest on completion', () => {
    const state = createInitialBotAnimState(false, true);
    expect(shouldScheduleUnreadNudge(state)).toBe(true);

    expect(triggerBotUnreadNudgeState(state, 500)).toBe(true);
    expect(state.mode).toBe('unread_nudge');
    expect(shouldScheduleUnreadNudge(state)).toBe(false);

    const dup = applyBotTargetFlags(state, false, true, {
      now: 600,
      reduced: false,
      hidden: false,
    });
    expect(dup).toEqual({ needsLoop: false, needsRender: false });
    expect(state.mode).toBe('unread_nudge');

    expect(stepBotAnimation(state, 500 + BOT_UNREAD_NUDGE_DURATION_MS, false)).toBe(false);
    expect(state.mode).toBe('unread_rest');
    expect(state.pose).toEqual(UNREAD_REST_BOT_POSE);
    expect(shouldScheduleUnreadNudge(state)).toBe(true);

    // Must not trigger during greet or working or when unread is false.
    expect(triggerBotGreetState(state, 1000)).toBe(true);
    expect(triggerBotUnreadNudgeState(state, 1050)).toBe(false);

    applyBotTargetFlags(state, true, true, { now: 1200, reduced: false, hidden: false });
    expect(triggerBotUnreadNudgeState(state, 1250)).toBe(false);

    const idleState = createInitialBotAnimState(false, false);
    expect(triggerBotUnreadNudgeState(idleState, 1250)).toBe(false);
  });

  it('smoothly clears unread via unread_clear when motion is enabled, and snaps when reduced or hidden', () => {
    const state = createInitialBotAnimState(false, true);
    expect(triggerBotUnreadNudgeState(state, 200)).toBe(true);

    const res = applyBotTargetFlags(state, false, false, {
      now: 400,
      reduced: false,
      hidden: false,
    });
    expect(res).toEqual({ needsLoop: true, needsRender: false });
    expect(state.mode).toBe('unread_clear');
    expect(shouldScheduleUnreadNudge(state)).toBe(false);

    const midMore = stepBotAnimation(state, 400 + BOT_TRANSITION_DURATION_MS / 2, false);
    expect(midMore).toBe(true);
    expect(state.pose.smile).toBeGreaterThan(0);
    expect(state.pose.smile).toBeLessThan(1);
    expect(state.pose.unreadTint).toBeGreaterThan(0);
    expect(state.pose.unreadTint).toBeLessThan(1);

    const endMore = stepBotAnimation(state, 400 + BOT_TRANSITION_DURATION_MS, false);
    expect(endMore).toBe(false);
    expect(state.mode).toBe('idle');
    expect(state.pose).toEqual(NEUTRAL_BOT_POSE);

    // Reduced motion and hidden tab snap immediately without loop.
    const reducedState = createInitialBotAnimState(false, true);
    const reducedRes = applyBotTargetFlags(reducedState, false, false, {
      now: 100,
      reduced: true,
      hidden: false,
    });
    expect(reducedRes).toEqual({ needsLoop: false, needsRender: true });
    expect(reducedState.mode).toBe('idle');
    expect(reducedState.pose).toEqual(NEUTRAL_BOT_POSE);

    const hiddenState = createInitialBotAnimState(false, true);
    const hiddenRes = applyBotTargetFlags(hiddenState, false, false, {
      now: 100,
      reduced: false,
      hidden: true,
    });
    expect(hiddenRes).toEqual({ needsLoop: false, needsRender: true });
    expect(hiddenState.mode).toBe('idle');
    expect(hiddenState.pose).toEqual(NEUTRAL_BOT_POSE);
  });

  it('blends unread -> working smoothly and clears unread mid-greet without killing the hop', () => {
    const workingState = createInitialBotAnimState(false, true);
    const wRes = applyBotTargetFlags(workingState, true, true, {
      now: 100,
      reduced: false,
      hidden: false,
    });
    expect(wRes).toEqual({ needsLoop: true, needsRender: false });
    expect(stepBotAnimation(workingState, 100 + BOT_TRANSITION_DURATION_MS / 2, false)).toBe(true);
    expect(workingState.pose.smile).toBeGreaterThan(0);
    expect(workingState.pose.smile).toBeLessThan(1);
    expect(workingState.pose.unreadTint).toBeGreaterThan(0);
    expect(workingState.pose.unreadTint).toBeLessThan(1);

    expect(stepBotAnimation(workingState, 100 + BOT_TRANSITION_DURATION_MS, false)).toBe(true);
    expect(workingState.pose.smile).toBe(0);
    expect(workingState.pose.unreadTint).toBe(0);

    // Clearing unread mid-greet keeps greet alive while fading smile & unreadTint smoothly.
    const greetState = createInitialBotAnimState(false, true);
    expect(triggerBotGreetState(greetState, 0)).toBe(true);
    expect(stepBotAnimation(greetState, 120, false)).toBe(true);
    expect(greetState.pose.smile).toBe(1);

    const clearRes = applyBotTargetFlags(greetState, false, false, {
      now: 200,
      reduced: false,
      hidden: false,
    });
    expect(clearRes).toEqual({ needsLoop: true, needsRender: false });
    expect(greetState.mode).toBe('greet');
    expect(stepBotAnimation(greetState, 200 + BOT_TRANSITION_DURATION_MS / 2, false)).toBe(true);
    expect(greetState.pose.smile).toBeGreaterThan(0);
    expect(greetState.pose.smile).toBeLessThan(1);
    expect(greetState.pose.unreadTint).toBeGreaterThan(0);
    expect(greetState.pose.unreadTint).toBeLessThan(1);

    expect(stepBotAnimation(greetState, BOT_GREET_DURATION_MS, false)).toBe(false);
    expect(greetState.mode).toBe('idle');
    expect(greetState.pose).toEqual(NEUTRAL_BOT_POSE);
  });

  it('enters unread_rest immediately without loop when prefers-reduced-motion is enabled', () => {
    const state = createInitialBotAnimState(false, false);
    const res = applyBotTargetFlags(state, false, true, {
      now: 100,
      reduced: true,
      hidden: false,
    });
    expect(res).toEqual({ needsLoop: false, needsRender: true });
    expect(state.mode).toBe('unread_rest');
    expect(state.pose).toEqual(UNREAD_REST_BOT_POSE);
  });
});
