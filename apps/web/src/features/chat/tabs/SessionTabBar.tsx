import { useEffect, useMemo } from 'react';
import type { Session, TabCloseScope } from '@izzy/shared';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  computeTabScrollEdges,
  getTabScrollMaskImage,
  useTabScrollEdges,
  useWorkflowTabMotion,
} from '@/features/workflows/useWorkflowTabMotion';
import {
  buildGroupedTabsFromLegacyProps,
  buildTabFlipDependencyKey,
  escapeAttrValue,
  partitionWorkspacePrimarySessions,
  selectGroupedWorkspaceTabs,
  type GroupedWorkspaceTabs,
  type TabFissionSignal,
  type WorkflowTabGroupClientState,
} from '@/features/workflows/workflowTabGrouping';
import type { WorkflowRun } from '@/store/workflowStoreTypes';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { requestMainComposerFocus } from '../composerFocusSignal';
import { SessionTabItem } from './SessionTabItem';
import { selectClosedWorkflowRuns, TabHistoryPopover } from './TabHistoryPopover';
import { WorkflowGroupTabCluster } from './WorkflowGroupTabCluster';

export { computeTabScrollEdges, partitionWorkspacePrimarySessions };

const EMPTY_IDS: readonly string[] = [];
const EMPTY_SESSIONS: readonly Session[] = [];
const EMPTY_GROUP_STATE: Readonly<Record<string, WorkflowTabGroupClientState>> = {};

