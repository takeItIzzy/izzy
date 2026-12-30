import {
  MAX_RECENT_WORKFLOW_TRANSITIONS,
  type WorkflowEdgeDef,
  type WorkflowGraph,
  type WorkflowNodeDef,
  type WorkflowNodeRunState,
  type WorkflowRun,
  type WorkflowTransitionRecord,
} from '@izzy/shared';

export type NodeSessionAction =
  | { readonly action: 'reuse'; readonly sessionId: string }
  | { readonly action: 'create' };

export type OutgoingTransition =
  | { readonly kind: 'complete_run' }
  | {
      readonly kind: 'complete_exit';
      readonly edge: WorkflowEdgeDef;
      readonly exitId: string;
      readonly nextCount: number;
      readonly autoBranchedFromEdgeId?: string;
    }
  | {
      readonly kind: 'traverse';
      readonly edge: WorkflowEdgeDef;
      readonly nextCount: number;
      readonly autoBranchedFromEdgeId?: string;
    }
  | { readonly kind: 'pause_limit'; readonly edge: WorkflowEdgeDef }
  | { readonly kind: 'invalid'; readonly message: string };

export function createInitialNodeStates(
  graph: WorkflowGraph,
): Record<string, WorkflowNodeRunState> {
  const states: Record<string, WorkflowNodeRunState> = {};
  for (const node of graph.nodes) {
    states[node.id] = {
      status: 'pending',
      round: 0,
      summary: '',
      artifactIds: [],
      sessionIds: [],
    };
  }
  return states;
}

export function createInitialEdgeTraversals(graph: WorkflowGraph): Record<string, number> {
  const traversals: Record<string, number> = {};
  for (const edge of graph.edges) {
    traversals[edge.id] = 0;
  }
  return traversals;
}

