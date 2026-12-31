import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { LocalFilePreviewDescriptor } from '@izzy/shared';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export type WorkbenchNavigationHost = 'desktop' | 'mobile';

export interface OpenArtifactOptions {
  readonly workspaceId?: string;
}

export interface OpenUrlOptions {
  readonly workspaceId?: string;
}

export interface WorkbenchNavigation {
  readonly host: WorkbenchNavigationHost;
  readonly openArtifact: (artifactId: string, opts?: OpenArtifactOptions) => void;
  readonly openLocalFilePreview: (workspaceId: string, preview: LocalFilePreviewDescriptor) => void;
  readonly openSession: (workspaceId: string, sessionId: string) => void;
  readonly openSideSession?: (sessionId: string) => void;
  readonly openWorkflowRun: (workspaceId: string, runId: string) => void;
  readonly openWorkflowTemplate: (templateId: string) => void;
  readonly openTask: (taskId: string) => void;
  readonly openWorkspace: (workspaceId: string) => void;
  readonly openButler: () => void;
  readonly openUrl: (url: string, opts?: OpenUrlOptions) => void;
}

export async function openDesktopSession(workspaceId: string, sessionId: string): Promise<void> {
  const state = useWorkbenchStore.getState();
  const existingSession = state.sessionsById[sessionId];
  if (existingSession?.kind === 'workflow_node' || !workspaceId) {
    state.openWorkflowNodeSession(sessionId);
    return;
  }
  if (!state.workspacesById[workspaceId]) return;
  if (state.mainView !== 'workspace' || state.activeWorkspaceId !== workspaceId) {
    await state.selectWorkspace(workspaceId);
  }
  const latest = useWorkbenchStore.getState();
  const ses = latest.sessionsById[sessionId];
  if (ses?.kind === 'workflow_node') {
    latest.openWorkflowNodeSession(sessionId);
    return;
  }
  const isArchived = latest.workspacesById[workspaceId]?.status === 'archived';
  if (ses?.closedAt !== undefined && !isArchived) {
    await latest.reopenSessionTab(sessionId);
  } else {
    await latest.selectSessionTab(workspaceId, sessionId);
  }
}

export const DEFAULT_DESKTOP_NAVIGATION: WorkbenchNavigation = {
  host: 'desktop',
  openArtifact: (artifactId) => useWorkbenchStore.getState().openArtifactInDrawer(artifactId),
  openLocalFilePreview: (workspaceId, preview) =>
    useWorkbenchStore.getState().openEphemeralPreview(workspaceId, preview),
  openSession: (workspaceId, sessionId) => {
    void openDesktopSession(workspaceId, sessionId);
  },
  openWorkflowRun: (workspaceId, runId) =>
    useWorkbenchStore.getState().selectWorkflowRunTab(workspaceId, runId),
  openWorkflowTemplate: (templateId) => {
    const state = useWorkbenchStore.getState();
    state.selectWorkflowTemplate(templateId);
    state.openWorkflowTemplates();
  },
  openTask: (taskId) => useWorkbenchStore.getState().openTaskDrawer(taskId),
  openWorkspace: (workspaceId) => {
    void useWorkbenchStore.getState().jumpToWorkspaceFromTask(workspaceId);
  },
  openButler: () => useWorkbenchStore.getState().openButler(),
  openUrl: (url) => useWorkbenchStore.getState().openUrlInBrowser(url),
};

const WorkbenchNavigationContext = createContext<WorkbenchNavigation>(DEFAULT_DESKTOP_NAVIGATION);

export function WorkbenchNavigationProvider({
  value,
  children,
}: {
  readonly value: WorkbenchNavigation;
  readonly children: ReactNode;
}) {
  return (
    <WorkbenchNavigationContext.Provider value={value}>
      {children}
    </WorkbenchNavigationContext.Provider>
  );
}

export interface WorkbenchNavigationOverrideProps {
  readonly openArtifact?: WorkbenchNavigation['openArtifact'];
  readonly openLocalFilePreview?: WorkbenchNavigation['openLocalFilePreview'];
  readonly openSession?: WorkbenchNavigation['openSession'];
  readonly openSideSession?: WorkbenchNavigation['openSideSession'];
  readonly openWorkflowRun?: WorkbenchNavigation['openWorkflowRun'];
  readonly openWorkflowTemplate?: WorkbenchNavigation['openWorkflowTemplate'];
  readonly openTask?: WorkbenchNavigation['openTask'];
  readonly openWorkspace?: WorkbenchNavigation['openWorkspace'];
  readonly openButler?: WorkbenchNavigation['openButler'];
  readonly openUrl?: WorkbenchNavigation['openUrl'];
  readonly beforeNavigate?: () => void;
  readonly children: ReactNode;
}

