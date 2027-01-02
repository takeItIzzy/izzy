import { useCallback, useMemo, useState } from 'react';
import type { Turn } from '@izzy/shared';
import { ChevronLeft, FileBox, Folder, Globe, MoreHorizontal, Workflow } from 'lucide-react';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { Button } from '@/components/ui/button';
import { useComposerController } from '@/features/chat/useComposerController';
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
import { WorkspaceCreationView } from '@/features/chat/WorkspaceCreationView';
import {
  useWorkbenchNavigation,
  WorkbenchNavigationOverride,
} from '@/features/navigation/WorkbenchNavigationContext';
import { shouldOpenWorkflowRunAfterLaunch } from '@/features/workflows/inlineWorkflowCardHelpers';
import {
  findRootRunId,
  parseWorkflowNodeRunLink,
  selectRunAncestryPath,
} from '@/features/workflows/workflowHierarchySelectors';
import { selectGroupedWorkspaceTabs } from '@/features/workflows/workflowTabGrouping';
import { useVisualViewportInset } from '@/lib/visualViewport';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileWorkflowCompassOverlay } from '../workflows/MobileWorkflowCompassOverlay';
import {
  MobileWorkflowRunScreen,
  type MobileWorkflowRunScreenActions,
} from '../workflows/MobileWorkflowRunScreen';
import { MobileChatSheets, type MobileChatSheetKey } from './MobileChatSheets';
import { MobileChatStream } from './MobileChatStream';
import { MobileComposerDock } from './MobileComposerDock';
import { MobileMentionStrip } from './MobileMentionStrip';
import { MobileSessionTabBar, shouldShowMobileSessionTabBar } from './MobileSessionTabBar';

const EMPTY_TURNS: readonly Turn[] = [];
const EMPTY_IDS: readonly string[] = [];

export interface MobileChatScreenProps {
  readonly workspaceId: string | null;
  readonly onBack: () => void;
  readonly onOpenArtifacts?: (workspaceId: string) => void;
  readonly onOpenBrowser?: (workspaceId: string, url?: string) => void;
  readonly onOpenAnnotationsSheet?: () => void;
  readonly onOpenSideChatSheet?: () => void;
  readonly workflowRunSlot?: React.ReactNode;
  readonly draftExtrasSlot?: React.ReactNode;
  readonly selectionHostRef?: React.RefObject<HTMLDivElement | null>;
  readonly selectionOverlaySlot?: React.ReactNode;
  readonly extraOverlaysSlot?: React.ReactNode;
  readonly onSelectWorkflowNodeSession?: (sessionId: string) => void;
  readonly onJumpToWorkflowRun?: (runId: string) => void;
  readonly onAdvanceWorkflowRun?: (runId: string, explicitEdgeId?: string) => void;
  readonly workflowRunActions?: Partial<MobileWorkflowRunScreenActions>;
}

/**
 * Unified single-layer mobile workspace container hosting Row 1 top bar, Row 2 desktop-ordered
 * grouped `MobileSessionTabBar`, active `MobileWorkflowRunScreen` OR `MobileChatStream` +
 * `MobileComposerDock`, and top-right `MobileWorkflowCompassOverlay(mode="chat")` on node chats.
 */
