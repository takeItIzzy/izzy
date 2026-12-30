import type { ServerWsEvent } from '@izzy/shared';
import { sendNotification } from 'web-push';
import type { ButlerWatchService } from '../butler/butlerWatchService';
import type { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import type { PushSubscriptionRepo, StoredPushSubscription } from '../db/repos/pushSubscriptionRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TaskRepo } from '../db/repos/taskRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { EventBus } from '../http/wsHub';
import type { DesktopHostPresence, DesktopNotificationTransport } from './desktopNotificationClient';
import {
  NotificationEventMatcher,
  type PushNotificationPayload,
} from './notificationEventMatcher';
import type { VapidKeys, VapidKeyStore } from './vapidKeyStore';

export type { PushNotificationPayload };

export type PushTransport = (
  subscription: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
  },
  payloadJson: string,
  vapid: VapidKeys,
) => Promise<void>;

const MAX_CONCURRENCY = 4;
const DEDUP_WINDOW_MS = 3_000;
const DEFAULT_DESKTOP_IDLE_THRESHOLD_SEC = 60;

const UNAVAILABLE_PRESENCE: DesktopHostPresence = {
  available: false,
  windowFocused: false,
  screenLocked: false,
  systemIdleSec: Number.POSITIVE_INFINITY,
};

async function defaultSendPush(
  subscription: {
    readonly endpoint: string;
    readonly keys: { readonly p256dh: string; readonly auth: string };
  },
  payloadJson: string,
  vapid: VapidKeys,
): Promise<void> {
  await sendNotification(subscription, payloadJson, {
    vapidDetails: {
      subject: vapid.subject,
      publicKey: vapid.publicKey,
      privateKey: vapid.privateKey,
    },
    TTL: 60 * 60,
  });
}

function getStatusCode(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null;
  const code = (err as { statusCode?: unknown }).statusCode;
  return typeof code === 'number' ? code : null;
}

function getErrorBody(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const body = (err as { body?: unknown }).body;
  return typeof body === 'string' && body.trim() ? body.trim().slice(0, 300) : undefined;
}

function getEndpointHost(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return 'invalid-url';
  }
}

export class PushNotificationService {
  private readonly unsubscribe: () => void;
  private readonly matcher: NotificationEventMatcher;
  private readonly lastSentAt = new Map<string, number>();
  private readonly pendingQueue: Array<() => Promise<void>> = [];
  private readonly inFlight = new Set<Promise<void>>();
  private activeCount = 0;
  private disposed = false;

  private readonly now: () => number;
  private readonly sendPush: PushTransport;
  private readonly desktopIdleThresholdSec: number;

  constructor(
    private readonly deps: {
      readonly pushRepo: PushSubscriptionRepo;
      readonly vapidStore: VapidKeyStore;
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
      readonly isNotificationsEnabled?: () => boolean;
      readonly desktopIdleThresholdSec?: number;
      readonly sendPush?: PushTransport;
      readonly now?: () => number;
    },
  ) {
    this.now = deps.now ?? (() => Date.now());
    this.sendPush = deps.sendPush ?? defaultSendPush;
    this.desktopIdleThresholdSec =
      deps.desktopIdleThresholdSec ?? DEFAULT_DESKTOP_IDLE_THRESHOLD_SEC;
    this.matcher = new NotificationEventMatcher({
      workspaceRepo: deps.workspaceRepo,
      sessionRepo: deps.sessionRepo,
      taskRepo: deps.taskRepo,
      workflowRunRepo: deps.workflowRunRepo,
      butlerEntryRepo: deps.butlerEntryRepo,
      butlerWatch: deps.butlerWatch,
    });
    this.unsubscribe = deps.eventBus.subscribe((event) => {
      this.handleEvent(event);
    });
  }

  getPublicKey(): string {
    return this.deps.vapidStore.getKeys().publicKey;
  }

  isSupported(): boolean {
    try {
      return Boolean(this.getPublicKey());
    } catch {
      return false;
    }
  }

