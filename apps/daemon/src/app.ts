import path from 'node:path';
import type { ProviderId } from '@izzy/shared';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { DaemonConfig } from './config';
import { createArtifactPreviewSigner } from './artifacts/artifactPreviewSigner';
import { ArtifactService } from './artifacts/artifactService';
import { LocalFileRevealService } from './artifacts/localFileRevealService';
import { LocalPreviewRegistry } from './artifacts/localPreviewRegistry';
import { AttachmentService } from './attachments/attachmentService';
import { BrowserControllerService } from './browser/browserControllerService';
import {
  HttpDesktopBrowserClient,
  UnavailableDesktopBrowserClient,
  type DesktopBrowserClient,
} from './browser/desktopBrowserClient';
import type { ButlerMemoryService } from './butler/butlerMemoryService';
import type { ButlerOrchestrator } from './butler/butlerOrchestrator';
import { createButlerRoutes } from './butler/butlerRoutes';
import type { ButlerWatchService } from './butler/butlerWatchService';
import { createButlerModule } from './butler/createButlerModule';
import { DaemonDatabase } from './db/database';
import { AnnotationRepo } from './db/repos/annotationRepo';
import { ArtifactRepo } from './db/repos/artifactRepo';
import { AttachmentRepo } from './db/repos/attachmentRepo';
import { DirectoryRepo } from './db/repos/directoryRepo';
import { ModelCacheRepo } from './db/repos/modelCacheRepo';
import { QueueRepo } from './db/repos/queueRepo';
import { SessionRepo } from './db/repos/sessionRepo';
import { TaskRepo } from './db/repos/taskRepo';
import { TurnRepo } from './db/repos/turnRepo';
import { WorkflowRunRepo } from './db/repos/workflowRunRepo';
import { WorkflowTemplateRepo } from './db/repos/workflowTemplateRepo';
import { WorkspaceRepo } from './db/repos/workspaceRepo';
import { createAuthMiddleware } from './http/authMiddleware';
import { createCompressionMiddleware } from './http/compressionMiddleware';
import { AppError } from './http/errors';
import { createDefaultHtmlThumbnailResolver, type HtmlThumbnailRendererClient } from './http/htmlThumbnail';
import { createImageThumbnailResolver } from './http/imageThumbnail';
import { createAnnotationRoutes } from './http/routes/annotations';
import { createArtifactPreviewRoutes } from './http/routes/artifactPreview';
import { createArtifactRoutes } from './http/routes/artifacts';
import { createAttachmentRoutes } from './http/routes/attachments';
import { createBootstrapRoutes } from './http/routes/bootstrap';
import { createDirectoryRoutes } from './http/routes/directories';
import { createModelRoutes } from './http/routes/models';
import { createSessionRoutes } from './http/routes/sessions';
import { createTaskRoutes } from './http/routes/tasks';
import { createWorkflowRoutes } from './http/routes/workflows';
import { createWorkspaceRoutes } from './http/routes/workspaces';
import { EventBus } from './http/wsHub';
import { createMediaModule } from './media/createMediaModule';
import type { HostMediaToolchain, MediaCapabilityProbeDeps } from './media/mediaCapabilities';
import { McpBridgeServer } from './mcp/mcpBridgeServer';
import type { TailscaleOriginDetector } from './mobile/authTypes';
import { createMobileModule } from './mobile/createMobileModule';
import type { DesktopNotificationTransport } from './mobile/desktopNotificationClient';
import type { MobileAuthService } from './mobile/mobileAuthService';
import type { PushTransport } from './mobile/pushNotificationService';
import { AntigravityAdapter } from './providers/antigravity/agyAdapter';
import { CodexAdapter } from './providers/codex/codexAdapter';
import { ProviderProcessPool } from './providers/processPool';
import type { ProviderAdapter } from './providers/types';
import { DirectoryService } from './services/directoryService';
import { AnnotationService } from './services/annotationService';
import { ModelCatalogService } from './services/modelCatalogService';
import { SessionService } from './services/sessionService';
import { TaskService } from './services/taskService';
import { WorkspaceService } from './services/workspaceService';
import { WorkspaceSetupService } from './services/workspaceSetupService';
import {
  createCompositeMentionContextResolver,
  createTaskMentionContextResolver,
} from './sessions/mentionContext';
import { SessionOrchestrator } from './sessions/sessionOrchestrator';
import { SpeechWorkerClient } from './speech/speechWorkerClient';
import { SpeechWsHandler } from './speech/speechWsHandler';
import { WorkspaceSetupRegistry } from './worktree/setupRegistry';
import { WorktreeService } from './worktree/worktreeService';
import type { WorkflowExecutionEngine } from './workflows/workflowExecutionEngine';
import type { WorkflowHierarchyCoordinator } from './workflows/workflowHierarchyCoordinator';
import { createWorkflowMentionContextResolver } from './workflows/workflowMentionResolver';
import { createWorkflowModule } from './workflows/workflowModule';
import type { WorkflowRunService } from './workflows/workflowRunService';
import type { WorkflowTemplateService } from './workflows/workflowTemplateService';
import { createShareModule, type ShareModule } from './shares/createShareModule';
import type { ShareCommentRepo } from './db/repos/shareCommentRepo';
import type { ShareRepo } from './db/repos/shareRepo';
import type { ShareService } from './shares/shareService';
import { createLoopbackProxy } from './proxy/loopbackProxy';
import { RemotePreviewGateway } from './proxy/remotePreviewGateway';
import { RemotePreviewService } from './proxy/remotePreviewService';
import { MobileSettingsStore } from './mobile/mobileSettingsStore';