export function MobileChatScreen({
  workspaceId,
  onBack,
  onOpenArtifacts,
  onOpenBrowser,
  onOpenAnnotationsSheet,
  onOpenSideChatSheet,
  workflowRunSlot,
  draftExtrasSlot,
  selectionHostRef,
  selectionOverlaySlot,
  extraOverlaysSlot,
  onSelectWorkflowNodeSession,
  onJumpToWorkflowRun,
  onAdvanceWorkflowRun,
  workflowRunActions,
}: MobileChatScreenProps) {
  useVisualViewportInset(true);
  const nav = useWorkbenchNavigation();
  const [activeSheet, setActiveSheet] = useState<MobileChatSheetKey | null>(null);
  const [mentionOpen, setMentionOpen] = useState(false);
  const [chatCompassOpen, setChatCompassOpen] = useState(false);
  const closeSheet = useCallback(() => setActiveSheet(null), []);

  const controller = useComposerController({
    onWorkflowLaunched: (run) => {
      const activeRuns = useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace;
      if (shouldOpenWorkflowRunAfterLaunch(run.workspaceId, run.id, activeRuns)) {
        nav.openWorkflowRun(run.workspaceId, run.id);
      }
    },
  });

  const s = useWorkbenchStore();
  const ws = workspaceId ? s.workspacesById[workspaceId] : undefined;
  const wsDirName = ws?.directoryId ? s.directoriesById[ws.directoryId]?.name : undefined;
  const artifactCount = workspaceId ? (s.artifactIdsByWorkspace[workspaceId]?.length ?? 0) : 0;
  const hasWorkflowTemplates = s.workflowOrder.length > 0;
  const selectedDraftTemplateName = controller.selectedDraftWorkflowId
    ? s.workflowsById[controller.selectedDraftWorkflowId]?.name
    : undefined;

  const activeMainSessionId = resolveActiveMainSessionId({
    workspaceId,
    workspacesById: s.workspacesById,
    sessionsById: s.sessionsById,
    primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
    workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
  });
  const activeMainSession = activeMainSessionId ? s.sessionsById[activeMainSessionId] : undefined;
  const rawTurns = activeMainSessionId ? s.turnsBySession[activeMainSessionId] : undefined;
  const hasMoreTurns = activeMainSessionId
    ? Boolean(s.hasMoreTurnsBySession[activeMainSessionId])
    : false;
  const isLoadingTurnsFlag = activeMainSessionId
    ? Boolean(s.loadingTurnsBySession[activeMainSessionId])
    : false;
  const turnLoadError = activeMainSessionId
    ? s.turnLoadErrorBySession[activeMainSessionId]
    : undefined;

  const activeWorkflowRunId = workspaceId
    ? (s.activeWorkflowRunIdByWorkspace[workspaceId] ?? null)
    : null;
  const activeWorkflowRun =
    activeWorkflowRunId && s.workflowRunsById[activeWorkflowRunId]
      ? s.workflowRunsById[activeWorkflowRunId]
      : undefined;
  const showingWorkflow = Boolean(workflowRunSlot || activeWorkflowRun);

  const groupedTabs = useMemo(
    () =>
      selectGroupedWorkspaceTabs({
        workspaceId,
        sessionsById: s.sessionsById,
        primarySessionIds: workspaceId ? s.primarySessionIdsByWorkspace[workspaceId] : undefined,
        workflowRunsById: s.workflowRunsById,
        openWorkflowRunIds: workspaceId
          ? (s.openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS)
          : EMPTY_IDS,
        workflowTabGroupByRoot: workspaceId
          ? s.workflowTabGroupByWorkspace[workspaceId]
          : undefined,
        activeWorkflowRunId,
        activeMainSessionId,
        pendingUserInputsBySession: s.pendingUserInputsBySession,
        unreadCompletedSessionIds: s.unreadCompletedSessionIds,
      }),
    [
      activeMainSessionId,
      activeWorkflowRunId,
      s.openWorkflowRunTabsByWorkspace,
      s.pendingUserInputsBySession,
      s.primarySessionIdsByWorkspace,
      s.sessionsById,
      s.unreadCompletedSessionIds,
      s.workflowRunsById,
      s.workflowTabGroupByWorkspace,
      workspaceId,
    ],
  );
  const draftTabOpen = Boolean(workspaceId && s.draftTabByWorkspace[workspaceId]?.open);
  const hasVisibleTabBar = shouldShowMobileSessionTabBar(groupedTabs, draftTabOpen);
  const openSessionCount = useMemo(() => {
    if (!workspaceId) return 0;
    return Object.values(s.sessionsById).filter(
      (ses) =>
        ses.workspaceId === workspaceId &&
        (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
        ses.closedAt === undefined,
    ).length;
  }, [s.sessionsById, workspaceId]);

  const isActiveCreationJob = Boolean(
    s.workspaceCreationJob &&
    ((workspaceId === null &&
      (s.workspaceCreationJob.workspaceId === null ||
        s.workspaceCreationJob.workspaceId === s.activeWorkspaceId)) ||
      (workspaceId !== null && s.workspaceCreationJob.workspaceId === workspaceId)),
  );

  const chatCompassTarget = useMemo(() => {
    if (isActiveCreationJob || showingWorkflow || !workspaceId || !activeMainSession) return null;
    if (activeMainSession.kind !== 'workflow_node') return null;
    const link = parseWorkflowNodeRunLink(activeMainSession.workflowNodeRunId);
    if (!link || !s.workflowRunsById[link.runId]) return null;
    return {
      rootRunId: findRootRunId(s.workflowRunsById, link.runId),
      runId: link.runId,
      nodeId: link.nodeId,
      sessionId: activeMainSession.id,
    };
  }, [activeMainSession, isActiveCreationJob, s.workflowRunsById, showingWorkflow, workspaceId]);

  const compassResetKey = `${activeMainSessionId ?? ''}:${showingWorkflow ? 'wf' : 'chat'}`;
  const [prevCompassResetKey, setPrevCompassResetKey] = useState(compassResetKey);
  if (compassResetKey !== prevCompassResetKey) {
    setPrevCompassResetKey(compassResetKey);
    setChatCompassOpen(false);
  }

  const dirName = ws?.directoryId ? (wsDirName ?? '工作目录') : '临时项目';
  useEnsureSessionHydrated({
    sessionId: showingWorkflow ? null : activeMainSessionId,
    enabled: !showingWorkflow && Boolean(activeMainSessionId),
  });
  const turns = rawTurns ?? EMPTY_TURNS;
  const hasExpectedTurns = Boolean(
    activeMainSession && (activeMainSession.providerLocked || activeMainSession.turnCount > 0),
  );
  const isLoadingTurns = Boolean(
    activeMainSessionId &&
    turns.length === 0 &&
    (isLoadingTurnsFlag || (rawTurns === undefined && !turnLoadError && hasExpectedTurns)),
  );

  const handleLoadMore = useCallback(
    () => (activeMainSessionId ? s.loadMoreTurns(activeMainSessionId) : undefined),
    [activeMainSessionId, s],
  );
  const handleRetry = useCallback(() => {
    if (activeMainSessionId) void s.retrySessionTurns(activeMainSessionId);
  }, [activeMainSessionId, s]);
  const handleOpenSideSession = useCallback(
    (originSessionId: string) => {
      const targetSes = useWorkbenchStore.getState().sessionsById[originSessionId];
      if (targetSes?.kind === 'side' && activeMainSessionId) {
        void useWorkbenchStore.getState().selectSideSession(activeMainSessionId, originSessionId);
        setActiveSheet('sideChat');
      } else if (targetSes) {
        nav.openSession(targetSes.workspaceId, targetSes.id);
      }
    },
    [activeMainSessionId, nav],
  );
  const handleOpenSideChat = useCallback(() => setActiveSheet('sideChat'), []);
  const effectiveWorkflowRunActions = useMemo<Partial<MobileWorkflowRunScreenActions> | undefined>(
    () =>
      onSelectWorkflowNodeSession
        ? {
            ...workflowRunActions,
            onExpandSession: workflowRunActions?.onExpandSession ?? onSelectWorkflowNodeSession,
          }
        : workflowRunActions,
    [onSelectWorkflowNodeSession, workflowRunActions],
  );

  const draftDirLabel = controller.draftComposer.pendingDirectoryPath
    ? (controller.draftComposer.pendingDirectoryPath.replace(/\/+$/, '').split('/').pop() ?? '目录')
    : (controller.draftDirectory?.name ?? '临时项目');

  return (
    <WorkbenchNavigationOverride openSideSession={handleOpenSideSession}>
      <div
        style={{ paddingBottom: 'var(--mobile-kb-inset, 0px)' }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <header
          className={cn(
            'flex h-11 shrink-0 items-center justify-between gap-1.5 px-2',
            !hasVisibleTabBar && 'border-b border-border/65',
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="返回"
            onClick={onBack}
            className="size-10"
          >
            <ChevronLeft className="size-5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setActiveSheet('tab')}
            disabled={!ws || isActiveCreationJob}
            className="flex h-10 min-w-0 flex-1 flex-col items-start justify-center gap-0 rounded-xl px-1.5 text-left active:translate-y-0"
          >
            <span className="w-full truncate text-[14px] leading-tight font-semibold tracking-tight text-foreground">
              {ws ? ws.title : '新工作区'}
            </span>
            <span className="w-full truncate text-[11px] leading-tight font-normal text-muted-foreground">
              {isActiveCreationJob && s.workspaceCreationJob
                ? s.workspaceCreationJob.targetLabel
                : ws
                  ? `${dirName}${openSessionCount > 1 ? ` · ${openSessionCount}` : ''}`
                  : draftDirLabel}
            </span>
          </Button>

          {ws && !isActiveCreationJob ? (
            <div className="flex shrink-0 items-center gap-1">
              {onOpenArtifacts || onOpenBrowser ? (
                <SegmentedTabsGroup size="default" aria-label="右侧面板">
                  {onOpenArtifacts ? (
                    <SegmentedTabButton
                      iconOnly={artifactCount === 0}
                      title={`产物 (${artifactCount})`}
                      aria-label={`产物 ${artifactCount}`}
                      onClick={() => onOpenArtifacts(ws.id)}
                      className={artifactCount > 0 ? 'gap-1 px-2' : undefined}
                    >
                      <FileBox className="size-3.5" />
                      {artifactCount > 0 ? (
                        <span className="font-mono text-[10.5px] tabular-nums">
                          {artifactCount}
                        </span>
                      ) : null}
                    </SegmentedTabButton>
                  ) : null}
                  {onOpenBrowser ? (
                    <SegmentedTabButton
                      iconOnly
                      title="浏览器"
                      aria-label="浏览器"
                      onClick={() => onOpenBrowser(ws.id)}
                    >
                      <Globe className="size-3.5" />
                    </SegmentedTabButton>
                  ) : null}
                </SegmentedTabsGroup>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon-circle"
                aria-label="更多操作"
                onClick={() => setActiveSheet('more')}
                className="size-9 text-secondary-foreground"
              >
                <MoreHorizontal className="size-4" />
              </Button>
            </div>
          ) : null}
        </header>

        {workspaceId && !isActiveCreationJob ? (
          <MobileSessionTabBar
            workspaceId={workspaceId}
            onNewTab={() => s.openDraftTab(workspaceId)}
          />
        ) : null}

        <main className="relative flex min-h-0 flex-1 flex-col overflow-clip">
          {isActiveCreationJob && s.workspaceCreationJob ? (
            <WorkspaceCreationView
              key={s.workspaceCreationJob.clientJobId}
              job={s.workspaceCreationJob}
            />
          ) : workflowRunSlot ? (
            workflowRunSlot
          ) : activeWorkflowRun ? (
            <MobileWorkflowRunScreen
              rootRunId={activeWorkflowRun.id}
              onOpenArtifact={(wsId, artId) => nav.openArtifact(artId, { workspaceId: wsId })}
              actions={effectiveWorkflowRunActions}
            />
          ) : controller.isCenteredDraft && turns.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <img src="./izzy-logo.svg" alt="Izzy" className="size-10" />
              <span className="text-[15px] font-semibold text-foreground">
                {ws ? ws.title : '新工作区'}
              </span>
              <div className="flex flex-wrap justify-center gap-1.5">
                {controller.showDirectoryBar ? (
                  <Button
                    type="button"
                    variant="surface"
                    size="xs"
                    onClick={() => setActiveSheet('dir')}
                    className="h-8 gap-1.5 px-3"
                  >
                    <Folder className="size-3.5 text-muted-foreground" />
                    <span>{ws ? dirName : draftDirLabel}</span>
                  </Button>
                ) : null}
                {draftExtrasSlot ??
                  (hasWorkflowTemplates ? (
                    <Button
                      type="button"
                      variant="surface"
                      size="xs"
                      onClick={() => setActiveSheet('draftWf')}
                      className="h-8 gap-1.5 px-3"
                    >
                      <Workflow className="size-3.5 text-workflow-text" />
                      <span>{selectedDraftTemplateName ?? '工作流'}</span>
                    </Button>
                  ) : null)}
              </div>
            </div>
          ) : (
            <div className="relative flex min-h-0 flex-1 flex-col overflow-clip">
              {chatCompassTarget ? (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 top-0 z-20 h-14 bg-gradient-to-b from-surface-panel/90 via-surface-panel/50 to-transparent"
                  />
                  <MobileWorkflowCompassOverlay
                    mode="chat"
                    rootRunId={chatCompassTarget.rootRunId}
                    viewedRunId={chatCompassTarget.runId}
                    focusedNodeId={chatCompassTarget.nodeId}
                    focusedSessionId={chatCompassTarget.sessionId}
                    open={chatCompassOpen}
                    onOpenChange={setChatCompassOpen}
                    workflowRunsById={s.workflowRunsById}
                    onSelectNodeSession={(sid) =>
                      onSelectWorkflowNodeSession
                        ? onSelectWorkflowNodeSession(sid)
                        : useWorkbenchStore.getState().openWorkflowNodeSessionPreview(sid)
                    }
                    onJumpToRun={(targetRunId) => {
                      if (onJumpToWorkflowRun) return onJumpToWorkflowRun(targetRunId);
                      if (!workspaceId) return;
                      const st = useWorkbenchStore.getState();
                      const path = selectRunAncestryPath(st.workflowRunsById, targetRunId);
                      if (path.length > 0) st.openWorkflowRunPath(workspaceId, path);
                    }}
                    onAdvanceRun={(targetRunId, explicitEdgeId) =>
                      onAdvanceWorkflowRun
                        ? onAdvanceWorkflowRun(targetRunId, explicitEdgeId)
                        : void useWorkbenchStore
                            .getState()
                            .advanceWorkflowRun(targetRunId, explicitEdgeId)
                    }
                  />
                  {chatCompassOpen ? (
                    <div
                      aria-hidden="true"
                      data-mobile-compass-scrim=""
                      onClick={() => setChatCompassOpen(false)}
                      className="absolute inset-0 z-20 bg-media-scrim/14 backdrop-blur-[1px]"
                    />
                  ) : null}
                </>
              ) : null}
              <MobileChatStream
                workspaceId={workspaceId}
                sessionId={activeMainSessionId}
                turns={turns}
                hasMore={hasMoreTurns}
                onLoadMore={activeMainSessionId ? handleLoadMore : undefined}
                isLoading={isLoadingTurns}
                loadError={turnLoadError}
                onRetry={activeMainSessionId ? handleRetry : undefined}
                selectionHostRef={selectionHostRef}
                selectionOverlaySlot={selectionOverlaySlot}
                topOverlayInset={Boolean(chatCompassTarget)}
                onOpenSideChat={handleOpenSideChat}
              />
            </div>
          )}
        </main>

        {!showingWorkflow && !isActiveCreationJob ? (
          <MobileComposerDock
            controller={controller}
            onOpenModelSheet={() => setActiveSheet('model')}
            onOpenQueueSheet={() => setActiveSheet('queue')}
            onOpenAnnotationsSheet={onOpenAnnotationsSheet ?? (() => setActiveSheet('annotation'))}
            onOpenWebAnnotationsSheet={() => setActiveSheet('webAnnotation')}
            onOpenSideChatSheet={onOpenSideChatSheet ?? (() => setActiveSheet('sideChat'))}
            onToggleMentionStrip={() => setMentionOpen((v) => !v)}
            mentionSlot={
              <MobileMentionStrip
                open={mentionOpen}
                onInsert={(token) => controller.setText(`${controller.text}${token}`)}
                onClose={() => setMentionOpen(false)}
              />
            }
          />
        ) : null}

        <MobileChatSheets
          workspaceId={workspaceId}
          ws={ws}
          activeMainSessionId={activeMainSessionId}
          lastTurn={turns.at(-1)}
          controller={controller}
          activeSheet={activeSheet}
          onCloseSheet={closeSheet}
          onArchived={onBack}
          onOpenSideSession={handleOpenSideSession}
          onOpenWorkflowRun={nav.openWorkflowRun}
        />
        {extraOverlaysSlot}
      </div>
    </WorkbenchNavigationOverride>
  );
}