export function SessionTabBar() {
  const s = useWorkbenchStore();
  const workspace = s.activeWorkspaceId ? s.workspacesById[s.activeWorkspaceId] : undefined;
  const wsId = workspace?.id ?? null;
  const openWorkflowRunIds = wsId
    ? (s.openWorkflowRunTabsByWorkspace[wsId] ?? EMPTY_IDS)
    : EMPTY_IDS;
  const closedWorkflowRuns = useMemo(
    () =>
      wsId
        ? selectClosedWorkflowRuns(
            s.workflowRunIdsByWorkspace[wsId] ?? EMPTY_IDS,
            openWorkflowRunIds,
            s.workflowRunsById,
          )
        : ([] as WorkflowRun[]),
    [openWorkflowRunIds, s.workflowRunIdsByWorkspace, s.workflowRunsById, wsId],
  );
  const closedTabs = useMemo(
    () =>
      wsId
        ? partitionWorkspacePrimarySessions(
            s.primarySessionIdsByWorkspace[wsId] ?? EMPTY_IDS,
            s.sessionsById,
          ).closedTabs
        : ([] as Session[]),
    [s.primarySessionIdsByWorkspace, s.sessionsById, wsId],
  );
  const activeWorkflowRunId = wsId ? (s.activeWorkflowRunIdByWorkspace[wsId] ?? null) : null;
  const workflowTabGroupByRoot = wsId
    ? (s.workflowTabGroupByWorkspace[wsId] ?? EMPTY_GROUP_STATE)
    : EMPTY_GROUP_STATE;
  const activeMainSessionId = resolveActiveMainSessionId({
    workspaceId: wsId,
    workspacesById: s.workspacesById,
    sessionsById: s.sessionsById,
    primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
    workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
  });
  const grouped = useMemo(
    () =>
      selectGroupedWorkspaceTabs({
        workspaceId: wsId,
        sessionsById: s.sessionsById,
        primarySessionIds: wsId ? (s.primarySessionIdsByWorkspace[wsId] ?? EMPTY_IDS) : EMPTY_IDS,
        workflowRunsById: s.workflowRunsById,
        openWorkflowRunIds,
        workflowTabGroupByRoot,
        activeWorkflowRunId,
        activeMainSessionId,
        pendingUserInputsBySession: s.pendingUserInputsBySession,
        unreadCompletedSessionIds: s.unreadCompletedSessionIds,
      }),
    [
      activeMainSessionId,
      activeWorkflowRunId,
      openWorkflowRunIds,
      s.pendingUserInputsBySession,
      s.primarySessionIdsByWorkspace,
      s.sessionsById,
      s.unreadCompletedSessionIds,
      s.workflowRunsById,
      workflowTabGroupByRoot,
      wsId,
    ],
  );
  const job = s.workspaceCreationJob;
  const isActiveCreationJob = Boolean(
    job &&
    ((job.workspaceId === null && s.activeWorkspaceId === null) ||
      (job.workspaceId !== null && job.workspaceId === s.activeWorkspaceId)),
  );
  if (!workspace && !isActiveCreationJob) return null;

  return (
    <SessionTabBarView
      workspaceId={wsId}
      isArchived={workspace?.status === 'archived'}
      isProvisioning={isActiveCreationJob}
      openTabs={EMPTY_SESSIONS}
      closedTabs={closedTabs}
      closedWorkflowRuns={closedWorkflowRuns}
      grouped={grouped}
      workflowRunsById={s.workflowRunsById}
      workflowTabGroupByRoot={workflowTabGroupByRoot}
      tabFissionSignal={s.tabFissionSignal}
      activeWorkflowRunId={activeWorkflowRunId}
      activeMainSessionId={activeWorkflowRunId ? null : activeMainSessionId}
      draftTabOpen={Boolean(wsId && s.draftTabByWorkspace[wsId]?.open)}
      pendingUserInputsBySession={s.pendingUserInputsBySession}
      unreadCompletedSessionIds={s.unreadCompletedSessionIds}
      sideChatOpenBySession={s.sideChatOpenBySession}
      onSelectWorkflowRun={(runId) => {
        if (wsId) s.selectWorkflowRunTab(wsId, runId);
      }}
      onCloseWorkflowRun={(runId, scope = 'single') => {
        if (wsId) void s.closeWorkflowRunTab(wsId, runId, scope);
      }}
      onRenameWorkflowRun={(runId, name) => void s.renameWorkflowRun(runId, name)}
      onSaveWorkflowRunAsTemplate={(runId) => void s.saveWorkflowRunAsTemplate(runId)}
      onStartDraftWorkflowRun={(runId) => void s.startDraftWorkflowRun(runId)}
      onTogglePauseWorkflowRun={(runId) => void s.togglePauseWorkflowRun(runId)}
      onTerminateWorkflowRun={(runId) => void s.terminateWorkflowRun(runId)}
      onAdoptWorkflow={s.openAdoptWorkflowDialog}
      onSelectSession={(sid) => {
        if (wsId) void s.selectSessionTab(wsId, sid);
      }}
      onSelectNodeSession={(_rootRunId, sid) => s.openWorkflowNodeSessionPreview(sid)}
      onPinNodeTab={(rootRunId, sid) => {
        if (wsId) void s.pinWorkflowNodeTab(wsId, rootRunId, sid);
      }}
      onCloseNodeTab={(rootRunId, sid) => {
        if (wsId) void s.closeWorkflowNodeGroupTab(wsId, rootRunId, sid);
      }}
      onOpenDraftTab={() => {
        if (!wsId) return;
        s.openDraftTab(wsId);
        requestMainComposerFocus();
      }}
      onCloseDraftTab={() => {
        if (wsId) s.closeDraftTab(wsId);
      }}
      onCloseSession={(sid, scope) => void s.closeSessionTab(sid, scope)}
      onReopenSession={(sid) => void s.reopenSessionTab(sid)}
      onRenameSession={(sid, title) => void s.renameSession(sid, title)}
      onToggleSideChat={(sid) => {
        if (wsId) void s.toggleTabSideChat(sid);
      }}
    />
  );
}

