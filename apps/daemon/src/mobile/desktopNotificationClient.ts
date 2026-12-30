import {
  DesktopBrowserRpcResponseSchema,
  DesktopNotifyDataSchema,
  DesktopPresenceSnapshotSchema,
} from '@izzy/shared';
import type { PushNotificationPayload } from './pushNotificationService';

export interface DesktopHostPresence {
  readonly available: boolean;
  readonly windowFocused: boolean;
  readonly screenLocked: boolean;
  readonly systemIdleSec: number;
}

export interface DesktopNotificationTransport {
  readonly isAvailable: boolean;
  getPresence(): Promise<DesktopHostPresence>;
  showNotification(payload: PushNotificationPayload): Promise<boolean>;
}

const UNAVAILABLE_PRESENCE: DesktopHostPresence = {
  available: false,
  windowFocused: false,
  screenLocked: false,
  systemIdleSec: Number.POSITIVE_INFINITY,
};

const PRESENCE_TIMEOUT_MS = 1_000;
const NOTIFY_TIMEOUT_MS = 3_000;

export class UnavailableDesktopNotificationClient implements DesktopNotificationTransport {
  readonly isAvailable = false;

  async getPresence(): Promise<DesktopHostPresence> {
    return UNAVAILABLE_PRESENCE;
  }

  async showNotification(_payload: PushNotificationPayload): Promise<boolean> {
    return false;
  }
}

export class HttpDesktopNotificationClient implements DesktopNotificationTransport {
  readonly isAvailable = true;
  private readonly baseOrigin: string;

  constructor(
    browserBridgeUrl: string,
    private readonly bearerToken: string,
  ) {
    this.baseOrigin = new URL(browserBridgeUrl).origin;
  }

  async getPresence(): Promise<DesktopHostPresence> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), PRESENCE_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseOrigin}/desktop/presence`, {
        method: 'GET',
        headers: {
          authorization: `Bearer ${this.bearerToken}`,
        },
        signal: controller.signal,
      });
      if (!res.ok) return UNAVAILABLE_PRESENCE;
      const json = await res.json();
      const envelope = DesktopBrowserRpcResponseSchema.safeParse(json);
      if (!envelope.success || !envelope.data.ok) return UNAVAILABLE_PRESENCE;
      const snapshot = DesktopPresenceSnapshotSchema.safeParse(envelope.data.data);
      if (!snapshot.success) return UNAVAILABLE_PRESENCE;
      return {
        available: true,
        ...snapshot.data,
      };
    } catch {
      return UNAVAILABLE_PRESENCE;
    } finally {
      clearTimeout(timer);
    }
  }

  async showNotification(payload: PushNotificationPayload): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), NOTIFY_TIMEOUT_MS);
    try {
      const res = await fetch(`${this.baseOrigin}/desktop/notify`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.bearerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      if (!res.ok) {
        console.warn('[notify] desktop notification HTTP error:', res.status);
        return false;
      }
      const json = await res.json();
      const envelope = DesktopBrowserRpcResponseSchema.safeParse(json);
      if (!envelope.success || !envelope.data.ok) {
        console.warn('[notify] desktop notification invalid response');
        return false;
      }
      const data = DesktopNotifyDataSchema.safeParse(envelope.data.data);
      return data.success && data.data.shown;
    } catch (err) {
      console.warn(
        '[notify] desktop notification delivery failed:',
        err instanceof Error ? err.message : String(err),
      );
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
