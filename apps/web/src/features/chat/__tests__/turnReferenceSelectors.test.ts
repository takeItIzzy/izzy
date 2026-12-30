import type { Session, Turn, WorkflowRun } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  collectTurnReferenceIds,
  EMPTY_SESSIONS,
  EMPTY_WORKFLOW_RUNS,
  selectReferencedSessions,
  selectReferencedWorkflowRuns,
} from '../turnReferenceSelectors';

function makeTurn(overrides: Partial<Turn> = {}): Turn {
  return {
    id: 'trn_1',
    sessionId: 'ses_main',
    seq: 1,
    userText: 'hello',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'completed',
    items: [],
    createdAt: 1,
    completedAt: 2,
    ...overrides,
  };
}

function makeSession(id: string): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount: 1,
    openedAt: 1,
    createdAt: 1,
    updatedAt: 1,
  };
}

function makeRun(id: string): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: 'tpl_1',
    name: `Run ${id}`,
    status: 'completed',
    nodes: [],
    edges: [],
    createdAt: 1,
    updatedAt: 1,
  } as unknown as WorkflowRun;
}

describe('turnReferenceSelectors', () => {
  it('returns stable empty singletons when a turn has no origin or wakeup references', () => {
    const turn = makeTurn();
    const ids = collectTurnReferenceIds(turn);
    expect(ids.originSessionIds).toEqual([]);
    expect(ids.wakeupChildRunIds).toEqual([]);
    expect(
      selectReferencedSessions({ ses_other: makeSession('ses_other') }, ids.originSessionIds),
    ).toBe(EMPTY_SESSIONS);
    expect(
      selectReferencedWorkflowRuns({ wfr_other: makeRun('wfr_other') }, ids.wakeupChildRunIds),
    ).toBe(EMPTY_WORKFLOW_RUNS);
  });

  it('collects only referenced session and child run ids across turn and userMessages', () => {
    const turn = makeTurn({
      originSessionId: 'ses_legacy',
      userMessages: [
        {
          text: 'from side',
          attachments: [],
          origin: {
            kind: 'session_message',
            sourceSessionId: 'ses_side',
            label: 'Side',
          },
        },
        {
          text: 'from workflow',
          attachments: [],
          origin: {
            kind: 'workflow_handoff',
            label: 'Parent',
            sourceRunId: 'wfr_parent',
            sourceNodeId: 'node_1',
            sourceSessionId: 'ses_node',
          },
        },
        {
          text: 'wakeup',
          attachments: [],
          origin: {
            kind: 'subworkflow_wakeup',
            label: 'Done',
            childRunId: 'wfr_child',
            childRunName: 'Child',
            completedExitId: null,
            outcome: 'completed',
          },
        },
      ],
    });

    const ids = collectTurnReferenceIds(turn);
    expect(new Set(ids.originSessionIds)).toEqual(new Set(['ses_legacy', 'ses_side', 'ses_node']));
    expect(ids.wakeupChildRunIds).toEqual(['wfr_child']);

    const sessions = selectReferencedSessions(
      {
        ses_legacy: makeSession('ses_legacy'),
        ses_side: makeSession('ses_side'),
        ses_unrelated: makeSession('ses_unrelated'),
      },
      ids.originSessionIds,
    );
    expect(Object.keys(sessions).sort()).toEqual(['ses_legacy', 'ses_side']);

    const runs = selectReferencedWorkflowRuns(
      {
        wfr_child: makeRun('wfr_child'),
        wfr_unrelated: makeRun('wfr_unrelated'),
      },
      ids.wakeupChildRunIds,
    );
    expect(Object.keys(runs)).toEqual(['wfr_child']);
  });
});
