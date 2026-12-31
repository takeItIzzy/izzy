import type { ProviderId } from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { EventBus } from '../http/wsHub';
import type { McpBridgeServer } from '../mcp/mcpBridgeServer';
import type { ProviderProcessPool } from '../providers/processPool';
import type { ProviderAdapter } from '../providers/types';
import type { ModelCatalogService } from '../services/modelCatalogService';
import type { TaskService } from '../services/taskService';
import type { WorkspaceService } from '../services/workspaceService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import type { WorktreeService } from '../worktree/worktreeService';
import { ButlerActionExecutor } from './butlerActionExecutor';
import { ButlerMcpHandler } from './butlerMcpHandler';
import { ButlerMemoryService } from './butlerMemoryService';
import { ButlerOrchestrator } from './butlerOrchestrator';
import { ButlerWatchService } from './butlerWatchService';
import { ButlerConfigRepo } from './repos/butlerConfigRepo';
import { ButlerConfirmationRepo } from './repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from './repos/butlerEntryRepo';
import { ButlerMemoryRepo } from './repos/butlerMemoryRepo';
import { ButlerSegmentRepo } from './repos/butlerSegmentRepo';
import { ButlerWatchRepo } from './repos/butlerWatchRepo';

export interface CreateButlerModuleDeps {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly workspaceService: WorkspaceService;
  readonly worktreeService: WorktreeService;
  readonly orchestrator: SessionOrchestrator;
  readonly taskService: TaskService;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
  readonly modelCatalogService: ModelCatalogService;
  readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>;
  readonly processPool: ProviderProcessPool;
  readonly mcpBridge: McpBridgeServer;
  readonly eventBus: EventBus;
}

export interface ButlerModule {
  readonly butlerEntryRepo: ButlerEntryRepo;
  readonly butlerMemoryService: ButlerMemoryService;
  readonly butlerOrchestrator: ButlerOrchestrator;
  readonly butlerActionExecutor: ButlerActionExecutor;
  readonly butlerWatchService: ButlerWatchService;
  dispose(): Promise<void>;
}

export function createButlerModule(deps: CreateButlerModuleDeps): ButlerModule {
  const butlerConfigRepo = new ButlerConfigRepo(deps.db);
  const butlerSegmentRepo = new ButlerSegmentRepo(deps.db);
  const butlerConfirmationRepo = new ButlerConfirmationRepo(deps.db);
  const butlerEntryRepo = new ButlerEntryRepo(deps.db, butlerConfirmationRepo);
  const butlerMemoryRepo = new ButlerMemoryRepo(deps.db);
  const butlerWatchRepo = new ButlerWatchRepo(deps.db);

  const butlerMemoryService = new ButlerMemoryService(butlerMemoryRepo, deps.eventBus);
  let butlerWatchService: ButlerWatchService | null = null;
  const butlerOrchestrator = new ButlerOrchestrator({
    config: deps.config,
    db: deps.db,
    configRepo: butlerConfigRepo,
    segmentRepo: butlerSegmentRepo,
    entryRepo: butlerEntryRepo,
    confirmationRepo: butlerConfirmationRepo,
    memoryService: butlerMemoryService,
    modelCatalogService: deps.modelCatalogService,
    adapters: deps.adapters,
    processPool: deps.processPool,
    mcpBridge: deps.mcpBridge,
    eventBus: deps.eventBus,
    getActiveWatches: () => butlerWatchService?.listActiveWatches() ?? [],
  });

  const watchService = new ButlerWatchService({
    eventBus: deps.eventBus,
    isButlerRunning: () => butlerOrchestrator.isBusy,
    triggerCallbackTurn: (prompt, entityRefs) => {
      butlerOrchestrator.sendSystemCallbackTurn(prompt, entityRefs);
    },
    watchRepo: butlerWatchRepo,
    sessionRepo: deps.sessionRepo,
    workflowRunRepo: deps.workflowRunRepo,
    artifactRepo: deps.artifactRepo,
    getPendingUserInput: (sessionId) => deps.orchestrator.listPendingUserInputs()[sessionId] ?? null,
  });
  butlerWatchService = watchService;
  butlerOrchestrator.setOnIdleListener(() => watchService.onButlerIdle());

  const butlerActionExecutor = new ButlerActionExecutor({
    confirmationRepo: butlerConfirmationRepo,
    entryRepo: butlerEntryRepo,
    segmentRepo: butlerSegmentRepo,
    eventBus: deps.eventBus,
    getActionDeps: () => ({
      workspaceRepo: deps.workspaceRepo,
      sessionRepo: deps.sessionRepo,
      workspaceService: deps.workspaceService,
      worktreeService: deps.worktreeService,
      orchestrator: deps.orchestrator,
      taskService: deps.taskService,
      workflowTemplateService: deps.workflowTemplateService,
      workflowRunService: deps.workflowRunService,
      modelCatalogService: deps.modelCatalogService,
      mcpGuard: deps.mcpBridge.callGuard,
      artifactRepo: deps.artifactRepo,
      workflowRunRepo: deps.workflowRunRepo,
      watchService,
      getDispatchModel: () => butlerConfigRepo.find()?.dispatchModel ?? null,
    }),
    isButlerRunning: () => butlerOrchestrator.isRunning,
    triggerContinuationTurn: (c, inst) =>
      butlerOrchestrator.sendContinuationFromConfirmation(c, inst),
    getActiveSegmentId: () => butlerOrchestrator.getActiveSegmentId(),
    attachEntityRefsToActiveTurn: (refs) => butlerOrchestrator.attachEntityRefsToActiveTurn(refs),
    watchService,
    onNotifiableEntry: (entrySeq) => butlerOrchestrator.advanceNotifiableSeq(entrySeq),
  });

  const butlerMcpHandler = new ButlerMcpHandler({
    directoryRepo: deps.directoryRepo,
    workspaceRepo: deps.workspaceRepo,
    sessionRepo: deps.sessionRepo,
    turnRepo: deps.turnRepo,
    artifactRepo: deps.artifactRepo,
    workflowRunRepo: deps.workflowRunRepo,
    workspaceService: deps.workspaceService,
    worktreeService: deps.worktreeService,
    orchestrator: deps.orchestrator,
    taskService: deps.taskService,
    workflowTemplateService: deps.workflowTemplateService,
    workflowRunService: deps.workflowRunService,
    modelCatalogService: deps.modelCatalogService,
    mcpGuard: deps.mcpBridge.callGuard,
    memoryService: butlerMemoryService,
    butlerEntryRepo,
    getActionExecutor: () => butlerActionExecutor,
    getActiveSink: () => butlerOrchestrator.getActiveMcpSink(),
    getDispatchModel: () => butlerConfigRepo.find()?.dispatchModel ?? null,
    watchService,
  });
  deps.mcpBridge.registerPrincipal('butler', butlerMcpHandler);

  return {
    butlerEntryRepo,
    butlerMemoryService,
    butlerOrchestrator,
    butlerActionExecutor,
    butlerWatchService: watchService,
    async dispose() {
      watchService.dispose();
      await butlerOrchestrator.shutdown();
    },
  };
}
