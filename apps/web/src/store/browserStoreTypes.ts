import type { BrowserActivityStatus, ServerWsEvent } from '@izzy/shared';

export interface WorkspaceBrowserState {
  readonly url: string;
  readonly history: readonly string[];
  readonly historyIndex: number;
  readonly navSeq?: number;
}

export type WorkspaceBrowserActivity = Omit<BrowserActivityStatus, 'workspaceId'>;

export interface BrowserStoreSlice {
  browserByWorkspace: Record<string, WorkspaceBrowserState>;
  browserPoolLruOrder: string[];
  browserActivityByWorkspace: Record<string, WorkspaceBrowserActivity>;

  activateWorkspaceBrowser: (workspaceKey: string) => void;
  ensureWorkspaceBrowserMounted: (workspaceId: string) => void;
  applyBrowserActivity: (
    event: Extract<ServerWsEvent, { type: 'browser_activity_updated' }>,
  ) => void;
  evictWorkspaceBrowser: (workspaceId: string) => void;
  openUrlInBrowser: (url: string) => void;
  browserBack: (workspaceKey?: string) => void;
  browserForward: (workspaceKey?: string) => void;
}
