import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Session, TabCloseScope } from '@izzy/shared';
import { Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { WorkflowRun } from '@/store/workflowStoreTypes';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { requestMainComposerFocus } from '../composerFocusSignal';
import { SessionTabItem } from './SessionTabItem';
import { selectClosedWorkflowRuns, TabHistoryPopover } from './TabHistoryPopover';
import { WorkflowRunTabItem } from './WorkflowRunTabItem';

const EMPTY_IDS: readonly string[] = [];

export function partitionWorkspacePrimarySessions(
  orderedIds: readonly string[],
  sessionsById: Readonly<Record<string, Session>>,
): { readonly openTabs: Session[]; readonly closedTabs: Session[] } {
  const openTabs: Session[] = [];
  const closedTabs: Session[] = [];
  for (const id of orderedIds) {
    const ses = sessionsById[id];
    if (!ses || ses.kind !== 'primary') continue;
    if (ses.closedAt === undefined) {
      openTabs.push(ses);
    } else {
      closedTabs.push(ses);
    }
  }
  closedTabs.sort((a, b) => (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt));
  return { openTabs, closedTabs };
}

export function computeTabScrollEdges(metrics: {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
}): { readonly left: boolean; readonly right: boolean } {
  const maxScroll = metrics.scrollWidth - metrics.clientWidth;
  if (maxScroll <= 1) {
    return { left: false, right: false };
  }
  return {
    left: metrics.scrollLeft > 1,
    right: metrics.scrollLeft < maxScroll - 1,
  };
}

function getTabScrollMaskImage(edges: {
  readonly left: boolean;
  readonly right: boolean;
}): string | undefined {
  if (edges.left && edges.right) {
    return 'linear-gradient(to right, transparent, black 20px, black calc(100% - 20px), transparent)';
  }
  if (edges.left) {
    return 'linear-gradient(to right, transparent, black 20px)';
  }
  if (edges.right) {
    return 'linear-gradient(to right, black calc(100% - 20px), transparent)';
  }
  return undefined;
}

export function SessionTabBar() {
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const draftTabByWorkspace = useWorkbenchStore((s) => s.draftTabByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const sideChatOpenBySession = useWorkbenchStore((s) => s.sideChatOpenBySession);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const openDraftTab = useWorkbenchStore((s) => s.openDraftTab);
  const closeDraftTab = useWorkbenchStore((s) => s.closeDraftTab);
  const closeSessionTab = useWorkbenchStore((s) => s.closeSessionTab);
  const reopenSessionTab = useWorkbenchStore((s) => s.reopenSessionTab);
  const renameSession = useWorkbenchStore((s) => s.renameSession);
  const toggleTabSideChat = useWorkbenchStore((s) => s.toggleTabSideChat);
  const workflowRunIdsByWorkspace = useWorkbenchStore((s) => s.workflowRunIdsByWorkspace);
  const openWorkflowRunTabsByWorkspace = useWorkbenchStore((s) => s.openWorkflowRunTabsByWorkspace);
  const activeWorkflowRunIdByWorkspace = useWorkbenchStore((s) => s.activeWorkflowRunIdByWorkspace);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const selectWorkflowRunTab = useWorkbenchStore((s) => s.selectWorkflowRunTab);
  const closeWorkflowRunTab = useWorkbenchStore((s) => s.closeWorkflowRunTab);
  const renameWorkflowRun = useWorkbenchStore((s) => s.renameWorkflowRun);
  const saveWorkflowRunAsTemplate = useWorkbenchStore((s) => s.saveWorkflowRunAsTemplate);
  const startDraftWorkflowRun = useWorkbenchStore((s) => s.startDraftWorkflowRun);
  const togglePauseWorkflowRun = useWorkbenchStore((s) => s.togglePauseWorkflowRun);
  const terminateWorkflowRun = useWorkbenchStore((s) => s.terminateWorkflowRun);
  const openAdoptWorkflowDialog = useWorkbenchStore((s) => s.openAdoptWorkflowDialog);

  const workspace = activeWorkspaceId ? workspacesById[activeWorkspaceId] : undefined;
  const openWorkflowRuns = useMemo(() => {
    if (!workspace) return [] as WorkflowRun[];
    const ids = openWorkflowRunTabsByWorkspace[workspace.id] ?? EMPTY_IDS;
    return ids.map((id) => workflowRunsById[id]).filter((r): r is WorkflowRun => Boolean(r));
  }, [workspace, openWorkflowRunTabsByWorkspace, workflowRunsById]);
  const closedWorkflowRuns = useMemo(() => {
    if (!workspace) return [] as WorkflowRun[];
    return selectClosedWorkflowRuns(
      workflowRunIdsByWorkspace[workspace.id] ?? EMPTY_IDS,
      openWorkflowRunTabsByWorkspace[workspace.id] ?? EMPTY_IDS,
      workflowRunsById,
    );
  }, [workspace, workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace, workflowRunsById]);
  const activeWorkflowRunId = workspace
    ? (activeWorkflowRunIdByWorkspace[workspace.id] ?? null)
    : null;
  const { openTabs, closedTabs } = useMemo(() => {
    if (!workspace) return { openTabs: [] as Session[], closedTabs: [] as Session[] };
    const ids = primarySessionIdsByWorkspace[workspace.id] ?? EMPTY_IDS;
    const base = partitionWorkspacePrimarySessions(ids, sessionsById);
    const nodeTabs = Object.values(sessionsById)
      .filter(
        (s) =>
          s.workspaceId === workspace.id && s.kind === 'workflow_node' && s.closedAt === undefined,
      )
      .sort((a, b) => a.openedAt - b.openedAt || a.createdAt - b.createdAt);
    return { openTabs: [...nodeTabs, ...base.openTabs], closedTabs: base.closedTabs };
  }, [workspace, primarySessionIdsByWorkspace, sessionsById]);

  const draftTab = workspace ? draftTabByWorkspace[workspace.id] : undefined;
  const activeMainSessionId = resolveActiveMainSessionId({
    workspaceId: workspace?.id ?? null,
    workspacesById,
    sessionsById,
    primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace,
  });

  const isActiveCreationJob = Boolean(
    workspaceCreationJob &&
    ((workspaceCreationJob.workspaceId === null && activeWorkspaceId === null) ||
      (workspaceCreationJob.workspaceId !== null &&
        workspaceCreationJob.workspaceId === activeWorkspaceId)),
  );

  if (!workspace && !isActiveCreationJob) {
    return null;
  }

  return (
    <SessionTabBarView
      workspaceId={workspace?.id ?? null}
      isArchived={workspace?.status === 'archived'}
      isProvisioning={isActiveCreationJob}
      openTabs={openTabs}
      closedTabs={closedTabs}
      closedWorkflowRuns={closedWorkflowRuns}
      workflowRuns={openWorkflowRuns}
      activeWorkflowRunId={activeWorkflowRunId}
      activeMainSessionId={activeWorkflowRunId ? null : activeMainSessionId}
      draftTabOpen={Boolean(draftTab?.open)}
      pendingUserInputsBySession={pendingUserInputsBySession}
      unreadCompletedSessionIds={unreadCompletedSessionIds}
      sideChatOpenBySession={sideChatOpenBySession}
      onSelectWorkflowRun={(runId) => {
        if (workspace) selectWorkflowRunTab(workspace.id, runId);
      }}
      onCloseWorkflowRun={(runId, scope = 'single') => {
        if (workspace) void closeWorkflowRunTab(workspace.id, runId, scope);
      }}
      onRenameWorkflowRun={(runId, name) => void renameWorkflowRun(runId, name)}
      onSaveWorkflowRunAsTemplate={(runId) => void saveWorkflowRunAsTemplate(runId)}
      onStartDraftWorkflowRun={(runId) => void startDraftWorkflowRun(runId)}
      onTogglePauseWorkflowRun={(runId) => void togglePauseWorkflowRun(runId)}
      onTerminateWorkflowRun={(runId) => void terminateWorkflowRun(runId)}
      onAdoptWorkflow={openAdoptWorkflowDialog}
      onSelectSession={(sessionId) => {
        if (workspace) void selectSessionTab(workspace.id, sessionId);
      }}
      onOpenDraftTab={() => {
        if (!workspace) return;
        openDraftTab(workspace.id);
        requestMainComposerFocus();
      }}
      onCloseDraftTab={() => {
        if (workspace) closeDraftTab(workspace.id);
      }}
      onCloseSession={(sessionId, scope) => void closeSessionTab(sessionId, scope)}
      onReopenSession={(sessionId) => void reopenSessionTab(sessionId)}
      onRenameSession={(sessionId, title) => void renameSession(sessionId, title)}
      onToggleSideChat={(sessionId) => {
        if (workspace) void toggleTabSideChat(sessionId);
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
  readonly onOpenDraftTab: () => void;
  readonly onCloseDraftTab: () => void;
  readonly onCloseSession: (sessionId: string, scope: TabCloseScope) => void;
  readonly onReopenSession: (sessionId: string) => void;
  readonly onRenameSession: (sessionId: string, title: string) => void;
  readonly onToggleSideChat: (sessionId: string) => void;
}

export function SessionTabBarView({
  workspaceId,
  isArchived,
  isProvisioning = false,
  openTabs,
  closedTabs,
  closedWorkflowRuns = [],
  workflowRuns = [],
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
  onOpenDraftTab,
  onCloseDraftTab,
  onCloseSession,
  onReopenSession,
  onRenameSession,
  onToggleSideChat,
}: SessionTabBarViewProps) {
  const canCreateTab = Boolean(workspaceId && !isArchived && !isProvisioning);
  const showDraftTab = Boolean(
    !isProvisioning &&
    workspaceId &&
    !isArchived &&
    (draftTabOpen ||
      (openTabs.length === 0 && workflowRuns.length === 0) ||
      (activeMainSessionId === null && activeWorkflowRunId === null)),
  );
  const isDraftTabActive = activeMainSessionId === null && activeWorkflowRunId === null;

  const scrollRailRef = useRef<HTMLDivElement>(null);
  const tabsGroupRef = useRef<HTMLDivElement>(null);
  const [scrollEdges, setScrollEdges] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const updateScrollEdges = useCallback(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const next = computeTabScrollEdges({
      scrollLeft: railEl.scrollLeft,
      clientWidth: railEl.clientWidth,
      scrollWidth: railEl.scrollWidth,
    });
    setScrollEdges((prev) => (prev.left === next.left && prev.right === next.right ? prev : next));
  }, []);

  useEffect(() => {
    let rafId: number | null = null;
    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        updateScrollEdges();
      });
    };

    updateScrollEdges();
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
      };
    }

    const observer = new ResizeObserver(schedule);
    if (scrollRailRef.current) observer.observe(scrollRailRef.current);
    if (tabsGroupRef.current) observer.observe(tabsGroupRef.current);

    return () => {
      observer.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [
    updateScrollEdges,
    workflowRuns.length,
    openTabs.length,
    showDraftTab,
    closedTabs.length,
    closedWorkflowRuns.length,
    workspaceId,
  ]);

  useEffect(() => {
    const railEl = scrollRailRef.current;
    if (!railEl) return;
    const selector = isDraftTabActive
      ? '[data-session-tab="draft"]'
      : activeWorkflowRunId
        ? `[data-workflow-run-tab="${CSS.escape(activeWorkflowRunId)}"]`
        : activeMainSessionId
          ? `[data-session-tab="${CSS.escape(activeMainSessionId)}"]`
          : null;
    if (!selector) return;
    const target = railEl.querySelector<HTMLElement>(selector);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateScrollEdges();
    }
  }, [workspaceId, activeWorkflowRunId, activeMainSessionId, isDraftTabActive, updateScrollEdges]);

  if (!workspaceId) {
    return null;
  }

  const newTabButton = canCreateTab ? (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      title="新建会话"
      aria-label="新建会话"
      onClick={onOpenDraftTab}
      className="size-7 shrink-0 rounded-xl text-secondary-foreground hover:text-foreground"
    >
      <Plus className="size-3.5" />
    </Button>
  ) : null;

  const maskImage = getTabScrollMaskImage(scrollEdges);

  return (
    <div
      data-session-tab-bar="true"
      className="flex h-10 shrink-0 items-center justify-between border-b border-border pr-1.5 pl-3 select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <div
          ref={scrollRailRef}
          role="tablist"
          aria-label="会话标签页"
          onScroll={updateScrollEdges}
          style={maskImage ? { maskImage } : undefined}
          className={cn(
            'flex min-w-0 items-center overflow-x-auto py-1 scroll-px-5 [scrollbar-width:none]',
          )}
        >
          <div ref={tabsGroupRef} className="inline-flex shrink-0 items-center gap-1">
            {isProvisioning && openTabs.length === 0 ? (
              <SessionTabItem title="新会话" active isProvisioning onSelect={() => {}} />
            ) : null}

            {workflowRuns.map((run, idx) => (
              <WorkflowRunTabItem
                key={run.id}
                run={run}
                active={run.id === activeWorkflowRunId}
                isArchived={isArchived}
                canClose={canCreateTab}
                hasOtherOpenTabs={workflowRuns.length > 1 || openTabs.length > 0 || showDraftTab}
                hasRightOpenTabs={
                  idx < workflowRuns.length - 1 || openTabs.length > 0 || showDraftTab
                }
                onSelect={() => onSelectWorkflowRun?.(run.id)}
                onClose={
                  onCloseWorkflowRun
                    ? (scope = 'single') => onCloseWorkflowRun(run.id, scope)
                    : undefined
                }
                onRename={
                  onRenameWorkflowRun ? (name) => onRenameWorkflowRun(run.id, name) : undefined
                }
                onSaveAsTemplate={
                  onSaveWorkflowRunAsTemplate
                    ? () => onSaveWorkflowRunAsTemplate(run.id)
                    : undefined
                }
                onStartRun={
                  onStartDraftWorkflowRun ? () => onStartDraftWorkflowRun(run.id) : undefined
                }
                onTogglePause={
                  onTogglePauseWorkflowRun ? () => onTogglePauseWorkflowRun(run.id) : undefined
                }
                onTerminate={
                  onTerminateWorkflowRun ? () => onTerminateWorkflowRun(run.id) : undefined
                }
              />
            ))}

            {openTabs.map((ses, idx) => (
              <SessionTabItem
                key={ses.id}
                title={ses.title}
                session={ses}
                active={ses.id === activeMainSessionId}
                isArchived={isArchived}
                isProvisioning={isProvisioning && ses.id === activeMainSessionId}
                isWaitingInput={Boolean(pendingUserInputsBySession[ses.id])}
                hasUnread={Boolean(unreadCompletedSessionIds[ses.id])}
                canClose={canCreateTab}
                sideChatOpen={Boolean(sideChatOpenBySession[ses.id])}
                hasOtherOpenTabs={workflowRuns.length > 0 || openTabs.length > 1 || showDraftTab}
                hasRightOpenTabs={idx < openTabs.length - 1 || showDraftTab}
                onSelect={() => onSelectSession(ses.id)}
                onClose={(scope = 'single') => onCloseSession(ses.id, scope)}
                onRename={(nextTitle) => onRenameSession(ses.id, nextTitle)}
                onToggleSideChat={() => onToggleSideChat(ses.id)}
                onAdoptWorkflow={onAdoptWorkflow ? () => onAdoptWorkflow(ses.id) : undefined}
              />
            ))}

            {showDraftTab ? (
              <SessionTabItem
                title="新会话"
                isDraft
                isArchived={isArchived}
                active={isDraftTabActive}
                canClose={Boolean(canCreateTab && (openTabs.length > 0 || workflowRuns.length > 0))}
                onSelect={() => {
                  if (workspaceId && !isDraftTabActive) {
                    onOpenDraftTab();
                  }
                }}
                onClose={onCloseDraftTab}
              />
            ) : null}
          </div>
        </div>

        {newTabButton}
      </div>

      <TabHistoryPopover
        closedSessions={closedTabs}
        closedWorkflowRuns={closedWorkflowRuns}
        pendingUserInputsBySession={pendingUserInputsBySession}
        onSelectHistorySession={(sessionId) => {
          if (!workspaceId) return;
          if (isArchived) {
            onSelectSession(sessionId);
          } else {
            onReopenSession(sessionId);
          }
        }}
        onSelectHistoryWorkflowRun={(runId) => {
          if (workspaceId) onSelectWorkflowRun?.(runId);
        }}
      />
    </div>
  );
}
