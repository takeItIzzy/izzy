import path from 'node:path';
import {
  isAgentWorkflowNode,
  isSubworkflowNode,
  type AdoptWorkflowSessionRequest,
  AdoptWorkflowSessionResponse,
  AdvanceWorkflowRunRequest,
  CreateWorkflowRunRequest,
  CreateWorkflowRunResponse,
  ResolveWorkflowLimitRequest,
  SaveWorkflowRunAsTemplateRequest,
  SaveWorkflowRunAsTemplateResponse,
  Session,
  type StartWorkflowRunRequest,
  StartWorkflowRunResponse,
  WorkflowGraph,
  WorkflowRun,
  Workspace,
} from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import { newShortId } from '../db/repos/id';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { MentionContextResolver } from '../sessions/mentionContext';
import { deriveSessionTitle } from '../sessions/promptComposer';
import { prepareScratchDirectory } from '../worktree/setupRegistry';
import type { WorktreeService } from '../worktree/worktreeService';
import {
  adoptSessionIntoWorkflowOp,
  buildDraftInitialNodeStates,
  saveRunAsTemplateOp,
  startDraftRunOp,
  type WorkflowDraftOpsDeps,
} from './workflowDraftOps';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import type {
  WorkflowHierarchyCoordinator,
  WorkflowTreeResult,
} from './workflowHierarchyCoordinator';
import { validateHotGraphEdit, validateWorkflowGraph } from './workflowGraphValidator';
import { resolveWorkflowRunLimitOp } from './workflowLimitOps';
import {
  createInitialEdgeTraversals,
  createInitialNodeStates,
} from './workflowStateMachine';
import { validateTemplateHierarchy } from './workflowTemplateRefValidator';
import { cloneWorkflowGraph, type WorkflowTemplateService } from './workflowTemplateService';

export interface WorkflowRunServiceDeps {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService?: ArtifactService;
  readonly turnRepo: TurnRepo;
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly templateService: WorkflowTemplateService;
  readonly worktreeService: WorktreeService;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly hierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly eventBus: EventBus;
  readonly isSessionRunning?: (sessionId: string) => boolean;
  readonly getActiveTurnId?: (sessionId: string) => string | undefined;
  readonly getMentionResolver?: () => MentionContextResolver | undefined;
}

export class WorkflowRunService {
  constructor(private readonly deps: WorkflowRunServiceDeps) {}

  listRuns(workspaceId?: string): WorkflowRun[] {
    return workspaceId
      ? this.deps.workflowRunRepo.listByWorkspace(workspaceId)
      : this.deps.workflowRunRepo.listAll();
  }

  getRunOrThrow(id: string): WorkflowRun {
    const run = this.deps.workflowRunRepo.findById(id);
    if (!run) {
      throw new AppError(404, 'NOT_FOUND', `Workflow run not found: ${id}`);
    }
    return run;
  }

  async createRun(input: CreateWorkflowRunRequest): Promise<CreateWorkflowRunResponse> {
    const template = input.templateId
      ? this.deps.workflowTemplateRepo.findById(input.templateId)
      : null;
    if (input.templateId && !template) {
      throw new AppError(404, 'NOT_FOUND', `Workflow template not found: ${input.templateId}`);
    }
    const sourceGraph = input.graph ?? template?.graph;
    if (!sourceGraph) {
      throw new AppError(
        400,
        'WORKFLOW_GRAPH_INVALID',
        'Either templateId or graph must be provided',
      );
    }
    const validation = validateWorkflowGraph(sourceGraph);
    if (!validation.ok) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', validation.message);
    }
    if (sourceGraph.nodes.some(isSubworkflowNode)) {
      const hierarchy = validateTemplateHierarchy(
        this.deps.workflowTemplateRepo.listAll(),
        sourceGraph,
      );
      if (!hierarchy.ok) {
        throw new AppError(400, hierarchy.code, hierarchy.message);
      }
    }

    const graph = cloneWorkflowGraph(sourceGraph);
    const now = Date.now();
    const { workspace: preWorkspace, createdWorkspace } = this.resolveOrCreateWorkspace(input, template?.name, now);
    let workspace = preWorkspace;
    let evictedWorkspace: { id: string; title: string } | undefined;
    let fallbackWarning: string | undefined;

