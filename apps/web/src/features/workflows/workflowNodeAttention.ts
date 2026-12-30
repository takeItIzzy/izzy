import type {
  WorkflowEdgeDef,
  WorkflowGraph,
  WorkflowNodeDef,
  WorkflowNodeRunState,
  WorkflowRun,
} from '@/store/workflowStoreTypes';
import { computeWorkflowGraphLayout, type ComputedEdgeKind } from './workflowGraphLayout';

const EDGE_KIND_ORDER: Record<ComputedEdgeKind, number> = {
  forward: 0,
  skip: 1,
  loop: 2,
};

export function sortOutEdgesForwardFirst(graph: WorkflowGraph, nodeId: string): WorkflowEdgeDef[] {
  const outEdges = graph.edges.filter((e) => e.from === nodeId);
  if (outEdges.length <= 1) return outEdges;
  const layout = computeWorkflowGraphLayout(graph);
  const kindByEdgeId = new Map<string, ComputedEdgeKind>();
  for (const ep of layout.edgePaths) {
    kindByEdgeId.set(ep.edge.id, ep.kind);
  }
  return [...outEdges].sort((a, b) => {
    const ka = EDGE_KIND_ORDER[kindByEdgeId.get(a.id) ?? 'forward'];
    const kb = EDGE_KIND_ORDER[kindByEdgeId.get(b.id) ?? 'forward'];
    return ka - kb;
  });
}

export type WorkflowNodeAttentionKind =
  | 'error'
  | 'paused_limit'
  | 'waiting_input'
  | 'stopped_without_handoff';

export interface WorkflowLimitBranchOption {
  readonly edge: WorkflowEdgeDef;
  readonly targetTitle: string;
  readonly isExit: boolean;
  readonly target?: WorkflowNodeDef;
}

export interface WorkflowNodeAttention {
  readonly kind: WorkflowNodeAttentionKind;
  readonly severity: 'destructive' | 'warning';
  readonly headerLabel: string;
  readonly shortLabel: string;
  readonly message: string;
  readonly tooltip: string;
  readonly limitEdge?: WorkflowEdgeDef;
  readonly branchOptions?: readonly WorkflowLimitBranchOption[];
  readonly outEdges?: readonly WorkflowEdgeDef[];
}

export function resolveNodeAttention(
  run: WorkflowRun | null | undefined,
  node: WorkflowNodeDef,
  nodeState: WorkflowNodeRunState | undefined,
): WorkflowNodeAttention | null {
  if (!run) return null;

  if (nodeState?.status === 'error') {
    const msg = run.errorMessage || 'CLI 连接中断';
    return {
      kind: 'error',
      severity: 'destructive',
      headerLabel: '报错',
      shortLabel: '报错',
      message: msg,
      tooltip: msg,
    };
  }

  if (run.currentNodeId !== node.id) return null;

  if (run.status === 'paused_limit') {
    const limitEdge = run.limitEdgeId
      ? run.graph.edges.find((e) => e.id === run.limitEdgeId)
      : undefined;
    if (!limitEdge) return null;
    const count = run.edgeTraversals[limitEdge.id] ?? 0;
    const branchOptions: WorkflowLimitBranchOption[] = sortOutEdgesForwardFirst(run.graph, node.id)
      .filter(
        (e) =>
          e.id !== limitEdge.id &&
          (!e.maxTraversals || (run.edgeTraversals[e.id] ?? 0) < e.maxTraversals),
      )
      .map((edge): WorkflowLimitBranchOption | null => {
        if (edge.targetExitId) {
          const exit = run.graph.exits?.find((ex) => ex.id === edge.targetExitId);
          return exit ? { edge, targetTitle: exit.label, isExit: true } : null;
        }
        const target = run.graph.nodes.find((n) => n.id === edge.to);
        return target ? { edge, targetTitle: target.title, isExit: false, target } : null;
      })
      .filter((item): item is WorkflowLimitBranchOption => item !== null);
    const message = `边「${limitEdge.label}」已触发 ${count}/${limitEdge.maxTraversals} 次，等待人工裁决。`;
    return {
      kind: 'paused_limit',
      severity: 'warning',
      headerLabel: '达上限待裁决',
      shortLabel: '达上限',
      message,
      tooltip: `循环已达上限：${message}`,
      limitEdge,
      branchOptions,
    };
  }

  if (run.status === 'waiting_input' && run.pendingQuestionPrompt) {
    return {
      kind: 'waiting_input',
      severity: 'warning',
      headerLabel: '等待输入',
      shortLabel: '待输入',
      message: run.pendingQuestionPrompt,
      tooltip: `等待输入：${run.pendingQuestionPrompt}`,
    };
  }

  if (run.status === 'stopped_without_handoff') {
    const outEdges = sortOutEdgesForwardFirst(run.graph, node.id);
    const message = `「${node.title}」未调用交接工具即停止，可手动推进。`;
    return {
      kind: 'stopped_without_handoff',
      severity: 'warning',
      headerLabel: '待手动推进',
      shortLabel: '待推进',
      message,
      tooltip: message,
      outEdges,
    };
  }

  return null;
}
