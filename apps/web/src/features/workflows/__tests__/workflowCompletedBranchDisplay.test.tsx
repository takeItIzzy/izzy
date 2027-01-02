import type { SubworkflowNodeDef, Turn, WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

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

import { TooltipProvider } from '@/components/ui/tooltip';
import { MobileAgentNodeCard } from '@/features/mobile/workflows/MobileAgentNodeCard';
import { MobileSubworkflowCard } from '@/features/mobile/workflows/MobileSubworkflowCard';
import { MobileWorkflowCompassOverlay } from '@/features/mobile/workflows/MobileWorkflowCompassOverlay';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowCompass } from '../compass/WorkflowCompass';
import { InlineWorkflowCard } from '../InlineWorkflowCard';
import {
  extractWorkflowGoalSubtitle,
  resolveInlineWorkflowWindow,
  resolveStepState,
  resolveWorkflowProgressDisplay,
} from '../inlineWorkflowCardHelpers';
import { WorkflowPeekTurnList } from '../peek/WorkflowPeekTurnList';
import { selectSubworkflowRuntimeSummary } from '../workflowHierarchySelectors';
import { WorkflowInspectorHeader } from '../WorkflowInspectorHeader';
import { WorkflowSubworkflowNodeCard } from '../WorkflowSubworkflowNodeCard';

function makeAgent(id: string, title: string): Extract<WorkflowNodeDef, { kind: 'agent' }> {
  return {
    id,
    kind: 'agent',
    title,
    mode: 'auto',
    reentry: 'reuse',
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    sop: '',
  };
}

function makeBranchingCompletedRun(overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  const nodes = [
    makeAgent('n1', '分析'),
    makeAgent('n2', '实现'),
    makeAgent('n3', '跳过A'),
    makeAgent('n4', '跳过B'),
    makeAgent('n5', '跳过C'),
  ];
  return {
    id: 'wfr_branch',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '分支审查流',
    goal: '## **修复登录竞态**\n第二行详情',
    status: 'completed',
    currentNodeId: null,
    graph: { nodes, edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: ['s1'] },
      n2: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: ['s2'] },
      n3: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      n4: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      n5: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: 300,
    ...overrides,
  };
}

const textOf = (html: string) => html.replace(/<[^>]+>/g, '');

