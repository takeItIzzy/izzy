import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  isAgentWorkflowNode,
  isSubworkflowNode,
  type AdoptWorkflowSessionRequest,
  AdoptWorkflowSessionResponse,
  SaveWorkflowRunAsTemplateRequest,
  SaveWorkflowRunAsTemplateResponse,
  Session,
  StartWorkflowRunResponse,
  WorkflowGraph,
  WorkflowNodeRunState,
  WorkflowRun,
} from '@izzy/shared';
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
import {
  collectExplicitVerifiedArtifacts,
  selectSeedSessionDeliverableArtifactIds,
} from './workflowHandoffArtifacts';
import { buildWorkflowNodeKickoffMessage } from './workflowPromptBuilder';
import {
  applyNodeDoneAndTraverse,
  createInitialEdgeTraversals,
  createInitialNodeStates,
} from './workflowStateMachine';
import { cloneWorkflowGraph, type WorkflowTemplateService } from './workflowTemplateService';

export interface WorkflowDraftOpsDeps {
  readonly db: DaemonDatabase;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly turnRepo: TurnRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly templateService: WorkflowTemplateService;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly hierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly eventBus: EventBus;
}

export function extractLatestTurnSummary(turnRepo: TurnRepo, sessionId: string): string {
  const latestTurn = turnRepo.listBySessionCursor(sessionId, undefined, 1).turns[0];
  if (!latestTurn) return '';
  const lastText = latestTurn.items
    .filter((i): i is Extract<typeof i, { type: 'assistant_text' }> => i.type === 'assistant_text')
    .findLast((i) => i.text.trim().length > 0);
  return (lastText?.text ?? '').trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);
}

export function buildDraftInitialNodeStates(opts: {
  readonly graph: WorkflowGraph;
  readonly workspaceId: string;
  readonly seedSessionId?: string;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly turnRepo: TurnRepo;
}): Record<string, WorkflowNodeRunState> {
  const nodeStates = createInitialNodeStates(opts.graph);
  const firstNode = opts.graph.nodes[0];
  if (!opts.seedSessionId || !firstNode || !isAgentWorkflowNode(firstNode) || firstNode.mode !== 'manual' || opts.graph.nodes.length < 2) {
    return nodeStates;
  }
  const seed = opts.sessionRepo.findById(opts.seedSessionId);
  if (!seed || seed.workspaceId !== opts.workspaceId || seed.kind !== 'primary') {
    return nodeStates;
  }
  const wsArtifacts = opts.artifactRepo.listByWorkspace(opts.workspaceId);
  const artifactIds = wsArtifacts.filter((a) => a.sessionId === seed.id).map((a) => a.id);
  const latestTurnId = opts.turnRepo.listBySessionCursor(seed.id, undefined, 1).turns[0]?.id;
  const latestArtifactIds = selectSeedSessionDeliverableArtifactIds({
    artifactRepo: opts.artifactRepo,
    workspaceId: opts.workspaceId,
    sessionId: seed.id,
    latestTurnId,
    wsArtifacts,
  });
  const summary = extractLatestTurnSummary(opts.turnRepo, seed.id);
  nodeStates[firstNode.id] = {
    status: 'done',
    round: 1,
    summary: summary || `来自会话「${seed.title}」的方案定稿`,
    artifactIds,
    latestArtifactIds,
    lastCompletedAt: Date.now(),
    sessionIds: [seed.id],
  };
  return nodeStates;
}

export function startDraftRunOp(
  deps: WorkflowDraftOpsDeps,
  run: WorkflowRun,
): StartWorkflowRunResponse {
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

  if (firstNs?.status === 'done' && firstOutEdge && nextNode && isSubworkflowNode(nextNode) && deps.hierarchyCoordinator) {
    const now = Date.now();
    const handoffArtifactIds = firstNs.latestArtifactIds ?? firstNs.artifactIds.slice(-3);
    let adoptedSession: Session | null = null;
    const traversed = deps.db.runInTransaction(() => {
      if (run.seedSessionId) {
        const seed = deps.sessionRepo.findById(run.seedSessionId);
        if (seed && seed.workspaceId === run.workspaceId && seed.kind === 'primary') {
          adoptedSession = deps.sessionRepo.adoptAsWorkflowNode(
            seed.id,
            `${run.id}:${firstNode.id}`,
            now,
          );
        }
      }
      const next = applyNodeDoneAndTraverse(
        { ...run, status: 'running' },
        firstNode.id,
        firstOutEdge,
        (run.edgeTraversals[firstOutEdge.id] ?? 0) + 1,
        firstNs.summary,
        handoffArtifactIds,
        now,
      );
      return deps.workflowRunRepo.update(next);
    });
    if (adoptedSession) {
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
      handoffSummary: firstNs.summary,
      handoffArtifacts: artifacts,
      now,
    });
    return { run: entered.parentRun };
  }

  if (firstNs?.status === 'done' && firstOutEdge && nextNode && isAgentWorkflowNode(nextNode)) {
    const now = Date.now();
    const handoffArtifactIds = firstNs.latestArtifactIds ?? firstNs.artifactIds.slice(-3);
    const landInSession = isAgentWorkflowNode(nextNode) && nextNode.mode === 'manual';
    let adoptedSession: Session | null = null;

    const tx = deps.db.runInTransaction(() => {
      if (run.seedSessionId) {
        const seed = deps.sessionRepo.findById(run.seedSessionId);
        if (seed && seed.workspaceId === run.workspaceId && seed.kind === 'primary') {
          adoptedSession = deps.sessionRepo.adoptAsWorkflowNode(
            seed.id,
            `${run.id}:${firstNode.id}`,
            now,
          );
        }
      }
      return deps.executionEngine.dispatchTraverseTransaction({
        run: { ...run, status: 'running' },
        fromNodeId: firstNode.id,
        targetNode: nextNode,
        edge: firstOutEdge,
        nextCount: (run.edgeTraversals[firstOutEdge.id] ?? 0) + 1,
        summary: firstNs.summary,
        artifactIds: handoffArtifactIds,
        openTargetTab: landInSession,
        now,
      });
    });

    if (adoptedSession) {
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
        handoffSummary: firstNs.summary,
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
    );

    return {
      run: tx.run,
      ...(landInSession ? { landingSession: tx.session } : {}),
    };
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

  const wsArtifacts = deps.artifactRepo.listByWorkspace(workspace.id);
  const artifactIds = wsArtifacts.filter((a) => a.sessionId === session.id).map((a) => a.id);
  const latestTurnId = deps.turnRepo.listBySessionCursor(session.id, undefined, 1).turns[0]?.id;
  const latestArtifactIds = selectSeedSessionDeliverableArtifactIds({
    artifactRepo: deps.artifactRepo,
    workspaceId: workspace.id,
    sessionId: session.id,
    latestTurnId,
    wsArtifacts,
  });
  const summary = extractLatestTurnSummary(deps.turnRepo, session.id) || `已从会话「${session.title}」原地接入`;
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
