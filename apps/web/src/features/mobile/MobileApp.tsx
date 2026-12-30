import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { reportClientPresence, triggerWsResumeCheck } from '@/api/wsSessionBridge';
import { MobileShell, type MobileStackLayer } from '@/components/layout/MobileShell';
import { MediaLightbox } from '@/components/patterns/MediaLightbox';
import { RenderActiveProvider } from '@/components/patterns/RenderActiveContext';
import { Button } from '@/components/ui/button';
import { Toaster } from '@/components/ui/sonner';
import { DirtyArchiveDialog } from '@/features/workspaces/DirtyArchiveDialog';
import { DirtyLruDialog } from '@/features/workspaces/DirtyLruDialog';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';
import { useButlerStore } from '@/store/butlerStore';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useReadSync } from '@/store/useReadSync';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileArtifactPreviewScreen } from './artifacts/MobileArtifactPreviewScreen';
import { MobileArtifactsListScreen } from './artifacts/MobileArtifactsListScreen';
import { MobileBrowserScreen } from './browser/MobileBrowserScreen';
import { MobileButlerScreen } from './butler/MobileButlerScreen';
import { MobileChatScreen } from './chat/MobileChatScreen';
import { getMobileStackLayerKey, parseMobileDeepLink } from './navigation/mobileRouteTypes';
import { useMobileDeepLink } from './navigation/useMobileDeepLink';
import { useMobileRouter } from './navigation/useMobileRouter';
import { MobilePairingGate } from './pairing/MobilePairingGate';
import { MobileHeroOrbStage, type HeroOrbMode } from '@/components/patterns/HeroAuraOrb';
import { MobileBottomTabBar } from './shared/MobileBottomTabBar';
import { MobileTasksScreen } from './tasks/MobileTasksScreen';
import { MobileWorkflowRunScreen } from './workflows/MobileWorkflowRunScreen';
import { MobileWorkflowsScreen } from './workflows/MobileWorkflowsScreen';
import { selectAttentionItems } from './workspaces/attentionSelector';
import { MobileSettingsSheet } from './workspaces/MobileSettingsSheet';
import { MobileWorkspacesView } from './workspaces/MobileWorkspacesView';

const MOBILE_TOAST_OFFSET = {
  top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
  left: 16,
  right: 16,
} as const;

