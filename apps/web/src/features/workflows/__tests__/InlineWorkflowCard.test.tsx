import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { WorkflowRun } from '@izzy/shared';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { InlineWorkflowCard } from '../InlineWorkflowCard';
import {
  resolveInlineWorkflowWindow,
  resolveOverflowBadgeTone,
  resolveStepState,
  shouldOpenWorkflowRunAfterLaunch,
  startDraftAndOpenIfNeeded,
} from '../inlineWorkflowCardHelpers';

function makeMultiNodeRun(nodeCount: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  const nodes = Array.from({ length: nodeCount }, (_, idx) => ({
    id: `n${idx + 1}`,
    kind: 'agent' as const,
    title: `节点 ${idx + 1}`,
    mode: idx === 0 ? ('manual' as const) : ('auto' as const),
    reentry: 'reuse' as const,
    provider: 'codex' as const,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high' as const,
    sop: '',
  }));
  const edges = nodes.slice(0, -1).map((node, idx) => ({
    id: `e${idx + 1}`,
    from: node.id,
    to: nodes[idx + 1]!.id,
    label: `下一步 ${idx + 1}`,
    maxTraversals: null,
    onLimitReached: 'pause' as const,
  }));
  const nodeStates: WorkflowRun['nodeStates'] = {};
  for (const node of nodes) {
    nodeStates[node.id] = {
      status: 'pending',
      round: 0,
      summary: '',
      artifactIds: [],
      sessionIds: [],
    };
  }
  return {
    id: 'wfr_multi_1',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Multi-step Flow',
    goal: 'Ship it',
    status: 'running',
    currentNodeId: 'n1',
    graph: { nodes, edges },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates,
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
    ...overrides,
  };
}

