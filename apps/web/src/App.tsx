import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { DaemonApiError } from '@/api/daemonClient';
import { getDesktopBridge } from '@/api/desktopBridge';
import { mobileApi } from '@/api/mobileApi';
import { reportClientPresence, triggerWsResumeCheck } from '@/api/wsSessionBridge';
import { WorkbenchShell } from '@/components/layout/WorkbenchShell';
import { HeroAuraOrb, HeroOrbStage, type HeroOrbMode } from '@/components/patterns/HeroAuraOrb';
import { MediaLightbox } from '@/components/patterns/MediaLightbox';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Toaster } from '@/components/ui/sonner';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ArtifactDrawer } from '@/features/artifacts/ArtifactDrawer';
import { BrowserDrawer } from '@/features/browser/BrowserDrawer';
import { ButlerHeader } from '@/features/butler/ButlerHeader';
import { ButlerMemoryDrawer } from '@/features/butler/ButlerMemoryDrawer';
import { ButlerView } from '@/features/butler/ButlerView';
import { MainHeader } from '@/features/chat/MainHeader';
import { DesktopNavigationProvider } from '@/features/navigation/DesktopNavigationProvider';
import { TabStage } from '@/features/chat/TabStage';
import { SessionTabBar } from '@/features/chat/tabs/SessionTabBar';
import { DesktopPairingGate } from '@/features/pairing/DesktopPairingGate';
import { ShareConfigDialog } from '@/features/shares/ShareConfigDialog';
import { DeleteTaskDialog } from '@/features/tasks/DeleteTaskDialog';
import { TaskDetailDrawer } from '@/features/tasks/TaskDetailDrawer';
import { TasksBoardHeader } from '@/features/tasks/TasksBoardHeader';
import { TasksBoardView } from '@/features/tasks/TasksBoardView';
import { AddEdgeDialog } from '@/features/workflows/AddEdgeDialog';
import { AdoptWorkflowDialog } from '@/features/workflows/AdoptWorkflowDialog';
import { WorkflowInspectorDrawer } from '@/features/workflows/WorkflowInspectorDrawer';
import { WorkflowTemplatesHeader } from '@/features/workflows/WorkflowTemplatesHeader';
import { WorkflowTemplatesView } from '@/features/workflows/WorkflowTemplatesView';
import { DirtyArchiveDialog } from '@/features/workspaces/DirtyArchiveDialog';
import { DirtyLruDialog } from '@/features/workspaces/DirtyLruDialog';
import { Sidebar } from '@/features/workspaces/Sidebar';
import { applyDesktopDeepLink } from '@/lib/desktopDeepLink';
import { cn } from '@/lib/utils';
import { useViewportMode } from '@/lib/viewportMode';
import { SIDEBAR_OPEN_STORAGE_KEY } from '@/store/layoutPreferences';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useReadSync } from '@/store/useReadSync';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const LazyMobileApp = lazy(() =>
  import('@/features/mobile/MobileApp').then((m) => ({ default: m.MobileApp })),
);

function consumePairCodeFromLocation(): string | null {
  if (typeof window === 'undefined') return null;
  if (window.location.pathname !== '/pair') return null;
  const code = new URLSearchParams(window.location.search).get('code')?.trim() ?? '';
  return /^\d{6}$/.test(code) ? code : null;
}

