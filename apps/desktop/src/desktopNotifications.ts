import { Notification, powerMonitor, type BrowserWindow } from 'electron';
import type { DesktopNotifyRequest, DesktopPresenceSnapshot } from '@izzy/shared';

export interface DesktopNotificationControllerOptions {
  readonly getWindow: () => BrowserWindow | null;
  readonly onNavigate: (url: string) => Promise<void> | void;
}

export class DesktopNotificationController {
  private readonly activeNotifications = new Set<Notification>();
  private screenLocked = false;
  private started = false;

  private readonly onLock = () => {
    this.screenLocked = true;
  };

  private readonly onUnlock = () => {
    this.screenLocked = false;
  };

  constructor(private readonly opts: DesktopNotificationControllerOptions) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    powerMonitor.on('lock-screen', this.onLock);
    powerMonitor.on('unlock-screen', this.onUnlock);
    powerMonitor.on('suspend', this.onLock);
    powerMonitor.on('resume', this.onUnlock);
  }

  getPresence(): DesktopPresenceSnapshot {
    const win = this.opts.getWindow();
    const windowFocused = Boolean(win && !win.isDestroyed() && win.isFocused());
    const systemIdleSec = Math.max(0, powerMonitor.getSystemIdleTime());
    return {
      windowFocused,
      screenLocked: this.screenLocked,
      systemIdleSec,
    };
  }

  showNotification(req: DesktopNotifyRequest): { readonly shown: boolean } {
    if (!Notification.isSupported()) {
      return { shown: false };
    }
    const notif = new Notification({
      title: req.title,
      body: req.body,
    });
    this.activeNotifications.add(notif);
    notif.once('close', () => {
      this.activeNotifications.delete(notif);
    });
    notif.once('click', () => {
      this.activeNotifications.delete(notif);
      void Promise.resolve(this.opts.onNavigate(req.url)).catch(() => {});
    });
    notif.show();
    return { shown: true };
  }

  dispose(): void {
    if (this.started) {
      this.started = false;
      powerMonitor.removeListener('lock-screen', this.onLock);
      powerMonitor.removeListener('unlock-screen', this.onUnlock);
      powerMonitor.removeListener('suspend', this.onLock);
      powerMonitor.removeListener('resume', this.onUnlock);
    }
    this.activeNotifications.clear();
  }
}
