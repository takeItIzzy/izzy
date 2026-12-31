import {
  isAgentWorkflowNode,
  isSubworkflowNode,
  type AdoptWorkflowSessionRequest,
  AdoptWorkflowSessionResponse,
  SaveWorkflowRunAsTemplateRequest,
  SaveWorkflowRunAsTemplateResponse,
  Session,
  type StartWorkflowRunRequest,
  StartWorkflowRunResponse,
  WorkflowRun,
} from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import { newShortId } from '../db/repos/id';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import type { WorkflowHierarchyCoordinator } from './workflowHierarchyCoordinator';
import { collectExplicitVerifiedArtifacts } from './workflowHandoffArtifacts';
import { buildWorkflowNodeKickoffMessage } from './workflowPromptBuilder';
import {
  buildDraftInitialNodeStates,
  buildSeedFallbackSummary,
  extractLatestTurnSummary,
  resolveSeedSessionHandoff,
} from './workflowSeedHandoff';
import {
  applyNodeDoneAndTraverse,
  createInitialEdgeTraversals,
  createInitialNodeStates,
  mergeUniqueIds,
} from './workflowStateMachine';
import { cloneWorkflowGraph, type WorkflowTemplateService } from './workflowTemplateService';

export { buildDraftInitialNodeStates, extractLatestTurnSummary };

export interface WorkflowDraftOpsDeps {
  readonly db: DaemonDatabase;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService?: ArtifactService;
  readonly turnRepo: TurnRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly templateService: WorkflowTemplateService;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly hierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly eventBus: EventBus;
  readonly getActiveTurnId?: (sessionId: string) => string | undefined;
}

