import {
  isSubworkflowNode,
  type ResolveWorkflowLimitRequest,
  type WorkflowGraph,
  type WorkflowRun,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { WorkflowTreeResult } from './workflowCascadeOps';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import { collectExplicitVerifiedArtifacts } from './workflowHandoffArtifacts';
import type { WorkflowHierarchyCoordinator } from './workflowHierarchyCoordinator';
import {
  applyCompleteRunWithExit,
  applyNodeDoneAndTraverse,
  findEligibleAlternateEdges,
} from './workflowStateMachine';

export interface WorkflowLimitOpsDeps {
  readonly db: DaemonDatabase;
  readonly artifactRepo: ArtifactRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly hierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly eventBus: EventBus;
}

export async function resolveWorkflowRunLimitOp(
  deps: WorkflowLimitOpsDeps,
  run: WorkflowRun,
  input: ResolveWorkflowLimitRequest,
): Promise<WorkflowTreeResult> {
  if (run.status !== 'paused_limit' || !run.currentNodeId || !run.limitEdgeId) {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow run is not paused at a limit');
  }
  const fromNodeId = run.currentNodeId;
  const fromNode = run.graph.nodes.find((n) => n.id === fromNodeId);
  const limitEdge = run.graph.edges.find((e) => e.id === run.limitEdgeId);
  if (!fromNode || !limitEdge) {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Limit node or edge missing from graph');
  }
  const now = Date.now();
  const prevFrom = run.nodeStates[fromNodeId]!;

  if (input.action === 'terminate') {
    if (deps.hierarchyCoordinator) {
      return deps.hierarchyCoordinator.terminateTree(run.id);
    }
    const completed: WorkflowRun = {
      ...run,
      status: 'completed',
      currentNodeId: null,
      limitEdgeId: null,
      pendingQuestionPrompt: null,
      nodeStates: { ...run.nodeStates, [fromNodeId]: { ...prevFrom, status: 'done' } },
      updatedAt: now,
      completedAt: now,
    };
    deps.workflowRunRepo.update(completed);
    deps.eventBus.publish({ type: 'workflow_run_upserted', run: completed });
    return { run: completed, affectedRuns: [completed] };
  }

  let targetEdge = limitEdge;
  let baseRun: WorkflowRun = run;

  if (input.action === 'add_round') {
    const nextGraph: WorkflowGraph = {
      nodes: run.graph.nodes,
      edges: run.graph.edges.map((e) =>
        e.id === limitEdge.id && e.maxTraversals !== null
          ? { ...e, maxTraversals: e.maxTraversals + 1 }
          : e,
      ),
      ...(run.graph.exits ? { exits: run.graph.exits } : {}),
    };
    baseRun = { ...run, graph: nextGraph, status: 'running', limitEdgeId: null };
  } else {
    const alternates = findEligibleAlternateEdges(run, fromNodeId, limitEdge.id);
    const picked = input.branchEdgeId
      ? alternates.find((e) => e.id === input.branchEdgeId)
      : alternates[0];
    if (!picked) {
      throw new AppError(
        400,
        'WORKFLOW_GRAPH_INVALID',
        'No eligible alternate branch edge available from current node',
      );
    }
    targetEdge = picked;
    baseRun = { ...run, status: 'running', limitEdgeId: null };
  }

  const activeSid = deps.executionEngine.getActiveNodeSessionId(run);
  const roundArtifactIds = prevFrom.latestArtifactIds ?? prevFrom.artifactIds.slice(-3);
  const verifiedArtifacts = collectExplicitVerifiedArtifacts(
    deps.artifactRepo,
    run.workspaceId,
    roundArtifactIds,
  );
  const verifiedArtifactIds = verifiedArtifacts.map((a) => a.id);
  const nextCount = (baseRun.edgeTraversals[targetEdge.id] ?? 0) + 1;

  if (targetEdge.targetExitId !== undefined) {
    const completed = applyCompleteRunWithExit(
      baseRun,
      fromNodeId,
      targetEdge,
      targetEdge.targetExitId,
      nextCount,
      prevFrom.summary,
      verifiedArtifactIds,
      now,
    );
    deps.workflowRunRepo.update(completed);
    const parentAffected =
      (completed.parentRunId || completed.parentSessionId) && deps.hierarchyCoordinator
        ? deps.hierarchyCoordinator.onChildRunSettled({
            childRun: completed,
            summary: prevFrom.summary,
            artifactIds: verifiedArtifactIds,
            now,
          })
        : [];
    if (parentAffected.length === 0) {
      deps.eventBus.publish({ type: 'workflow_run_upserted', run: completed });
    }
    return { run: completed, affectedRuns: [completed, ...parentAffected] };
  }

  const targetNode = baseRun.graph.nodes.find((n) => n.id === targetEdge.to);
  if (!targetNode) {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', `Target node "${targetEdge.to}" missing`);
  }

  if (isSubworkflowNode(targetNode) && deps.hierarchyCoordinator) {
    const traversed = deps.db.runInTransaction(() =>
      deps.workflowRunRepo.update(
        applyNodeDoneAndTraverse(
          baseRun,
          fromNodeId,
          targetEdge,
          nextCount,
          prevFrom.summary,
          verifiedArtifactIds,
          now,
        ),
      ),
    );
    const entered = deps.hierarchyCoordinator.enterSubworkflowNode({
      parentRun: traversed,
      node: targetNode,
      fromNode,
      fromSessionId: activeSid,
      edge: targetEdge,
      handoffSummary: traversed.nodeStates[fromNodeId]?.summary,
      handoffArtifacts: verifiedArtifacts,
      now,
    });
    return { run: entered.parentRun, affectedRuns: [entered.parentRun, entered.childRun] };
  }

  const tx = deps.executionEngine.dispatchTraverseTransaction({
    run: baseRun,
    fromNodeId,
    targetNode,
    edge: targetEdge,
    nextCount,
    summary: prevFrom.summary,
    artifactIds: verifiedArtifactIds,
    now,
  });
  if (tx.created) {
    deps.eventBus.publish({ type: 'session_updated', session: tx.session });
  }
  deps.eventBus.publish({ type: 'workflow_run_upserted', run: tx.run });
  deps.executionEngine.dispatchAgentKickoffForTraverse({
    run: tx.run,
    targetNode,
    targetSessionId: tx.session.id,
    fromNode,
    fromSessionId: tx.run.nodeStates[fromNodeId]?.sessionIds.at(-1),
    edge: targetEdge,
    handoffSummary: tx.run.nodeStates[fromNodeId]?.summary,
    handoffArtifacts: verifiedArtifacts,
  });
  return { run: tx.run, affectedRuns: [tx.run] };
}
