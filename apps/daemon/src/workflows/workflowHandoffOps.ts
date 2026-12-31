import {
  isSubworkflowNode,
  type Session,
  type WorkflowEdgeDef,
  type WorkflowNodeDef,
  type WorkflowRun,
} from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import { resolveHandoffArtifacts } from './workflowHandoffArtifacts';
import type { WorkflowHierarchyCoordinator } from './workflowHierarchyCoordinator';
import type { WorkflowPromptArtifact } from './workflowPromptBuilder';
import {
  applyCompleteRun,
  applyCompleteRunWithExit,
  applyNodeDoneAndTraverse,
  applyPauseLimit,
  resolveOutgoingTransition,
} from './workflowStateMachine';

export interface CompleteWorkflowNodeOutcome {
  readonly outcome: 'traversed' | 'completed' | 'paused_limit';
  readonly run: WorkflowRun;
  readonly fromNodeId: string;
  readonly nextNodeId: string | null;
  readonly nextSessionId: string | null;
  readonly edgeId: string | null;
  readonly autoBranchedFromEdgeId?: string;
  readonly registeredArtifacts: readonly WorkflowPromptArtifact[];
}

export interface ExecuteNodeHandoffInput {
  readonly run: WorkflowRun;
  readonly fromNodeId: string;
  readonly sourceSessionId?: string;
  readonly edgeId?: string;
  readonly summary: string;
  readonly artifactPaths?: readonly string[];
  readonly artifactIds: readonly string[];
}

export interface WorkflowHandoffOpsDeps {
  readonly db: DaemonDatabase;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService: ArtifactService;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly eventBus: EventBus;
  readonly orchestrator: SessionOrchestrator;
  readonly hierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly markHandoffTurnSettlement: (
    sessionId: string | undefined,
    fromNode: WorkflowNodeDef,
    activeTurnId: string | undefined,
    opts?: { readonly clearUnreadOnSettle?: boolean },
  ) => void;
  readonly dispatchTraverseTransaction: (opts: {
    readonly run: WorkflowRun;
    readonly fromNodeId: string;
    readonly targetNode: WorkflowNodeDef;
    readonly edge: WorkflowEdgeDef;
    readonly nextCount: number;
    readonly summary: string;
    readonly artifactIds: readonly string[];
    readonly openTargetTab?: boolean;
    readonly now: number;
  }) => { readonly run: WorkflowRun; readonly session: Session; readonly created: boolean };
  readonly dispatchAgentKickoffForTraverse: (opts: {
    readonly run: WorkflowRun;
    readonly targetNode: WorkflowNodeDef;
    readonly targetSessionId: string;
    readonly fromNode?: WorkflowNodeDef;
    readonly fromSessionId?: string;
    readonly edge?: WorkflowEdgeDef;
    readonly handoffSummary?: string;
    readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
  }) => void;
}

export function validateHandoffTarget(
  run: WorkflowRun,
  fromNodeId: string,
  edgeId: string | undefined,
  sourceSessionId?: string,
): {
  readonly fromNode: WorkflowNodeDef;
  readonly transition: Exclude<ReturnType<typeof resolveOutgoingTransition>, { kind: 'invalid' }>;
} {
  if (run.currentNodeId !== fromNodeId) {
    throw new AppError(
      409,
      'WORKFLOW_INVALID_STATE',
      `Node "${fromNodeId}" is not the active node of workflow run "${run.id}"`,
    );
  }
  if (sourceSessionId) {
    const ids = run.nodeStates[fromNodeId]?.sessionIds;
    if (ids && ids.length > 0 && ids[ids.length - 1] !== sourceSessionId) {
      throw new AppError(
        409,
        'WORKFLOW_INVALID_STATE',
        `Session "${sourceSessionId}" is not the active round of node "${fromNodeId}"`,
      );
    }
  }
  if (
    run.status !== 'running' &&
    run.status !== 'waiting_input' &&
    run.status !== 'stopped_without_handoff'
  ) {
    throw new AppError(
      409,
      'WORKFLOW_INVALID_STATE',
      `Cannot advance workflow run "${run.id}" from status "${run.status}"`,
    );
  }
  const fromNode = run.graph.nodes.find((n) => n.id === fromNodeId);
  if (!fromNode) {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', `Node "${fromNodeId}" missing from graph`);
  }
  const transition = resolveOutgoingTransition(run, fromNodeId, edgeId);
  if (transition.kind === 'invalid') {
    throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', transition.message);
  }
  return { fromNode, transition };
}

