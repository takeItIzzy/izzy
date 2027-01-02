import type { Turn, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkflowPeekTurnList } from '../WorkflowPeekTurnList';

function makeRun(id: string): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '审核流',
    goal: '',
    status: 'running',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
  };
}

describe('WorkflowPeekTurnList message origin and containment', () => {
  it('folds workflow_handoff and subworkflow_wakeup while safely wrapping long user messages', () => {
    const turns: Turn[] = [
      {
        id: 't_handoff',
        sessionId: 'ses_1',
        seq: 1,
        userText:
          '[Workflow Handoff] --commits origin/main..HEAD d1cc9122d82356dfcb624137882150f651f6871e',
        userAttachments: [],
        origin: {
          kind: 'workflow_handoff',
          sourceRunId: 'wfr_src',
          sourceNodeId: 'n_audit',
          label: '来自 增量开源与安全审计',
        },
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: 100,
      },
      {
        id: 't_wakeup',
        sessionId: 'ses_1',
        seq: 2,
        userText: '子流已结束，继续收口',
        userAttachments: [],
        origin: {
          kind: 'subworkflow_wakeup',
          childRunId: 'wfr_child',
          childRunName: '审核流',
          outcome: 'completed',
          label: '子工作流已完成 · 自动唤醒',
        },
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: 110,
      },
      {
        id: 't_user',
        sessionId: 'ses_1',
        seq: 3,
        userText: '请检查 d1cc9122d82356dfcb624137882150f651f6871e 并确认',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: 120,
      },
    ];

    const html = renderToStaticMarkup(
      <WorkflowPeekTurnList
        turns={turns}
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{ wfr_src: makeRun('wfr_src'), wfr_child: makeRun('wfr_child') }}
        sessionsById={{}}
      />,
    );

    expect(html).toContain('overflow-x-hidden');
    expect(html).toContain('data-peek-handoff=""');
    expect(html).toContain('data-origin-capsule="workflow_handoff"');
    expect(html).toContain('data-wakeup-strip="t_wakeup-0"');
    expect(html).toContain('data-peek-user-bubble=""');
    expect(html).toContain('max-w-[92%]');
    expect(html).toContain('[overflow-wrap:anywhere]');
    expect(html).toContain('whitespace-pre-wrap');

    // Handoff text must not be rendered inside a user bubble
    const userBubbleMatches = html.match(/data-peek-user-bubble=""/g) ?? [];
    expect(userBubbleMatches).toHaveLength(1);
    const bubbleIdx = html.indexOf('data-peek-user-bubble=""');
    expect(html.slice(bubbleIdx)).not.toContain('[Workflow Handoff]');
  });
});
