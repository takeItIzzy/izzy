import type { Hono } from 'hono';
import type { ButlerWatchService } from '../butler/butlerWatchService';
import type { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import { PairedDeviceRepo } from '../db/repos/pairedDeviceRepo';
import { PushSubscriptionRepo } from '../db/repos/pushSubscriptionRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TaskRepo } from '../db/repos/taskRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { createMobileRoutes } from '../http/routes/mobile';
import type { EventBus } from '../http/wsHub';
import type { RemotePreviewService } from '../proxy/remotePreviewService';
import type { TailscaleOriginDetector } from './authTypes';
import {
  HttpDesktopNotificationClient,
  UnavailableDesktopNotificationClient,
  type DesktopNotificationTransport,
} from './desktopNotificationClient';
import { DirectoryBrowserService } from './directoryBrowserService';
import { MobileAuthService } from './mobileAuthService';
import { MobileSettingsStore } from './mobileSettingsStore';
import { PushNotificationService, type PushTransport } from './pushNotificationService';
import { mountStaticAssetHost } from './staticAssetHost';
import { CliTailscaleOriginDetector } from './tailscaleDetector';
import { VapidKeyStore } from './vapidKeyStore';

export interface MobileModule {
  readonly pairedDeviceRepo: PairedDeviceRepo;
  readonly pushSubscriptionRepo: PushSubscriptionRepo;
  readonly authService: MobileAuthService;
  readonly settingsStore: MobileSettingsStore;
  readonly directoryBrowser: DirectoryBrowserService;
  readonly pushNotificationService: PushNotificationService;
  mountRoutes(app: Hono): void;
  mountStatic(app: Hono): void;
  dispose(): void;
}

export function createMobileModule(deps: {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly directoryRepo: DirectoryRepo;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly eventBus: EventBus;
  readonly taskRepo?: TaskRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly butlerEntryRepo?: ButlerEntryRepo;
  readonly butlerWatch?: Pick<
    ButlerWatchService,
    'hasClaimedSessionTurn' | 'hasClaimedWorkflowUpdate'
  >;
  readonly desktopNotifier?: DesktopNotificationTransport;
  readonly tailscaleDetector?: TailscaleOriginDetector;
  readonly sendPush?: PushTransport;
  readonly lanOriginProvider?: () => string | null;
  readonly getListeningPort?: () => number;
  readonly remotePreviewService?: RemotePreviewService;
  readonly onDeviceRevoked?: (deviceId: string) => void;
}): MobileModule {
  const pairedDeviceRepo = new PairedDeviceRepo(deps.db);
  const pushSubscriptionRepo = new PushSubscriptionRepo(deps.db);
  const tailscaleDetector = deps.tailscaleDetector ?? new CliTailscaleOriginDetector();
  const directoryBrowser = new DirectoryBrowserService(deps.config.browseRoot, deps.directoryRepo);
  const settingsStore = new MobileSettingsStore(deps.config.izzyHome);
  const vapidStore = new VapidKeyStore(deps.config.izzyHome);
  const desktopNotifier: DesktopNotificationTransport =
    deps.desktopNotifier ??
    (deps.config.desktopBrowserBridgeUrl && deps.config.desktopBrowserBridgeToken
      ? new HttpDesktopNotificationClient(
          deps.config.desktopBrowserBridgeUrl,
          deps.config.desktopBrowserBridgeToken,
        )
      : new UnavailableDesktopNotificationClient());
  const pushNotificationService = new PushNotificationService({
    pushRepo: pushSubscriptionRepo,
    vapidStore,
    workspaceRepo: deps.workspaceRepo,
    sessionRepo: deps.sessionRepo,
    eventBus: deps.eventBus,
    taskRepo: deps.taskRepo,
    workflowRunRepo: deps.workflowRunRepo,
    butlerEntryRepo: deps.butlerEntryRepo,
    butlerWatch: deps.butlerWatch,
    desktopNotifier,
    isNotificationsEnabled: () =>
      deps.config.notificationsEnabled && settingsStore.getNotificationsEnabled(),
    sendPush: deps.sendPush,
  });
  const authService = new MobileAuthService(deps.config.token, pairedDeviceRepo, tailscaleDetector, {
    getPushDeviceIds: () => pushSubscriptionRepo.listDeviceIdsWithPush(),
    getLanOrigin: deps.lanOriginProvider,
    getListeningPort: deps.getListeningPort,
    settingsStore,
    onDeviceRevoked: (deviceId) => {
      pushSubscriptionRepo.deleteByDeviceId(deviceId);
      deps.eventBus.disconnectDevice(deviceId);
      deps.onDeviceRevoked?.(deviceId);
    },
    onDevicesChanged: () => {
      deps.eventBus.publish({ type: 'mobile_devices_updated' });
    },
  });

  return {
    pairedDeviceRepo,
    pushSubscriptionRepo,
    authService,
    settingsStore,
    directoryBrowser,
    pushNotificationService,
    mountRoutes(app) {
      app.route(
        '/api',
        createMobileRoutes({
          authService,
          settingsStore,
          directoryBrowser,
          pushService: pushNotificationService,
          pushRepo: pushSubscriptionRepo,
          remotePreviewService: deps.remotePreviewService,
          onPushSubscriptionsChanged: () => {
            deps.eventBus.publish({ type: 'mobile_devices_updated' });
          },
        }),
      );
    },
    mountStatic(app) {
      if (deps.config.webDistDir) {
        mountStaticAssetHost(app, deps.config.webDistDir);
      }
    },
    dispose() {
      pushNotificationService.dispose();
    },
  };
}