export function App() {
  const viewportMode = useViewportMode();
  const [exchangingPair, setExchangingPair] = useState(
    () => consumePairCodeFromLocation() !== null,
  );

  useEffect(() => {
    const code = consumePairCodeFromLocation();
    if (!code) return;
    let active = true;
    void mobileApi
      .exchangePairingCode({ code })
      .then(() => {
        if (!active) return;
        window.history.replaceState({}, '', '/');
        notifyToast('success', '配对成功');
        void useWorkbenchStore.getState().initialize();
      })
      .catch((err) => {
        if (!active) return;
        window.history.replaceState({}, '', '/');
        const msg =
          err instanceof DaemonApiError && err.code === 'PAIRING_RATE_LIMITED'
            ? '尝试次数过多，请稍后再试'
            : '配对码无效或已过期';
        notifyToast('error', msg);
      })
      .finally(() => {
        if (active) setExchangingPair(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (exchangingPair) {
    return (
      <div className="ds-workbench-shell relative flex h-dvh w-screen items-center justify-center overflow-hidden p-6 text-foreground">
        <HeroAuraOrb tone="default" label="正在配对 Izzy 桌面端..." />
      </div>
    );
  }

  if (viewportMode === 'mobile') {
    return (
      <TooltipProvider>
        <Suspense fallback={null}>
          <LazyMobileApp />
        </Suspense>
      </TooltipProvider>
    );
  }

  return (
    <TooltipProvider>
      <DesktopNavigationProvider>
        <DesktopWorkbenchApp compactDesktop={viewportMode === 'compact-desktop'} />
      </DesktopNavigationProvider>
    </TooltipProvider>
  );
}

function DesktopWorkbenchApp({ compactDesktop }: { readonly compactDesktop: boolean }) {
  const daemonStatus = useWorkbenchStore((s) => s.daemonStatus);
  const daemonError = useWorkbenchStore((s) => s.daemonError);
  const initialize = useWorkbenchStore((s) => s.initialize);
  const submitManualToken = useWorkbenchStore((s) => s.submitManualToken);
  const theme = useWorkbenchStore((s) => s.theme);
  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const mainView = useWorkbenchStore((s) => s.mainView);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const rightDrawerWidth = useWorkbenchStore((s) => s.rightDrawerWidth);
  const setRightDrawerWidth = useWorkbenchStore((s) => s.setRightDrawerWidth);
  const mainPaneCollapsed = useWorkbenchStore((s) => s.mainPaneCollapsed);
  const setMainPaneCollapsed = useWorkbenchStore((s) => s.setMainPaneCollapsed);
  const hasLiveBrowserPool = useWorkbenchStore((s) => s.browserPoolLruOrder.length > 0);
  const lightboxArtifact = useWorkbenchStore((s) => s.lightboxArtifact);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);

  const [prevDaemonStatus, setPrevDaemonStatus] = useState(daemonStatus);
  const [justPaired, setJustPaired] = useState(false);
  const [submittingToken, setSubmittingToken] = useState(false);

  if (prevDaemonStatus !== daemonStatus) {
    setPrevDaemonStatus(daemonStatus);
    if (daemonStatus === 'ready' || daemonStatus === 'error') {
      setJustPaired(false);
    }
  }

  const handleCloseRightDrawer = useCallback(() => {
    const s = useWorkbenchStore.getState();
    if (s.mainView === 'butler' && s.rightDrawerMode === 'artifacts') {
      s.closeButlerArtifactPreview();
    } else if (s.rightDrawerMode === 'task') {
      s.closeTaskDrawer();
    } else if (s.rightDrawerMode === 'workflow') {
      s.closeWorkflowInspector();
    } else {
      s.setRightDrawerMode('closed');
    }
  }, []);

  const handleSubmitToken = useCallback(
    async (token: string): Promise<boolean> => {
      setSubmittingToken(true);
      try {
        await submitManualToken(token);
        return useWorkbenchStore.getState().daemonStatus !== 'unauthorized';
      } finally {
        setSubmittingToken(false);
      }
    },
    [submitManualToken],
  );

  type OpenRightDrawerMode = Exclude<typeof rightDrawerMode, 'closed'>;
  const [lastOpenRightDrawerMode, setLastOpenRightDrawerMode] =
    useState<OpenRightDrawerMode | null>(() =>
      rightDrawerMode === 'closed' ? null : rightDrawerMode,
    );
  if (rightDrawerMode !== 'closed' && rightDrawerMode !== lastOpenRightDrawerMode) {
    setLastOpenRightDrawerMode(rightDrawerMode);
  }
  const visualRightDrawerMode =
    rightDrawerMode === 'closed' ? lastOpenRightDrawerMode : rightDrawerMode;

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const desktopViewedSessionId = useWorkbenchStore((s) =>
    s.mainView === 'workspace' && !s.mainPaneCollapsed && s.activeWorkspaceId
      ? resolveActiveMainSessionId({
          workspaceId: s.activeWorkspaceId,
          workspacesById: s.workspacesById,
          sessionsById: s.sessionsById,
          primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
          activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
          workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
        })
      : null,
  );
  useReadSync({
    enabled: daemonStatus === 'ready',
    requireFocus: true,
    viewedSessionId: desktopViewedSessionId,
    viewingButler: mainView === 'butler',
  });

  useEffect(() => {
    if (!compactDesktop) return;
    try {
      if (window.localStorage.getItem(SIDEBAR_OPEN_STORAGE_KEY) === null) {
        useWorkbenchStore.setState({ sidebarOpen: false });
      }
    } catch {
      useWorkbenchStore.setState({ sidebarOpen: false });
    }
  }, [compactDesktop]);

  const isDesktopHost = getDesktopBridge() !== null;
  const deepLinkAppliedRef = useRef(false);

  useEffect(() => {
    if (daemonStatus !== 'ready') return;
    if (isDesktopHost) {
      const bridge = getDesktopBridge();
      if (!bridge) return;
      const unsub = bridge.onNavigate(applyDesktopDeepLink);
      void bridge.consumePendingNavigation().then((url) => {
        if (url) applyDesktopDeepLink(url);
      });
      return unsub;
    }

    if (!deepLinkAppliedRef.current) {
      deepLinkAppliedRef.current = true;
      applyDesktopDeepLink(window.location.search);
    }

    const syncPresence = () => {
      const visible = document.visibilityState === 'visible' && document.hasFocus();
      const s = useWorkbenchStore.getState();
      const focusedSessionId =
        visible && s.mainView === 'workspace' && s.activeWorkspaceId
          ? resolveActiveMainSessionId({
              workspaceId: s.activeWorkspaceId,
              workspacesById: s.workspacesById,
              sessionsById: s.sessionsById,
              primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
              activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
              workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
            })
          : null;
      reportClientPresence(visible, focusedSessionId);
    };
    const onWake = () => {
      triggerWsResumeCheck();
      syncPresence();
    };
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: unknown; url?: unknown } | null;
      if (data?.type === 'izzy:navigate' && typeof data.url === 'string') {
        applyDesktopDeepLink(data.url);
      }
    };

    syncPresence();
    document.addEventListener('visibilitychange', syncPresence);
    window.addEventListener('focus', onWake);
    window.addEventListener('blur', syncPresence);
    window.addEventListener('pageshow', onWake);
    window.addEventListener('online', onWake);
    const hasSw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
    if (hasSw) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      document.removeEventListener('visibilitychange', syncPresence);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('blur', syncPresence);
      window.removeEventListener('pageshow', onWake);
      window.removeEventListener('online', onWake);
      if (hasSw) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [daemonStatus, isDesktopHost]);
  const heroOrbMode: HeroOrbMode =
    daemonStatus === 'ready' || daemonStatus === 'error'
      ? 'hidden'
      : justPaired
        ? 'success'
        : daemonStatus === 'connecting' && !submittingToken
          ? 'loading'
          : 'hidden';
  const showGate = daemonStatus === 'unauthorized' || daemonStatus === 'error' || submittingToken;

  return (
    <>
      {daemonStatus === 'ready' ? (
        <>
          <WorkbenchShell
            sidebar={<Sidebar />}
            sidebarOpen={sidebarOpen}
            header={
              mainView === 'tasks' ? (
                <TasksBoardHeader />
              ) : mainView === 'workflows' ? (
                <WorkflowTemplatesHeader />
              ) : mainView === 'butler' ? (
                <ButlerHeader />
              ) : (
                <MainHeader />
              )
            }
            main={
              mainView === 'tasks' ? (
                <TasksBoardView />
              ) : mainView === 'workflows' ? (
                <WorkflowTemplatesView />
              ) : mainView === 'butler' ? (
                <ButlerView />
              ) : (
                <>
                  <SessionTabBar />
                  <TabStage />
                </>
              )
            }
            rightDrawer={
              <div className="relative h-full w-full">
                <div
                  className={cn(
                    rightDrawerMode === 'artifacts'
                      ? 'visible relative z-10 flex h-full flex-col'
                      : rightDrawerMode === 'closed' && lastOpenRightDrawerMode === 'artifacts'
                        ? 'invisible relative z-10 flex h-full flex-col motion-safe:[transition:visibility_0ms_linear_var(--ds-duration-panel)]'
                        : 'hidden',
                  )}
                >
                  <ArtifactDrawer />
                </div>
                <div
                  inert={rightDrawerMode !== 'browser' || undefined}
                  className={
                    rightDrawerMode === 'browser' ||
                    (rightDrawerMode === 'closed' && lastOpenRightDrawerMode === 'browser')
                      ? 'relative z-10 flex h-full flex-col'
                      : 'pointer-events-none absolute inset-0 -z-10 flex h-full flex-col opacity-0'
                  }
                >
                  <BrowserDrawer />
                </div>
                <div
                  className={cn(
                    rightDrawerMode === 'task'
                      ? 'visible relative z-10 flex h-full flex-col'
                      : rightDrawerMode === 'closed' && lastOpenRightDrawerMode === 'task'
                        ? 'invisible relative z-10 flex h-full flex-col motion-safe:[transition:visibility_0ms_linear_var(--ds-duration-panel)]'
                        : 'hidden',
                  )}
                >
                  <TaskDetailDrawer />
                </div>
                <div
                  className={cn(
                    rightDrawerMode === 'workflow'
                      ? 'visible relative z-10 flex h-full flex-col'
                      : rightDrawerMode === 'closed' && lastOpenRightDrawerMode === 'workflow'
                        ? 'invisible relative z-10 flex h-full flex-col motion-safe:[transition:visibility_0ms_linear_var(--ds-duration-panel)]'
                        : 'hidden',
                  )}
                >
                  <WorkflowInspectorDrawer />
                </div>
                <div
                  className={cn(
                    rightDrawerMode === 'butler'
                      ? 'visible relative z-10 flex h-full flex-col'
                      : rightDrawerMode === 'closed' && lastOpenRightDrawerMode === 'butler'
                        ? 'invisible relative z-10 flex h-full flex-col motion-safe:[transition:visibility_0ms_linear_var(--ds-duration-panel)]'
                        : 'hidden',
                  )}
                >
                  <ButlerMemoryDrawer />
                </div>
              </div>
            }
            mainCollapsed={rightDrawerMode !== 'closed' && mainPaneCollapsed}
            onMainCollapsedChange={setMainPaneCollapsed}
            isDesktop={isDesktopHost}
            expandMainLabel={
              mainView === 'tasks'
                ? '展开任务看板'
                : mainView === 'workflows'
                  ? '展开工作流'
                  : '展开对话区域'
            }
            rightDrawerOpen={rightDrawerMode !== 'closed'}
            rightDrawerKeepAlive={hasLiveBrowserPool}
            rightDrawerVariant={
              visualRightDrawerMode === 'artifacts' ||
              visualRightDrawerMode === 'task' ||
              visualRightDrawerMode === 'workflow'
                ? 'stacked-stage'
                : 'default'
            }
            rightDrawerWidth={rightDrawerWidth}
            onResizeRightDrawer={setRightDrawerWidth}
            onCloseRightDrawer={handleCloseRightDrawer}
          />

          <DirtyArchiveDialog />
          <DirtyLruDialog />
          <DeleteTaskDialog />
          <AdoptWorkflowDialog />
          <AddEdgeDialog />
          <ShareConfigDialog />
          <MediaLightbox item={lightboxArtifact} onClose={() => setLightboxArtifact(null)} />
        </>
      ) : (
        <div className="ds-workbench-shell relative flex h-dvh w-screen items-center justify-center overflow-y-auto p-6 text-foreground">
          {isDesktopHost ? (
            <div aria-hidden="true" className="desktop-drag fixed inset-x-0 top-0 z-0 h-11" />
          ) : null}
          {showGate ? (
            <DesktopPairingGate
              daemonStatus={submittingToken ? 'unauthorized' : daemonStatus}
              daemonError={daemonError}
              isBrowserHost={!isDesktopHost}
              hiddenForOrb={heroOrbMode !== 'hidden'}
              onPaired={() => {
                setJustPaired(true);
                void initialize();
              }}
              onSubmitToken={handleSubmitToken}
              onRetry={() => void initialize()}
            />
          ) : null}
        </div>
      )}
      <HeroOrbStage
        mode={heroOrbMode}
        label={heroOrbMode === 'loading' ? '正在连接 Izzy Daemon...' : undefined}
      />
      <Toaster theme={theme} position="bottom-right" />
    </>
  );
}
