import { useCallback, useMemo, type ReactNode, type RefObject } from 'react';
import type { LocalFilePreviewDescriptor } from '@izzy/shared';
import { openExternalUrl } from '@/api/desktopBridge';
import { notifyToast } from '@/components/patterns/notifyToast';
import { isLoopbackHttpUrl } from '@/features/browser/remotePreviewResolver';
import {
  WorkbenchNavigationProvider,
  type WorkbenchNavigation,
} from '@/features/navigation/WorkbenchNavigationContext';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { MobileStackEntry } from './mobileRouteTypes';
import type { useMobileRouter } from './useMobileRouter';

export function getStackEntryWorkspaceId(entry: MobileStackEntry | null): string | null {
  if (!entry || entry.kind === 'butler') return null;
  return entry.workspaceId;
}

export interface MobileNavigationDeps {
  readonly getTopWorkspaceId: () => string | null;
  readonly onOpenArtifactPreview: (workspaceId: string, artifactId: string) => void;
  readonly onOpenLocalFilePreview: (
    workspaceId: string,
    preview: LocalFilePreviewDescriptor,
  ) => void;
  readonly onOpenWorkspace: (workspaceId: string, sessionId?: string | null) => void;
  readonly onOpenWorkflowRun: (workspaceId: string, runId: string) => void;
  readonly onOpenWorkflowTemplate: (templateId: string) => void;
  readonly onOpenButler: () => void;
  readonly onOpenBrowser: (workspaceId: string, url?: string) => void;
  readonly onOpenTask: (taskId: string) => void;
}

export function createMobileNavigation(deps: MobileNavigationDeps): WorkbenchNavigation {
  return {
    host: 'mobile',
    openArtifact: (artifactId, opts) => {
      const state = useWorkbenchStore.getState();
      const artifact = state.artifactsById[artifactId];
      const wsId = opts?.workspaceId ?? artifact?.workspaceId ?? state.activeWorkspaceId;
      if (!artifact || !wsId) {
        notifyToast('info', '该产物已不存在');
        return;
      }
      deps.onOpenArtifactPreview(wsId, artifactId);
    },
    openLocalFilePreview: (workspaceId, preview) => {
      deps.onOpenLocalFilePreview(workspaceId, preview);
    },
    openSession: (workspaceId, sessionId) => {
      const state = useWorkbenchStore.getState();
      const resolvedWsId = workspaceId || state.sessionsById[sessionId]?.workspaceId;
      if (!resolvedWsId || !state.workspacesById[resolvedWsId]) return;
      deps.onOpenWorkspace(resolvedWsId, sessionId);
    },
    openWorkflowRun: (workspaceId, runId) => {
      deps.onOpenWorkflowRun(workspaceId, runId);
    },
    openWorkflowTemplate: (templateId) => {
      deps.onOpenWorkflowTemplate(templateId);
    },
    openTask: (taskId) => {
      const state = useWorkbenchStore.getState();
      if (!state.tasksById[taskId]) {
        notifyToast('info', '该任务已不存在或已删除');
        return;
      }
      deps.onOpenTask(taskId);
    },
    openWorkspace: (workspaceId) => {
      const state = useWorkbenchStore.getState();
      if (!state.workspacesById[workspaceId]) {
        notifyToast('info', '该工作区已不存在或已归档');
        return;
      }
      deps.onOpenWorkspace(workspaceId);
    },
    openButler: () => {
      deps.onOpenButler();
    },
    openUrl: (url, opts) => {
      const wsId =
        opts?.workspaceId ??
        deps.getTopWorkspaceId() ??
        useWorkbenchStore.getState().activeWorkspaceId;
      if (wsId && isLoopbackHttpUrl(url)) {
        deps.onOpenBrowser(wsId, url);
        return;
      }
      openExternalUrl(url);
    },
  };
}

export function openMobileWorkflowRunInStore(workspaceId: string, runId: string): void {
  const state = useWorkbenchStore.getState();
  const path = selectRunAncestryPath(state.workflowRunsById, runId);
  if (path.length > 0) {
    state.openWorkflowRunPath(workspaceId, path);
  }
  void state.selectWorkspace(workspaceId);
}

export function openMobileWorkspaceInStore(workspaceId: string, sessionId?: string | null): void {
  const state = useWorkbenchStore.getState();
  const targetSes = sessionId ? state.sessionsById[sessionId] : undefined;
  if (targetSes && targetSes.workspaceId === workspaceId) {
    if (targetSes.kind === 'workflow_node' && targetSes.closedAt !== undefined) {
      state.openWorkflowNodeSessionPreview(targetSes.id);
    } else {
      void state.selectSessionTab(workspaceId, targetSes.id);
    }
  }
  void state.selectWorkspace(workspaceId);
}