export interface SessionTabBarViewProps {
  readonly workspaceId: string | null;
  readonly isArchived: boolean;
  readonly isProvisioning?: boolean;
  readonly openTabs: readonly Session[];
  readonly closedTabs: readonly Session[];
  readonly closedWorkflowRuns?: readonly WorkflowRun[];
  readonly workflowRuns?: readonly WorkflowRun[];
  readonly grouped?: GroupedWorkspaceTabs;
  readonly workflowRunsById?: Readonly<Record<string, WorkflowRun>>;
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly tabFissionSignal?: TabFissionSignal | null;
  readonly activeWorkflowRunId?: string | null;
  readonly activeMainSessionId: string | null;
  readonly draftTabOpen: boolean;
  readonly pendingUserInputsBySession: Readonly<Record<string, unknown>>;
  readonly unreadCompletedSessionIds: Readonly<Record<string, true>>;
  readonly sideChatOpenBySession: Readonly<Record<string, boolean>>;
  readonly onSelectWorkflowRun?: (runId: string) => void;
  readonly onCloseWorkflowRun?: (runId: string, scope?: TabCloseScope) => void;
  readonly onRenameWorkflowRun?: (runId: string, name: string) => void;
  readonly onSaveWorkflowRunAsTemplate?: (runId: string) => void;
  readonly onStartDraftWorkflowRun?: (runId: string) => void;
  readonly onTogglePauseWorkflowRun?: (runId: string) => void;
  readonly onTerminateWorkflowRun?: (runId: string) => void;
  readonly onAdoptWorkflow?: (sessionId: string) => void;
  readonly onSelectSession: (sessionId: string) => void;
  readonly onSelectNodeSession?: (rootRunId: string, sessionId: string) => void;
  readonly onPinNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab?: (rootRunId: string, sessionId: string) => void;
  readonly onOpenDraftTab: () => void;
  readonly onCloseDraftTab: () => void;
  readonly onCloseSession: (sessionId: string, scope: TabCloseScope) => void;
  readonly onReopenSession: (sessionId: string) => void;
  readonly onRenameSession: (sessionId: string, title: string) => void;
  readonly onToggleSideChat: (sessionId: string) => void;
}