export async function startDraftRunOp(
  deps: WorkflowDraftOpsDeps,
  run: WorkflowRun,
  input?: StartWorkflowRunRequest & { readonly skipSeedRefresh?: boolean },
): Promise<StartWorkflowRunResponse> {
  if (run.status !== 'draft') {
    throw new AppError(
      409,
      'WORKFLOW_INVALID_STATE',
      `Only draft workflow runs can be started (current status: "${run.status}")`,
    );
  }
  const firstNode = run.graph.nodes[0];
  if (!firstNode) {
    throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', 'Workflow run has no nodes');
  }
  const firstNs = run.nodeStates[firstNode.id];
  const firstOutEdge = run.graph.edges.find((e) => e.from === firstNode.id);
  const nextNode = firstOutEdge
    ? run.graph.nodes.find((n) => n.id === firstOutEdge.to)
    : undefined;

  if (firstNs?.status === 'done' && firstOutEdge && nextNode) {
    let handoffSummary = firstNs.summary;
    let handoffArtifactIds = firstNs.latestArtifactIds ?? firstNs.artifactIds.slice(-3);
    const seed = run.seedSessionId ? deps.sessionRepo.findById(run.seedSessionId) : null;
    if (seed && !input?.skipSeedRefresh) {
      const fresh = await resolveSeedSessionHandoff({
        workspaceId: run.workspaceId,
        seedSession: seed,
        turnRepo: deps.turnRepo,
        artifactRepo: deps.artifactRepo,
        artifactService: deps.artifactService,
        activeTurnId: deps.getActiveTurnId?.(seed.id),
        explicitSummary: input?.summary,
        explicitArtifactPaths: input?.artifactPaths,
        explicitArtifactIds: input?.artifactIds,
      });
      const hasExplicitSummary = Boolean(input?.summary?.trim());
      const hasExplicitArtifacts =
        (input?.artifactPaths?.length ?? 0) > 0 || (input?.artifactIds?.length ?? 0) > 0;
      if (hasExplicitSummary) {
        handoffSummary = fresh.summary;
      } else if (
        !firstNs.summary.trim() ||
        firstNs.summary === buildSeedFallbackSummary(seed.title) ||
        (fresh.latestTurn && fresh.latestTurn.createdAt > (firstNs.lastCompletedAt ?? 0))
      ) {
        handoffSummary = fresh.summary || firstNs.summary;
      }
      handoffArtifactIds = hasExplicitArtifacts
        ? fresh.latestArtifactIds
        : mergeUniqueIds(fresh.latestArtifactIds, handoffArtifactIds);
    }

    if (isSubworkflowNode(nextNode) && deps.hierarchyCoordinator) {
      const now = Date.now();
      let adoptedSession: Session | null = null;
      const traversed = deps.db.runInTransaction(() => {
        if (seed && seed.workspaceId === run.workspaceId && seed.kind === 'primary') {
          adoptedSession = deps.sessionRepo.adoptAsWorkflowNode(
            seed.id,
            `${run.id}:${firstNode.id}`,
            now,
          );
        }
        const next = applyNodeDoneAndTraverse(
          { ...run, status: 'running' },
          firstNode.id,
          firstOutEdge,
          (run.edgeTraversals[firstOutEdge.id] ?? 0) + 1,
          handoffSummary,
          handoffArtifactIds,
          now,
        );
        return deps.workflowRunRepo.update(next);
      });
      if (adoptedSession) {
        deps.executionEngine.markSeedSessionHandedOff(run.seedSessionId, firstNode);
        deps.eventBus.publish({ type: 'session_updated', session: adoptedSession });
      }
      const artifacts = collectExplicitVerifiedArtifacts(
        deps.artifactRepo,
        run.workspaceId,
        handoffArtifactIds,
      );
      const entered = deps.hierarchyCoordinator.enterSubworkflowNode({
        parentRun: traversed,
        node: nextNode,
        fromNode: firstNode,
        fromSessionId: run.seedSessionId ?? undefined,
        edge: firstOutEdge,
        handoffSummary,
        handoffArtifacts: artifacts,
        now,
      });
      return { run: entered.parentRun };
    }

    if (isAgentWorkflowNode(nextNode)) {
      const now = Date.now();
      const landInSession = nextNode.mode === 'manual';
      let adoptedSession: Session | null = null;

      const tx = deps.db.runInTransaction(() => {
        if (seed && seed.workspaceId === run.workspaceId && seed.kind === 'primary') {
          adoptedSession = deps.sessionRepo.adoptAsWorkflowNode(
            seed.id,
            `${run.id}:${firstNode.id}`,
            now,
          );
        }
        return deps.executionEngine.dispatchTraverseTransaction({
          run: { ...run, status: 'running' },
          fromNodeId: firstNode.id,
          targetNode: nextNode,
          edge: firstOutEdge,
          nextCount: (run.edgeTraversals[firstOutEdge.id] ?? 0) + 1,
          summary: handoffSummary,
          artifactIds: handoffArtifactIds,
          openTargetTab: landInSession,
          now,
        });
      });

      if (adoptedSession) {
        deps.executionEngine.markSeedSessionHandedOff(run.seedSessionId, firstNode);
        deps.eventBus.publish({ type: 'session_updated', session: adoptedSession });
      }
      if (tx.created) {
        deps.eventBus.publish({ type: 'session_updated', session: tx.session });
      }
      deps.eventBus.publish({ type: 'workflow_run_upserted', run: tx.run });

      if (landInSession) {
        const ws = deps.workspaceRepo.setActiveSessionId(run.workspaceId, tx.session.id);
        if (ws) deps.eventBus.publish({ type: 'workspace_updated', workspace: ws });
      }

      const artifacts = collectExplicitVerifiedArtifacts(
        deps.artifactRepo,
        run.workspaceId,
        handoffArtifactIds,
      );
      deps.executionEngine.dispatchTurnAsync(
        tx.session.id,
        buildWorkflowNodeKickoffMessage({
          run: tx.run,
          node: nextNode,
          fromNode: firstNode,
          fromSessionId: run.seedSessionId ?? undefined,
          edge: firstOutEdge,
          handoffSummary,
          handoffArtifacts: artifacts,
          workspaceArtifacts: deps.executionEngine.listWorkspaceArtifacts(run.workspaceId),
        }),
        [],
        {
          kind: 'workflow_handoff',
          label: firstNode.title.slice(0, 80),
          sourceRunId: tx.run.id,
          sourceNodeId: firstNode.id,
          ...(run.seedSessionId ? { sourceSessionId: run.seedSessionId } : {}),
          ...(firstOutEdge ? { edgeId: firstOutEdge.id } : {}),
        },
        run.seedSessionId ?? undefined,
      );

      return {
        run: tx.run,
        ...(landInSession ? { landingSession: tx.session } : {}),
      };
    }
  }

  if (isSubworkflowNode(firstNode) && deps.hierarchyCoordinator) {
    const entered = deps.hierarchyCoordinator.enterSubworkflowNode({
      parentRun: run,
      node: firstNode,
    });
    return { run: entered.parentRun };
  }

  const landInSession = isAgentWorkflowNode(firstNode) && firstNode.mode === 'manual';
  const entered = deps.executionEngine.enterNode({
    run,
    node: firstNode,
    openTab: landInSession,
    dispatchKickoff: Boolean(run.goal.trim()),
  });

  if (landInSession) {
    const ws = deps.workspaceRepo.setActiveSessionId(run.workspaceId, entered.session.id);
    if (ws) deps.eventBus.publish({ type: 'workspace_updated', workspace: ws });
  }

  return {
    run: entered.run,
    ...(landInSession ? { landingSession: entered.session } : {}),
  };
}

