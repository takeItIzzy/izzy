import type { WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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
import { MobileWorkflowCompassOverlay } from '@/features/mobile/workflows/MobileWorkflowCompassOverlay';
import {
  CHAT_COLUMN_MAX_WIDTH_PX,
  DESKTOP_COMPASS_CARD_WIDTH_PX,
  DESKTOP_COMPASS_EDGE_INSET_PX,
  DESKTOP_COMPASS_MIN_GAP_PX,
  resolveCompassCta,
  WIDE_CHAT_THRESHOLD_PX,
  WorkflowCompass,
} from '../WorkflowCompass';

const initialState = useWorkbenchStore.getState();

function makeAgentNode(id: string, title: string) {
  return {
    id,
    kind: 'agent' as const,
    title,
    mode: 'manual' as const,
    reentry: 'reuse' as const,
    provider: 'codex' as const,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    sop: '',
  };
}

function makeNestedRuns(): Record<string, WorkflowRun> {
  const root: WorkflowRun = {
    id: 'wf_root',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '主交付流程',
    goal: '',
    status: 'running',
    currentNodeId: 'n_sub',
    graph: {
      nodes: [
        makeAgentNode('n_spec', '需求澄清'),
        {
          id: 'n_sub',
          kind: 'subworkflow',
          title: '压测子流',
          reentry: 'new',
          subTemplateId: 'tpl_sub',
        },
      ],
      edges: [],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n_spec: { status: 'done', round: 1, sessionIds: ['ses_spec'], artifactIds: [], summary: '' },
      n_sub: {
        status: 'waiting_subworkflow',
        round: 1,
        sessionIds: [],
        artifactIds: [],
        summary: '',
        childRunIds: ['wf_child'],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
  };

  const child: WorkflowRun = {
    id: 'wf_child',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: 'wf_root',
    parentNodeId: 'n_sub',
    parentSessionId: null,
    depth: 1,
    roundInParent: 1,
    completedExitId: null,
    name: '性能压测子流',
    goal: '',
    status: 'running',
    currentNodeId: 'n_bench',
    graph: {
      nodes: [makeAgentNode('n_bench', '执行压测')],
      edges: [
        {
          id: 'e_next',
          from: 'n_bench',
          to: null,
          label: '结束',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n_bench: {
        status: 'running',
        round: 2,
        sessionIds: ['ses_b1', 'ses_b2'],
        artifactIds: [],
        summary: '',
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: false,
    createdAt: 150,
    updatedAt: 220,
    completedAt: null,
  };

  return { wf_root: root, wf_child: child };
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('WorkflowCompass', () => {
  it('renders wide graph card with depth lens, auto-expanded ancestry, round strip, and no 回图 button', () => {
    const runs = makeNestedRuns();
    const html = renderToStaticMarkup(
      <WorkflowCompass
        mode="graph"
        containerWidth={1280}
        workspaceId="ws_1"
        rootRunId="wf_root"
        viewedRunId="wf_child"
        focusedNodeId="n_bench"
        focusedSessionId="ses_b2"
        workflowRunsById={runs}
        onSelectNodeSession={vi.fn()}
        onJumpToRun={vi.fn()}
      />,
    );

    expect(html).toContain('data-workflow-compass-card=""');
    expect(html).toContain('data-compass-lens=""');
    expect(html).toContain('data-compass-root-run="wf_root"');
    expect(html).toContain('data-compass-sub="wf_child"');
    expect(html).toContain('执行压测');
    expect(html).toContain('0/1');
    expect(html).not.toContain('回图');
    expect(html).toContain('data-compass-round-strip="n_bench"');
    expect(html).toContain('R1');
    expect(html).toContain('R2');
    const r2Btn = html.match(/<button[^>]*data-compass-round-session="ses_b2"[^>]*>/)?.[0] ?? '';
    expect(r2Btn).toContain('aria-pressed="true"');
  });

  it('switches between card and compact capsule at exact chat/graph+peek width thresholds', () => {
    const runs = makeNestedRuns();
    const base = {
      workspaceId: 'ws_1',
      rootRunId: 'wf_root',
      viewedRunId: 'wf_child',
      focusedNodeId: 'n_bench',
      focusedSessionId: 'ses_b2',
      workflowRunsById: runs,
      onSelectNodeSession: vi.fn(),
      onJumpToRun: vi.fn(),
    };

    expect((WIDE_CHAT_THRESHOLD_PX - CHAT_COLUMN_MAX_WIDTH_PX) / 2).toBeGreaterThanOrEqual(
      DESKTOP_COMPASS_CARD_WIDTH_PX + DESKTOP_COMPASS_EDGE_INSET_PX + DESKTOP_COMPASS_MIN_GAP_PX,
    );
    expect(
      renderToStaticMarkup(
        <WorkflowCompass {...base} mode="chat" containerWidth={WIDE_CHAT_THRESHOLD_PX - 1} />,
      ),
    ).toContain('data-workflow-compass-capsule=""');
    expect(
      renderToStaticMarkup(
        <WorkflowCompass {...base} mode="chat" containerWidth={WIDE_CHAT_THRESHOLD_PX} />,
      ),
    ).toContain('data-workflow-compass-card=""');

    expect(
      renderToStaticMarkup(
        <WorkflowCompass {...base} mode="graph" hasPeekOpen containerWidth={919} />,
      ),
    ).toContain('data-workflow-compass-capsule=""');
    expect(
      renderToStaticMarkup(
        <WorkflowCompass {...base} mode="graph" hasPeekOpen containerWidth={920} />,
      ),
    ).toContain('data-workflow-compass-card=""');
    expect(
      renderToStaticMarkup(
        <WorkflowCompass {...base} mode="graph" hasPeekOpen={false} containerWidth={800} />,
      ),
    ).toContain('data-workflow-compass-card=""');
  });

  it('resolves and renders CTA states for waiting_input, stopped_without_handoff, paused_limit, and running', () => {
    const baseRun = makeNestedRuns().wf_child!;
    expect(resolveCompassCta({ ...baseRun, status: 'running' })).toBeNull();
    expect(
      resolveCompassCta({ ...baseRun, status: 'waiting_input', pendingQuestionPrompt: null }),
    ).toEqual({ kind: 'advance', label: '推进到下一步' });
    expect(
      resolveCompassCta({
        ...baseRun,
        status: 'waiting_input',
        pendingQuestionPrompt: '确认发布？',
      }),
    ).toEqual({ kind: 'focus', label: '处理待输入', nodeId: 'n_bench', sessionId: 'ses_b2' });
    expect(resolveCompassCta({ ...baseRun, status: 'stopped_without_handoff' })).toEqual({
      kind: 'advance',
      label: '手动推进下一步',
      edgeId: 'e_next',
    });
    expect(
      resolveCompassCta({
        ...baseRun,
        status: 'stopped_without_handoff',
        graph: {
          nodes: baseRun.graph.nodes,
          edges: [
            {
              id: 'e1',
              from: 'n_bench',
              to: null,
              label: 'A',
              maxTraversals: null,
              onLimitReached: 'pause',
            },
            {
              id: 'e2',
              from: 'n_bench',
              to: null,
              label: 'B',
              maxTraversals: null,
              onLimitReached: 'pause',
            },
          ],
        },
      }),
    ).toEqual({ kind: 'focus', label: '手动推进下一步', nodeId: 'n_bench', sessionId: 'ses_b2' });
    expect(resolveCompassCta({ ...baseRun, status: 'paused_limit' })).toEqual({
      kind: 'focus',
      label: '处理循环上限',
      nodeId: 'n_bench',
      sessionId: 'ses_b2',
    });

    const waitingHtml = renderToStaticMarkup(
      <WorkflowCompass
        mode="graph"
        containerWidth={1280}
        workspaceId="ws_1"
        rootRunId="wf_root"
        viewedRunId="wf_child"
        focusedNodeId="n_bench"
        focusedSessionId="ses_b2"
        workflowRunsById={{
          wf_root: makeNestedRuns().wf_root!,
          wf_child: { ...baseRun, status: 'waiting_input', pendingQuestionPrompt: null },
        }}
        onSelectNodeSession={vi.fn()}
        onJumpToRun={vi.fn()}
      />,
    );
    expect(waitingHtml).toContain('data-compass-advance=""');
    expect(waitingHtml).toContain('推进到下一步');
  });

  it('reads workflowRunsById from store when prop is omitted', () => {
    useWorkbenchStore.setState({ workflowRunsById: makeNestedRuns() });
    const html = renderToStaticMarkup(
      <WorkflowCompass
        mode="graph"
        containerWidth={1280}
        workspaceId="ws_1"
        rootRunId="wf_root"
        viewedRunId="wf_child"
        focusedNodeId="n_bench"
        focusedSessionId="ses_b1"
        onSelectNodeSession={vi.fn()}
        onJumpToRun={vi.fn()}
      />,
    );
    expect(html).toContain('data-workflow-compass-card=""');
    expect(html).toContain('主交付流程');
  });

  it('allows long root workflow titles to shrink cleanly next to exit pills on desktop and mobile', () => {
    const runs = makeNestedRuns();
    const completedRoot: WorkflowRun = {
      ...runs.wf_root!,
      name: '工作流桌面端与移动端体验重塑与回归交付',
      status: 'completed',
      completedExitId: 'exit_done',
      graph: {
        ...runs.wf_root!.graph,
        exits: [{ id: 'exit_done', label: '交付完成' }],
      },
    };
    const nextRuns = { ...runs, wf_root: completedRoot };

    const desktopHtml = renderToStaticMarkup(
      <WorkflowCompass
        mode="graph"
        containerWidth={1280}
        workspaceId="ws_1"
        rootRunId="wf_root"
        viewedRunId="wf_root"
        focusedNodeId={null}
        focusedSessionId={null}
        workflowRunsById={nextRuns}
        onSelectNodeSession={vi.fn()}
        onJumpToRun={vi.fn()}
      />,
    );
    const desktopRootBtn =
      desktopHtml.match(/<button[^>]*data-compass-root-run="wf_root"[^>]*>/)?.[0] ?? '';
    expect(desktopRootBtn).toContain('min-w-0');
    expect(desktopRootBtn).toContain('flex-1');
    expect(desktopHtml).toContain('交付完成');

    const mobileHtml = renderToStaticMarkup(
      <MobileWorkflowCompassOverlay
        mode="graph"
        rootRunId="wf_root"
        viewedRunId="wf_root"
        focusedNodeId={null}
        focusedSessionId={null}
        open
        onOpenChange={vi.fn()}
        workflowRunsById={nextRuns}
        onJumpToRun={vi.fn()}
        onSelectNodeSession={vi.fn()}
      />,
    );
    const mobileRootBtn =
      mobileHtml.match(/<button[^>]*data-compass-root-run="wf_root"[^>]*>/)?.[0] ?? '';
    expect(mobileRootBtn).toContain('min-w-0');
    expect(mobileRootBtn).toContain('flex-1');
    expect(mobileHtml).toContain('交付完成');
    expect(mobileHtml).toContain('w-[min(276px,calc(100vw-24px))]');
  });
});
