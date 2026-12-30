import type {
  BrowserConsoleEntry,
  BrowserConsoleLevel,
  BrowserNetworkEntry,
} from '@izzy/shared';
import type { WebContents } from 'electron';
import { BrowserTelemetryStore, SessionNetworkObserver } from './passiveBrowserObserver';

export interface CdpSessionOptions {
  readonly shouldKeepAttached?: () => boolean;
  readonly networkObserver?: SessionNetworkObserver;
}

/**
 * Manages a single guest webContents CDP attachment along with passive-to-CDP console/network
 * telemetry buffering and the active accessibility ref -> backendDOMNodeId map.
 */
export class CdpSession {
  private attached = false;
  private initPromise: Promise<void> | null = null;
  private activeOps = 0;
  private readonly telemetry = new BrowserTelemetryStore(() => this.isAttached());
  private readonly bindingListeners = new Map<string, Set<(payload: string) => void>>();
  private readonly detachListeners = new Set<() => void>();
  private unsubNetworkObserver: (() => void) | null = null;
  private refMap = new Map<string, number>();

  private readonly handleMessage = (
    _event: Electron.Event,
    method: string,
    params: Record<string, unknown>,
  ): void => {
    if (method === 'Runtime.bindingCalled') {
      const name = String(params.name ?? '');
      const listeners = this.bindingListeners.get(name);
      if (listeners && listeners.size > 0) {
        const payload = String(params.payload ?? '');
        for (const listener of [...listeners]) {
          listener(payload);
        }
      }
      return;
    }

    this.telemetry.handleCdpMessage(method, params);
  };

  private readonly handleNativeConsoleMessage = (
    details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>,
  ): void => {
    this.telemetry.handleNativeConsoleMessage(details);
  };

  private readonly handleDetach = (): void => {
    const hadSession = this.attached || this.initPromise !== null;
    this.attached = false;
    this.initPromise = null;
    this.telemetry.clearPendingCdpNetwork();
    this.refMap.clear();
    if (hadSession) {
      this.notifyDetached();
    }
  };

  private readonly handleNavigationStart = (
    details: Electron.Event<
      Electron.WebContentsDidStartNavigationEventParams | Electron.WebContentsWillRedirectEventParams
    >,
  ): void => {
    if (details.isMainFrame !== true || details.isSameDocument === true) return;
    if (
      !this.attached &&
      (this.webContents.isDestroyed() || !this.webContents.debugger.isAttached())
    ) {
      return;
    }
    if (this.activeOps > 0 || this.initPromise !== null) return;
    if (this.options.shouldKeepAttached?.()) return;
    this.detach();
  };

  private readonly handleNavigate = (): void => {
    this.refMap.clear();
  };

  constructor(
    readonly webContents: WebContents,
    private readonly options: CdpSessionOptions = {},
  ) {
    this.webContents.debugger.on('message', this.handleMessage);
    this.webContents.debugger.on('detach', this.handleDetach);
    this.webContents.on('did-navigate', this.handleNavigate);
    this.webContents.on('did-start-navigation', this.handleNavigationStart);
    this.webContents.on('will-redirect', this.handleNavigationStart);
    this.webContents.on('console-message', this.handleNativeConsoleMessage);
    if (this.options.networkObserver && this.webContents.session?.webRequest) {
      this.unsubNetworkObserver = this.options.networkObserver.register(
        this.webContents.session,
        this.webContents.id,
        this.telemetry.createPassiveNetworkTarget(),
      );
    }
  }

  isAttached(): boolean {
    return (
      this.attached && !this.webContents.isDestroyed() && this.webContents.debugger.isAttached()
    );
  }

  async ensureAttached(): Promise<void> {
    if (this.webContents.isDestroyed()) {
      throw new Error('Browser webContents has been destroyed');
    }
    if (this.isAttached()) return;
    if (this.initPromise) return this.initPromise;

    const pending = (async () => {
      if (!this.webContents.debugger.isAttached()) {
        this.webContents.debugger.attach('1.3');
      }
      await Promise.all([
        this.send('Runtime.enable'),
        this.send('Network.enable'),
        this.send('Page.enable'),
        this.send('DOM.enable'),
        this.send('Accessibility.enable'),
      ]);
      if (this.webContents.isDestroyed() || !this.webContents.debugger.isAttached()) {
        throw new Error('Browser debugger detached during attach');
      }
      this.attached = true;
    })();
    this.initPromise = pending;

    try {
      await pending;
    } catch (err) {
      this.attached = false;
      throw err;
    } finally {
      if (this.initPromise === pending) {
        this.initPromise = null;
      }
    }
  }

