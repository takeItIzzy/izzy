import type { Turn, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WorkflowPeekScrollView } from '../WorkflowPeekScrollView';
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

  it('reuses default-collapsed ToolTrace and ProcessDisclosure for running, lazy, and completed turns', () => {
    const runningTurn: Turn = {
      id: 't_run',
      sessionId: 'ses_1',
      seq: 1,
      userText: '',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [
        { id: 'r1', seq: 1, type: 'reasoning', text: '排查中' },
        {
          id: 'tc1',
          seq: 2,
          type: 'tool_call',
          tool: { id: 'c1', name: 'read', summary: '读文件 A', status: 'done' },
        },
        {
          id: 'tc2',
          seq: 3,
          type: 'tool_call',
          tool: { id: 'c2', name: 'shell', summary: '运行检查命令', status: 'running' },
        },
      ],
      createdAt: 100,
    };

    const runningHtml = renderToStaticMarkup(
      <WorkflowPeekTurnList
        turns={[runningTurn]}
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(runningHtml.match(/data-process-disclosure=""/g) ?? []).toHaveLength(1);
    expect(runningHtml).toContain('aria-expanded="false"');
    expect(runningHtml).toContain('运行检查命令');
    expect(runningHtml).not.toContain('读文件 A');
    expect(runningHtml).not.toContain('执行中...');

    const lazyTurn: Turn = {
      id: 't_lazy',
      sessionId: 'ses_1',
      seq: 2,
      userText: '',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      collapsedTrace: {
        stepCount: 5,
        toolCallCount: 5,
        reasoningCount: 0,
        userInputCount: 0,
        intermediateAssistantCount: 1,
        hasError: false,
        onlyTrace: false,
      },
      items: [{ id: 'a_lazy', seq: 1, type: 'assistant_text', text: '最终答复' }],
      createdAt: 110,
    };
    const lazyHtml = renderToStaticMarkup(
      <WorkflowPeekTurnList
        turns={[lazyTurn]}
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(lazyHtml).toContain('data-process-disclosure=""');
    expect(lazyHtml).toContain('aria-expanded="false"');
    expect(lazyHtml).toContain('执行过程 · 5 步');
    expect(lazyHtml).toContain('最终答复');

    const completedTurn: Turn = {
      id: 't_done',
      sessionId: 'ses_1',
      seq: 3,
      userText: '',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'tc3',
          seq: 1,
          type: 'tool_call',
          tool: { id: 'c3', name: 'read', summary: '读中间文件', status: 'done' },
        },
        { id: 'a_mid', seq: 2, type: 'assistant_text', text: '中间过渡说明' },
        { id: 'a_final', seq: 3, type: 'assistant_text', text: '正式结论输出' },
      ],
      createdAt: 120,
    };
    const completedHtml = renderToStaticMarkup(
      <WorkflowPeekTurnList
        turns={[completedTurn]}
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(completedHtml).toContain('data-process-disclosure=""');
    expect(completedHtml).toContain('aria-expanded="false"');
    expect(completedHtml).toContain('执行过程 · 1 步');
    expect(completedHtml).toContain('正式结论输出');
    expect(completedHtml).not.toContain('读中间文件');
    expect(completedHtml).not.toContain('中间过渡说明');
  });

  it('WorkflowPeekScrollView exposes variant scroll attrs, summary anchors, and ScrollToBottomButton', () => {
    const turn: Turn = {
      id: 't_scroll',
      sessionId: 'ses_1',
      seq: 1,
      userText: '',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [{ id: 'a_1', seq: 1, type: 'assistant_text', text: '汇总内容' }],
      createdAt: 100,
    };

    const desktopHtml = renderToStaticMarkup(
      <WorkflowPeekScrollView
        sessionId="ses_1"
        variant="desktop"
        turns={[turn]}
        theme="light"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(desktopHtml).toContain('data-peek-scroll=""');
    expect(desktopHtml).not.toContain('data-mobile-peek-scroll=""');
    expect(desktopHtml).toContain('overflow-x-hidden');
    expect(desktopHtml).toContain('data-scroll-to-bottom="true"');
    expect(desktopHtml).toContain('data-turn-agent-body="t_scroll"');
    expect(desktopHtml).toContain('data-turn-assistant-turn="t_scroll"');
    expect(desktopHtml).toContain('data-turn-assistant-item="a_1"');

    const mobileHtml = renderToStaticMarkup(
      <WorkflowPeekScrollView
        sessionId="ses_1"
        variant="mobile"
        turns={[turn]}
        theme="dark"
        artifactsById={{}}
        tasksById={{}}
        workflowRunsById={{}}
        sessionsById={{}}
      />,
    );
    expect(mobileHtml).toContain('data-mobile-peek-scroll=""');
    expect(mobileHtml).not.toContain('data-peek-scroll=""');
    expect(mobileHtml).toContain('overscroll-y-contain');
    expect(mobileHtml).toContain('overflow-x-hidden');
    expect(mobileHtml).toContain('data-scroll-to-bottom="true"');
  });
});