function makeRun(status: WorkflowRun['status']): WorkflowRun {
  return {
    id: 'wfr_card_1',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Ad-hoc Flow',
    goal: 'Ship it',
    status,
    currentNodeId: status === 'completed' ? null : 'n1',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: '方案',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'antigravity',
          modelId: 'claude-sonnet-4-6',
          thinkingLevel: 'high',
          sop: '',
        },
        {
          id: 'n2',
          kind: 'agent',
          title: '实现',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [
        {
          id: 'e1',
          from: 'n1',
          to: 'n2',
          label: '开始',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: { e1: status === 'completed' ? 1 : 0 },
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: {
        status: status === 'completed' ? 'done' : 'running',
        round: 1,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      },
      n2: {
        status: status === 'completed' ? 'done' : 'pending',
        round: status === 'completed' ? 1 : 0,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: status === 'completed' ? 300 : null,
  };
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, '');
}

describe('InlineWorkflowCard', () => {
  it('renders draft actions, running open button, and completed status cleanly', () => {
    const prev = useWorkbenchStore.getState().workflowRunsById;
    try {
      useWorkbenchStore.setState({ workflowRunsById: { wfr_card_1: makeRun('draft') } });
      const draftHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" />);
      expect(draftHtml).toContain('草稿');
      expect(draftHtml).toContain('开始运行');
      expect(draftHtml).toContain('查看流程图');

      useWorkbenchStore.setState({ workflowRunsById: { wfr_card_1: makeRun('running') } });
      const runningHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" />);
      expect(runningHtml).toContain('运行中');
      expect(textOf(runningHtml)).toContain('0/2');
      expect(runningHtml).toContain('方案');
      expect(runningHtml).toContain('实现');
      expect(runningHtml).not.toContain('开始运行');

      const compactHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" compact />);
      expect(compactHtml).toContain('运行中');
      expect(textOf(compactHtml)).toContain('0/2');

      useWorkbenchStore.setState({ workflowRunsById: { wfr_card_1: makeRun('completed') } });
      const completedHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" />);
      expect(completedHtml).toContain('已完成');
      expect(textOf(completedHtml)).toContain('2/2');
    } finally {
      useWorkbenchStore.setState({ workflowRunsById: prev });
    }
  });

  it('opens the workflow run only when launch did not land in a manual session', async () => {
    expect(shouldOpenWorkflowRunAfterLaunch('ws_1', 'wfr_1', { ws_1: 'wfr_1' })).toBe(true);
    expect(shouldOpenWorkflowRunAfterLaunch('ws_1', 'wfr_1', { ws_1: null })).toBe(false);

    const onOpenRun = vi.fn();
    let activeMap: Record<string, string | null> = {};
    const startDraft = vi.fn(async () => {
      activeMap = { ws_1: 'wfr_1' };
    });
    await startDraftAndOpenIfNeeded({
      runId: 'wfr_1',
      workspaceId: 'ws_1',
      startDraftWorkflowRun: startDraft,
      getActiveRunByWorkspace: () => activeMap,
      onOpenRun,
    });
    expect(startDraft).toHaveBeenCalledWith('wfr_1');
    expect(onOpenRun).toHaveBeenCalledWith('ws_1', 'wfr_1');

    onOpenRun.mockClear();
    const startManual = vi.fn(async () => {
      activeMap = { ws_1: null };
    });
    await startDraftAndOpenIfNeeded({
      runId: 'wfr_2',
      workspaceId: 'ws_1',
      startDraftWorkflowRun: startManual,
      getActiveRunByWorkspace: () => activeMap,
      onOpenRun,
    });
    expect(onOpenRun).not.toHaveBeenCalled();
  });

  it('keeps <= 4 nodes unwindowed and slides a fixed 3-node window for >= 5 nodes', () => {
    const twoWin = resolveInlineWorkflowWindow(makeMultiNodeRun(2));
    expect(twoWin.isWindowed).toBe(false);
    expect(twoWin.leftOverflow).toBe(0);
    expect(twoWin.rightOverflow).toBe(0);
    expect(twoWin.visibleNodes).toHaveLength(2);

    const fourWin = resolveInlineWorkflowWindow(makeMultiNodeRun(4, { currentNodeId: 'n4' }));
    expect(fourWin.isWindowed).toBe(false);
    expect(fourWin.leftOverflow).toBe(0);
    expect(fourWin.rightOverflow).toBe(0);
    expect(fourWin.visibleNodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3', 'n4']);

    const cases = [
      { active: 'n1', start: 0, left: 0, right: 2, ids: ['n1', 'n2', 'n3'] },
      { active: 'n2', start: 0, left: 0, right: 2, ids: ['n1', 'n2', 'n3'] },
      { active: 'n3', start: 1, left: 1, right: 1, ids: ['n2', 'n3', 'n4'] },
      { active: 'n4', start: 2, left: 2, right: 0, ids: ['n3', 'n4', 'n5'] },
      { active: 'n5', start: 2, left: 2, right: 0, ids: ['n3', 'n4', 'n5'] },
    ];
    for (const c of cases) {
      const win = resolveInlineWorkflowWindow(makeMultiNodeRun(5, { currentNodeId: c.active }));
      expect(win.isWindowed).toBe(true);
      expect(win.startIndex).toBe(c.start);
      expect(win.leftOverflow).toBe(c.left);
      expect(win.rightOverflow).toBe(c.right);
      expect(win.visibleNodes.map((n) => n.id)).toEqual(c.ids);
    }

    const completedWin = resolveInlineWorkflowWindow(
      makeMultiNodeRun(5, { status: 'completed', currentNodeId: null }),
    );
    expect(completedWin.startIndex).toBe(2);
    expect(completedWin.leftOverflow).toBe(2);
    expect(completedWin.rightOverflow).toBe(0);
    expect(completedWin.visibleNodes.map((n) => n.id)).toEqual(['n3', 'n4', 'n5']);

    // 6-node progression and loopback back to node 2
    const sixForward = resolveInlineWorkflowWindow(makeMultiNodeRun(6, { currentNodeId: 'n4' }));
    expect(sixForward.startIndex).toBe(2);
    expect(sixForward.leftOverflow).toBe(2);
    expect(sixForward.rightOverflow).toBe(1);
    const sixLoopback = resolveInlineWorkflowWindow(makeMultiNodeRun(6, { currentNodeId: 'n2' }));
    expect(sixLoopback.startIndex).toBe(0);
    expect(sixLoopback.leftOverflow).toBe(0);
    expect(sixLoopback.rightOverflow).toBe(3);

    // Missing currentNodeId fallbacks
    const errRun = makeMultiNodeRun(5, { currentNodeId: null });
    errRun.nodeStates.n4 = { ...errRun.nodeStates.n4!, status: 'error' };
    expect(resolveInlineWorkflowWindow(errRun).startIndex).toBe(2);

    const partialRun = makeMultiNodeRun(5, { currentNodeId: null });
    partialRun.nodeStates.n1 = { ...partialRun.nodeStates.n1!, status: 'done' };
    partialRun.nodeStates.n2 = { ...partialRun.nodeStates.n2!, status: 'done' };
    expect(resolveInlineWorkflowWindow(partialRun).startIndex).toBe(1);

    const allDoneRunning = makeMultiNodeRun(5, { currentNodeId: null, status: 'running' });
    for (const id of ['n1', 'n2', 'n3', 'n4', 'n5']) {
      allDoneRunning.nodeStates[id] = { ...allDoneRunning.nodeStates[id]!, status: 'done' };
    }
    expect(resolveInlineWorkflowWindow(allDoneRunning).startIndex).toBe(2);
  });

  it('resolves overflow badge tones by severity priority', () => {
    const run = makeMultiNodeRun(5, { currentNodeId: 'n4' });
    const [n1, n2, n3] = run.graph.nodes;

    expect(resolveOverflowBadgeTone(run, [])).toBe('pending');
    expect(resolveOverflowBadgeTone(run, [n1!, n2!])).toBe('pending');

    run.nodeStates.n1 = { ...run.nodeStates.n1!, status: 'done' };
    run.nodeStates.n2 = { ...run.nodeStates.n2!, status: 'done' };
    expect(resolveOverflowBadgeTone(run, [n1!, n2!])).toBe('done');

    run.nodeStates.n3 = { ...run.nodeStates.n3!, status: 'running' };
    expect(resolveOverflowBadgeTone(run, [n1!, n2!, n3!])).toBe('running');

    run.nodeStates.n2 = { ...run.nodeStates.n2!, status: 'waiting_input' };
    expect(resolveOverflowBadgeTone(run, [n1!, n2!, n3!])).toBe('waiting_input');

    run.nodeStates.n1 = { ...run.nodeStates.n1!, status: 'error' };
    expect(resolveOverflowBadgeTone(run, [n1!, n2!, n3!])).toBe('error');
  });

  it('renders sliding window overflow slots across 5-node progression', () => {
    const prev = useWorkbenchStore.getState().workflowRunsById;
    try {
      const step1 = makeMultiNodeRun(5, { currentNodeId: 'n1' });
      step1.nodeStates.n1 = { ...step1.nodeStates.n1!, status: 'running', round: 1 };
      useWorkbenchStore.setState({ workflowRunsById: { wfr_multi_1: step1 } });
      const html1 = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_multi_1" />);
      expect(html1).toContain('data-window-start="0"');
      expect(html1).toContain('data-overflow-left="0"');
      expect(html1).toContain('data-overflow-right="2"');
      expect(html1).toContain('+2');
      expect(html1).toContain('更多节点');

      const step3 = makeMultiNodeRun(5, { currentNodeId: 'n3' });
      step3.nodeStates.n1 = { ...step3.nodeStates.n1!, status: 'done', round: 1 };
      step3.nodeStates.n2 = { ...step3.nodeStates.n2!, status: 'done', round: 1 };
      step3.nodeStates.n3 = { ...step3.nodeStates.n3!, status: 'running', round: 1 };
      useWorkbenchStore.setState({ workflowRunsById: { wfr_multi_1: step3 } });
      const html3 = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_multi_1" />);
      expect(html3).toContain('data-window-start="1"');
      expect(html3).toContain('data-overflow-left="1"');
      expect(html3).toContain('data-overflow-right="1"');
      expect(html3).toContain('+1');
      expect(html3).toContain('已完成');
      expect(html3).toContain('更多节点');

      const step4 = makeMultiNodeRun(5, { currentNodeId: 'n4' });
      step4.nodeStates.n1 = { ...step4.nodeStates.n1!, status: 'done', round: 1 };
      step4.nodeStates.n2 = { ...step4.nodeStates.n2!, status: 'done', round: 1 };
      step4.nodeStates.n3 = { ...step4.nodeStates.n3!, status: 'done', round: 1 };
      step4.nodeStates.n4 = { ...step4.nodeStates.n4!, status: 'running', round: 1 };
      useWorkbenchStore.setState({ workflowRunsById: { wfr_multi_1: step4 } });
      const html4 = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_multi_1" />);
      expect(html4).toContain('data-window-start="2"');
      expect(html4).toContain('data-overflow-left="2"');
      expect(html4).toContain('data-overflow-right="0"');
      expect(html4).toContain('+2');

      const completed = makeMultiNodeRun(5, { status: 'completed', currentNodeId: null });
      for (const id of ['n1', 'n2', 'n3', 'n4', 'n5']) {
        completed.nodeStates[id] = { ...completed.nodeStates[id]!, status: 'done', round: 1 };
      }
      useWorkbenchStore.setState({ workflowRunsById: { wfr_multi_1: completed } });
      const htmlDone = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_multi_1" />);
      expect(htmlDone).toContain('data-window-start="2"');
      expect(htmlDone).toContain('data-overflow-left="2"');
      expect(htmlDone).toContain('data-overflow-right="0"');
      expect(textOf(htmlDone)).toContain('5/5');
      expect(htmlDone).toContain('已完成');
    } finally {
      useWorkbenchStore.setState({ workflowRunsById: prev });
    }
  });

  it('supports null run fallback for resolveStepState, windowing, and overflow tones', () => {
    const twoNodes = makeMultiNodeRun(2).graph.nodes;
    const fiveNodes = makeMultiNodeRun(5).graph.nodes;

    expect(resolveStepState(null, twoNodes[0]!)).toEqual({
      status: 'pending',
      round: 0,
      statusLabel: '待执行',
      skipped: false,
    });

    const twoWin = resolveInlineWorkflowWindow(null, twoNodes);
    expect(twoWin.isWindowed).toBe(false);
    expect(twoWin.leftOverflow).toBe(0);
    expect(twoWin.rightOverflow).toBe(0);
    expect(twoWin.visibleNodes.map((n) => n.id)).toEqual(['n1', 'n2']);

    const fiveWin = resolveInlineWorkflowWindow(null, fiveNodes);
    expect(fiveWin.isWindowed).toBe(true);
    expect(fiveWin.startIndex).toBe(0);
    expect(fiveWin.leftOverflow).toBe(0);
    expect(fiveWin.rightOverflow).toBe(2);
    expect(fiveWin.visibleNodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);

    expect(resolveOverflowBadgeTone(null, fiveWin.rightHiddenNodes)).toBe('pending');
  });

  it('renders done indicator for pre-completed seed nodes in draft mode', () => {
    const prev = useWorkbenchStore.getState().workflowRunsById;
    try {
      const base = makeRun('draft');
      const seededDraft = {
        ...base,
        seedSessionId: 'ses_seed',
        nodeStates: {
          ...base.nodeStates,
          n1: {
            ...base.nodeStates.n1!,
            status: 'done' as const,
            round: 1,
            sessionIds: ['ses_seed'],
          },
        },
      };
      useWorkbenchStore.setState({ workflowRunsById: { wfr_card_1: seededDraft } });
      const html = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" />);
      expect(html).toContain('data-draft-node-done="n1"');
      expect(html).not.toContain('data-draft-node-done="n2"');
    } finally {
      useWorkbenchStore.setState({ workflowRunsById: prev });
    }
  });

  it('uses shared items-start compact step rail and aligned 26px header/goal indent in compact mode', () => {
    const prev = useWorkbenchStore.getState().workflowRunsById;
    try {
      useWorkbenchStore.setState({ workflowRunsById: { wfr_card_1: makeRun('completed') } });
      const html = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_card_1" compact />);
      expect(html).toContain('data-workflow-compact-step="n1"');
      expect(html).toContain('data-workflow-compact-step="n2"');
      expect(html).toContain('items-start justify-between gap-2');
      expect(html).toContain('pl-[26px]');
      expect(html).toContain('min-w-0 flex-1 items-center gap-2.5');
    } finally {
      useWorkbenchStore.setState({ workflowRunsById: prev });
    }
  });
});