describe('completed workflow skipped-branch display and goal subtitles', () => {
  it('marks pending nodes as skipped only when run is completed and anchors window on last done node', () => {
    const completed = makeBranchingCompletedRun();
    expect(resolveStepState(completed, completed.graph.nodes[2]!)).toEqual({
      status: 'pending',
      round: 0,
      statusLabel: '已跳过',
      skipped: true,
    });
    const running = makeBranchingCompletedRun({ status: 'running', currentNodeId: 'n2' });
    expect(resolveStepState(running, running.graph.nodes[2]!)).toEqual({
      status: 'pending',
      round: 0,
      statusLabel: '待执行',
      skipped: false,
    });

    const win = resolveInlineWorkflowWindow(completed);
    expect(win.isWindowed).toBe(true);
    expect(win.startIndex).toBe(0);
    expect(win.visibleNodes.map((n) => n.id)).toEqual(['n1', 'n2', 'n3']);
  });

  it('resolves unified progress display and extracts single-line Markdown-free goal subtitles', () => {
    const partial = makeBranchingCompletedRun();
    expect(
      resolveWorkflowProgressDisplay({ run: partial, partialCompletedFallback: 'hide' }),
    ).toEqual({
      kind: 'hidden',
    });
    expect(
      resolveWorkflowProgressDisplay({ run: partial, partialCompletedFallback: 'label' }),
    ).toEqual({
      kind: 'completed_label',
      label: '已完成',
    });

    const withExit = makeBranchingCompletedRun({
      completedExitId: 'exit_ok',
      graph: {
        nodes: partial.graph.nodes,
        edges: [],
        exits: [{ id: 'exit_ok', label: '快速放行' }],
      },
    });
    expect(
      resolveWorkflowProgressDisplay({ run: withExit, partialCompletedFallback: 'hide' }),
    ).toEqual({
      kind: 'exit',
      label: '快速放行',
    });

    expect(extractWorkflowGoalSubtitle('\n> **核对 API 边界**\n明细', '代码审查')).toBe(
      '核对 API 边界',
    );
    expect(extractWorkflowGoalSubtitle('`代码审查`', '代码审查')).toBeNull();
    expect(extractWorkflowGoalSubtitle('   \n  ', '代码审查')).toBeNull();
  });

  it('renders skipped labels, gray connectors, hidden/labeled progress, and goal subtitles across all views', () => {
    const prev = useWorkbenchStore.getState().workflowRunsById;
    const child = makeBranchingCompletedRun({
      id: 'wfr_child',
      parentRunId: 'wfr_parent',
      parentNodeId: 'n_sub',
      depth: 1,
    });
    const subNode: SubworkflowNodeDef = {
      id: 'n_sub',
      kind: 'subworkflow',
      title: '子审查流',
      reentry: 'reuse',
      subTemplateId: 'tpl_1',
    };
    const parent: WorkflowRun = {
      ...makeBranchingCompletedRun({ id: 'wfr_parent', name: '主流程', goal: '主流程' }),
      graph: { nodes: [subNode], edges: [] },
      nodeStates: {
        n_sub: {
          status: 'done',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['wfr_child'],
        },
      },
    };
    const subSummary = selectSubworkflowRuntimeSummary(parent, subNode, {
      wfr_parent: parent,
      wfr_child: child,
    });

    try {
      useWorkbenchStore.setState({ workflowRunsById: { wfr_parent: parent, wfr_child: child } });

      const inlineHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_child" />);
      expect(inlineHtml).toContain('data-inline-workflow-goal=""');
      expect(inlineHtml).toContain('修复登录竞态');
      expect(textOf(inlineHtml)).toContain('已跳过');
      expect(textOf(inlineHtml)).not.toContain('2/5');
      expect(inlineHtml).toMatch(/data-step-node="n2"[\s\S]*?scale-x-0/);

      const draftHtml = renderToStaticMarkup(
        <InlineWorkflowCard runId="wfr_draft" onOpenRun={vi.fn()} />,
      );
      expect(draftHtml).toBe('');
      useWorkbenchStore.setState({
        workflowRunsById: {
          wfr_parent: parent,
          wfr_child: child,
          wfr_draft: { ...child, id: 'wfr_draft', status: 'draft' },
        },
      });
      const draftGoalHtml = renderToStaticMarkup(<InlineWorkflowCard runId="wfr_draft" />);
      expect(draftGoalHtml).toContain('修复登录竞态');

      const subCardHtml = renderToStaticMarkup(
        <TooltipProvider>
          <WorkflowSubworkflowNodeCard
            surfaceKey="p:sub"
            node={subNode}
            subSummary={subSummary}
            pos={{ x: 0, y: 0, rank: 0 }}
            nodeW={336}
            nodeH={132}
            run={parent}
            nodeState={parent.nodeStates.n_sub}
            selected={false}
            ports={{}}
            onSelect={vi.fn()}
          />
        </TooltipProvider>,
      );
      expect(textOf(subCardHtml)).not.toContain('2/5');
      expect(textOf(subCardHtml)).toContain('已跳过');

      const mobileSubHtml = renderToStaticMarkup(
        <MobileSubworkflowCard
          surfaceKey="m:sub"
          node={subNode}
          round={1}
          subSummary={subSummary}
          onDrillIn={vi.fn()}
        />,
      );
      expect(textOf(mobileSubHtml)).not.toContain('2/5');
      expect(textOf(mobileSubHtml)).toContain('已跳过');

      const mobileAgentHtml = renderToStaticMarkup(
        <MobileAgentNodeCard
          run={child}
          node={child.graph.nodes[2]! as Extract<WorkflowNodeDef, { kind: 'agent' }>}
          index={2}
          nodeState={child.nodeStates.n3}
          subSummary={null}
          linkedArtifacts={[]}
          theme="light"
          isCurrentWaiting={false}
          onOpenArtifact={vi.fn()}
        />,
      );
      expect(textOf(mobileAgentHtml)).toContain('已跳过');

      const inspectorHtml = renderToStaticMarkup(
        <WorkflowInspectorHeader
          scope="instance"
          runId={child.id}
          selectedNode={child.graph.nodes[2]}
          nodeState={child.nodeStates.n3}
          isCompleted={false}
          isRunCompleted
          canDeleteNode={false}
          hasRun
          onUpdateNode={vi.fn()}
          onDeleteNode={vi.fn()}
          onClose={vi.fn()}
        />,
      );
      expect(textOf(inspectorHtml)).toContain('已跳过');

      const compassHtml = renderToStaticMarkup(
        <WorkflowCompass
          mode="graph"
          containerWidth={1280}
          workspaceId="ws_1"
          rootRunId="wfr_parent"
          viewedRunId="wfr_child"
          focusedNodeId={null}
          focusedSessionId={null}
          workflowRunsById={{ wfr_parent: parent, wfr_child: child }}
          onSelectNodeSession={vi.fn()}
          onJumpToRun={vi.fn()}
        />,
      );
      expect(textOf(compassHtml)).not.toContain('2/5');
      expect(textOf(compassHtml)).toContain('已完成');

      const mobileCompassHtml = renderToStaticMarkup(
        <MobileWorkflowCompassOverlay
          mode="graph"
          rootRunId="wfr_parent"
          viewedRunId="wfr_child"
          focusedNodeId={null}
          focusedSessionId={null}
          open
          onOpenChange={vi.fn()}
          workflowRunsById={{ wfr_parent: parent, wfr_child: child }}
          onJumpToRun={vi.fn()}
          onSelectNodeSession={vi.fn()}
        />,
      );
      expect(textOf(mobileCompassHtml)).not.toContain('2/5');
      expect(textOf(mobileCompassHtml)).toContain('已完成');

      const turn: Turn = {
        id: 't1',
        sessionId: 's1',
        seq: 1,
        userText: 'run',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [{ id: 'i1', seq: 1, type: 'workflow_run_ref', runId: 'wfr_child' }],
        createdAt: 100,
      };
      const peekHtml = renderToStaticMarkup(
        <WorkflowPeekTurnList
          turns={[turn]}
          theme="light"
          artifactsById={{}}
          tasksById={{}}
          workflowRunsById={{ wfr_child: child }}
          sessionsById={{}}
        />,
      );
      expect(peekHtml).toContain('title="分支审查流 — 修复登录竞态"');
      expect(textOf(peekHtml)).toContain('已完成');
      expect(textOf(peekHtml)).not.toContain('2/5');
    } finally {
      useWorkbenchStore.setState({ workflowRunsById: prev });
    }
  });
});