    if (input.mode === 'start') {
      if (workspace.kind === 'scratch') {
        await prepareScratchDirectory(workspace.sourcePath);
      }
      const prep = await this.deps.worktreeService.ensureActiveWorktree(workspace, {
        forceEvictWorkspaceId: input.forceEvictWorkspaceId,
      });
      workspace = prep.workspace;
      evictedWorkspace = prep.evictedWorkspace;
      fallbackWarning = prep.fallbackWarning;
    }

    const seq = template
      ? this.deps.workflowRunRepo.countByWorkspaceAndTemplate(workspace.id, template.id) + 1
      : 1;
    const defaultName = template ? `${template.name} #${seq}` : '即兴工作流';
    const runName = (input.name?.trim() || defaultName).slice(0, 100);
    const firstNode = graph.nodes[0]!;
    const shouldBuildSeedStates = input.mode === 'draft' || Boolean(input.seedSessionId);
    const nodeStates = shouldBuildSeedStates
      ? await buildDraftInitialNodeStates({
          graph,
          workspaceId: workspace.id,
          seedSessionId: input.seedSessionId,
          sessionRepo: this.deps.sessionRepo,
          artifactRepo: this.deps.artifactRepo,
          artifactService: this.deps.artifactService,
          turnRepo: this.deps.turnRepo,
          activeTurnId: input.seedSessionId ? this.deps.getActiveTurnId?.(input.seedSessionId) : undefined,
          explicitSummary: input.summary,
          explicitArtifactPaths: input.artifactPaths,
          explicitArtifactIds: input.artifactIds,
        })
      : createInitialNodeStates(graph);
    const baseRun: WorkflowRun = this.deps.workflowRunRepo.insert({
      workspaceId: workspace.id,
      templateId: template?.id ?? null,
      seedSessionId: input.seedSessionId ?? null,
      name: runName,
      goal: input.goal,
      status: 'draft',
      currentNodeId: null,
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

    if (createdWorkspace) this.deps.eventBus.publish({ type: 'workspace_updated', workspace });
    if (input.mode === 'draft') {
      this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: baseRun });
      return { run: baseRun, workspace };
    }
    if (baseRun.nodeStates[firstNode.id]?.status === 'done') {
      const started = await startDraftRunOp(this.draftOpsDeps(), baseRun, { skipSeedRefresh: true });
      return {
        run: started.run,
        workspace,
        ...(started.landingSession ? { landingSession: started.landingSession } : {}),
        ...(evictedWorkspace ? { evictedWorkspace } : {}),
        ...(fallbackWarning ? { fallbackWarning } : {}),
      };
    }

    if (isSubworkflowNode(firstNode) && this.deps.hierarchyCoordinator) {
      const entered = this.deps.hierarchyCoordinator.enterSubworkflowNode({
        parentRun: baseRun,
        node: firstNode,
        handoffSummary: input.goal.trim() || undefined,
      });
      return {
        run: entered.parentRun,
        workspace,
        ...(evictedWorkspace ? { evictedWorkspace } : {}),
        ...(fallbackWarning ? { fallbackWarning } : {}),
      };
    }

    const landInSession = isAgentWorkflowNode(firstNode) && firstNode.mode === 'manual';
    const entered = this.deps.executionEngine.enterNode({
      run: baseRun,
      node: firstNode,
      openTab: landInSession,
      attachmentIds: input.attachmentIds,
      dispatchKickoff: Boolean(input.goal.trim() || input.attachmentIds.length > 0),
    });

    if (landInSession) {
      const updatedWs = this.deps.workspaceRepo.setActiveSessionId(workspace.id, entered.session.id)!;
      workspace = updatedWs;
      this.deps.eventBus.publish({ type: 'workspace_updated', workspace });
    }