export function MobileApp() {
  const daemonStatus = useWorkbenchStore((s) => s.daemonStatus);
  const daemonError = useWorkbenchStore((s) => s.daemonError);
  const initialize = useWorkbenchStore((s) => s.initialize);
  const theme = useWorkbenchStore((s) => s.theme);
  const selectWorkspace = useWorkbenchStore((s) => s.selectWorkspace);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const openDraftComposer = useWorkbenchStore((s) => s.openDraftComposer);
  const lightboxArtifact = useWorkbenchStore((s) => s.lightboxArtifact);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);

  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const isButlerRunning = useButlerStore((s) => s.isRunning);
  const hasButlerUnread = useButlerStore((s) => s.hasUnread);
  const workspaceOrder = useWorkbenchStore((s) => s.workspaceOrder);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowRunIdsByWorkspace = useWorkbenchStore((s) => s.workflowRunIdsByWorkspace);

  const router = useMobileRouter();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [externalTaskId, setExternalTaskId] = useState<string | null>(null);
  const [prevDaemonStatus, setPrevDaemonStatus] = useState(daemonStatus);
  const [pairingOrbMode, setPairingOrbMode] = useState<HeroOrbMode>('loading');
  const [justPaired, setJustPaired] = useState(false);

  if (prevDaemonStatus !== daemonStatus) {
    setPrevDaemonStatus(daemonStatus);
    if (daemonStatus === 'ready' || daemonStatus === 'error') {
      setJustPaired(false);
      setPairingOrbMode('loading');
    }
  }

  const hasInitialStackRef = useRef(router.route.stack.length > 0);
  useEffect(() => {
    const hasInitialDeepLink = Boolean(parseMobileDeepLink(window.location.search));
    void initialize({
      deferInitialWorkspace: !hasInitialDeepLink && !hasInitialStackRef.current,
    });
  }, [initialize]);

  // Keep <meta name="theme-color"> synced with desktop top-left shell highlight tokens
  useEffect(() => {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      const tokenName = theme === 'dark' ? '--surface-sidebar' : '--background';
      const tokenValue = window
        .getComputedStyle(document.documentElement)
        .getPropertyValue(tokenName)
        .trim();
      meta.setAttribute('content', tokenValue || (theme === 'dark' ? '#0e0e17' : '#eff1f5'));
    }
  }, [theme]);

  const handleOpenTaskFromDeepLink = useCallback((taskId: string) => setExternalTaskId(taskId), []);
  const handleExternalTaskConsumed = useCallback(() => setExternalTaskId(null), []);

  useMobileDeepLink({
    daemonStatus,
    router,
    onOpenTask: handleOpenTaskFromDeepLink,
  });

  const topEntry = router.route.stack.at(-1) ?? null;

  useEffect(() => {
    if (topEntry?.kind !== 'workspace') return;
    if (topEntry.workspaceId === null && activeWorkspaceId) {
      router.replaceTop({ kind: 'workspace', workspaceId: activeWorkspaceId });
      return;
    }
    if (
      daemonStatus === 'ready' &&
      topEntry.workspaceId !== null &&
      !workspacesById[topEntry.workspaceId] &&
      activeWorkspaceId === null &&
      workspaceCreationJob?.workspaceId !== topEntry.workspaceId
    ) {
      router.replaceTop({ kind: 'workspace', workspaceId: null });
    }
  }, [daemonStatus, topEntry, activeWorkspaceId, workspacesById, workspaceCreationJob, router]);

  const focusedWorkspaceId = topEntry?.kind === 'workspace' ? topEntry.workspaceId : null;
  const focusedSessionId = useMemo(
    () =>
      focusedWorkspaceId
        ? resolveActiveMainSessionId({
            workspaceId: focusedWorkspaceId,
            workspacesById,
            sessionsById,
            primarySessionIdsByWorkspace,
            activeSessionIdByWorkspace,
          })
        : null,
    [
      focusedWorkspaceId,
      workspacesById,
      sessionsById,
      primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace,
    ],
  );

  // Foreground resume check + edge-triggered read sync + client presence reporting
  useReadSync({
    enabled: daemonStatus === 'ready',
    requireFocus: false,
    viewedSessionId: focusedSessionId,
    viewingButler: topEntry?.kind === 'butler',
  });

  useEffect(() => {
    if (daemonStatus !== 'ready') return;
    const syncPresence = () => {
      const visible = document.visibilityState === 'visible';
      reportClientPresence(visible, visible ? focusedSessionId : null);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        triggerWsResumeCheck();
      }
      syncPresence();
    };
    const onPageShow = () => {
      triggerWsResumeCheck();
      syncPresence();
    };

    syncPresence();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('online', onPageShow);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('online', onPageShow);
    };
  }, [daemonStatus, focusedSessionId]);

  const hasAttention = useMemo(
    () =>
      selectAttentionItems({
        workspaceOrder,
        workspacesById,
        sessionsById,
        primarySessionIdsByWorkspace,
        pendingUserInputsBySession,
        unreadCompletedSessionIds,
        workflowRunsById,
        workflowRunIdsByWorkspace,
        workspaceCreationJob,
      }).length > 0,
    [
      workspaceOrder,
      workspacesById,
      sessionsById,
      primarySessionIdsByWorkspace,
      pendingUserInputsBySession,
      unreadCompletedSessionIds,
      workflowRunsById,
      workflowRunIdsByWorkspace,
      workspaceCreationJob,
    ],
  );

  const { push: routerPush, replaceTopWorkspace, navigateToRunPath, resetToWorkspace } = router;
  const topEntryKindRef = useRef(topEntry?.kind ?? null);
  useLayoutEffect(() => {
    topEntryKindRef.current = topEntry?.kind ?? null;
  });

  const handleOpenWorkspace = useCallback(
    (workspaceId: string, sessionId?: string | null) => {
      const targetSes = sessionId
        ? useWorkbenchStore.getState().sessionsById[sessionId]
        : undefined;
      if (targetSes && targetSes.workspaceId === workspaceId) {
        void selectSessionTab(workspaceId, targetSes.id);
      }
      void selectWorkspace(workspaceId);
      replaceTopWorkspace(workspaceId);
    },
    [replaceTopWorkspace, selectSessionTab, selectWorkspace],
  );
  const handleCreateWorkspace = useCallback(
    (directoryId: string | null) => {
      openDraftComposer(directoryId);
      routerPush({ kind: 'workspace', workspaceId: null });
    },
    [openDraftComposer, routerPush],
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
  const handleJumpSessionFromArtifact = useCallback(
    (workspaceId: string, sessionId: string) => {
      void selectSessionTab(workspaceId, sessionId);
      void selectWorkspace(workspaceId);
      resetToWorkspace(workspaceId);
    },
    [resetToWorkspace, selectSessionTab, selectWorkspace],
  );
  const handleOpenWorkflowRun = useCallback(
    (workspaceId: string, runId: string) => {
      navigateToRunPath(
        workspaceId,
        selectRunAncestryPath(useWorkbenchStore.getState().workflowRunsById, runId),
      );
    },
    [navigateToRunPath],
  );
  const handleOpenButler = useCallback(() => {
    if (topEntryKindRef.current === 'butler') return;
    routerPush({ kind: 'butler' });
  }, [routerPush]);
  const handleOpenBrowser = useCallback(
    (workspaceId: string, url?: string) =>
      routerPush({ kind: 'browser', workspaceId, ...(url ? { url } : {}) }),
    [routerPush],
  );

  const stackLayers: MobileStackLayer[] = router.route.stack.map((entry, idx) => {
    const key = getMobileStackLayerKey(entry, idx);
    if (entry.kind === 'butler') {
      return {
        key,
        content: (
          <MobileButlerScreen
            onBack={router.pop}
            onOpenWorkspace={(wsId) => handleOpenWorkspace(wsId)}
            onOpenSession={(wsId, sesId) => handleOpenWorkspace(wsId, sesId)}
            onOpenTasks={() => router.setTab('tasks')}
            onOpenWorkflows={() => router.setTab('workflows')}
            onOpenWorkflowRun={(wsId, runId) => handleOpenWorkflowRun(wsId, runId)}
          />
        ),
      };
    }
    if (entry.kind === 'workflow_run') {
      return {
        key,
        content: (
          <MobileWorkflowRunScreen
            runId={entry.runId}
            onBack={router.pop}
            onEnterNodeSession={handleOpenWorkspace}
            onOpenArtifact={handleOpenArtifactPreview}
            onOpenWorkflowRun={handleOpenWorkflowRun}
          />
        ),
      };
    }
    if (entry.kind === 'artifacts') {
      return {
        key,
        content: (
          <MobileArtifactsListScreen
            workspaceId={entry.workspaceId}
            onBack={router.pop}
            onPreviewArtifact={handleOpenArtifactPreview}
          />
        ),
      };
    }
    if (entry.kind === 'browser') {
      return {
        key,
        content: (
          <MobileBrowserScreen
            workspaceId={entry.workspaceId}
            initialUrl={entry.url}
            onBack={router.pop}
          />
        ),
      };
    }
    if (entry.kind === 'artifact_preview') {
      return {
        key,
        content: (
          <MobileArtifactPreviewScreen
            workspaceId={entry.workspaceId}
            artifactId={entry.artifactId}
            onBack={router.pop}
            onSelectArtifact={(nextArtifactId) =>
              router.replaceTop({
                kind: 'artifact_preview',
                workspaceId: entry.workspaceId,
                artifactId: nextArtifactId,
              })
            }
            onJumpSession={handleJumpSessionFromArtifact}
          />
        ),
      };
    }
    return {
      key,
      content: (
        <MobileChatScreen
          workspaceId={entry.workspaceId}
          onBack={router.pop}
          onOpenArtifacts={handleOpenArtifacts}
          onOpenArtifactPreview={handleOpenArtifactPreview}
          onOpenSession={handleOpenWorkspace}
          onOpenWorkflowRun={handleOpenWorkflowRun}
          onOpenButler={handleOpenButler}
          onOpenBrowser={handleOpenBrowser}
        />
      ),
    };
  });

  const isReady = daemonStatus === 'ready';
  const heroOrbMode: HeroOrbMode =
    daemonStatus === 'ready' || daemonStatus === 'error'
      ? 'hidden'
      : daemonStatus === 'connecting'
        ? justPaired
          ? 'success'
          : 'loading'
        : pairingOrbMode;

  let primaryContent: React.ReactNode;
  if (daemonStatus === 'unauthorized') {
    const pairingInitialError =
      daemonError && daemonError !== '需要有效的 Daemon 访问令牌' ? daemonError : null;
    primaryContent = (
      <MobilePairingGate
        initialError={pairingInitialError}
        onOrbModeChange={setPairingOrbMode}
        onPaired={() => {
          setJustPaired(true);
          void initialize();
        }}
      />
    );
  } else if (daemonStatus === 'connecting') {
    primaryContent = <div className="flex-1" />;
  } else if (daemonStatus !== 'ready') {
    primaryContent = (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <span className="text-[13px] text-muted-foreground">
          {daemonError ?? '未连接到 Izzy Daemon'}
        </span>
        <Button variant="outline" size="sm" onClick={() => void initialize()}>
          <RefreshCw className="size-3.5" />
          <span>重试连接</span>
        </Button>
      </div>
    );
  } else {
    primaryContent = (
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          hidden={router.route.tab !== 'workspaces'}
          inert={router.route.tab !== 'workspaces' || undefined}
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            router.route.tab !== 'workspaces' && 'hidden',
          )}
        >
          <RenderActiveProvider active={router.route.tab === 'workspaces'}>
            <MobileWorkspacesView
              onOpenWorkspace={handleOpenWorkspace}
              onOpenWorkflowRun={handleOpenWorkflowRun}
              onCreateWorkspace={handleCreateWorkspace}
              onOpenSettings={() => setSettingsOpen(true)}
            />
          </RenderActiveProvider>
        </div>
        <div
          hidden={router.route.tab !== 'tasks'}
          inert={router.route.tab !== 'tasks' || undefined}
          className={cn('flex min-h-0 flex-1 flex-col', router.route.tab !== 'tasks' && 'hidden')}
        >
          <RenderActiveProvider active={router.route.tab === 'tasks'}>
            <MobileTasksScreen
              onOpenWorkspace={(wsId) => handleOpenWorkspace(wsId)}
              onOpenSession={(wsId, sesId) => handleOpenWorkspace(wsId, sesId)}
              onOpenArtifact={handleOpenArtifactPreview}
              externalTaskId={externalTaskId}
              onExternalTaskConsumed={handleExternalTaskConsumed}
            />
          </RenderActiveProvider>
        </div>
        <div
          hidden={router.route.tab !== 'workflows'}
          inert={router.route.tab !== 'workflows' || undefined}
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            router.route.tab !== 'workflows' && 'hidden',
          )}
        >
          <RenderActiveProvider active={router.route.tab === 'workflows'}>
            <MobileWorkflowsScreen
              onOpenRun={handleOpenWorkflowRun}
              onOpenSession={handleOpenWorkspace}
            />
          </RenderActiveProvider>
        </div>
      </div>
    );
  }

  return (
    <>
      <MobileShell
        desktopFrame={false}
        primary={primaryContent}
        bottomTabBar={
          isReady ? (
            <MobileBottomTabBar
              activeTab={router.route.tab}
              hasAttention={hasAttention}
              butlerActive={topEntry?.kind === 'butler'}
              butlerRunning={isButlerRunning}
              butlerUnread={hasButlerUnread}
              onSelectTab={router.setTab}
              onOpenButler={handleOpenButler}
            />
          ) : undefined
        }
        stackLayers={isReady ? stackLayers : []}
        animateStackTransition={router.animateTransition}
        overlays={
          isReady ? (
            <>
              <DirtyArchiveDialog />
              <DirtyLruDialog />
              <MobileSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
              <MediaLightbox item={lightboxArtifact} onClose={() => setLightboxArtifact(null)} />
            </>
          ) : undefined
        }
      />
      <MobileHeroOrbStage mode={heroOrbMode} />
      <Toaster
        theme={theme}
        position="top-center"
        offset={MOBILE_TOAST_OFFSET}
        mobileOffset={MOBILE_TOAST_OFFSET}
      />
    </>
  );
}