export function WorkbenchNavigationOverride({
  openArtifact,
  openLocalFilePreview,
  openSession,
  openSideSession,
  openWorkflowRun,
  openWorkflowTemplate,
  openTask,
  openWorkspace,
  openButler,
  openUrl,
  beforeNavigate,
  children,
}: WorkbenchNavigationOverrideProps) {
  const parent = useContext(WorkbenchNavigationContext);

  const value = useMemo<WorkbenchNavigation>(() => {
    const resolvedOpenArtifact = openArtifact ?? parent.openArtifact;
    const resolvedOpenLocalFilePreview = openLocalFilePreview ?? parent.openLocalFilePreview;
    const resolvedOpenSession = openSession ?? parent.openSession;
    const resolvedOpenSideSession = openSideSession ?? parent.openSideSession;
    const resolvedOpenWorkflowRun = openWorkflowRun ?? parent.openWorkflowRun;
    const resolvedOpenWorkflowTemplate = openWorkflowTemplate ?? parent.openWorkflowTemplate;
    const resolvedOpenTask = openTask ?? parent.openTask;
    const resolvedOpenWorkspace = openWorkspace ?? parent.openWorkspace;
    const resolvedOpenButler = openButler ?? parent.openButler;
    const resolvedOpenUrl = openUrl ?? parent.openUrl;

    if (!beforeNavigate) {
      return {
        host: parent.host,
        openArtifact: resolvedOpenArtifact,
        openLocalFilePreview: resolvedOpenLocalFilePreview,
        openSession: resolvedOpenSession,
        ...(resolvedOpenSideSession ? { openSideSession: resolvedOpenSideSession } : {}),
        openWorkflowRun: resolvedOpenWorkflowRun,
        openWorkflowTemplate: resolvedOpenWorkflowTemplate,
        openTask: resolvedOpenTask,
        openWorkspace: resolvedOpenWorkspace,
        openButler: resolvedOpenButler,
        openUrl: resolvedOpenUrl,
      };
    }

    return {
      host: parent.host,
      openArtifact: (artifactId, opts) => {
        beforeNavigate();
        resolvedOpenArtifact(artifactId, opts);
      },
      openLocalFilePreview: (workspaceId, preview) => {
        beforeNavigate();
        resolvedOpenLocalFilePreview(workspaceId, preview);
      },
      openSession: (workspaceId, sessionId) => {
        beforeNavigate();
        resolvedOpenSession(workspaceId, sessionId);
      },
      ...(resolvedOpenSideSession
        ? {
            openSideSession: (sessionId: string) => {
              beforeNavigate();
              resolvedOpenSideSession(sessionId);
            },
          }
        : {}),
      openWorkflowRun: (workspaceId, runId) => {
        beforeNavigate();
        resolvedOpenWorkflowRun(workspaceId, runId);
      },
      openWorkflowTemplate: (templateId) => {
        beforeNavigate();
        resolvedOpenWorkflowTemplate(templateId);
      },
      openTask: (taskId) => {
        beforeNavigate();
        resolvedOpenTask(taskId);
      },
      openWorkspace: (workspaceId) => {
        beforeNavigate();
        resolvedOpenWorkspace(workspaceId);
      },
      openButler: () => {
        beforeNavigate();
        resolvedOpenButler();
      },
      openUrl: (url, opts) => {
        beforeNavigate();
        resolvedOpenUrl(url, opts);
      },
    };
  }, [
    beforeNavigate,
    openArtifact,
    openButler,
    openLocalFilePreview,
    openSession,
    openSideSession,
    openTask,
    openUrl,
    openWorkflowRun,
    openWorkflowTemplate,
    openWorkspace,
    parent,
  ]);

  return (
    <WorkbenchNavigationContext.Provider value={value}>
      {children}
    </WorkbenchNavigationContext.Provider>
  );
}

export function useWorkbenchNavigation(): WorkbenchNavigation {
  return useContext(WorkbenchNavigationContext);
}