    return {
      run: entered.run,
      workspace,
      ...(landInSession ? { landingSession: entered.session } : {}),
      ...(evictedWorkspace ? { evictedWorkspace } : {}),
      ...(fallbackWarning ? { fallbackWarning } : {}),
    };
  }

  async pauseRunTree(id: string): Promise<WorkflowTreeResult> {
    if (this.deps.hierarchyCoordinator) {
      return this.deps.hierarchyCoordinator.pauseTree(id);
    }
    const run = await this.deps.executionEngine.pauseRun(this.getRunOrThrow(id));
    return { run, affectedRuns: [run] };
  }

  async resumeRunTree(id: string): Promise<WorkflowTreeResult> {
    if (this.deps.hierarchyCoordinator) {
      return this.deps.hierarchyCoordinator.resumeTree(id);
    }
    const run = await this.deps.executionEngine.resumeRun(this.getRunOrThrow(id));
    return { run, affectedRuns: [run] };
  }

  async terminateRunTree(id: string): Promise<WorkflowTreeResult> {
    if (this.deps.hierarchyCoordinator) {
      return this.deps.hierarchyCoordinator.terminateTree(id);
    }
    const run = await this.deps.executionEngine.terminateRun(this.getRunOrThrow(id));
    return { run, affectedRuns: [run] };
  }

  pauseRun(id: string): Promise<WorkflowRun> {
    return this.pauseRunTree(id).then((res) => res.run);
  }

  resumeRun(id: string): Promise<WorkflowRun> {
    return this.resumeRunTree(id).then((res) => res.run);
  }

  terminateRun(id: string): Promise<WorkflowRun> {
    return this.terminateRunTree(id).then((res) => res.run);
  }

  patchRunGraph(id: string, nextGraph: WorkflowGraph): WorkflowRun {
    const run = this.getRunOrThrow(id);
    const validation = validateHotGraphEdit(run, nextGraph);
    if (!validation.ok) {
      throw new AppError(
        validation.code === 'WORKFLOW_NODE_IMMUTABLE' ? 409 : 400,
        validation.code,
        validation.message,
      );
    }
    if (nextGraph.nodes.some(isSubworkflowNode)) {
      const hierarchy = validateTemplateHierarchy(
        this.deps.workflowTemplateRepo.listAll(),
        nextGraph,
        undefined,
        run.depth,
      );
      if (!hierarchy.ok) {
        throw new AppError(400, hierarchy.code, hierarchy.message);
      }
    }
    const graph = cloneWorkflowGraph(nextGraph);
    const nodeStates = { ...createInitialNodeStates(graph) };
    for (const node of graph.nodes) {
      if (run.nodeStates[node.id]) {
        nodeStates[node.id] = run.nodeStates[node.id]!;
      }
    }
    const edgeTraversals: Record<string, number> = {};
    for (const edge of graph.edges) {
      edgeTraversals[edge.id] = run.edgeTraversals[edge.id] ?? 0;
    }
    const updated: WorkflowRun = {
      ...run,
      graph,
      nodeStates,
      edgeTraversals,
      limitEdgeId:
        run.limitEdgeId && graph.edges.some((e) => e.id === run.limitEdgeId)
          ? run.limitEdgeId
          : null,
      updatedAt: Date.now(),
    };
    this.deps.workflowRunRepo.update(updated);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: updated });
    return updated;
  }

  async advanceRunManually(id: string, input: AdvanceWorkflowRunRequest): Promise<WorkflowRun> {
    const run = this.getRunOrThrow(id);
    if (!run.currentNodeId) {
      throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow run has no active node');
    }
    if (run.status !== 'stopped_without_handoff' && run.status !== 'waiting_input') {
      throw new AppError(
        409,
        'WORKFLOW_INVALID_STATE',
        `Cannot manually advance workflow from status "${run.status}"`,
      );
    }
    const summary =
      input.summary?.trim() || run.nodeStates[run.currentNodeId]?.summary || '手动推进交接';
    const outcome = await this.deps.executionEngine.executeNodeHandoff({
      run,
      fromNodeId: run.currentNodeId,
      sourceSessionId: this.deps.executionEngine.getActiveNodeSessionId(run),
      edgeId: input.edgeId,
      summary,
      artifactIds: run.nodeStates[run.currentNodeId]?.latestArtifactIds ?? [],
    });
    return outcome.run;
  }

  resolveLimitTree(
    id: string,
    input: ResolveWorkflowLimitRequest,
  ): Promise<WorkflowTreeResult> {
    return resolveWorkflowRunLimitOp(
      {
        db: this.deps.db,
        artifactRepo: this.deps.artifactRepo,
        workflowRunRepo: this.deps.workflowRunRepo,
        executionEngine: this.deps.executionEngine,
        hierarchyCoordinator: this.deps.hierarchyCoordinator,
        eventBus: this.deps.eventBus,
      },
      this.getRunOrThrow(id),
      input,
    );
  }

  resolveLimit(id: string, input: ResolveWorkflowLimitRequest): Promise<WorkflowRun> {
    return this.resolveLimitTree(id, input).then((res) => res.run);
  }

  startDraftRun(id: string, input?: StartWorkflowRunRequest): Promise<StartWorkflowRunResponse> {
    return startDraftRunOp(this.draftOpsDeps(), this.getRunOrThrow(id), input);
  }

  saveRunAsTemplate(
    id: string,
    input: SaveWorkflowRunAsTemplateRequest = {},
  ): SaveWorkflowRunAsTemplateResponse {
    return saveRunAsTemplateOp(this.draftOpsDeps(), this.getRunOrThrow(id), input);
  }

  async adoptSessionIntoWorkflow(
    input: AdoptWorkflowSessionRequest,
  ): Promise<AdoptWorkflowSessionResponse> {
    return adoptSessionIntoWorkflowOp(
      this.draftOpsDeps(),
      input,
      (sid) => this.deps.isSessionRunning?.(sid) ?? false,
    );
  }

  protected draftOpsDeps(): WorkflowDraftOpsDeps {
    return {
      db: this.deps.db,
      workspaceRepo: this.deps.workspaceRepo,
      sessionRepo: this.deps.sessionRepo,
      artifactRepo: this.deps.artifactRepo,
      artifactService: this.deps.artifactService,
      turnRepo: this.deps.turnRepo,
      workflowRunRepo: this.deps.workflowRunRepo,
      templateService: this.deps.templateService,
      executionEngine: this.deps.executionEngine,
      hierarchyCoordinator: this.deps.hierarchyCoordinator,
      eventBus: this.deps.eventBus,
      getActiveTurnId: this.deps.getActiveTurnId,
    };
  }

  renameRun(id: string, name: string): WorkflowRun {
    const run = this.getRunOrThrow(id);
    const workspace = this.deps.workspaceRepo.findById(run.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot rename workflow run in an archived workspace');
    }
    const trimmed = name.trim().slice(0, 100);
    if (!trimmed) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Workflow run name cannot be blank');
    }
    if (run.name === trimmed) return run;
    const updated: WorkflowRun = { ...run, name: trimmed, updatedAt: Date.now() };
    this.deps.workflowRunRepo.update(updated);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: updated });
    return updated;
  }

  patchTabOpen(id: string, open: boolean): WorkflowRun {
    const run = this.getRunOrThrow(id);
    if (run.tabOpen === open) return run;
    const updated: WorkflowRun = { ...run, tabOpen: open, updatedAt: Date.now() };
    this.deps.workflowRunRepo.update(updated);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: updated });
    return updated;
  }

  private resolveOrCreateWorkspace(
    input: CreateWorkflowRunRequest,
    templateName: string | undefined,
    now: number,
  ): { readonly workspace: Workspace; readonly createdWorkspace: boolean } {
    if (input.workspaceId) {
      const existing = this.deps.workspaceRepo.findById(input.workspaceId);
      if (!existing) {
        throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${input.workspaceId}`);
      }
      if (existing.status === 'archived') {
        throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot run workflow in an archived workspace');
      }
      return { workspace: existing, createdWorkspace: false };
    }

    const boundDir = input.directoryId ? this.deps.directoryRepo.findById(input.directoryId) : null;
    if (input.directoryId && !boundDir) {
      throw new AppError(404, 'NOT_FOUND', `Directory not found: ${input.directoryId}`);
    }

    const wsId = newShortId('ws');
    const cleanGoal =
      this.deps.getMentionResolver?.()?.formatTitleText(input.goal) ?? input.goal;
    const title = deriveSessionTitle(
      cleanGoal,
      input.name?.trim() || templateName || '新工作流',
      '新工作流',
    );
    const workspace: Workspace = {
      id: wsId,
      directoryId: boundDir ? boundDir.id : null,
      primarySessionId: newShortId('ses'),
      activeSessionId: null,
      title,
      kind: boundDir ? boundDir.kind : 'scratch',
      status: 'active',
      sourcePath: boundDir ? boundDir.path : path.join(this.deps.config.scratchDir, wsId),
      repoRoot: boundDir?.repoRoot,
      defaultRef: boundDir?.defaultRef,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: now,
      createdAt: now,
    };
    this.deps.workspaceRepo.insert(workspace);
    return { workspace, createdWorkspace: true };
  }

  protected getSessionOrThrow(sessionId: string): Session {
    const ses = this.deps.sessionRepo.findById(sessionId);
    if (!ses) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    return ses;
  }
}
