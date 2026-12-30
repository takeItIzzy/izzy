import {
  MAX_WORKFLOW_EXITS,
  isSubworkflowNode,
  type WorkflowGraph,
  type WorkflowNodeDef,
  type WorkflowRun,
} from '@izzy/shared';

export type GraphValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly message: string };

export type HotGraphEditValidationResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: 'WORKFLOW_GRAPH_INVALID' | 'WORKFLOW_NODE_IMMUTABLE';
      readonly message: string;
    };

function areNodesEqual(a: WorkflowNodeDef, b: WorkflowNodeDef): boolean {
  if (a.kind !== b.kind || a.id !== b.id || a.title !== b.title || a.reentry !== b.reentry) {
    return false;
  }
  if (a.kind === 'subworkflow' && b.kind === 'subworkflow') {
    return a.subTemplateId === b.subTemplateId && (a.goalOverride ?? '') === (b.goalOverride ?? '');
  }
  if (a.kind === 'agent' && b.kind === 'agent') {
    return (
      a.mode === b.mode &&
      a.provider === b.provider &&
      a.modelId === b.modelId &&
      a.thinkingLevel === b.thinkingLevel &&
      a.sop === b.sop
    );
  }
  return false;
}

/**
 * Validates structural invariants of a workflow graph (pure, zero IO).
 */
export function validateWorkflowGraph(graph: WorkflowGraph): GraphValidationResult {
  if (graph.nodes.length === 0) {
    return { ok: false, message: 'Workflow graph must contain at least one node' };
  }

  const nodeById = new Map<string, WorkflowNodeDef>();
  for (const node of graph.nodes) {
    if (nodeById.has(node.id)) {
      return { ok: false, message: `Duplicate workflow node id: ${node.id}` };
    }
    nodeById.set(node.id, node);
  }

  const exits = graph.exits ?? [];
  if (exits.length > MAX_WORKFLOW_EXITS) {
    return { ok: false, message: `Workflow graph cannot define more than ${MAX_WORKFLOW_EXITS} exits` };
  }
  const exitIds = new Set<string>();
  for (const exit of exits) {
    if (exitIds.has(exit.id)) {
      return { ok: false, message: `Duplicate workflow exit id: ${exit.id}` };
    }
    exitIds.add(exit.id);
  }

  const edgeIds = new Set<string>();
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) {
      return { ok: false, message: `Duplicate workflow edge id: ${edge.id}` };
    }
    edgeIds.add(edge.id);

    const fromNode = nodeById.get(edge.from);
    if (!fromNode) {
      return {
        ok: false,
        message: `Workflow edge "${edge.id}" references missing source node "${edge.from}"`,
      };
    }

    if (edge.sourceExitId !== undefined && !isSubworkflowNode(fromNode)) {
      return {
        ok: false,
        message: `Workflow edge "${edge.id}" cannot set sourceExitId from non-subworkflow node "${edge.from}"`,
      };
    }

    const hasTargetNode = edge.to !== null;
    const hasTargetExit = edge.targetExitId !== undefined;
    if (hasTargetNode === hasTargetExit) {
      return {
        ok: false,
        message: `Workflow edge "${edge.id}" must specify exactly one of "to" or "targetExitId"`,
      };
    }

    if (hasTargetNode) {
      if (!nodeById.has(edge.to!)) {
        return {
          ok: false,
          message: `Workflow edge "${edge.id}" references missing target node "${edge.to}"`,
        };
      }
      if (edge.from === edge.to) {
        return {
          ok: false,
          message: `Workflow edge "${edge.id}" cannot be a self-loop on node "${edge.from}"`,
        };
      }
    } else if (!exitIds.has(edge.targetExitId!)) {
      return {
        ok: false,
        message: `Workflow edge "${edge.id}" references missing target exit "${edge.targetExitId}"`,
      };
    }

    if (
      edge.maxTraversals !== null &&
      (!Number.isInteger(edge.maxTraversals) || edge.maxTraversals < 1)
    ) {
      return {
        ok: false,
        message: `Workflow edge "${edge.id}" maxTraversals must be null or a positive integer`,
      };
    }
  }

  return { ok: true };
}

/**
 * Validates hot-editing a workflow run's graph while preserving completed node history
 * and protecting the currently active node from removal.
 */
export function validateHotGraphEdit(
  run: WorkflowRun,
  nextGraph: WorkflowGraph,
): HotGraphEditValidationResult {
  const structural = validateWorkflowGraph(nextGraph);
  if (!structural.ok) {
    return { ok: false, code: 'WORKFLOW_GRAPH_INVALID', message: structural.message };
  }

  const nextNodeById = new Map<string, WorkflowNodeDef>();
  for (const node of nextGraph.nodes) {
    nextNodeById.set(node.id, node);
  }

  for (const prevNode of run.graph.nodes) {
    const state = run.nodeStates[prevNode.id];
    const nextNode = nextNodeById.get(prevNode.id);
    if (state?.status === 'done') {
      if (!nextNode) {
        return {
          ok: false,
          code: 'WORKFLOW_NODE_IMMUTABLE',
          message: `Completed node "${prevNode.title}" (${prevNode.id}) cannot be removed`,
        };
      }
      if (!areNodesEqual(prevNode, nextNode)) {
        return {
          ok: false,
          code: 'WORKFLOW_NODE_IMMUTABLE',
          message: `Completed node "${prevNode.title}" (${prevNode.id}) cannot be modified`,
        };
      }
    }
  }

  if (
    run.status !== 'draft' &&
    run.status !== 'completed' &&
    run.currentNodeId &&
    !nextNodeById.has(run.currentNodeId)
  ) {
    return {
      ok: false,
      code: 'WORKFLOW_NODE_IMMUTABLE',
      message: `Active node "${run.currentNodeId}" cannot be removed while run is ${run.status}`,
    };
  }

  return { ok: true };
}