export function useMobileNavigationHandlers(opts: {
  readonly router: ReturnType<typeof useMobileRouter>;
  readonly topEntryRef: RefObject<MobileStackEntry | null>;
}) {
  const { push: routerPush, replaceTopWorkspace, setTab } = opts.router;
  const { topEntryRef } = opts;

  const getTopWorkspaceId = useCallback(
    () => getStackEntryWorkspaceId(topEntryRef.current),
    [topEntryRef],
  );

  const handleOpenWorkspace = useCallback(
    (workspaceId: string, sessionId?: string | null) => {
      openMobileWorkspaceInStore(workspaceId, sessionId);
      replaceTopWorkspace(workspaceId);
    },
    [replaceTopWorkspace],
  );

  const handleCreateWorkspace = useCallback(
    (directoryId: string | null) => {
      useWorkbenchStore.getState().openDraftComposer(directoryId);
      replaceTopWorkspace(null);
    },
    [replaceTopWorkspace],
  );

  const handleOpenArtifacts = useCallback(
    (workspaceId: string) => routerPush({ kind: 'artifacts', workspaceId }),
    [routerPush],
  );

  const handleOpenArtifactPreview = useCallback(
    (workspaceId: string, artifactId: string) =>
      routerPush({ kind: 'artifact_preview', workspaceId, artifactId }),
    [routerPush],
  );

  const handleOpenLocalFilePreview = useCallback(
    (workspaceId: string, preview: LocalFilePreviewDescriptor) =>
      routerPush({ kind: 'local_preview', workspaceId, preview }),
    [routerPush],
  );

  const handleJumpSessionFromArtifact = useCallback(
    (workspaceId: string, sessionId: string) => {
      openMobileWorkspaceInStore(workspaceId, sessionId);
      replaceTopWorkspace(workspaceId);
    },
    [replaceTopWorkspace],
  );

  const handleOpenWorkflowRun = useCallback(
    (workspaceId: string, runId: string) => {
      openMobileWorkflowRunInStore(workspaceId, runId);
      replaceTopWorkspace(workspaceId);
    },
    [replaceTopWorkspace],
  );

  const handleOpenWorkflowTemplate = useCallback(
    (_templateId: string) => setTab('workflows'),
    [setTab],
  );

  const handleOpenButler = useCallback(() => {
    if (topEntryRef.current?.kind === 'butler') return;
    routerPush({ kind: 'butler' });
  }, [routerPush, topEntryRef]);

  const handleOpenBrowser = useCallback(
    (workspaceId: string, url?: string) =>
      routerPush({ kind: 'browser', workspaceId, ...(url ? { url } : {}) }),
    [routerPush],
  );

  return {
    getTopWorkspaceId,
    handleOpenWorkspace,
    handleCreateWorkspace,
    handleOpenArtifacts,
    handleOpenArtifactPreview,
    handleOpenLocalFilePreview,
    handleJumpSessionFromArtifact,
    handleOpenWorkflowRun,
    handleOpenWorkflowTemplate,
    handleOpenButler,
    handleOpenBrowser,
  };
}

export interface MobileNavigationProviderProps extends MobileNavigationDeps {
  readonly children: ReactNode;
}

export function MobileNavigationProvider({
  getTopWorkspaceId,
  onOpenArtifactPreview,
  onOpenLocalFilePreview,
  onOpenWorkspace,
  onOpenWorkflowRun,
  onOpenWorkflowTemplate,
  onOpenButler,
  onOpenBrowser,
  onOpenTask,
  children,
}: MobileNavigationProviderProps) {
  const navigation = useMemo(
    () =>
      createMobileNavigation({
        getTopWorkspaceId,
        onOpenArtifactPreview,
        onOpenLocalFilePreview,
        onOpenWorkspace,
        onOpenWorkflowRun,
        onOpenWorkflowTemplate,
        onOpenButler,
        onOpenBrowser,
        onOpenTask,
      }),
    [
      getTopWorkspaceId,
      onOpenArtifactPreview,
      onOpenBrowser,
      onOpenButler,
      onOpenLocalFilePreview,
      onOpenTask,
      onOpenWorkflowRun,
      onOpenWorkflowTemplate,
      onOpenWorkspace,
    ],
  );

  return <WorkbenchNavigationProvider value={navigation}>{children}</WorkbenchNavigationProvider>;
}
