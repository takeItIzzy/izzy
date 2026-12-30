import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type {
  SubworkflowNodeDef,
  WorkflowNodeDef,
  WorkflowRun,
  WorkflowTemplate,
} from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { selectSubworkflowRuntimeSummary } from '../workflowHierarchySelectors';
import { WorkflowSubworkflowNodeCard } from '../WorkflowSubworkflowNodeCard';

function makeAgentNode(id: string, title: string): WorkflowNodeDef {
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

function makeSubNode(id: string, title: string, subTemplateId: string): SubworkflowNodeDef {
  return {
    id,
    kind: 'subworkflow',
    title,
    reentry: 'reuse',
    subTemplateId,
  };
}

function makeSubTemplate(): WorkflowTemplate {
  return {
    id: 'tpl_sub',
    name: '审查子流程',
    description: '',
    graph: {
      nodes: [makeAgentNode('s1', '开发实现'), makeAgentNode('s2', '对抗审查')],
      edges: [
        {
          id: 'se1',
          from: 's1',
          to: 's2',
          label: '提交审查',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
      exits: [
        { id: 'exit_pass', label: '审查通过' },
        { id: 'exit_reject', label: '退回重写' },
      ],
    },
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeParentRun(subNode: SubworkflowNodeDef, childRunIds?: string[]): WorkflowRun {
  return {
    id: 'wfr_parent',
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: '主流程',
    goal: '',
    status: 'running',
    currentNodeId: subNode.id,
    graph: { nodes: [subNode], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      [subNode.id]: {
        status: childRunIds?.length ? 'waiting_subworkflow' : 'pending',
        round: childRunIds?.length ? 1 : 0,
        summary: '',
        artifactIds: [],
        sessionIds: [],
        childRunIds,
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
}

function makeChildRun(tpl: WorkflowTemplate): WorkflowRun {
  return {
    id: 'wfr_child',
    workspaceId: 'ws_1',
    templateId: tpl.id,
    seedSessionId: null,
    parentRunId: 'wfr_parent',
    parentNodeId: 'n_sub',
    parentSessionId: null,
    depth: 1,
    roundInParent: 1,
    completedExitId: null,
    name: tpl.name,
    goal: '',
    status: 'running',
    currentNodeId: 's2',
    graph: tpl.graph,
    edgeTraversals: { se1: 1 },
    lastTraversedEdgeId: 'se1',
    nodeStates: {
      s1: { status: 'done', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      s2: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: false,
    createdAt: 120,
    updatedAt: 220,
    completedAt: null,
  };
}

function textOf(html: string): string {
  return html.replace(/<[^>]+>/g, '');
}

describe('WorkflowSubworkflowNodeCard', () => {
  it('renders 0/N and 待执行 (not 0/0 or 节点) for an unstarted subworkflow in a running parent', () => {
    const tpl = makeSubTemplate();
    const subNode = makeSubNode('n_sub', '代码实现与对抗审查', tpl.id);
    const parentRun = makeParentRun(subNode);
    const subSummary = selectSubworkflowRuntimeSummary(parentRun, subNode, {
      wfr_parent: parentRun,
    });

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowSubworkflowNodeCard
          surfaceKey="parent:n_sub"
          node={subNode}
          subTemplate={tpl}
          subSummary={subSummary}
          pos={{ x: 0, y: 0, rank: 0 }}
          nodeW={336}
          nodeH={132}
          run={parentRun}
          nodeState={parentRun.nodeStates.n_sub}
          selected={false}
          ports={{}}
          onSelect={() => {}}
          onDrillIn={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-node-status="pending"');
    expect(textOf(html)).toContain('0/2');
    expect(textOf(html)).not.toContain('0/0');
    expect(textOf(html)).toContain('待执行');
    expect(html).not.toContain('data-subworkflow-drill-chevron');
  });

  it('renders active waiting_subworkflow without attention as running with progress and drill-in chevron', () => {
    const tpl = makeSubTemplate();
    const subNode = makeSubNode('n_sub', '代码实现与对抗审查', tpl.id);
    const parentRun = makeParentRun(subNode, ['wfr_child']);
    const childRun = makeChildRun(tpl);
    const subSummary = selectSubworkflowRuntimeSummary(parentRun, subNode, {
      wfr_parent: parentRun,
      wfr_child: childRun,
    });

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowSubworkflowNodeCard
          surfaceKey="parent:n_sub"
          node={subNode}
          subTemplate={tpl}
          subSummary={subSummary}
          pos={{ x: 0, y: 0, rank: 0 }}
          nodeW={336}
          nodeH={132}
          run={parentRun}
          nodeState={parentRun.nodeStates.n_sub}
          selected={false}
          ports={{}}
          onSelect={() => {}}
          onDrillIn={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-node-status="running"');
    expect(html).not.toContain('data-node-status="waiting_input"');
    expect(textOf(html)).toContain('1/2');
    expect(textOf(html)).toContain('已完成');
    expect(textOf(html)).toContain('运行中');
    expect(html).toContain('data-subworkflow-drill-chevron');
  });

  it('renders node/exit metadata and hides step status labels in template mode', () => {
    const tpl = makeSubTemplate();
    const subNode = makeSubNode('n_sub', '代码实现与对抗审查', tpl.id);

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <WorkflowSubworkflowNodeCard
          surfaceKey="tpl:n_sub"
          node={subNode}
          subTemplate={tpl}
          subSummary={null}
          pos={{ x: 0, y: 0, rank: 0 }}
          nodeW={336}
          nodeH={132}
          run={null}
          selected={false}
          ports={{}}
          onSelect={() => {}}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-node-status="template"');
    expect(textOf(html)).toContain('2 节点 · 2 出口');
    const miniCanvasHtml = html.match(/data-subworkflow-mini-canvas[\s\S]*$/)?.[0] ?? '';
    expect(textOf(miniCanvasHtml)).toContain('开发实现');
    expect(textOf(miniCanvasHtml)).toContain('对抗审查');
    expect(textOf(miniCanvasHtml)).not.toContain('待执行');
    expect(textOf(miniCanvasHtml)).not.toContain('节点');
  });
});