export interface DaemonContainer {
  readonly app: Hono;
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly eventBus: EventBus;
  readonly processPool: ProviderProcessPool;
  readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>;
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly taskRepo: TaskRepo;
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly turnRepo: TurnRepo;
  readonly annotationRepo: AnnotationRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly attachmentRepo: AttachmentRepo;
  readonly queueRepo: QueueRepo;
  readonly modelCacheRepo: ModelCacheRepo;
  readonly directoryService: DirectoryService;
  readonly workspaceService: WorkspaceService;
  readonly worktreeService: WorktreeService;
  readonly attachmentService: AttachmentService;
  readonly artifactService: ArtifactService;
  readonly annotationService: AnnotationService;
  readonly sessionService: SessionService;
  readonly taskService: TaskService;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowExecutionEngine: WorkflowExecutionEngine;
  readonly workflowHierarchyCoordinator: WorkflowHierarchyCoordinator;
  readonly workflowRunService: WorkflowRunService;
  readonly modelCatalogService: ModelCatalogService;
  readonly orchestrator: SessionOrchestrator;
  readonly workspaceSetupService: WorkspaceSetupService;
  readonly browserController: BrowserControllerService;
  readonly mcpBridge: McpBridgeServer;
  readonly mobileAuthService: MobileAuthService;
  readonly butlerMemoryService: ButlerMemoryService;
  readonly butlerOrchestrator: ButlerOrchestrator;
  readonly butlerWatchService: ButlerWatchService;
  readonly speechWorker: SpeechWorkerClient;
  readonly speechWsHandler: SpeechWsHandler;
  readonly shareRepo: ShareRepo;
  readonly shareCommentRepo: ShareCommentRepo;
  readonly shareService: ShareService;
  readonly shareModule: ShareModule;
  readonly remotePreviewService: RemotePreviewService;
  readonly remotePreviewGateway: RemotePreviewGateway;
  close(): Promise<void>;
}

