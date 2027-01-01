import { create } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { resolveDaemonConnection, setBrowserDaemonToken } from '@/api/desktopBridge';
import { DaemonWsClient } from '@/api/wsClient';
import { registerWsControlHandlers, reportSessionRead } from '@/api/wsSessionBridge';
import { notifyToast } from '@/components/patterns/notifyToast';
import { runLightboxViewTransition } from '@/lib/lightboxTransition';
import { createAnnotationStoreActions } from './annotationStoreSlice';
import { createBrowserStoreActions, resolveBrowserWorkspaceKey } from './browserStoreSlice';
import { createComposerAttachmentsSlice } from './composerAttachmentsSlice';
import { createShareStoreSlice, hydrateSharesState } from './shareStoreSlice';
import { createWebAnnotationStoreSlice } from './webAnnotationStoreSlice';
import { useButlerStore } from './butlerStore';
import {
  INITIAL_ENTITIES_STATE,
  markTurnsStale,
  reduceBootstrap,
  reduceUpsertArtifactsBatch,
} from './entitiesSlice';
import { markSessionReadOptimistic } from './sessionReadReducer';
import { reconcileCachesOnResync } from './resyncReconciler';
import { createSessionHydration } from './sessionHydration';
import { createSessionStoreActions } from './sessionStoreActions';
import { createSessionTabsSliceActions } from './sessionTabsSlice';
import { createSideChatStoreActions } from './sideChatStoreSlice';
import { createTaskStoreSlice, hydrateTasksState } from './taskStoreSlice';
import { createUserInputStoreActions } from './userInputStoreSlice';
import {
  hydrateWorkflowsState,
  pruneWorkflowRunStacks,
  pruneWorkflowTemplateStack,
} from './workflowEntitiesReducer';
import { createWorkflowStoreSlice } from './workflowStoreSlice';
import { createWorkspaceCreationSlice } from './workspaceCreationSlice';
import { createLayoutStoreActions, getSavedSidebarOpen } from './layoutPreferences';
import {
  getSavedRightDrawerPreferences,
  reconcileRightDrawerOnBootstrap,
} from './rightDrawerPreferences';
import { dispatchServerWsEvent } from './wsEventHandler';
import { getSavedSideChatWidth } from './sideChatLayout';
import {
  applyThemeToDom,
  DEFAULT_DRAFT_COMPOSER,
  getInitialTheme,
  getSavedModelPreference,
  resolveActiveMainSessionId,
  resolveActiveSideSessionId,
  resolveDraftModel,
  type ThemeMode,
  type WorkbenchState,
} from './storeTypes';
import { createWorkspaceStoreActions } from './workspaceStoreActions';

export type {
  ActiveAnnotationPopover,
  AnchorRectSnapshot,
  JumpAnchorRequest,
  PendingDirtyLruPrompt,
  RightDrawerMode,
  ThemeMode,
  WorkbenchState,
} from './storeTypes';

const initialTheme = getInitialTheme();
applyThemeToDom(initialTheme);
const initialSavedModel = getSavedModelPreference();

const applyCatalog = (s: WorkbenchState, res: Pick<WorkbenchState, 'providers' | 'models'>) => ({
  providers: res.providers,
  models: res.models,
  draftComposer: { ...s.draftComposer, ...resolveDraftModel(res.models, s.draftComposer) },
  sideDraftModel: resolveDraftModel(res.models, s.sideDraftModel),
});

let wsClient: DaemonWsClient | null = null;
let initInFlight: Promise<void> | null = null;
let prevSubscribedSessionIds = new Set<string>();

function scheduleIdleWork(task: () => void): void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(task, { timeout: 1500 });
    return;
  }
  globalThis.setTimeout(task, 150);
}

