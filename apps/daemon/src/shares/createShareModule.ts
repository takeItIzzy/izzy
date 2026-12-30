import type { Hono } from 'hono';
import type { ShareDomainConfig, VerifyShareDomainResponse } from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { BrowserControllerService } from '../browser/browserControllerService';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { AttachmentRepo } from '../db/repos/attachmentRepo';
import { ShareCommentRepo } from '../db/repos/shareCommentRepo';
import { ShareRepo } from '../db/repos/shareRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { createShareRoutes } from '../http/routes/shares';
import type { EventBus } from '../http/wsHub';
import type { MobileSettingsStore } from '../mobile/mobileSettingsStore';
import { createArtifactShareHandler } from './artifactShareHandler';
import { createSharePreflightLinter } from './linter/sharePreflightLinter';
import { createLocalServerProxy } from './proxy/localServerProxy';
import { ShareDomainProbeRegistry, verifyShareDomain } from './shareDomainProbe';
import { SHARE_RUNTIME_SCRIPT_URL, ShareGateway } from './shareGateway';
import { ShareService } from './shareService';
import { resolveShareCommentsForTurn, type ShareTurnResolution } from './shareTurnResolver';

export interface ShareModule {
  readonly shareRepo: ShareRepo;
  readonly shareCommentRepo: ShareCommentRepo;
  readonly shareService: ShareService;
  readonly shareGateway: ShareGateway;
  readonly probeRegistry: ShareDomainProbeRegistry;
  verifyDomain(config: ShareDomainConfig): Promise<VerifyShareDomainResponse>;
  resolveCommentsForTurn(
    workspaceId: string,
    shareCommentIds: readonly string[],
  ): Promise<ShareTurnResolution>;
  mountRoutes(app: Hono): void;
  dispose(): void;
}

export function createShareModule(deps: {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly workspaceRepo: WorkspaceRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly attachmentRepo: AttachmentRepo;
  readonly artifactService: ArtifactService;
  readonly browserController?: BrowserControllerService;
  readonly settingsStore: MobileSettingsStore;
  readonly eventBus: EventBus;
  readonly getDaemonPort?: () => number;
  readonly getMcpBridgePort?: () => number | null;
}): ShareModule {
  const shareRepo = new ShareRepo(deps.db);
  const shareCommentRepo = new ShareCommentRepo(deps.db);
  const shareService = new ShareService({
    shareRepo,
    shareCommentRepo,
    workspaceRepo: deps.workspaceRepo,
    artifactRepo: deps.artifactRepo,
    settingsStore: deps.settingsStore,
    eventBus: deps.eventBus,
    shareSnapshotsDir: deps.config.shareSnapshotsDir,
    daemonSecret: deps.config.token,
    getDaemonPort: deps.getDaemonPort,
    getMcpBridgePort: deps.getMcpBridgePort,
  });
  const artifactHandler = createArtifactShareHandler(
    deps.artifactService,
    SHARE_RUNTIME_SCRIPT_URL,
  );
  const probeRegistry = new ShareDomainProbeRegistry();
  const shareGateway = new ShareGateway(shareService, artifactHandler);
  shareGateway.setLocalServerProxy(createLocalServerProxy(SHARE_RUNTIME_SCRIPT_URL));
  const verifyDomain = (config: ShareDomainConfig) =>
    verifyShareDomain(config, probeRegistry, { getDaemonPort: deps.getDaemonPort });
  shareService.setPreflightHandler(
    createSharePreflightLinter({
      workspaceRepo: deps.workspaceRepo,
      artifactRepo: deps.artifactRepo,
      settingsStore: deps.settingsStore,
      browserController: deps.browserController,
      getDaemonPort: deps.getDaemonPort,
      getMcpBridgePort: deps.getMcpBridgePort,
    }),
  );

  const unsub = deps.eventBus.subscribe((ev) => {
    if (ev.type === 'workspace_deleted') {
      void shareService.cleanupWorkspaceSnapshots(ev.workspaceId).catch(() => {});
    }
  });

  return {
    shareRepo,
    shareCommentRepo,
    shareService,
    shareGateway,
    probeRegistry,
    verifyDomain,
    resolveCommentsForTurn: (workspaceId, shareCommentIds) =>
      resolveShareCommentsForTurn(
        {
          shareRepo,
          shareCommentRepo,
          artifactRepo: deps.artifactRepo,
          attachmentRepo: deps.attachmentRepo,
          shareService,
          eventBus: deps.eventBus,
          attachmentsDir: deps.config.attachmentsDir,
        },
        workspaceId,
        shareCommentIds,
      ),
    mountRoutes(app) {
      app.route('/api', createShareRoutes(shareService, { verifyDomain }));
    },
    dispose() {
      unsub();
    },
  };
}
