import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SubworkflowNodeDef, WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { WorkflowNodeCard } from '../WorkflowNodeCard';
import { WorkflowSubworkflowNodeCard } from '../WorkflowSubworkflowNodeCard';
import {
  WorkflowNodeAttentionPopoverBody,
  type WorkflowNodeAttentionPopoverBodyProps,
} from '../WorkflowNodeAttentionPopover';
import { resolveNodeAttention } from '../workflowNodeAttention';
import { selectSubworkflowRuntimeSummary } from '../workflowHierarchySelectors';

function makeAgentNode(id: string, title: string): WorkflowNodeDef {
  return {
    id,
    kind: 'agent',
    title,
    mode: 'manual',
    reentry: 'reuse',
    provider: 'antigravity',
    modelId: 'gemini-3-pro',
    thinkingLevel: 'high',
    sop: '',
  };
}

function makeSubNode(id: string, title: string): SubworkflowNodeDef {
  return {
    id,
    kind: 'subworkflow',
    title,
    reentry: 'reuse',
    subTemplateId: 'tpl_sub',
  };
}

function makeLimitRun(overrides?: Partial<WorkflowRun>): WorkflowRun {
  const nReview = makeAgentNode('n_review', '审查');
  const nFix = makeAgentNode('n_fix', '修复');
  const nDeploy = makeAgentNode('n_deploy', '发布');
  return {
    id: 'wfr_1',
    workspaceId: 'ws_1',
    templateId: 'tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '主流程',
    goal: '',
    status: 'paused_limit',
    currentNodeId: 'n_review',
    graph: {
      nodes: [nReview, nFix, nDeploy],
      exits: [{ id: 'ex_done', label: '强制收口' }],
      edges: [
        {
          id: 'e_loop',
          from: 'n_review',
          to: 'n_fix',
          label: '退回修复',
          maxTraversals: 2,
          onLimitReached: 'pause',
        },
        {
          id: 'e_pass',
          from: 'n_review',
          to: 'n_deploy',
          label: '通过发布',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
        {
          id: 'e_exit',
          from: 'n_review',
          to: null,
          targetExitId: 'ex_done',
          label: '退出',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
    edgeTraversals: { e_loop: 2 },
    lastTraversedEdgeId: 'e_loop',
    nodeStates: {
      n_review: {
        status: 'waiting_input',
        round: 2,
        summary: '',
        artifactIds: [],
        sessionIds: ['ses_1'],
      },
      n_fix: { status: 'done', round: 2, summary: '', artifactIds: [], sessionIds: [] },
      n_deploy: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
    },
    limitEdgeId: 'e_loop',
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 200,
    completedAt: null,
    ...overrides,
  };
}

function collectElements(node: ReactNode, out: ReactElement<Record<string, unknown>>[] = []) {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return out;
  if (typeof node.type === 'function') {
    const fn = node.type as (props: Record<string, unknown>) => ReactNode;
    collectElements(fn(node.props), out);
    return out;
  }
  out.push(node);
  collectElements(node.props.children as ReactNode, out);
  return out;
}

function findButtonByAttr(
  root: ReactNode,
  attr: string,
  expectedValue?: string,
): ReactElement<Record<string, unknown>> {
  const els = collectElements(root);
  const found = els.find((el) => {
    const val = el.props[attr];
    if (expectedValue === undefined) return val !== undefined && val !== false;
    return val === expectedValue;
  });
  if (!found) {
    throw new Error(`Element with ${attr}=${expectedValue ?? '*'} not found`);
  }
  return found;
}

function makeHandlers() {
  return {
    onRetry: vi.fn(),
    onResolveLimit: vi.fn(),
    onOpenSession: vi.fn(),
    onAdvance: vi.fn(),
    onDrillToBubbled: vi.fn(),
    onActionDone: vi.fn(),
  };
}

function renderBodyTree(props: WorkflowNodeAttentionPopoverBodyProps) {
  return WorkflowNodeAttentionPopoverBody(props);
}

describe('WorkflowNodeAttentionPopover triggers', () => {
  it.each([
    ['paused_limit', '达上限', makeLimitRun()],
    [
      'stopped_without_handoff',
      '待推进',
      makeLimitRun({ status: 'stopped_without_handoff', limitEdgeId: null }),
    ],
    [
      'waiting_input',
      '待输入',
      makeLimitRun({
        status: 'waiting_input',
        limitEdgeId: null,
        pendingQuestionPrompt: '是否继续？',
      }),
    ],
    [
      'error',
      '报错',
      makeLimitRun({
        status: 'error',
        limitEdgeId: null,
        errorMessage: '连接超时',
        nodeStates: {
          n_review: {
            status: 'error',
            round: 1,
            summary: '',
            artifactIds: [],
            sessionIds: ['ses_1'],
          },
          n_fix: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: [] },
          n_deploy: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
        },
      }),
    ],
  ] as const)('renders anchored action pill with tooltip for %s', (kind, shortLabel, run) => {
    const node = run.graph.nodes[0]!;
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowNodeCard
          node={node}
          pos={{ x: 0, y: 0, rank: 0 }}
          nodeW={206}
          nodeH={108}
          run={run}
          nodeState={run.nodeStates[node.id]}
          artifacts={[]}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-node-attention-anchor');
    const btnMatch =
      html.match(/<button[^>]*data-node-attention-trigger[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(btnMatch).toContain(`data-node-attention="${kind}"`);
    expect(btnMatch).toContain('aria-label="');
    expect(btnMatch).toContain('data-slot="tooltip-trigger"');
    expect(btnMatch).toContain(shortLabel);
    if (kind === 'error') {
      expect(btnMatch).toContain('data-node-error-icon=""');
    }
  });

  it('renders button trigger for bubbled paused_limit on WorkflowSubworkflowNodeCard', () => {
    const childRun = makeLimitRun({
      id: 'wfr_child',
      parentRunId: 'wfr_parent',
      parentNodeId: 'n_sub',
      depth: 1,
      name: '子审查流',
    });
    const subNode = makeSubNode('n_sub', '子流程');
    const parentRun: WorkflowRun = {
      ...makeLimitRun({
        id: 'wfr_parent',
        status: 'running',
        currentNodeId: 'n_sub',
        limitEdgeId: null,
        graph: { nodes: [subNode], edges: [] },
        edgeTraversals: {},
        nodeStates: {
          n_sub: {
            status: 'waiting_subworkflow',
            round: 1,
            summary: '',
            artifactIds: [],
            sessionIds: [],
            childRunIds: ['wfr_child'],
          },
        },
      }),
    };
    const runsById = { wfr_parent: parentRun, wfr_child: childRun };
    const subSummary = selectSubworkflowRuntimeSummary(parentRun, subNode, runsById);

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowSubworkflowNodeCard
          surfaceKey="parent:n_sub"
          node={subNode}
          subSummary={subSummary}
          pos={{ x: 0, y: 0, rank: 0 }}
          nodeW={300}
          nodeH={136}
          run={parentRun}
          nodeState={parentRun.nodeStates.n_sub}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-node-attention-anchor');
    const btnMatch =
      html.match(/<button[^>]*data-node-attention-trigger[^>]*>[\s\S]*?<\/button>/)?.[0] ?? '';
    expect(btnMatch).toContain('data-node-attention="paused_limit"');
    expect(btnMatch).toContain('aria-label="');
    expect(btnMatch).toContain('达上限');
  });
});

describe('WorkflowNodeAttentionPopoverBody actions', () => {
  it('renders paused_limit transitions and dispatches branch, add_round, and terminate', () => {
    const run = makeLimitRun();
    const attention = resolveNodeAttention(run, run.graph.nodes[0]!, run.nodeStates.n_review);
    const handlers = makeHandlers();
    const tree = renderBodyTree({
      run,
      workflowRunsById: { [run.id]: run },
      attention,
      lastSessionId: 'ses_1',
      ...handlers,
    });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('达上限待裁决');
    expect(html).toContain('「退回修复」已达 2/2 次');
    expect(html).toContain('发布');
    expect(html).toContain('通过发布');
    expect(html).toContain('强制收口');
    expect(html).toContain('退出');
    expect(html).toContain('再加 1 轮');
    expect(html).toContain('上限 2 → 3');
    expect(html).toContain('终止');

    (findButtonByAttr(tree, 'data-limit-branch-btn', 'e_pass').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-limit-branch-btn', 'e_exit').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-limit-add-round-btn').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-inspector-limit-terminate').props.onClick as () => void)();

    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(1, 'wfr_1', 'branch', 'e_pass');
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(2, 'wfr_1', 'branch', 'e_exit');
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(3, 'wfr_1', 'add_round');
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(4, 'wfr_1', 'terminate');
    expect(handlers.onActionDone).toHaveBeenCalledTimes(4);
  });

  it('renders stopped_without_handoff edges and terminal fallback advance button', () => {
    const runWithEdges = makeLimitRun({ status: 'stopped_without_handoff', limitEdgeId: null });
    const attEdges = resolveNodeAttention(
      runWithEdges,
      runWithEdges.graph.nodes[0]!,
      runWithEdges.nodeStates.n_review,
    );
    const h1 = makeHandlers();
    const tree1 = renderBodyTree({
      run: runWithEdges,
      workflowRunsById: { [runWithEdges.id]: runWithEdges },
      attention: attEdges,
      ...h1,
    });
    const html1 = renderToStaticMarkup(tree1);
    expect(html1).toContain('通过发布');
    expect(html1).toContain('目标：发布');
    (
      findButtonByAttr(tree1, 'data-inspector-advance-edge', 'e_pass').props.onClick as () => void
    )();
    expect(h1.onAdvance).toHaveBeenCalledWith('wfr_1', 'e_pass');
    expect(h1.onActionDone).toHaveBeenCalledTimes(1);

    const terminalNode = makeAgentNode('n_end', '收尾');
    const terminalRun = makeLimitRun({
      status: 'stopped_without_handoff',
      currentNodeId: 'n_end',
      limitEdgeId: null,
      graph: { nodes: [terminalNode], edges: [] },
      nodeStates: {
        n_end: { status: 'waiting_input', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
    });
    const attTerm = resolveNodeAttention(terminalRun, terminalNode, terminalRun.nodeStates.n_end);
    const h2 = makeHandlers();
    const tree2 = renderBodyTree({
      run: terminalRun,
      workflowRunsById: { [terminalRun.id]: terminalRun },
      attention: attTerm,
      ...h2,
    });
    expect(renderToStaticMarkup(tree2)).toContain('继续推进');
    (findButtonByAttr(tree2, 'data-inspector-advance-complete').props.onClick as () => void)();
    expect(h2.onAdvance).toHaveBeenCalledWith('wfr_1');
    expect(h2.onActionDone).toHaveBeenCalledTimes(1);
  });

  it('wires waiting_input answer and error retry actions', () => {
    const waitingRun = makeLimitRun({
      status: 'waiting_input',
      limitEdgeId: null,
      pendingQuestionPrompt: '请确认发布范围',
    });
    const waitingAtt = resolveNodeAttention(
      waitingRun,
      waitingRun.graph.nodes[0]!,
      waitingRun.nodeStates.n_review,
    );
    const hWait = makeHandlers();
    const waitTree = renderBodyTree({
      run: waitingRun,
      workflowRunsById: { [waitingRun.id]: waitingRun },
      attention: waitingAtt,
      lastSessionId: 'ses_1',
      ...hWait,
    });
    expect(renderToStaticMarkup(waitTree)).toContain('去回答');
    (findButtonByAttr(waitTree, 'data-inspector-answer-btn').props.onClick as () => void)();
    expect(hWait.onOpenSession).toHaveBeenCalledWith('ses_1');
    expect(hWait.onActionDone).toHaveBeenCalledTimes(1);

    const errRun = makeLimitRun({
      status: 'error',
      limitEdgeId: null,
      errorMessage: '连接中断',
      nodeStates: {
        n_review: {
          status: 'error',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_1'],
        },
        n_fix: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: [] },
        n_deploy: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      },
    });
    const errAtt = resolveNodeAttention(errRun, errRun.graph.nodes[0]!, errRun.nodeStates.n_review);
    const hErr = makeHandlers();
    const errTree = renderBodyTree({
      run: errRun,
      workflowRunsById: { [errRun.id]: errRun },
      attention: errAtt,
      lastSessionId: 'ses_1',
      ...hErr,
    });
    expect(renderToStaticMarkup(errTree)).toContain('重试');
    (findButtonByAttr(errTree, 'data-inspector-retry').props.onClick as () => void)();
    expect(hErr.onRetry).toHaveBeenCalledWith('wfr_1');
    expect(hErr.onActionDone).toHaveBeenCalledTimes(1);
  });

  it('wires bubbled subworkflow paused_limit drill-in and direct child-run transitions', () => {
    const childRun = makeLimitRun({
      id: 'wfr_child',
      parentRunId: 'wfr_parent',
      parentNodeId: 'n_sub',
      depth: 1,
      name: '子审查流',
    });
    const subNode = makeSubNode('n_sub', '子流程');
    const parentRun = makeLimitRun({
      id: 'wfr_parent',
      status: 'running',
      currentNodeId: 'n_sub',
      limitEdgeId: null,
      graph: { nodes: [subNode], edges: [] },
      edgeTraversals: {},
      nodeStates: {
        n_sub: {
          status: 'waiting_subworkflow',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: [],
          childRunIds: ['wfr_child'],
        },
      },
    });
    const runsById = { wfr_parent: parentRun, wfr_child: childRun };
    const subSummary = selectSubworkflowRuntimeSummary(parentRun, subNode, runsById);
    const handlers = makeHandlers();
    const tree = renderBodyTree({
      run: parentRun,
      workflowRunsById: runsById,
      bubbledAttention: subSummary?.bubbledAttention ?? null,
      ...handlers,
    });
    const html = renderToStaticMarkup(tree);
    expect(html).toContain('直达处理');
    expect(html).toContain('发布');
    expect(html).toContain('强制收口');
    expect(html).toContain('再加 1 轮');
    expect(html).toContain('上限 2 → 3');
    expect(html).toContain('终止');

    (findButtonByAttr(tree, 'data-attention-drill-btn').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-limit-branch-btn', 'e_pass').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-limit-add-round-btn').props.onClick as () => void)();
    (findButtonByAttr(tree, 'data-limit-terminate-btn').props.onClick as () => void)();

    expect(handlers.onDrillToBubbled).toHaveBeenCalledWith('ws_1', subSummary?.bubbledAttention);
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(1, 'wfr_child', 'branch', 'e_pass');
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(2, 'wfr_child', 'add_round');
    expect(handlers.onResolveLimit).toHaveBeenNthCalledWith(3, 'wfr_child', 'terminate');
    expect(handlers.onActionDone).toHaveBeenCalledTimes(4);
  });
});