export function SessionTabBarView(props: SessionTabBarViewProps) {
  const {
    workspaceId,
    isArchived,
    isProvisioning = false,
    openTabs,
    closedTabs,
    closedWorkflowRuns = [],
    workflowRuns = [],
    grouped: groupedProp,
    workflowRunsById: workflowRunsByIdProp,
    workflowTabGroupByRoot,
    tabFissionSignal = null,
    activeWorkflowRunId = null,
    activeMainSessionId,
    draftTabOpen,
    pendingUserInputsBySession,
    unreadCompletedSessionIds,
    sideChatOpenBySession,
    onSelectWorkflowRun,
    onCloseWorkflowRun,
    onRenameWorkflowRun,
    onSaveWorkflowRunAsTemplate,
    onStartDraftWorkflowRun,
    onTogglePauseWorkflowRun,
    onTerminateWorkflowRun,
    onAdoptWorkflow,
    onSelectSession,
    onSelectNodeSession,
    onPinNodeTab,
    onCloseNodeTab,
    onOpenDraftTab,
    onCloseDraftTab,
    onCloseSession,
    onReopenSession,
    onRenameSession,
    onToggleSideChat,
  } = props;

  const effectiveRunsById = useMemo(() => {
    if (workflowRunsByIdProp) return workflowRunsByIdProp;
    const map: Record<string, WorkflowRun> = {};
    for (const run of workflowRuns) map[run.id] = run;
    return map;
  }, [workflowRuns, workflowRunsByIdProp]);

  const grouped = useMemo(
    () =>
      groupedProp ??
      buildGroupedTabsFromLegacyProps({
        workspaceId,
        openTabs,
        workflowRuns,
        workflowRunsById: effectiveRunsById,
        workflowTabGroupByRoot,
        activeWorkflowRunId,
        activeMainSessionId,
        pendingUserInputsBySession,
        unreadCompletedSessionIds,
      }),
    [
      activeMainSessionId,
      activeWorkflowRunId,
      effectiveRunsById,
      groupedProp,
      openTabs,
      pendingUserInputsBySession,
      unreadCompletedSessionIds,
      workflowRuns,
      workflowTabGroupByRoot,
      workspaceId,
    ],
  );

  const canCreateTab = Boolean(workspaceId && !isArchived && !isProvisioning);
  const { workflowGroups, freeSessions } = grouped;
  const effectiveActiveRunId = grouped.activeWorkflowRunId;
  const effectiveActiveMainSessionId = grouped.activeMainSessionId;
  const showDraftTab = Boolean(
    !isProvisioning &&
    workspaceId &&
    !isArchived &&
    (draftTabOpen ||
      (freeSessions.length === 0 && workflowGroups.length === 0) ||
      (effectiveActiveMainSessionId === null && effectiveActiveRunId === null)),
  );
  const isDraftTabActive = effectiveActiveMainSessionId === null && effectiveActiveRunId === null;
  const showDivider = workflowGroups.length > 0 && (freeSessions.length > 0 || showDraftTab);
  const flipDependencyKey = buildTabFlipDependencyKey(grouped, showDraftTab);

  const motion = useWorkflowTabMotion({
    workspaceId,
    workflowGroups,
    tabFissionSignal,
    flipDependencyKey,
    flipDurationMs: 300,
    ghostSlideDistancePx: 32,
  });
  const scrollDeps = `${workspaceId ?? ''}:${flipDependencyKey}:${closedTabs.length}:${closedWorkflowRuns.length}`;
  const { scrollRailRef, tabsGroupRef, scrollEdges, updateScrollEdges } =
    useTabScrollEdges(scrollDeps);

  useEffect(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const scrollTargetRunId = grouped.activeRootRunId ?? effectiveActiveRunId;
    const selector = isDraftTabActive
      ? '[data-session-tab="draft"]'
      : effectiveActiveRunId && scrollTargetRunId
        ? `[data-workflow-run-tab="${escapeAttrValue(scrollTargetRunId)}"]`
        : effectiveActiveMainSessionId
          ? `[data-session-tab="${escapeAttrValue(effectiveActiveMainSessionId)}"]`
          : null;
    if (!selector) return;
    const target = railEl.querySelector<HTMLElement>(selector);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateScrollEdges();
    }
  }, [
    effectiveActiveMainSessionId,
    effectiveActiveRunId,
    grouped.activeRootRunId,
    isDraftTabActive,
    scrollRailRef,
    updateScrollEdges,
    workspaceId,
  ]);

  if (!workspaceId) return null;

  const maskImage = getTabScrollMaskImage(scrollEdges, 20, 20);
  const newTabButton = canCreateTab ? (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      data-tab-anchor="plus"
      title="新建会话"
      aria-label="新建会话"
      onClick={onOpenDraftTab}
      className="size-7 shrink-0 rounded-xl text-secondary-foreground hover:text-foreground"
    >
      <Plus className="size-3.5" />
    </Button>
  ) : null;

  return (
    <div
      ref={motion.barRef}
      data-session-tab-bar="true"
      className="relative flex h-10 shrink-0 items-center justify-between border-b border-border pr-1.5 pl-3 select-none"
    >
      <canvas
        ref={motion.tabCanvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 size-full"
      />
      <div className="relative z-10 flex min-w-0 flex-1 items-center gap-1">
        <div
          ref={scrollRailRef}
          role="tablist"
          aria-label="会话标签页"
          onScroll={updateScrollEdges}
          style={maskImage ? { maskImage } : undefined}
          className="flex min-w-0 items-center overflow-x-auto py-1 scroll-px-5 [scrollbar-width:none]"
        >
          <div ref={tabsGroupRef} className="inline-flex shrink-0 items-center gap-1">
            {isProvisioning && freeSessions.length === 0 && workflowGroups.length === 0 ? (
              <SessionTabItem title="新会话" active isProvisioning onSelect={() => {}} />
            ) : null}
            {workflowGroups.map((group, idx) => (
              <WorkflowGroupTabCluster
                key={group.rootRun.id}
                group={group}
                workflowRunsById={effectiveRunsById}
                activeMainSessionId={effectiveActiveMainSessionId}
                isArchived={isArchived}
                canClose={canCreateTab}
                hasOtherOpenTabs={
                  workflowGroups.length > 1 || freeSessions.length > 0 || showDraftTab
                }
                hasRightOpenTabs={
                  idx < workflowGroups.length - 1 || freeSessions.length > 0 || showDraftTab
                }
                pendingUserInputsBySession={pendingUserInputsBySession}
                unreadCompletedSessionIds={unreadCompletedSessionIds}
                sideChatOpenBySession={sideChatOpenBySession}
                collapseGhost={motion.collapseGhost}
                ghostRef={motion.ghostRef}
                setRootTabRef={motion.setRootTabRef}
                setChildGroupRef={motion.setChildGroupRef}
                setChildTabRef={motion.setChildTabRef}
                onSelectWorkflowRun={onSelectWorkflowRun}
                onCloseWorkflowRun={onCloseWorkflowRun}
                onRenameWorkflowRun={onRenameWorkflowRun}
                onSaveWorkflowRunAsTemplate={onSaveWorkflowRunAsTemplate}
                onStartDraftWorkflowRun={onStartDraftWorkflowRun}
                onTogglePauseWorkflowRun={onTogglePauseWorkflowRun}
                onTerminateWorkflowRun={onTerminateWorkflowRun}
                onSelectNodeSession={(rootId, sid) =>
                  onSelectNodeSession ? onSelectNodeSession(rootId, sid) : onSelectSession(sid)
                }
                onPinNodeTab={onPinNodeTab}
                onCloseNodeTab={onCloseNodeTab}
                onRenameSession={onRenameSession}
                onToggleSideChat={onToggleSideChat}
              />
            ))}
            {showDivider ? (
              <span
                data-tab-anchor="sep"
                aria-hidden="true"
                className="mx-1 h-4 w-px shrink-0 bg-border-strong/55"
              />
            ) : null}
            {freeSessions.map((ses, idx) => (
              <div
                key={ses.id}
                data-tab-anchor={`free:${ses.id}`}
                className="flex shrink-0 items-center"
              >
                <SessionTabItem
                  title={ses.title}
                  session={ses}
                  active={effectiveActiveRunId === null && ses.id === effectiveActiveMainSessionId}
                  isArchived={isArchived}
                  isProvisioning={isProvisioning && ses.id === effectiveActiveMainSessionId}
                  isWaitingInput={Boolean(pendingUserInputsBySession[ses.id])}
                  hasUnread={Boolean(unreadCompletedSessionIds[ses.id])}
                  canClose={canCreateTab}
                  sideChatOpen={Boolean(sideChatOpenBySession[ses.id])}
                  hasOtherOpenTabs={
                    workflowGroups.length > 0 || freeSessions.length > 1 || showDraftTab
                  }
                  hasRightOpenTabs={idx < freeSessions.length - 1 || showDraftTab}
                  onSelect={() => onSelectSession(ses.id)}
                  onClose={(scope = 'single') => onCloseSession(ses.id, scope)}
                  onRename={(nextTitle) => onRenameSession(ses.id, nextTitle)}
                  onToggleSideChat={() => onToggleSideChat(ses.id)}
                  onAdoptWorkflow={onAdoptWorkflow ? () => onAdoptWorkflow(ses.id) : undefined}
                />
              </div>
            ))}
            {showDraftTab ? (
              <div data-tab-anchor="draft" className="flex shrink-0 items-center">
                <SessionTabItem
                  title="新会话"
                  isDraft
                  isArchived={isArchived}
                  active={isDraftTabActive}
                  canClose={Boolean(
                    canCreateTab && (freeSessions.length > 0 || workflowGroups.length > 0),
                  )}
                  onSelect={() => {
                    if (workspaceId && !isDraftTabActive) onOpenDraftTab();
                  }}
                  onClose={onCloseDraftTab}
                />
              </div>
            ) : null}
          </div>
        </div>
        {newTabButton}
      </div>
      <TabHistoryPopover
        closedSessions={closedTabs}
        closedWorkflowRuns={closedWorkflowRuns}
        pendingUserInputsBySession={pendingUserInputsBySession}
        onSelectHistorySession={(sid) => {
          if (!workspaceId) return;
          if (isArchived) onSelectSession(sid);
          else onReopenSession(sid);
        }}
        onSelectHistoryWorkflowRun={(runId) => {
          if (workspaceId) onSelectWorkflowRun?.(runId);
        }}
      />
    </div>
  );
}