export function mergeUniqueIds(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  if (incoming.length === 0) return [...existing];
  const seen = new Set(existing);
  const out = [...existing];
  for (const id of incoming) {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function resolveNodeSessionAction(
  node: WorkflowNodeDef,
  state: WorkflowNodeRunState | undefined,
): NodeSessionAction {
  if (node.reentry === 'reuse' && state && state.sessionIds.length > 0) {
    return { action: 'reuse', sessionId: state.sessionIds[state.sessionIds.length - 1]! };
  }
  return { action: 'create' };
}

function isForwardEdge(graph: WorkflowGraph, edge: WorkflowEdgeDef): boolean {
  if (edge.targetExitId !== undefined) return true;
  const fromIdx = graph.nodes.findIndex((n) => n.id === edge.from);
  const toIdx = graph.nodes.findIndex((n) => n.id === edge.to);
  return fromIdx >= 0 && toIdx > fromIdx;
}

function isWithinLimit(run: WorkflowRun, edge: WorkflowEdgeDef): boolean {
  if (edge.maxTraversals === null) return true;
  return (run.edgeTraversals[edge.id] ?? 0) < edge.maxTraversals;
}

export function findEligibleAlternateEdges(
  run: WorkflowRun,
  fromNodeId: string,
  excludedEdgeId: string,
): WorkflowEdgeDef[] {
  const candidates = run.graph.edges.filter(
    (edge) => edge.from === fromNodeId && edge.id !== excludedEdgeId && isWithinLimit(run, edge),
  );
  return [...candidates].sort((a, b) => {
    const aForward = isForwardEdge(run.graph, a) ? 0 : 1;
    const bForward = isForwardEdge(run.graph, b) ? 0 : 1;
    return aForward - bForward;
  });
}

export function resolveOutgoingTransition(
  run: WorkflowRun,
  fromNodeId: string,
  requestedEdgeId?: string,
): OutgoingTransition {
  const outgoing = run.graph.edges.filter((e) => e.from === fromNodeId);
  if (outgoing.length === 0 && !requestedEdgeId) {
    return { kind: 'complete_run' };
  }

  let selected: WorkflowEdgeDef | undefined;
  if (requestedEdgeId) {
    selected = outgoing.find((e) => e.id === requestedEdgeId);
    if (!selected) {
      const options = outgoing
        .map((e) => `"${e.id}" (${e.label || e.targetExitId || e.to})`)
        .join(', ');
      return {
        kind: 'invalid',
        message: options
          ? `Edge "${requestedEdgeId}" is not an outgoing edge from node "${fromNodeId}". Valid edges: ${options}`
          : `Node "${fromNodeId}" has no outgoing edges; omit edgeId to complete the workflow.`,
      };
    }
  } else if (outgoing.length === 1) {
    selected = outgoing[0];
  } else {
    const options = outgoing
      .map((e) => `"${e.id}" (${e.label || e.targetExitId || e.to})`)
      .join(', ');
    return {
      kind: 'invalid',
      message: `Node "${fromNodeId}" has multiple outgoing edges. Pass edgeId with one of: ${options}`,
    };
  }

  if (!selected) {
    return { kind: 'complete_run' };
  }

  const currentCount = run.edgeTraversals[selected.id] ?? 0;
  if (selected.maxTraversals !== null && currentCount >= selected.maxTraversals) {
    if (selected.onLimitReached === 'auto_branch') {
      const alternates = findEligibleAlternateEdges(run, fromNodeId, selected.id);
      const alt = alternates[0];
      if (alt) {
        const altNextCount = (run.edgeTraversals[alt.id] ?? 0) + 1;
        if (alt.targetExitId !== undefined) {
          return {
            kind: 'complete_exit',
            edge: alt,
            exitId: alt.targetExitId,
            nextCount: altNextCount,
            autoBranchedFromEdgeId: selected.id,
          };
        }
        return {
          kind: 'traverse',
          edge: alt,
          nextCount: altNextCount,
          autoBranchedFromEdgeId: selected.id,
        };
      }
    }
    return { kind: 'pause_limit', edge: selected };
  }

  if (selected.targetExitId !== undefined) {
    return {
      kind: 'complete_exit',
      edge: selected,
      exitId: selected.targetExitId,
      nextCount: currentCount + 1,
    };
  }

  return {
    kind: 'traverse',
    edge: selected,
    nextCount: currentCount + 1,
  };
}

export function nextRunTimestamp(prevUpdatedAt: number, now = Date.now()): number {
  return now > prevUpdatedAt ? now : prevUpdatedAt + 1;
}

export function applyEnterNode(
  run: WorkflowRun,
  nodeId: string,
  sessionId: string,
  now: number,
  initialStatus: 'running' | 'waiting_input' = 'running',
): WorkflowRun {
  const prev = run.nodeStates[nodeId] ?? {
    status: 'pending' as const,
    round: 0,
    summary: '',
    artifactIds: [],
    sessionIds: [],
  };
  return {
    ...run,
    status: initialStatus,
    currentNodeId: nodeId,
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: {
        ...prev,
        status: initialStatus,
        round: prev.round + 1,
        sessionIds: mergeUniqueIds(prev.sessionIds, [sessionId]),
      },
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function appendRecentTransition(
  existing: readonly WorkflowTransitionRecord[] | undefined,
  entry: Omit<WorkflowTransitionRecord, 'seq'>,
): WorkflowTransitionRecord[] {
  const prev = existing ?? [];
  const nextSeq = (prev.at(-1)?.seq ?? 0) + 1;
  return [...prev, { ...entry, seq: nextSeq }].slice(-MAX_RECENT_WORKFLOW_TRANSITIONS);
}

function buildSettledNodeState(
  prev: WorkflowNodeRunState | undefined,
  status: WorkflowNodeRunState['status'],
  summary: string,
  artifactIds: readonly string[],
  now: number,
  edgeId: string | null,
): WorkflowNodeRunState {
  const base: WorkflowNodeRunState = prev ?? {
    status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [],
  };
  return {
    ...base,
    status,
    summary: summary.trim() || base.summary,
    artifactIds: mergeUniqueIds(base.artifactIds, artifactIds),
    latestArtifactIds: mergeUniqueIds([], artifactIds),
    lastCompletedAt: now,
    lastEdgeId: edgeId,
  };
}

export function applyNodeDoneAndTraverse(
  run: WorkflowRun, fromNodeId: string, edge: WorkflowEdgeDef, nextCount: number,
  summary: string, artifactIds: readonly string[], now: number,
): WorkflowRun {
  const prevFrom = run.nodeStates[fromNodeId];
  return {
    ...run, status: 'running', currentNodeId: edge.to,
    edgeTraversals: { ...run.edgeTraversals, [edge.id]: nextCount },
    lastTraversedEdgeId: edge.id,
    recentTransitions: appendRecentTransition(run.recentTransitions, {
      fromNodeId, toNodeId: edge.to, edgeId: edge.id, edgeLabel: edge.label,
      fromRound: prevFrom?.round || 1, at: now,
    }),
    limitEdgeId: null, errorMessage: null, pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [fromNodeId]: buildSettledNodeState(prevFrom, 'done', summary, artifactIds, now, edge.id),
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function applyCompleteRun(
  run: WorkflowRun, fromNodeId: string, summary: string, artifactIds: readonly string[], now: number,
): WorkflowRun {
  return {
    ...run, status: 'completed', currentNodeId: null, limitEdgeId: null,
    errorMessage: null, pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [fromNodeId]: buildSettledNodeState(run.nodeStates[fromNodeId], 'done', summary, artifactIds, now, null),
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now), completedAt: now,
  };
}

export function applyPauseLimit(
  run: WorkflowRun, fromNodeId: string, limitEdge: WorkflowEdgeDef,
  summary: string, artifactIds: readonly string[], now: number,
): WorkflowRun {
  return {
    ...run, status: 'paused_limit', currentNodeId: fromNodeId, limitEdgeId: limitEdge.id,
    errorMessage: null, pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [fromNodeId]: buildSettledNodeState(run.nodeStates[fromNodeId], 'waiting_input', summary, artifactIds, now, limitEdge.id),
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function applyCompleteRunWithExit(
  run: WorkflowRun, fromNodeId: string, edge: WorkflowEdgeDef, exitId: string,
  nextCount: number, summary: string, artifactIds: readonly string[], now: number,
): WorkflowRun {
  const prevFrom = run.nodeStates[fromNodeId];
  return {
    ...run, status: 'completed', currentNodeId: null, completedExitId: exitId,
    edgeTraversals: { ...run.edgeTraversals, [edge.id]: nextCount },
    lastTraversedEdgeId: edge.id,
    recentTransitions: appendRecentTransition(run.recentTransitions, {
      fromNodeId, toNodeId: null, edgeId: edge.id, edgeLabel: edge.label,
      fromRound: prevFrom?.round || 1, at: now,
    }),
    limitEdgeId: null, errorMessage: null, pendingQuestionPrompt: null,
    nodeStates: {
      ...run.nodeStates,
      [fromNodeId]: buildSettledNodeState(prevFrom, 'done', summary, artifactIds, now, edge.id),
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now), completedAt: now,
  };
}

export function applySuspendForSubworkflow(
  run: WorkflowRun,
  nodeId: string,
  childRunId: string,
  now: number,
): WorkflowRun {
  const prev = run.nodeStates[nodeId] ?? {
    status: 'running' as const,
    round: 1,
    summary: '',
    artifactIds: [],
    sessionIds: [],
  };
  return {
    ...run,
    status: 'running',
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: {
        ...prev,
        status: 'waiting_subworkflow',
        dispatchedChildRunIds: mergeUniqueIds(prev.dispatchedChildRunIds ?? [], [childRunId]),
        waitingSubworkflowRunId: childRunId,
      },
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function applyClearSubworkflowWait(
  run: WorkflowRun,
  nodeId: string,
  now: number,
  nextNodeStatus: WorkflowNodeRunState['status'] = 'running',
): WorkflowRun {
  const prev = run.nodeStates[nodeId];
  if (!prev) return run;
  return {
    ...run,
    nodeStates: {
      ...run.nodeStates,
      [nodeId]: {
        ...prev,
        status: prev.status === 'waiting_subworkflow' ? nextNodeStatus : prev.status,
        waitingSubworkflowRunId: null,
      },
    },
    updatedAt: nextRunTimestamp(run.updatedAt, now),
  };
}

export function applySubworkflowReentryReset(
  run: WorkflowRun,
  nextGoal: string,
  now: number,
): WorkflowRun {
  const nextNodeStates: Record<string, WorkflowNodeRunState> = {};
  for (const node of run.graph.nodes) {
    const prev = run.nodeStates[node.id];
    nextNodeStates[node.id] = {
      status: 'pending',
      round: prev?.round ?? 0,
      summary: prev?.summary ?? '',
      artifactIds: prev ? [...prev.artifactIds] : [],
      ...(prev?.latestArtifactIds ? { latestArtifactIds: [...prev.latestArtifactIds] } : {}),
      sessionIds: prev ? [...prev.sessionIds] : [],
      ...(prev?.childRunIds ? { childRunIds: [...prev.childRunIds] } : {}),
      ...(prev?.dispatchedChildRunIds
        ? { dispatchedChildRunIds: [...prev.dispatchedChildRunIds] }
        : {}),
      completedExitId: null,
      waitingSubworkflowRunId: null,
    };
  }
  return {
    ...run,
    goal: nextGoal,
    status: 'running',
    currentNodeId: null,
    edgeTraversals: createInitialEdgeTraversals(run.graph),
    lastTraversedEdgeId: null,
    recentTransitions: [],
    nodeStates: nextNodeStates,
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    completedExitId: null,
    roundInParent: (run.roundInParent ?? 1) + 1,
    updatedAt: nextRunTimestamp(run.updatedAt, now),
    completedAt: null,
  };
}
