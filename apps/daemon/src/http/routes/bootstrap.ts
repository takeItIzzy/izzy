import type {
  AuthMeResponse,
  BootstrapResponse,
  ButlerStateSnapshot,
  MediaCapabilities,
  PairedDevice,
  PendingUserInputRequest,
  ShareDomainConfig,
  ShareMeta,
  SpeechCapabilities,
} from '@izzy/shared';
import { Hono } from 'hono';
import type { DaemonConfig } from '../../config';
import { toArtifactMeta, type ArtifactRepo } from '../../db/repos/artifactRepo';
import type { DirectoryRepo } from '../../db/repos/directoryRepo';
import type { QueueRepo } from '../../db/repos/queueRepo';
import type { SessionRepo } from '../../db/repos/sessionRepo';
import type { TaskRepo } from '../../db/repos/taskRepo';
import type { TurnRepo } from '../../db/repos/turnRepo';
import type { WorkflowRunRepo } from '../../db/repos/workflowRunRepo';
import type { WorkflowTemplateRepo } from '../../db/repos/workflowTemplateRepo';
import type { WorkspaceRepo } from '../../db/repos/workspaceRepo';
import type { AuthContext } from '../../mobile/authTypes';
import type { ModelCatalogService } from '../../services/modelCatalogService';
import type { AuthVariables } from '../authMiddleware';
import { appendServerTiming } from '../serverTiming';

export function createBootstrapRoutes(deps: {
  config: DaemonConfig;
  directoryRepo: DirectoryRepo;
  workspaceRepo: WorkspaceRepo;
  sessionRepo: SessionRepo;
  taskRepo: TaskRepo;
  workflowTemplateRepo: WorkflowTemplateRepo;
  workflowRunRepo: WorkflowRunRepo;
  queueRepo: QueueRepo;
  modelCatalogService: ModelCatalogService;
  getPendingUserInputs?: () => Record<string, PendingUserInputRequest>;
  getButlerSummary?: () => ButlerStateSnapshot;
  getAuthMe?: (authCtx: AuthContext) => AuthMeResponse;
  artifactRepo?: ArtifactRepo;
  turnRepo?: TurnRepo;
  listPairedDevices?: () => PairedDevice[];
  getSpeechCapabilities?: () => SpeechCapabilities;
  getMediaCapabilities?: () => Promise<MediaCapabilities> | MediaCapabilities;
  listShares?: () => ShareMeta[];
  getShareDomainConfig?: () => ShareDomainConfig | null;
}): Hono<{ Variables: AuthVariables }> {
  const router = new Hono<{ Variables: AuthVariables }>();

  router.get('/bootstrap', async (c) => {
    const catalogStart = performance.now();
    const catalog = await deps.modelCatalogService.ensureWarmCatalog();
    const catalogDurMs = performance.now() - catalogStart;
    const dbStart = performance.now();
    const authCtx = c.get('authContext');
    const mediaCapabilities = deps.getMediaCapabilities
      ? await deps.getMediaCapabilities()
      : undefined;
    const body: BootstrapResponse = {
      directories: deps.directoryRepo.listAll(),
      workspaces: deps.workspaceRepo.listAll(),
      sessions: deps.sessionRepo.listAll(),
      providers: catalog.providers,
      models: catalog.models,
      activeWorktreeCount: deps.workspaceRepo.countActiveWorktrees(),
      maxWorktrees: deps.config.maxWorktrees,
      queuesBySession: deps.queueRepo.listAllQueues(),
      pendingUserInputsBySession: deps.getPendingUserInputs?.() ?? {},
      tasks: deps.taskRepo.listAll(),
      workflowTemplates: deps.workflowTemplateRepo.listAll(),
      workflowRuns: deps.workflowRunRepo.listAll(),
      ...(deps.getButlerSummary ? { butlerSummary: deps.getButlerSummary() } : {}),
      ...(authCtx && deps.getAuthMe ? { auth: deps.getAuthMe(authCtx) } : {}),
      ...(deps.artifactRepo ? { artifacts: deps.artifactRepo.listAll().map(toArtifactMeta) } : {}),
      ...(deps.turnRepo
        ? { recentSessionActivity: deps.turnRepo.getRecentDailySessionActivity(7) }
        : {}),
      ...(authCtx?.kind === 'daemon_bearer' && deps.listPairedDevices
        ? { pairedDevices: deps.listPairedDevices() }
        : {}),
      ...(deps.getSpeechCapabilities ? { speechToText: deps.getSpeechCapabilities() } : {}),
      ...(mediaCapabilities ? { mediaCapabilities } : {}),
      ...(deps.listShares ? { shares: deps.listShares() } : {}),
      ...(deps.getShareDomainConfig ? { shareDomainConfig: deps.getShareDomainConfig() } : {}),
    };
    const dbDurMs = performance.now() - dbStart;
    const headers = new Headers();
    appendServerTiming(headers, 'catalog', catalogDurMs);
    appendServerTiming(headers, 'db', dbDurMs);
    return c.json(body, 200, Object.fromEntries(headers.entries()));
  });

  return router;
}
