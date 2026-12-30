import { useCallback, useEffect, useRef } from 'react';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  parseMobileDeepLink,
  type MobileDeepLinkTarget,
  type MobilePrimaryTab,
  type MobileStackEntry,
} from './mobileRouteTypes';

function extractSearchFromUrl(url: string): string {
  try {
    return new URL(url, window.location.origin).search;
  } catch {
    const q = url.indexOf('?');
    return q >= 0 ? url.slice(q) : '';
  }
}

export function useMobileDeepLink(opts: {
  readonly daemonStatus: string;
  readonly router: {
    readonly setTab: (tab: MobilePrimaryTab) => void;
    readonly push: (entry: MobileStackEntry) => void;
    readonly navigateToRunPath: (workspaceId: string, runPath: readonly string[]) => void;
    readonly resetToWorkspace: (workspaceId: string) => void;
    readonly route: { readonly stack: readonly MobileStackEntry[] };
  };
  readonly onOpenTask: (taskId: string) => void;
}): void {
  const { daemonStatus, router, onOpenTask } = opts;
  const deepLinkAppliedRef = useRef(false);

  const applyTarget = useCallback(
    (target: MobileDeepLinkTarget) => {
      if (target.view === 'butler') {
        if (router.route.stack.at(-1)?.kind !== 'butler') {
          router.push({ kind: 'butler' });
        }
        return;
      }
      if (target.taskId) {
        router.setTab('tasks');
        onOpenTask(target.taskId);
        return;
      }
      if (!target.workspaceId) return;
      const state = useWorkbenchStore.getState();
      if (!state.workspacesById[target.workspaceId]) return;
      if (target.workflowRunId && state.workflowRunsById[target.workflowRunId]) {
        const runPath = selectRunAncestryPath(state.workflowRunsById, target.workflowRunId);
        router.navigateToRunPath(target.workspaceId, runPath);
        return;
      }
      const workspaceId = target.workspaceId;
      void state.selectWorkspace(workspaceId).then(() => {
        if (target.sessionId && useWorkbenchStore.getState().sessionsById[target.sessionId]) {
          void useWorkbenchStore.getState().selectSessionTab(workspaceId, target.sessionId);
        }
      });
      router.resetToWorkspace(workspaceId);
    },
    [onOpenTask, router],
  );

  useEffect(() => {
    if (daemonStatus !== 'ready' || deepLinkAppliedRef.current) return;
    deepLinkAppliedRef.current = true;
    const target = parseMobileDeepLink(window.location.search);
    if (target) applyTarget(target);
  }, [applyTarget, daemonStatus]);

  useEffect(() => {
    if (
      daemonStatus !== 'ready' ||
      typeof navigator === 'undefined' ||
      !('serviceWorker' in navigator)
    ) {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (!data || data.type !== 'izzy:navigate' || typeof data.url !== 'string') return;
      const target = parseMobileDeepLink(extractSearchFromUrl(data.url));
      if (target) applyTarget(target);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [applyTarget, daemonStatus]);
}
