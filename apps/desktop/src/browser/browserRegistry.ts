import { getWorkspaceBrowserPartition } from '@izzy/shared';

interface Waiter {
  readonly timer: NodeJS.Timeout;
  readonly resolve: (webContentsId: number | null) => void;
}

export interface BrowserRegistryDeps {
  readonly isAttachedGuest: (webContentsId: number) => boolean;
  readonly clearPartitionData: (partition: string) => Promise<void>;
  readonly onRegistered?: (webContentsId: number) => void;
  readonly onUnregistered?: (webContentsId: number) => void;
}

/**
 * Authoritative main-process mapping between Izzy workspace IDs and attached guest webContents IDs.
 */
export class BrowserRegistry {
  private readonly workspaceToWc = new Map<string, number>();
  private readonly wcToWorkspace = new Map<number, string>();
  private readonly waiters = new Map<string, Set<Waiter>>();

  constructor(private readonly deps: BrowserRegistryDeps) {}

  register(workspaceId: string, webContentsId: number): boolean {
    const key = workspaceId.trim();
    if (!key || !Number.isInteger(webContentsId) || !this.deps.isAttachedGuest(webContentsId)) {
      return false;
    }

    const prevWc = this.workspaceToWc.get(key);
    if (prevWc !== undefined && prevWc !== webContentsId) {
      this.wcToWorkspace.delete(prevWc);
      this.deps.onUnregistered?.(prevWc);
    }

    const prevKey = this.wcToWorkspace.get(webContentsId);
    if (prevKey !== undefined && prevKey !== key) {
      this.workspaceToWc.delete(prevKey);
    }

    this.workspaceToWc.set(key, webContentsId);
    this.wcToWorkspace.set(webContentsId, key);
    this.deps.onRegistered?.(webContentsId);

    const pending = this.waiters.get(key);
    if (pending) {
      this.waiters.delete(key);
      for (const waiter of pending) {
        clearTimeout(waiter.timer);
        waiter.resolve(webContentsId);
      }
    }
    return true;
  }

  unregister(workspaceId: string, webContentsId: number): void {
    const key = workspaceId.trim();
    if (this.workspaceToWc.get(key) === webContentsId) {
      this.workspaceToWc.delete(key);
    }
    if (this.wcToWorkspace.get(webContentsId) === key) {
      this.wcToWorkspace.delete(webContentsId);
      this.deps.onUnregistered?.(webContentsId);
    }
  }

  unregisterByWebContentsId(webContentsId: number): void {
    const key = this.wcToWorkspace.get(webContentsId);
    if (key !== undefined) {
      this.wcToWorkspace.delete(webContentsId);
      if (this.workspaceToWc.get(key) === webContentsId) {
        this.workspaceToWc.delete(key);
      }
    }
    this.deps.onUnregistered?.(webContentsId);
  }

  getWorkspaceKey(webContentsId: number): string | null {
    return this.wcToWorkspace.get(webContentsId) ?? null;
  }

  getWebContentsId(workspaceId: string): number | null {
    const wcId = this.workspaceToWc.get(workspaceId.trim());
    if (wcId === undefined) return null;
    if (!this.deps.isAttachedGuest(wcId)) {
      this.unregisterByWebContentsId(wcId);
      return null;
    }
    return wcId;
  }

  waitForMount(workspaceId: string, waitMs: number): Promise<number | null> {
    const existing = this.getWebContentsId(workspaceId);
    if (existing !== null) return Promise.resolve(existing);
    if (waitMs <= 0) return Promise.resolve(null);

    const key = workspaceId.trim();
    return new Promise<number | null>((resolve) => {
      const waiter: Waiter = {
        timer: setTimeout(() => {
          const set = this.waiters.get(key);
          if (set) {
            set.delete(waiter);
            if (set.size === 0) this.waiters.delete(key);
          }
          resolve(this.getWebContentsId(key));
        }, waitMs),
        resolve,
      };
      let set = this.waiters.get(key);
      if (!set) {
        set = new Set();
        this.waiters.set(key, set);
      }
      set.add(waiter);
    });
  }

  async clearWorkspacePartition(workspaceId: string): Promise<boolean> {
    const wcId = this.getWebContentsId(workspaceId);
    if (wcId !== null) {
      this.unregister(workspaceId, wcId);
    }
    const partition = getWorkspaceBrowserPartition(workspaceId);
    await this.deps.clearPartitionData(partition);
    return true;
  }

  dispose(): void {
    for (const set of this.waiters.values()) {
      for (const waiter of set) {
        clearTimeout(waiter.timer);
        waiter.resolve(null);
      }
    }
    this.waiters.clear();
    this.workspaceToWc.clear();
    this.wcToWorkspace.clear();
  }
}
