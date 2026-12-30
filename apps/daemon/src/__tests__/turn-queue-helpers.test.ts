import type { TurnUserMessage } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { buildTurnMessagePayload } from '../sessions/turnQueueHelpers';

function makeMsg(overrides: Partial<TurnUserMessage>): TurnUserMessage {
  return {
    text: 'hello',
    attachments: [],
    ...overrides,
  };
}

describe('buildTurnMessagePayload mixed origin handling', () => {
  it('keeps turn-level origin undefined when human and subworkflow_wakeup messages are merged', () => {
    const wakeupOrigin = {
      kind: 'subworkflow_wakeup' as const,
      label: 'Frontend · 已完成',
      childRunId: 'wfr_child',
      childRunName: 'Frontend',
      completedExitId: null,
      outcome: 'completed' as const,
    };

    const humanFirst = buildTurnMessagePayload([
      makeMsg({ text: 'Human note' }),
      makeMsg({ text: '[Subworkflow Wakeup]', origin: wakeupOrigin }),
    ]);
    expect(humanFirst.origin).toBeUndefined();
    expect(humanFirst.userMessages).toHaveLength(2);
    expect(humanFirst.userMessages?.[0]?.origin).toBeUndefined();
    expect(humanFirst.userMessages?.[1]?.origin).toEqual(wakeupOrigin);

    const wakeupFirst = buildTurnMessagePayload([
      makeMsg({ text: '[Subworkflow Wakeup]', origin: wakeupOrigin }),
      makeMsg({ text: 'Human follow-up' }),
    ]);
    expect(wakeupFirst.origin).toBeUndefined();
    expect(wakeupFirst.userMessages).toHaveLength(2);
    expect(wakeupFirst.userMessages?.[0]?.origin).toEqual(wakeupOrigin);
    expect(wakeupFirst.userMessages?.[1]?.origin).toBeUndefined();
  });

  it('hoists origin and originSessionId only when every segment shares the exact same value', () => {
    const originA = {
      kind: 'session_message' as const,
      label: 'Reviewer',
      sourceSessionId: 'ses_rev',
    };
    const originB = {
      kind: 'session_message' as const,
      label: 'Planner',
      sourceSessionId: 'ses_plan',
    };

    const shared = buildTurnMessagePayload([
      makeMsg({ text: 'Part 1', origin: originA, originSessionId: 'ses_rev' }),
      makeMsg({ text: 'Part 2', origin: originA, originSessionId: 'ses_rev' }),
    ]);
    expect(shared.origin).toEqual(originA);
    expect(shared.originSessionId).toBe('ses_rev');

    const mixedOrigin = buildTurnMessagePayload([
      makeMsg({ text: 'Part 1', origin: originA, originSessionId: 'ses_rev' }),
      makeMsg({ text: 'Part 2', origin: originB, originSessionId: 'ses_plan' }),
    ]);
    expect(mixedOrigin.origin).toBeUndefined();
    expect(mixedOrigin.originSessionId).toBeUndefined();

    const mixedOriginSessionId = buildTurnMessagePayload([
      makeMsg({ text: 'Part 1', originSessionId: 'ses_rev' }),
      makeMsg({ text: 'Part 2' }),
    ]);
    expect(mixedOriginSessionId.originSessionId).toBeUndefined();
  });
});
