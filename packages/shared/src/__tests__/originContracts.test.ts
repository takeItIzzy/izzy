import { describe, expect, it } from 'vitest';
import {
  MessageOriginSchema,
  TurnSchema,
  resolveEffectiveMessageOrigin,
} from '../index';

describe('System-wide MessageOrigin contracts', () => {
  it('validates all four MessageOrigin variants', () => {
    expect(
      MessageOriginSchema.parse({
        kind: 'butler_dispatch',
        label: '管家派发',
        butlerEntryId: 'btl_1',
      }).kind,
    ).toBe('butler_dispatch');

    expect(
      MessageOriginSchema.parse({
        kind: 'session_message',
        label: '侧边讨论',
        sourceSessionId: 'ses_side_1',
      }).kind,
    ).toBe('session_message');

    expect(
      MessageOriginSchema.parse({
        kind: 'workflow_handoff',
        label: '方案定稿',
        sourceRunId: 'wfr_1',
        sourceNodeId: 'n_plan',
        sourceSessionId: 'ses_1',
        edgeId: 'e_1',
      }).kind,
    ).toBe('workflow_handoff');

    expect(
      MessageOriginSchema.parse({
        kind: 'subworkflow_wakeup',
        label: '前端三步开发',
        childRunId: 'wfr_child',
        childRunName: '前端三步开发',
        completedExitId: 'exit_pass',
        outcome: 'completed',
      }).kind,
    ).toBe('subworkflow_wakeup');
  });

  it('falls back legacy originSessionId to session_message and prioritizes explicit origin', () => {
    const legacy = resolveEffectiveMessageOrigin(
      { originSessionId: 'ses_old' },
      (id) => (id === 'ses_old' ? '方案侧聊' : undefined),
    );
    expect(legacy).toEqual({
      kind: 'session_message',
      sourceSessionId: 'ses_old',
      label: '方案侧聊',
    });

    const fallbackLabel = resolveEffectiveMessageOrigin({ originSessionId: 'ses_missing' });
    expect(fallbackLabel).toEqual({
      kind: 'session_message',
      sourceSessionId: 'ses_missing',
      label: '来自侧边会话',
    });

    const explicit = resolveEffectiveMessageOrigin({
      originSessionId: 'ses_old',
      origin: { kind: 'butler_dispatch', label: '管家派发' },
    });
    expect(explicit).toEqual({ kind: 'butler_dispatch', label: '管家派发' });
    expect(resolveEffectiveMessageOrigin({})).toBeNull();
  });

  it('accepts optional origin on TurnSchema alongside legacy originSessionId', () => {
    const parsed = TurnSchema.parse({
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: '继续',
      userAttachments: [],
      originSessionId: 'ses_0',
      origin: {
        kind: 'workflow_handoff',
        label: '方案讨论',
        sourceRunId: 'wfr_1',
        sourceNodeId: 'n_plan',
      },
      provider: 'codex',
      modelId: 'gpt-5.3-codex',
      thinkingLevel: 'high',
      status: 'completed',
      items: [],
      createdAt: 1_760_000_000_000,
    });
    expect(parsed.origin?.kind).toBe('workflow_handoff');
    expect(parsed.originSessionId).toBe('ses_0');
  });
});
