import {
  MAX_WORKFLOW_EXITS,
  type WorkflowEdgeDef,
  type WorkflowExitDef,
  type WorkflowGraph,
  type WorkflowNodeDef,
  type WorkflowTemplate,
} from '@izzy/shared';
import type { ModelPreference } from './storeTypes';
import type { WorkflowNodePatch } from './workflowStoreTypes';

function randomShortId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${rand}${Date.now().toString(36).slice(-3)}`;
}

function preserveExits(graph: WorkflowGraph): Pick<WorkflowGraph, 'exits'> {
  return graph.exits ? { exits: graph.exits.map((exit) => ({ ...exit })) } : {};
}

export function cloneGraph(graph: WorkflowGraph): WorkflowGraph {
  return {
    nodes: graph.nodes.map((n) => ({ ...n })),
    edges: graph.edges.map((e) => ({ ...e })),
    ...preserveExits(graph),
  };
}

export function buildNewNodeGraph(
  graph: WorkflowGraph,
  model: ModelPreference,
): { readonly graph: WorkflowGraph; readonly createdNode: WorkflowNodeDef } {
  const createdNode: WorkflowNodeDef = {
    id: randomShortId('n'),
    kind: 'agent',
    title: `节点 ${graph.nodes.length + 1}`,
    mode: 'auto',
    reentry: 'reuse',
    provider: model.provider,
    modelId: model.modelId,
    thinkingLevel: model.thinkingLevel,
    sop: '',
  };
  const last = graph.nodes[graph.nodes.length - 1];
  const edges = last
    ? [
        ...graph.edges,
        {
          id: randomShortId('e'),
          from: last.id,
          to: createdNode.id,
          label: '继续',
          maxTraversals: null,
          onLimitReached: 'pause' as const,
        },
      ]
    : [...graph.edges];
  return {
    graph: { nodes: [...graph.nodes, createdNode], edges, ...preserveExits(graph) },
    createdNode,
  };
}

export function buildNewSubworkflowNodeGraph(
  graph: WorkflowGraph,
  subTemplate: WorkflowTemplate,
): { readonly graph: WorkflowGraph; readonly createdNode: WorkflowNodeDef } {
  const createdNode: WorkflowNodeDef = {
    id: randomShortId('n_sub'),
    kind: 'subworkflow',
    title: subTemplate.name || `子工作流 ${graph.nodes.length + 1}`,
    reentry: 'reuse',
    subTemplateId: subTemplate.id,
  };
  const last = graph.nodes[graph.nodes.length - 1];
  const edges = last
    ? [
        ...graph.edges,
        {
          id: randomShortId('e'),
          from: last.id,
          to: createdNode.id,
          label: '进入子流',
          maxTraversals: null,
          onLimitReached: 'pause' as const,
        },
      ]
    : [...graph.edges];
  return {
    graph: { nodes: [...graph.nodes, createdNode], edges, ...preserveExits(graph) },
    createdNode,
  };
}

export function updateNodeInGraph(
  graph: WorkflowGraph,
  nodeId: string,
  patch: WorkflowNodePatch,
): WorkflowGraph {
  let stripSourceExits = false;
  const nodes = graph.nodes.map((n): WorkflowNodeDef => {
    if (n.id !== nodeId) return n;
    const nextKind = patch.kind ?? n.kind;
    if (n.kind === 'agent' && nextKind === 'subworkflow') {
      const subPatch = patch as Partial<Extract<WorkflowNodeDef, { kind: 'subworkflow' }>>;
      return {
        id: n.id,
        kind: 'subworkflow',
        title: subPatch.title ?? n.title,
        reentry: subPatch.reentry ?? n.reentry,
        subTemplateId: subPatch.subTemplateId ?? '',
        ...(subPatch.goalOverride !== undefined ? { goalOverride: subPatch.goalOverride } : {}),
      };
    }
    if (n.kind === 'subworkflow' && nextKind === 'agent') {
      stripSourceExits = true;
      const agentPatch = patch as Partial<Extract<WorkflowNodeDef, { kind: 'agent' }>>;
      return {
        id: n.id,
        kind: 'agent',
        title: agentPatch.title ?? n.title,
        reentry: agentPatch.reentry ?? n.reentry,
        mode: agentPatch.mode ?? 'auto',
        provider: agentPatch.provider ?? 'antigravity',
        modelId: agentPatch.modelId ?? 'claude-sonnet-4-6',
        thinkingLevel: agentPatch.thinkingLevel ?? 'high',
        sop: agentPatch.sop ?? '',
      };
    }
    if (
      n.kind === 'subworkflow' &&
      nextKind === 'subworkflow' &&
      'subTemplateId' in patch &&
      patch.subTemplateId !== undefined &&
      patch.subTemplateId !== n.subTemplateId
    ) {
      stripSourceExits = true;
    }
    return { ...n, ...patch } as WorkflowNodeDef;
  });
  const edges = stripSourceExits
    ? graph.edges.map((e) => {
        if (e.from !== nodeId || e.sourceExitId === undefined) return e;
        const nextEdge = { ...e };
        delete nextEdge.sourceExitId;
        return nextEdge;
      })
    : [...graph.edges];
  return {
    nodes,
    edges,
    ...preserveExits(graph),
  };
}

export function deleteNodeFromGraph(graph: WorkflowGraph, nodeId: string): WorkflowGraph {
  return {
    nodes: graph.nodes.filter((n) => n.id !== nodeId),
    edges: graph.edges.filter((e) => e.from !== nodeId && e.to !== nodeId),
    ...preserveExits(graph),
  };
}

export function addEdgeToGraph(
  graph: WorkflowGraph,
  edge: Omit<WorkflowEdgeDef, 'id'>,
): { readonly graph: WorkflowGraph; readonly createdEdge: WorkflowEdgeDef } {
  const createdEdge: WorkflowEdgeDef = { ...edge, id: randomShortId('e') };
  return {
    graph: {
      nodes: [...graph.nodes],
      edges: [...graph.edges, createdEdge],
      ...preserveExits(graph),
    },
    createdEdge,
  };
}

export function updateEdgeInGraph(
  graph: WorkflowGraph,
  edgeId: string,
  patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
): WorkflowGraph {
  return {
    nodes: [...graph.nodes],
    edges: graph.edges.map((e) => (e.id === edgeId ? { ...e, ...patch } : e)),
    ...preserveExits(graph),
  };
}

export function deleteEdgeFromGraph(graph: WorkflowGraph, edgeId: string): WorkflowGraph {
  return {
    nodes: [...graph.nodes],
    edges: graph.edges.filter((e) => e.id !== edgeId),
    ...preserveExits(graph),
  };
}

export function addExitToGraph(
  graph: WorkflowGraph,
  label?: string,
): { readonly graph: WorkflowGraph; readonly createdExit: WorkflowExitDef | null } {
  const current = graph.exits ?? [];
  if (current.length >= MAX_WORKFLOW_EXITS) {
    return { graph, createdExit: null };
  }
  const createdExit: WorkflowExitDef = {
    id: randomShortId('exit'),
    label: label?.trim() || `出口 ${current.length + 1}`,
  };
  return {
    graph: {
      nodes: [...graph.nodes],
      edges: [...graph.edges],
      exits: [...current, createdExit],
    },
    createdExit,
  };
}

export function updateExitInGraph(
  graph: WorkflowGraph,
  exitId: string,
  label: string,
): WorkflowGraph {
  const trimmed = label.trim();
  if (!trimmed || !graph.exits) return graph;
  return {
    nodes: [...graph.nodes],
    edges: [...graph.edges],
    exits: graph.exits.map((ex) => (ex.id === exitId ? { ...ex, label: trimmed } : ex)),
  };
}

export function deleteExitFromGraph(graph: WorkflowGraph, exitId: string): WorkflowGraph {
  const nextExits = (graph.exits ?? []).filter((ex) => ex.id !== exitId);
  return {
    nodes: [...graph.nodes],
    edges: graph.edges.filter((e) => e.targetExitId !== exitId),
    ...(nextExits.length > 0 ? { exits: nextExits } : {}),
  };
}
