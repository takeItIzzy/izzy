import type { ArtifactService } from '../artifacts/artifactService';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { MentionContextResolver } from '../sessions/mentionContext';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorktreeService } from '../worktree/worktreeService';
import { WorkflowExecutionEngine } from './workflowExecutionEngine';
import { WorkflowHierarchyCoordinator } from './workflowHierarchyCoordinator';
import { WorkflowRunService } from './workflowRunService';
import { WorkflowTemplateService } from './workflowTemplateService';

export interface CreateWorkflowModuleDeps {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService: ArtifactService;
  readonly turnRepo: TurnRepo;
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly worktreeService: WorktreeService;
  readonly processPool: ProviderProcessPool;
  readonly eventBus: EventBus;
  readonly orchestrator: SessionOrchestrator;
  readonly getMentionResolver: () => MentionContextResolver;
}

export interface WorkflowModule {
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowExecutionEngine: WorkflowExecutionEngine;
  readonly workflowHierarchyCoordinator: WorkflowHierarchyCoordinator;
  readonly workflowRunService: WorkflowRunService;
}

export function createWorkflowModule(deps: CreateWorkflowModuleDeps): WorkflowModule {
  const workflowTemplateService = new WorkflowTemplateService(
    deps.workflowTemplateRepo,
    deps.eventBus,
  );
  const workflowExecutionEngine = new WorkflowExecutionEngine({
    db: deps.db,
    sessionRepo: deps.sessionRepo,
    artifactRepo: deps.artifactRepo,
    artifactService: deps.artifactService,
    workflowRunRepo: deps.workflowRunRepo,
    processPool: deps.processPool,
    eventBus: deps.eventBus,
    orchestrator: deps.orchestrator,
  });
  const workflowHierarchyCoordinator = new WorkflowHierarchyCoordinator({
    db: deps.db,
    artifactRepo: deps.artifactRepo,
    workflowTemplateRepo: deps.workflowTemplateRepo,
    workflowRunRepo: deps.workflowRunRepo,
    eventBus: deps.eventBus,
    executionEngine: workflowExecutionEngine,
    orchestrator: deps.orchestrator,
  });
  workflowExecutionEngine.setHierarchyCoordinator(workflowHierarchyCoordinator);
  const workflowRunService = new WorkflowRunService({
    config: deps.config,
    db: deps.db,
    directoryRepo: deps.directoryRepo,
    workspaceRepo: deps.workspaceRepo,
    sessionRepo: deps.sessionRepo,
    artifactRepo: deps.artifactRepo,
    artifactService: deps.artifactService,
    turnRepo: deps.turnRepo,
    workflowTemplateRepo: deps.workflowTemplateRepo,
    workflowRunRepo: deps.workflowRunRepo,
    templateService: workflowTemplateService,
    worktreeService: deps.worktreeService,
    executionEngine: workflowExecutionEngine,
    hierarchyCoordinator: workflowHierarchyCoordinator,
    eventBus: deps.eventBus,
    isSessionRunning: (sid) => deps.orchestrator.isSessionRunning(sid),
    getActiveTurnId: (sid) => deps.orchestrator.getActiveTurnId(sid),
    getMentionResolver: deps.getMentionResolver,
  });

  return {
    workflowTemplateService,
    workflowExecutionEngine,
    workflowHierarchyCoordinator,
    workflowRunService,
  };
}