export async function executeNodeHandoffOp(
  deps: WorkflowHandoffOpsDeps,
  opts: ExecuteNodeHandoffInput,
): Promise<CompleteWorkflowNodeOutcome> {
  const { run, fromNodeId } = opts;
  const initial = validateHandoffTarget(run, fromNodeId, opts.edgeId, opts.sourceSessionId);

  const activeTurnId = opts.sourceSessionId
    ? deps.orchestrator.getActiveTurnId(opts.sourceSessionId)
    : undefined;
  const verifiedArtifacts = await resolveHandoffArtifacts({
    artifactRepo: deps.artifactRepo,
    artifactService: deps.artifactService,
    workspaceId: run.workspaceId,
    sessionId: opts.sourceSessionId,
    turnId: activeTurnId,
    artifactPaths: opts.artifactPaths,
    artifactIds: opts.artifactIds,
  });
  const verifiedArtifactIds = verifiedArtifacts.map((a) => a.id);

  const latestRun = deps.workflowRunRepo.findById(run.id) ?? run;
  const { fromNode: latestFromNode, transition: latestTransition } =
    latestRun.updatedAt !== run.updatedAt
      ? validateHandoffTarget(latestRun, fromNodeId, opts.edgeId, opts.sourceSessionId)
      : initial;
  const now = Date.now();

  if (latestTransition.kind === 'complete_run' || latestTransition.kind === 'complete_exit') {
    const completed = deps.db.runInTransaction(() =>
      deps.workflowRunRepo.update(
        latestTransition.kind === 'complete_exit'
          ? applyCompleteRunWithExit(
              latestRun,
              fromNodeId,
              latestTransition.edge,
              latestTransition.exitId,
              latestTransition.nextCount,
              opts.summary,
              verifiedArtifactIds,
              now,
            )
          : applyCompleteRun(latestRun, fromNodeId, opts.summary, verifiedArtifactIds, now),
      ),
    );
    deps.markHandoffTurnSettlement(opts.sourceSessionId, latestFromNode, activeTurnId);
    const parentAffected =
      (completed.parentRunId || completed.parentSessionId) && deps.hierarchyCoordinator
        ? deps.hierarchyCoordinator.onChildRunSettled({
            childRun: completed,
            summary: opts.summary,
            artifactIds: verifiedArtifactIds,
            now,
          })
        : [];
    if (parentAffected.length === 0) {
      deps.eventBus.publish({ type: 'workflow_run_upserted', run: completed });
    }
    return {
      outcome: 'completed',
      run: completed,
      fromNodeId,
      nextNodeId: null,
      nextSessionId: null,
      edgeId: latestTransition.kind === 'complete_exit' ? latestTransition.edge.id : null,
      registeredArtifacts: verifiedArtifacts,
    };
  }

  if (latestTransition.kind === 'pause_limit') {
    const paused = deps.db.runInTransaction(() =>
      deps.workflowRunRepo.update(
        applyPauseLimit(
          latestRun,
          fromNodeId,
          latestTransition.edge,
          opts.summary,
          verifiedArtifactIds,
          now,
        ),
      ),
    );
    deps.markHandoffTurnSettlement(opts.sourceSessionId, latestFromNode, activeTurnId);
    deps.eventBus.publish({ type: 'workflow_run_upserted', run: paused });
    return {
      outcome: 'paused_limit',
      run: paused,
      fromNodeId,
      nextNodeId: fromNodeId,
      nextSessionId: null,
      edgeId: latestTransition.edge.id,
      registeredArtifacts: verifiedArtifacts,
    };
  }

  const targetNode = latestRun.graph.nodes.find((n) => n.id === latestTransition.edge.to);
  if (!targetNode) {
    throw new AppError(
      409,
      'WORKFLOW_INVALID_STATE',
      `Target node "${latestTransition.edge.to}" not found`,
    );
  }

  if (isSubworkflowNode(targetNode) && deps.hierarchyCoordinator) {
    const traversed = deps.db.runInTransaction(() =>
      deps.workflowRunRepo.update(
        applyNodeDoneAndTraverse(
          latestRun,
          fromNodeId,
          latestTransition.edge,
          latestTransition.nextCount,
          opts.summary,
          verifiedArtifactIds,
          now,
        ),
      ),
    );
    deps.markHandoffTurnSettlement(opts.sourceSessionId, latestFromNode, activeTurnId, {
      clearUnreadOnSettle: true,
    });
    const entered = deps.hierarchyCoordinator.enterSubworkflowNode({
      parentRun: traversed,
      node: targetNode,
      fromNode: latestFromNode,
      fromSessionId: opts.sourceSessionId ?? traversed.nodeStates[fromNodeId]?.sessionIds.at(-1),
      edge: latestTransition.edge,
      handoffSummary: traversed.nodeStates[fromNodeId]?.summary,
      handoffArtifacts: verifiedArtifacts,
      now,
    });
    return {
      outcome: 'traversed',
      run: entered.parentRun,
      fromNodeId,
      nextNodeId: targetNode.id,
      nextSessionId: null,
      edgeId: latestTransition.edge.id,
      ...(latestTransition.autoBranchedFromEdgeId
        ? { autoBranchedFromEdgeId: latestTransition.autoBranchedFromEdgeId }
        : {}),
      registeredArtifacts: verifiedArtifacts,
    };
  }

  const tx = deps.dispatchTraverseTransaction({
    run: latestRun,
    fromNodeId,
    targetNode,
    edge: latestTransition.edge,
    nextCount: latestTransition.nextCount,
    summary: opts.summary,
    artifactIds: verifiedArtifactIds,
    now,
  });
  deps.markHandoffTurnSettlement(opts.sourceSessionId, latestFromNode, activeTurnId, {
    clearUnreadOnSettle: true,
  });
  if (tx.created) deps.eventBus.publish({ type: 'session_updated', session: tx.session });
  deps.eventBus.publish({ type: 'workflow_run_upserted', run: tx.run });

  deps.dispatchAgentKickoffForTraverse({
    run: tx.run,
    targetNode,
    targetSessionId: tx.session.id,
    fromNode: latestFromNode,
    fromSessionId: opts.sourceSessionId ?? tx.run.nodeStates[fromNodeId]?.sessionIds.at(-1),
    edge: latestTransition.edge,
    handoffSummary: tx.run.nodeStates[fromNodeId]?.summary,
    handoffArtifacts: verifiedArtifacts,
  });

  return {
    outcome: 'traversed',
    run: tx.run,
    fromNodeId,
    nextNodeId: targetNode.id,
    nextSessionId: tx.session.id,
    edgeId: latestTransition.edge.id,
    ...(latestTransition.autoBranchedFromEdgeId
      ? { autoBranchedFromEdgeId: latestTransition.autoBranchedFromEdgeId }
      : {}),
    registeredArtifacts: verifiedArtifacts,
  };
}