export interface CreateDaemonOptions {
  readonly adapters?: Partial<Record<ProviderId, ProviderAdapter>>;
  readonly desktopBrowserClient?: DesktopBrowserClient;
  readonly htmlThumbnailRenderer?: HtmlThumbnailRendererClient;
  readonly tailscaleDetector?: TailscaleOriginDetector;
  readonly desktopNotifier?: DesktopNotificationTransport;
  readonly sendPush?: PushTransport;
  readonly lanOriginProvider?: () => string | null;
  readonly getListeningPort?: () => number;
  readonly speechWorker?: SpeechWorkerClient;
  readonly mediaProbeDeps?: MediaCapabilityProbeDeps;
  readonly mediaToolchain?: HostMediaToolchain;
}

export function createDaemonContainer(
  config: DaemonConfig,
  options: CreateDaemonOptions = {},
): DaemonContainer {
  const db = new DaemonDatabase(config.dbPath);
  const eventBus = new EventBus();
  const processPool = new ProviderProcessPool();

  const directoryRepo = new DirectoryRepo(db);
  const workspaceRepo = new WorkspaceRepo(db);
  const sessionRepo = new SessionRepo(db);
  const taskRepo = new TaskRepo(db);
  const workflowTemplateRepo = new WorkflowTemplateRepo(db);
  const workflowRunRepo = new WorkflowRunRepo(db);
  const turnRepo = new TurnRepo(db);
  const annotationRepo = new AnnotationRepo(db);
  const previewSigner = createArtifactPreviewSigner(config.token);
  const artifactRepo = new ArtifactRepo(db, previewSigner);
  const attachmentRepo = new AttachmentRepo(db);
  const queueRepo = new QueueRepo(db, attachmentRepo, annotationRepo);
  const modelCacheRepo = new ModelCacheRepo(db);

  const adapters = new Map<ProviderId, ProviderAdapter>();
  adapters.set('codex', options.adapters?.codex ?? new CodexAdapter());
  adapters.set(
    'antigravity',
    options.adapters?.antigravity ??
      new AntigravityAdapter({ visionCacheDir: path.join(config.izzyHome, 'cache', 'vision') }),
  );

  const directoryService = new DirectoryService(directoryRepo, workspaceRepo, eventBus);
  const modelCatalogService = new ModelCatalogService(modelCacheRepo, adapters);
  const workspaceService = new WorkspaceService(config, db, directoryRepo, workspaceRepo, sessionRepo, directoryService, eventBus, modelCatalogService);
  const worktreeService = new WorktreeService(config, workspaceRepo, sessionRepo, directoryService, eventBus);
  const attachmentService = new AttachmentService(config, workspaceRepo, attachmentRepo);
  const artifactService = new ArtifactService(config, workspaceRepo, artifactRepo, eventBus, { directoryRepo });
  const localPreviewRegistry = new LocalPreviewRegistry(previewSigner);
  const localFileRevealService = new LocalFileRevealService(config, workspaceRepo, artifactRepo, { directoryRepo, localPreviewRegistry });
  const annotationService = new AnnotationService(workspaceRepo, sessionRepo, turnRepo, annotationRepo, eventBus);
  const desktopBrowserClient: DesktopBrowserClient = options.desktopBrowserClient ??
    (config.desktopBrowserBridgeUrl && config.desktopBrowserBridgeToken
      ? new HttpDesktopBrowserClient(config.desktopBrowserBridgeUrl, config.desktopBrowserBridgeToken)
      : new UnavailableDesktopBrowserClient());
  const browserController = new BrowserControllerService(desktopBrowserClient, workspaceRepo, eventBus);
  worktreeService.setArchiveHooks({
    before: (workspaceId) => artifactService.verifyWorkspaceSnapshots(workspaceId),
    after: (workspaceId) => browserController.clearWorkspacePartition(workspaceId),
  });

  const sessionService = new SessionService(db, workspaceRepo, sessionRepo, turnRepo, eventBus);
  const taskService = new TaskService(db, taskRepo, workspaceRepo, eventBus);
  const mentionResolver = createCompositeMentionContextResolver([
    createTaskMentionContextResolver({ taskRepo, workspaceRepo, taskService }),
    createWorkflowMentionContextResolver({ workflowTemplateRepo, workflowRunRepo }),
  ]);
  const setupRegistry = new WorkspaceSetupRegistry();
  const orchestrator = new SessionOrchestrator(
    db,
    workspaceRepo,
    sessionRepo,
    turnRepo,
    attachmentRepo,
    annotationRepo,
    queueRepo,
    adapters,
    processPool,
    eventBus,
    {
      prepareExecutionWorkspace: (workspace, prepOpts) =>
        worktreeService.ensureActiveWorktree(workspace, prepOpts),
      afterTurnFinished: (workspace) => worktreeService.refreshPostTurnDirtySummary(workspace),
      onArtifactCandidate: async ({ workspaceId, sessionId, turnId, filePath, title, kind }) => {
        try {
          const meta = await artifactService.registerFromFile({
            workspaceId,
            sessionId,
            turnId,
            filePath,
            title,
            kind,
          });
          return meta.id;
        } catch {
          return null;
        }
      },
      onMarkdownMediaRefs: async ({ workspaceId, sessionId, turnId, turnExecStartedAt, refs }) => {
        // Linux inode mtime/ctime use CLOCK_REALTIME_COARSE (up to ~10ms behind Date.now()).
        const coarseFsClockSlackMs = 20;
        await artifactService.ingestLocalRefs({
          workspaceId,
          sessionId,
          turnId,
          refs,
          skipRepoMetaMarkdown: true,
          minWorkspaceDocMtimeMs: turnExecStartedAt - coarseFsClockSlackMs,
        });
      },
      mentionResolver,
    },
    setupRegistry,
  );
  const workspaceSetupService = new WorkspaceSetupService(
    config,
    db,
    directoryRepo,
    workspaceRepo,
    sessionRepo,
    turnRepo,
    worktreeService,
    orchestrator,
    processPool,
    setupRegistry,
    eventBus,
    (workspaceId) => browserController.clearWorkspacePartition(workspaceId),
  );
  const {
    workflowTemplateService,
    workflowExecutionEngine,
    workflowHierarchyCoordinator,
    workflowRunService,
  } = createWorkflowModule({
    config,
    db,
    directoryRepo,
    workspaceRepo,
    sessionRepo,
    artifactRepo,
    artifactService,
    turnRepo,
    workflowTemplateRepo,
    workflowRunRepo,
    worktreeService,
    processPool,
    eventBus,
    orchestrator,
    getMentionResolver: () => mentionResolver,
  });
  const mcpBridge = new McpBridgeServer(
    workspaceRepo,
    sessionRepo,
    turnRepo,
    orchestrator,
    taskService,
    artifactRepo,
    browserController,
    {
      workflowExecutionEngine,
      workflowHierarchyCoordinator,
      workflowTemplateService,
      workflowRunService,
      modelCatalogService,
      orchestrator,
    },
  );
  const butlerModule = createButlerModule({
    config,
    db,
    directoryRepo,
    workspaceRepo,
    sessionRepo,
    turnRepo,
    workspaceService,
    worktreeService,
    orchestrator,
    taskService,
    workflowTemplateService,
    workflowRunService,
    modelCatalogService,
    adapters,
    processPool,
    mcpBridge,
    eventBus,
  });
  const { butlerMemoryService, butlerOrchestrator, butlerActionExecutor, butlerWatchService } =
    butlerModule;
  eventBus.setReadSyncHandlers({
    onMarkSessionRead: (sessionId, upToTurnSeq) => { sessionService.markSessionRead(sessionId, upToTurnSeq); },
    onMarkButlerRead: (upToEntrySeq) => { butlerOrchestrator.markRead(upToEntrySeq); },
  });
  browserController.setTurnActiveChecker((sessionId) => orchestrator.isSessionRunning(sessionId));
  orchestrator.setHooks({
    resolveMcpConnection: ({ productSessionId, workspaceId, sessionKind, parentSessionId }) =>
      mcpBridge.issueSessionConnection(productSessionId, workspaceId, sessionKind, parentSessionId),
    resolveExtraSystemPrompt: ({ session }) =>
      workflowExecutionEngine.resolveExtraSystemPrompt(session),
    onTurnStarted: ({ sessionId }) => workflowExecutionEngine.onTurnStarted({ sessionId }),
    onUserInputChanged: (opts) => workflowExecutionEngine.onUserInputChanged(opts),
    onTurnSettled: (opts) => {
      browserController.releaseSessionTurn(opts.workspaceId, opts.sessionId);
      workflowExecutionEngine.onTurnSettled(opts);
      butlerWatchService.onSessionTurnSettled(opts);
    },
    resolveShareComments: (workspaceId, shareCommentIds) =>
      shareModule.resolveCommentsForTurn(workspaceId, shareCommentIds),
    isShareEnabled: () => Boolean(shareModule.shareService.getDomainConfig()),
  });

  const app = new Hono();

  app.get('/healthz', (c) => c.json({ ok: true }));

  app.onError((err, c) => {
    if (err instanceof AppError) {
      return c.json(err.toResponseBody(), err.status);
    }
    console.error('[daemon] unhandled error:', err);
    return c.json(
      {
        error: {
          code: 'VALIDATION_ERROR',
          message: err instanceof Error ? err.message : 'Internal server error',
        },
      },
      500,
    );
  });

  app.use('*', createCompressionMiddleware());

  app.use(
    '/api/*',
    cors({
      origin: (origin) =>
        !origin || origin === 'null'
          ? '*'
          : /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
            ? origin
            : '',
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type', 'Range', 'If-None-Match', 'X-Attachment-Name'],
      exposeHeaders: ['ETag', 'Content-Range', 'Accept-Ranges', 'Server-Timing', 'X-Izzy-Media-Variant'],
    }),
  );

  const getMcpBridgePort = () => {
    try { return mcpBridge.endpointUrl ? Number(new URL(mcpBridge.endpointUrl).port) : null; } catch { return null; }
  };
  const sharedSettingsStore = new MobileSettingsStore(config.izzyHome);
  const remotePreviewService = new RemotePreviewService({
    settingsStore: sharedSettingsStore,
    getDaemonPort: options.getListeningPort,
    getMcpBridgePort,
  });
  const remotePreviewGateway = new RemotePreviewGateway(remotePreviewService, createLoopbackProxy());
  const mobileModule = createMobileModule({
    config, db, directoryRepo, workspaceRepo, sessionRepo, eventBus,
    taskRepo, workflowRunRepo, butlerEntryRepo: butlerModule.butlerEntryRepo, butlerWatch: butlerWatchService,
    desktopNotifier: options.desktopNotifier, tailscaleDetector: options.tailscaleDetector,
    sendPush: options.sendPush, lanOriginProvider: options.lanOriginProvider, getListeningPort: options.getListeningPort,
    remotePreviewService,
    onDeviceRevoked: (deviceId) => remotePreviewService.revokeOwner(deviceId),
  });
  const shareModule = createShareModule({
    config, db, workspaceRepo, artifactRepo, attachmentRepo, artifactService, browserController, settingsStore: mobileModule.settingsStore, eventBus,
    getDaemonPort: options.getListeningPort,
    getMcpBridgePort,
  });
  mcpBridge.setShareService(shareModule.shareService);
  mcpBridge.setAnnotationRepo(annotationRepo);
  const speechWorker = options.speechWorker ?? new SpeechWorkerClient();
  const speechWsHandler = new SpeechWsHandler(speechWorker);
  const mediaModule = createMediaModule(config, {
    probeDeps: options.mediaProbeDeps,
    toolchain: options.mediaToolchain,
  });
  app.use('/api/*', createAuthMiddleware(mobileModule.authService));
  mobileModule.mountRoutes(app);
  shareModule.mountRoutes(app);
  app.route('/api', createBootstrapRoutes({
      config, directoryRepo, workspaceRepo, sessionRepo, taskRepo,
      workflowTemplateRepo, workflowRunRepo, queueRepo, modelCatalogService,
      getPendingUserInputs: () => orchestrator.listPendingUserInputs(),
      getButlerSummary: () => butlerOrchestrator.getStateSnapshot(),
      getAuthMe: (authCtx) => ({ principalKind: authCtx.kind, device: authCtx.deviceId ? mobileModule.authService.getDevice(authCtx.deviceId) : null, pushSupported: mobileModule.pushNotificationService.isSupported() }),
      artifactRepo, turnRepo, listPairedDevices: () => mobileModule.authService.listDevices(),
      getSpeechCapabilities: () => speechWorker.getCapabilities(),
      getMediaCapabilities: () => mediaModule.toolchain.getCapabilities(),
      listShares: () => shareModule.shareService.listAllShares(),
      getShareDomainConfig: () => shareModule.shareService.getDomainConfig(),
    }),
  );
  app.route('/api', createDirectoryRoutes(directoryService));
  app.route('/api', createWorkspaceRoutes(workspaceService, worktreeService, orchestrator, workspaceSetupService));
  app.route('/api', createSessionRoutes(sessionService, orchestrator));
  app.route('/api', createTaskRoutes(taskService));
  app.route('/api', createWorkflowRoutes(workflowTemplateService, workflowRunService));
  app.route('/api', createAnnotationRoutes(annotationService));
  const imageThumbnails = createImageThumbnailResolver({
    cacheDir: path.join(config.izzyHome, 'cache', 'thumbs'),
  });
  const htmlThumbnails = createDefaultHtmlThumbnailResolver(config, options.htmlThumbnailRenderer);
  app.route('/api', createAttachmentRoutes(attachmentService, imageThumbnails));
  app.route('/api', createArtifactRoutes(artifactService, imageThumbnails, localFileRevealService, htmlThumbnails, localPreviewRegistry));
  app.route('/api', createModelRoutes(modelCatalogService));
  app.route('/api', createButlerRoutes({ orchestrator: butlerOrchestrator, memoryService: butlerMemoryService, actionExecutor: butlerActionExecutor }));
  app.route('/', createArtifactPreviewRoutes(artifactService, previewSigner, localPreviewRegistry));
  mobileModule.mountStatic(app);

  return {
    app,
    config,
    db,
    eventBus,
    processPool,
    adapters,
    directoryRepo,
    workspaceRepo,
    sessionRepo,
    taskRepo,
    workflowTemplateRepo,
    workflowRunRepo,
    turnRepo,
    annotationRepo,
    artifactRepo,
    attachmentRepo,
    queueRepo,
    modelCacheRepo,
    directoryService,
    workspaceService,
    worktreeService,
    attachmentService,
    artifactService,
    annotationService,
    sessionService,
    taskService,
    workflowTemplateService,
    workflowExecutionEngine,
    workflowHierarchyCoordinator,
    workflowRunService,
    modelCatalogService,
    orchestrator,
    workspaceSetupService,
    browserController,
    mcpBridge,
    mobileAuthService: mobileModule.authService,
    butlerMemoryService,
    butlerOrchestrator,
    butlerWatchService,
    speechWorker,
    speechWsHandler,
    shareRepo: shareModule.shareRepo,
    shareCommentRepo: shareModule.shareCommentRepo,
    shareService: shareModule.shareService,
    shareModule,
    remotePreviewService,
    remotePreviewGateway,
    async close() {
      mediaModule.dispose();
      shareModule.dispose();
      speechWsHandler.close();
      speechWorker.dispose();
      mobileModule.dispose();
      await butlerModule.dispose();
      await mcpBridge.close();
      await orchestrator.shutdownAll();
      eventBus.closeAll();
      await processPool.closeAll();
      await Promise.all([...adapters.values()].map((a) => a.dispose?.()));
      db.close();
      await worktreeService.flushPendingRemovals();
    },
  };
}