export function saveRunAsTemplateOp(
  deps: WorkflowDraftOpsDeps,
  run: WorkflowRun,
  input: SaveWorkflowRunAsTemplateRequest,
): SaveWorkflowRunAsTemplateResponse {
  const baseName = input.name?.trim() || run.name.replace(/\s+#\d+$/, '').trim() || '自定义工作流';
  const template = deps.templateService.createTemplate({
    name: baseName.slice(0, 80),
    description: input.description ?? run.goal.trim().slice(0, 200),
    graph: cloneWorkflowGraph(run.graph),
  });
  const updatedRun: WorkflowRun = {
    ...run,
    templateId: template.id,
    updatedAt: Date.now(),
  };
  deps.workflowRunRepo.update(updatedRun);
  deps.eventBus.publish({ type: 'workflow_run_upserted', run: updatedRun });
  return { template, run: updatedRun };
}

export async function adoptSessionIntoWorkflowOp(
  deps: WorkflowDraftOpsDeps,
  input: AdoptWorkflowSessionRequest,
  isSessionRunning: (sessionId: string) => boolean,
): Promise<AdoptWorkflowSessionResponse> {
  const session = deps.sessionRepo.findById(input.sessionId);
  if (!session) {
    throw new AppError(404, 'NOT_FOUND', `Session not found: ${input.sessionId}`);
  }
  if (session.kind !== 'primary') {
    throw new AppError(
      409,
      'WORKFLOW_INVALID_STATE',
      'Only primary sessions can be adopted into a workflow',
    );
  }
  if (isSessionRunning(session.id)) {
    throw new AppError(
      409,
      'SESSION_ALREADY_RUNNING',
      'Cannot adopt a session while a turn is running',
    );
  }
  const workspace = deps.workspaceRepo.findById(session.workspaceId);
  if (!workspace || workspace.status === 'archived') {
    throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot adopt session in an archived workspace');
  }
  const template = deps.templateService.getTemplateOrThrow(input.templateId);
  const targetNode = template.graph.nodes.find((n) => n.id === input.nodeId);
  if (!targetNode) {
    throw new AppError(
      400,
      'WORKFLOW_GRAPH_INVALID',
      `Node "${input.nodeId}" not found in template "${template.id}"`,
    );
  }
  if (!isAgentWorkflowNode(targetNode)) {
    throw new AppError(
      400,
      'WORKFLOW_GRAPH_INVALID',
      `Cannot adopt a primary session onto subworkflow node "${input.nodeId}"`,
    );
  }

  const { summary, artifactIds, latestArtifactIds } = await resolveSeedSessionHandoff({
    workspaceId: workspace.id,
    seedSession: session,
    turnRepo: deps.turnRepo,
    artifactRepo: deps.artifactRepo,
    artifactService: deps.artifactService,
    activeTurnId: deps.getActiveTurnId?.(session.id),
    fallbackSummary: `已从会话「${session.title}」原地接入`,
  });
  const now = Date.now();
  const runId = newShortId('wfr');
  const seq = deps.workflowRunRepo.countByWorkspaceAndTemplate(workspace.id, template.id) + 1;
  const graph = cloneWorkflowGraph(template.graph);
  const nodeStates = createInitialNodeStates(graph);
  nodeStates[targetNode.id] = {
    status: 'waiting_input',
    round: 1,
    summary,
    artifactIds,
    latestArtifactIds,
    lastCompletedAt: now,
    sessionIds: [session.id],
  };

  const { run, updatedSession } = deps.db.runInTransaction(() => {
    const adopted = deps.sessionRepo.adoptAsWorkflowNode(
      session.id,
      `${runId}:${targetNode.id}`,
      now,
    )!;
    const inserted = deps.workflowRunRepo.insert({
      id: runId,
      workspaceId: workspace.id,
      templateId: template.id,
      seedSessionId: session.id,
      name: `${template.name} #${seq}`,
      goal: `由会话「${session.title}」原地接入`,
      status: 'waiting_input',
      currentNodeId: targetNode.id,
      graph,
      edgeTraversals: createInitialEdgeTraversals(graph),
      lastTraversedEdgeId: null,
      nodeStates,
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    return { run: inserted, updatedSession: adopted };
  });

  await deps.executionEngine.evictSession(session.id);

  deps.eventBus.publish({ type: 'session_updated', session: updatedSession });
  deps.eventBus.publish({ type: 'workflow_run_upserted', run });

  if (input.advanceAfterAdopt) {
    const outcome = await deps.executionEngine.executeNodeHandoff({
      run,
      fromNodeId: targetNode.id,
      sourceSessionId: session.id,
      summary,
      artifactIds: latestArtifactIds,
    });
    return { run: outcome.run, session: updatedSession };
  }

  return { run, session: updatedSession };
}