  async runWithAttached<T>(fn: () => Promise<T>): Promise<T> {
    this.activeOps++;
    try {
      await this.ensureAttached();
      return await fn();
    } finally {
      this.activeOps--;
    }
  }

  detach(): void {
    const isNativeAttached =
      !this.webContents.isDestroyed() && this.webContents.debugger.isAttached();
    const wasAttached = this.attached || isNativeAttached;
    this.attached = false;
    this.initPromise = null;
    this.telemetry.clearPendingCdpNetwork();
    this.refMap.clear();
    if (isNativeAttached) {
      try {
        this.webContents.debugger.detach();
      } catch {
        // Ignore detach failures when the guest is tearing down
      }
    }
    if (wasAttached) {
      this.notifyDetached();
    }
  }

  onDetached(listener: () => void): () => void {
    this.detachListeners.add(listener);
    return () => {
      this.detachListeners.delete(listener);
    };
  }

  private notifyDetached(): void {
    for (const listener of [...this.detachListeners]) {
      listener();
    }
  }

  async send<T = Record<string, unknown>>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    if (this.webContents.isDestroyed()) {
      throw new Error('Browser webContents has been destroyed');
    }
    return (await this.webContents.debugger.sendCommand(method, params)) as T;
  }

  setRefMap(next: Map<string, number>): void {
    this.refMap = next;
  }

  getBackendNodeId(ref: string): number | undefined {
    return this.refMap.get(ref);
  }

  onBindingCalled(name: string, listener: (payload: string) => void): () => void {
    let set = this.bindingListeners.get(name);
    if (!set) {
      set = new Set();
      this.bindingListeners.set(name, set);
    }
    set.add(listener);
    return () => {
      const cur = this.bindingListeners.get(name);
      if (!cur) return;
      cur.delete(listener);
      if (cur.size === 0) this.bindingListeners.delete(name);
    };
  }

  getConsoleEntries(opts: {
    levels?: readonly BrowserConsoleLevel[];
    limit: number;
    clear: boolean;
  }): { entries: BrowserConsoleEntry[]; totalBuffered: number } {
    return this.telemetry.getConsoleEntries(opts);
  }

  getNetworkEntries(opts: {
    failedOnly: boolean;
    urlContains?: string;
    limit: number;
    clear: boolean;
  }): { entries: BrowserNetworkEntry[]; totalBuffered: number } {
    return this.telemetry.getNetworkEntries(opts);
  }

  dispose(): void {
    this.unsubNetworkObserver?.();
    this.unsubNetworkObserver = null;
    this.telemetry.clear();
    this.refMap.clear();
    this.bindingListeners.clear();
    this.detachListeners.clear();
    if (!this.webContents.isDestroyed()) {
      this.webContents.debugger.removeListener('message', this.handleMessage);
      this.webContents.debugger.removeListener('detach', this.handleDetach);
      this.webContents.removeListener('did-navigate', this.handleNavigate);
      this.webContents.removeListener('did-start-navigation', this.handleNavigationStart);
      this.webContents.removeListener('will-redirect', this.handleNavigationStart);
      this.webContents.removeListener('console-message', this.handleNativeConsoleMessage);
      if (this.webContents.debugger.isAttached()) {
        try {
          this.webContents.debugger.detach();
        } catch {
          // Ignore detach failures during teardown
        }
      }
    }
    this.attached = false;
    this.initPromise = null;
  }
}

export interface CdpSessionPoolOptions {
  readonly shouldKeepAttached?: (webContentsId: number) => boolean;
}

export class CdpSessionPool {
  private readonly sessions = new Map<number, CdpSession>();
  private readonly networkObserver = new SessionNetworkObserver();

  constructor(private readonly options: CdpSessionPoolOptions = {}) {}

  getOrCreate(wc: WebContents): CdpSession {
    const existing = this.sessions.get(wc.id);
    if (existing && !existing.webContents.isDestroyed()) {
      return existing;
    }
    const created = new CdpSession(wc, {
      networkObserver: this.networkObserver,
      shouldKeepAttached: this.options.shouldKeepAttached
        ? () => this.options.shouldKeepAttached!(wc.id)
        : undefined,
    });
    this.sessions.set(wc.id, created);
    return created;
  }

  disposeByWebContentsId(webContentsId: number): void {
    const existing = this.sessions.get(webContentsId);
    if (!existing) return;
    this.sessions.delete(webContentsId);
    existing.dispose();
  }

  disposeAll(): void {
    for (const session of this.sessions.values()) {
      session.dispose();
    }
    this.sessions.clear();
    this.networkObserver.disposeAll();
  }
}