  async flush(): Promise<void> {
    while (this.inFlight.size > 0 || this.pendingQueue.length > 0) {
      await Promise.allSettled(Array.from(this.inFlight));
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe();
    this.pendingQueue.length = 0;
    this.lastSentAt.clear();
    this.matcher.clear();
  }

  private handleEvent(event: ServerWsEvent): void {
    if (this.disposed) return;
    const matched = this.matcher.match(event);
    if (matched.length === 0) return;
    if (this.deps.isNotificationsEnabled && !this.deps.isNotificationsEnabled()) {
      return;
    }
    for (const item of matched) {
      this.dispatch(item.targetId, item.reason, item.payload);
    }
  }

  private dispatch(targetId: string, reason: string, payload: PushNotificationPayload): void {
    const dedupKey = `${targetId}:${reason}`;
    const ts = this.now();
    const prevTs = this.lastSentAt.get(dedupKey);
    if (prevTs !== undefined && ts - prevTs < DEDUP_WINDOW_MS) {
      return;
    }
    const desktopAvailable = Boolean(this.deps.desktopNotifier?.isAvailable);
    if (!desktopAvailable && this.deps.pushRepo.listAllEnabled().length === 0) {
      return;
    }
    this.lastSentAt.set(dedupKey, ts);
    if (this.lastSentAt.size > 500) {
      const cutoff = ts - DEDUP_WINDOW_MS * 2;
      for (const [key, sentAt] of this.lastSentAt.entries()) {
        if (sentAt < cutoff) this.lastSentAt.delete(key);
      }
    }
    this.enqueue(() => this.routeAndDeliver(payload));
  }

  private async routeAndDeliver(payload: PushNotificationPayload): Promise<void> {
    if (this.disposed) return;
    const desktopNotifier = this.deps.desktopNotifier;
    const desktopPresence = desktopNotifier?.isAvailable
      ? await desktopNotifier.getPresence()
      : UNAVAILABLE_PRESENCE;

    if (this.disposed) return;
    const hasActiveWeb = this.deps.eventBus.hasActiveVisibleClient({
      includeDaemonBearer: !desktopPresence.available,
    });
    const macUserActive =
      desktopPresence.available &&
      !desktopPresence.screenLocked &&
      desktopPresence.systemIdleSec < this.desktopIdleThresholdSec;
    const macIzzyActive = macUserActive && desktopPresence.windowFocused;

    if (hasActiveWeb || macIzzyActive) {
      return;
    }

    if (macUserActive && desktopNotifier) {
      const shown = await desktopNotifier.showNotification(payload);
      if (shown || this.disposed) {
        return;
      }
    }

    if (this.disposed) return;
    const subscriptions = this.deps.pushRepo.listAllEnabled();
    if (subscriptions.length === 0) return;

    let vapid: VapidKeys;
    try {
      vapid = this.deps.vapidStore.getKeys();
    } catch (err) {
      console.error(
        '[push] failed to load VAPID keys:',
        err instanceof Error ? err.message : String(err),
      );
      return;
    }

    const payloadJson = JSON.stringify(payload);
    for (const sub of subscriptions) {
      this.enqueue(() => this.deliverOne(sub, payloadJson, vapid));
    }
  }

  private async deliverOne(
    sub: StoredPushSubscription,
    payloadJson: string,
    vapid: VapidKeys,
  ): Promise<void> {
    try {
      await this.sendPush(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: sub.p256dh, auth: sub.auth },
        },
        payloadJson,
        vapid,
      );
    } catch (err) {
      const status = getStatusCode(err);
      console.error('[push] web push delivery failed:', {
        status,
        host: getEndpointHost(sub.endpoint),
        body: getErrorBody(err),
        message: err instanceof Error ? err.message : String(err),
      });
      if (status === 404 || status === 410) {
        this.deps.pushRepo.deleteByEndpoint(sub.endpoint);
      }
    }
  }

  private enqueue(task: () => Promise<void>): void {
    this.pendingQueue.push(task);
    this.drain();
  }

  private drain(): void {
    while (this.activeCount < MAX_CONCURRENCY && this.pendingQueue.length > 0 && !this.disposed) {
      const next = this.pendingQueue.shift()!;
      this.activeCount += 1;
      const promise = next().finally(() => {
        this.activeCount -= 1;
        this.inFlight.delete(promise);
        this.drain();
      });
      this.inFlight.add(promise);
    }
  }
}