export const useWorkbenchStore = create<WorkbenchState>((set, get) => {
  const getPinnedSessionIdsForState = (s: WorkbenchState): string[] => {
    const activeMainId = resolveActiveMainSessionId({
      workspaceId: s.activeWorkspaceId,
      workspacesById: s.workspacesById,
      sessionsById: s.sessionsById,
      primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
      workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
    });
    const sideId = activeMainId
      ? resolveActiveSideSessionId({
          parentSessionId: activeMainId,
          sessionsById: s.sessionsById,
          sideSessionIdsByParent: s.sideSessionIdsByParent,
          activeSideSessionByParent: s.activeSideSessionByParent,
        })
      : null;
    const peekSessionId = s.activeWorkspaceId
      ? (s.workflowPeekByWorkspace[s.activeWorkspaceId]?.sessionId ?? null)
      : null;
    const pinned: string[] = [];
    if (activeMainId) pinned.push(activeMainId);
    if (sideId && !pinned.includes(sideId)) pinned.push(sideId);
    if (peekSessionId && !pinned.includes(peekSessionId)) pinned.push(peekSessionId);
    return pinned;
  };

  const getPinnedSessionIds = (): string[] => getPinnedSessionIdsForState(get());

  const syncSubscribedSessions = () => {
    const nextIds = getPinnedSessionIds();
    const nextSet = new Set(nextIds);
    const droppedRunning: string[] = [];
    const current = get();
    for (const prevId of prevSubscribedSessionIds) {
      if (!nextSet.has(prevId) && current.sessionsById[prevId]?.status === 'running') {
        droppedRunning.push(prevId);
      }
    }
    prevSubscribedSessionIds = nextSet;
    if (droppedRunning.length > 0) {
      set((s) => markTurnsStale(s, droppedRunning));
    }
    wsClient?.syncSubscribedSessions(nextIds);
  };

  const { hydrateSession, hydrateSideTurns, hydrateTurnItems, hydrateWorkspace } =
    createSessionHydration({
      set,
      get,
      getPinnedSessionIds,
      syncSubscribedSessions,
    });

  const ensureWsClient = () => {
    if (wsClient) return wsClient;
    wsClient = new DaemonWsClient(
      (event) =>
        dispatchServerWsEvent(event, {
          set,
          get,
          getPinnedSessionIdsForState,
          syncSubscribedSessions,
        }),
      () => {
        set({
          daemonStatus: 'unauthorized',
          daemonError: '设备会话已失效，请重新配对',
          authInfo: null,
          pairedDevices: null,
          mediaCapabilities: null,
        });
      },
    );
    registerWsControlHandlers({
      sendPresence: (visible, focusedSessionId) =>
        wsClient?.sendPresence(visible, focusedSessionId),
      handleResumeCheck: () => wsClient?.handleResumeCheck(),
      sendMarkSessionRead: (sessionId, upToTurnSeq) =>
        wsClient?.sendMarkSessionRead(sessionId, upToTurnSeq),
      sendMarkButlerRead: (upToEntrySeq) => wsClient?.sendMarkButlerRead(upToEntrySeq),
    });
    return wsClient;
  };

  const initialModel = initialSavedModel
    ? { directoryId: null, ...initialSavedModel }
    : DEFAULT_DRAFT_COMPOSER;

  return {
    ...INITIAL_ENTITIES_STATE,
    daemonStatus: 'connecting',
    daemonError: null,

    theme: initialTheme,
    sidebarOpen: getSavedSidebarOpen(),
    scratchCollapsed: false,
    activeWorkspaceId: null,
    activeSessionIdByWorkspace: {},
    draftTabByWorkspace: {},
    composerTextBySessionKey: {},
    lastSelectedModel: initialSavedModel,
    draftComposer: initialModel,

    rightDrawerMode: 'closed',
    rightDrawerPrefs: getSavedRightDrawerPreferences(),
    rightDrawerWidth: 440,
    mainPaneCollapsed: false,
    activeArtifactIdByWorkspace: {},
    ephemeralPreviewByWorkspace: {},
    butlerPreviewArtifactId: null,

    browserByWorkspace: {},
    browserPoolLruOrder: [],
    browserActivityByWorkspace: {},

    activeAnnotationPopover: null,
    jumpRequest: null,
    sideChatOpenBySession: {},
    sideChatWidth: getSavedSideChatWidth(),
    activeSideSessionByParent: {},
    sideDraftModel: initialSavedModel ?? {
      provider: DEFAULT_DRAFT_COMPOSER.provider,
      modelId: DEFAULT_DRAFT_COMPOSER.modelId,
      thinkingLevel: DEFAULT_DRAFT_COMPOSER.thinkingLevel,
    },
    sideDraftQuotesByParent: {},

    dirtyArchiveConflict: null,
    archivingWorkspaceIds: {},
    pendingDirtyLru: null,
    lightboxArtifact: null,
    submittingUserInputBySession: {},

    initialize: async (options) => {
      if (initInFlight) return initInFlight;
      initInFlight = (async () => {
        const wasReady = get().daemonStatus === 'ready';
        if (!wasReady) {
          set({ daemonStatus: 'connecting', daemonError: null });
        }
        try {
          const conn = await resolveDaemonConnection();
          daemonClient.setConnection(conn);
          const boot = await daemonClient.bootstrap();

          const isInitialLoad = !wasReady;
          const currentActive = get().activeWorkspaceId;
          const currentActiveWs = currentActive
            ? boot.workspaces.find((w) => w.id === currentActive)
            : undefined;
          const validActive =
            isInitialLoad && options?.deferInitialWorkspace
              ? null
              : currentActiveWs && currentActiveWs.status === 'active'
                ? currentActiveWs.id
                : !isInitialLoad && currentActive === null
                  ? null
                  : (boot.workspaces.find((w) => w.status === 'active')?.id ?? null);

          const curDraft = get().draftComposer;
          const validCurDraftDir =
            curDraft.directoryId && boot.directories.some((d) => d.id === curDraft.directoryId)
              ? curDraft.directoryId
              : null;
          const nextPendingPath =
            !validCurDraftDir && curDraft.pendingDirectoryPath
              ? curDraft.pendingDirectoryPath
              : undefined;
          const nextDraftDirId =
            validCurDraftDir ??
            (validActive === null && isInitialLoad && !nextPendingPath
              ? (boot.directories[0]?.id ?? null)
              : null);
          const nextDraftModel = resolveDraftModel(
            boot.models,
            isInitialLoad ? (get().lastSelectedModel ?? undefined) : curDraft,
          );
          const nextSideModel = resolveDraftModel(
            boot.models,
            isInitialLoad ? (get().lastSelectedModel ?? undefined) : get().sideDraftModel,
          );

          const validWorkspaceIds = new Set(boot.workspaces.map((w) => w.id));
          const hydratedTasks = hydrateTasksState(boot.tasks);
          const hydratedWorkflows = hydrateWorkflowsState(
            boot.workflowTemplates,
            boot.workflowRuns,
          );
          const hydratedShares = hydrateSharesState(boot.shares, boot.shareDomainConfig);
          if (boot.butlerSummary) useButlerStore.getState().applySummary(boot.butlerSummary);
          set((s) => {
            const nextBase = reduceBootstrap(s, boot);
            const resyncCaches: Partial<WorkbenchState> = wasReady
              ? reconcileCachesOnResync(s, nextBase, boot, validActive)
              : {};
            const reconciledDrawer = reconcileRightDrawerOnBootstrap(s, {
              wasReady,
              validActive,
              currentActive,
              validWorkspaceIds,
              tasksById: hydratedTasks.tasksById,
              artifactsById: nextBase.artifactsById,
              hasWorkflowTemplates: boot.workflowTemplates.length > 0,
            });
            return {
              ...nextBase,
              ...resyncCaches,
              ...hydratedTasks,
              ...hydratedWorkflows,
              ...hydratedShares,
              workflowRunStackByWorkspace: pruneWorkflowRunStacks(
                s.workflowRunStackByWorkspace,
                hydratedWorkflows.workflowRunsById,
              ),
              workflowTemplateStack: pruneWorkflowTemplateStack(
                s.workflowTemplateStack,
                hydratedWorkflows.workflowsById,
              ),
              ...reconciledDrawer,
              ...((reconciledDrawer.rightDrawerMode ?? s.rightDrawerMode) === 'closed'
                ? { mainPaneCollapsed: false }
                : {}),
              daemonStatus: 'ready',
              daemonError: null,
              activeWorkspaceId: validActive,
              draftComposer: {
                directoryId: nextDraftDirId,
                ...(nextPendingPath ? { pendingDirectoryPath: nextPendingPath } : {}),
                ...nextDraftModel,
              },
              sideDraftModel: nextSideModel,
            };
          });

          if (
            get().mainView === 'workspace' &&
            validActive !== null &&
            get().rightDrawerMode === 'browser'
          ) {
            get().activateWorkspaceBrowser(resolveBrowserWorkspaceKey(validActive));
          }
          if (get().rightDrawerMode === 'task' && get().activeTaskId) {
            void get().ensureTaskWorkspaceArtifacts(get().activeTaskId!);
          }

          ensureWsClient().connect(conn);

          if (validActive) {
            await hydrateWorkspace(validActive, wasReady);
          } else {
            syncSubscribedSessions();
          }

          scheduleIdleWork(() => {
            void daemonClient
              .refreshModels({})
              .then((res) => set((s) => applyCatalog(s, res)))
              .catch(() => {});
            if (boot.butlerSummary) {
              void useButlerStore.getState().hydrate(false, { silent: true });
            }
          });
        } catch (err) {
          if (err instanceof DaemonApiError && err.status === 401) {
            set({
              daemonStatus: 'unauthorized',
              daemonError: '需要有效的 Daemon 访问令牌',
              authInfo: null,
              pairedDevices: null,
              mediaCapabilities: null,
            });
          } else if (!wasReady) {
            set({
              daemonStatus: 'error',
              daemonError: err instanceof Error ? err.message : '无法连接 Izzy Daemon',
            });
          }
        } finally {
          initInFlight = null;
        }
      })();
      return initInFlight;
    },

    submitManualToken: async (token) => {
      setBrowserDaemonToken(token);
      await get().initialize();
    },

    refreshModels: async (provider) => {
      try {
        const res = await daemonClient.refreshModels(provider ? { provider } : {});
        set((s) => applyCatalog(s, res));
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '刷新模型列表失败');
      }
    },

    setTheme: (theme) => {
      applyThemeToDom(theme);
      set({ theme });
    },

    toggleTheme: () => {
      const next: ThemeMode = get().theme === 'dark' ? 'light' : 'dark';
      applyThemeToDom(next);
      set({ theme: next });
    },

    toggleScratchCollapsed: () => set((state) => ({ scratchCollapsed: !state.scratchCollapsed })),
    pushToast: (tone, message) => {
      notifyToast(tone, message);
    },

    ...createLayoutStoreActions(set, get, syncSubscribedSessions),
    ...createWorkspaceStoreActions(set, get, hydrateWorkspace, syncSubscribedSessions),
    markSessionRead: (sessionId) => {
      let seqToReport: number | null = null;
      set((s) => {
        const result = markSessionReadOptimistic(s, sessionId);
        seqToReport = result.seqToReport;
        return result.nextState;
      });
      if (seqToReport !== null) {
        reportSessionRead(sessionId, seqToReport);
      }
    },
    ...createSessionTabsSliceActions(
      set,
      get,
      hydrateSession,
      syncSubscribedSessions,
      getPinnedSessionIds,
    ),
    ...createSessionStoreActions(set, get, getPinnedSessionIds),
    retrySessionTurns: (sessionId) => hydrateSession(sessionId, true),
    ensureSessionHydrated: (sessionId) => hydrateSession(sessionId, false),
    hydrateTurnItems,
    ...createWorkspaceCreationSlice(set, get, syncSubscribedSessions),
    ...createAnnotationStoreActions(set, get),
    ...createSideChatStoreActions(
      set,
      get,
      syncSubscribedSessions,
      getPinnedSessionIds,
      hydrateSideTurns,
    ),
    ...createUserInputStoreActions(set, get),
    ...createBrowserStoreActions(set, get),
    ...createTaskStoreSlice(set, get),
    ...createWorkflowStoreSlice(set, get, syncSubscribedSessions),
    ...createComposerAttachmentsSlice(set),
    ...createWebAnnotationStoreSlice(set, get),
    ...createShareStoreSlice(set, get),

    upsertArtifactsBatch: (workspaceId, artifacts, turnBindings) => {
      if (artifacts.length === 0 && (!turnBindings || turnBindings.length === 0)) return;
      set((s) => reduceUpsertArtifactsBatch(s, workspaceId, artifacts, turnBindings));
    },

    setLightboxArtifact: (item, sourceEl) => {
      runLightboxViewTransition(item, sourceEl, () => set({ lightboxArtifact: item }));
    },
  };
});
