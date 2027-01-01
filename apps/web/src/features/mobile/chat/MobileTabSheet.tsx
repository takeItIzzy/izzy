import { useMemo, useState } from 'react';
import type { Session } from '@izzy/shared';
import { Check, GitCommitHorizontal, Pin, Plus, RotateCcw, Workflow, X } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  buildTabHistoryItems,
  selectClosedWorkflowRuns,
} from '@/features/chat/tabs/TabHistoryPopover';
import { getWorkflowRunTabIconClass } from '@/features/chat/tabs/WorkflowRunTabItem';
import {
  getCollapsedBadgeClass,
  resolveNodeTabLabel,
  selectGroupedWorkspaceTabs,
  type WorkflowTabGroupClientState,
} from '@/features/workflows/workflowTabGrouping';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

export interface MobileTabSheetProps {
  readonly open: boolean;
  readonly workspaceId: string | null;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly onClose: () => void;
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly onSelectNodeSession?: (
    workspaceId: string,
    rootRunId: string,
    sessionId: string,
  ) => void;
  readonly onPinNodeTab?: (workspaceId: string, rootRunId: string, sessionId: string) => void;
  readonly onCloseNodeTab?: (workspaceId: string, rootRunId: string, sessionId: string) => void;
}

export function MobileTabSheet({
  open,
  workspaceId,
  onOpenWorkflowRun,
  onClose,
  workflowTabGroupByRoot,
  onSelectNodeSession,
  onPinNodeTab,
  onCloseNodeTab,
}: MobileTabSheetProps) {
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const workflowRunIdsByWorkspace = useWorkbenchStore((s) => s.workflowRunIdsByWorkspace);
  const openWorkflowRunTabsByWorkspace = useWorkbenchStore((s) => s.openWorkflowRunTabsByWorkspace);
  const activeWorkflowRunIdByWorkspace = useWorkbenchStore((s) => s.activeWorkflowRunIdByWorkspace);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowTabGroupByWorkspace = useWorkbenchStore((s) => s.workflowTabGroupByWorkspace);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const unreadCompletedSessionIds = useWorkbenchStore((s) => s.unreadCompletedSessionIds);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const openWorkflowNodeSessionPreview = useWorkbenchStore((s) => s.openWorkflowNodeSessionPreview);
  const pinWorkflowNodeTab = useWorkbenchStore((s) => s.pinWorkflowNodeTab);
  const closeWorkflowNodeGroupTab = useWorkbenchStore((s) => s.closeWorkflowNodeGroupTab);
  const openDraftTab = useWorkbenchStore((s) => s.openDraftTab);
  const closeSessionTab = useWorkbenchStore((s) => s.closeSessionTab);
  const reopenSessionTab = useWorkbenchStore((s) => s.reopenSessionTab);
  const renameWorkspace = useWorkbenchStore((s) => s.renameWorkspace);
  const selectWorkflowRunTab = useWorkbenchStore((s) => s.selectWorkflowRunTab);

  const ws = workspaceId ? workspacesById[workspaceId] : undefined;
  const isArchived = ws?.status === 'archived';
  const [titleDraft, setTitleDraft] = useState(ws?.title ?? '');
  const [prevWsTitle, setPrevWsTitle] = useState(ws?.title ?? '');
  if ((ws?.title ?? '') !== prevWsTitle) {
    setPrevWsTitle(ws?.title ?? '');
    setTitleDraft(ws?.title ?? '');
  }

  const closedTabs = useMemo(() => {
    if (!workspaceId) return [] as Session[];
    return (primarySessionIdsByWorkspace[workspaceId] ?? EMPTY_IDS)
      .map((id) => sessionsById[id])
      .filter((s): s is Session => Boolean(s && s.closedAt !== undefined))
      .sort((a, b) => (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt));
  }, [primarySessionIdsByWorkspace, sessionsById, workspaceId]);

  const openRunIds = workspaceId
    ? (openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS)
    : EMPTY_IDS;
  const activeRunId = onOpenWorkflowRun
    ? null
    : workspaceId
      ? (activeWorkflowRunIdByWorkspace[workspaceId] ?? null)
      : null;
  const effectiveGroupByRoot =
    workflowTabGroupByRoot ?? (workspaceId ? workflowTabGroupByWorkspace[workspaceId] : undefined);
  const effectiveGroupByWorkspace =
    workflowTabGroupByRoot && workspaceId
      ? { ...workflowTabGroupByWorkspace, [workspaceId]: workflowTabGroupByRoot }
      : workflowTabGroupByWorkspace;
  const activeSessionId = resolveActiveMainSessionId({
    workspaceId,
    workspacesById,
    sessionsById,
    primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace,
    workflowTabGroupByWorkspace: effectiveGroupByWorkspace,
  });

  const grouped = useMemo(
    () =>
      selectGroupedWorkspaceTabs({
        workspaceId,
        sessionsById,
        primarySessionIds: workspaceId ? primarySessionIdsByWorkspace[workspaceId] : undefined,
        workflowRunsById,
        openWorkflowRunIds: openRunIds,
        workflowTabGroupByRoot: effectiveGroupByRoot,
        activeWorkflowRunId: activeRunId,
        activeMainSessionId: activeSessionId,
        pendingUserInputsBySession,
        unreadCompletedSessionIds,
      }),
    [
      activeRunId,
      activeSessionId,
      effectiveGroupByRoot,
      openRunIds,
      pendingUserInputsBySession,
      primarySessionIdsByWorkspace,
      sessionsById,
      unreadCompletedSessionIds,
      workflowRunsById,
      workspaceId,
    ],
  );

  const closedHistoryItems = useMemo(() => {
    if (!workspaceId) return [];
    const closedRuns = selectClosedWorkflowRuns(
      workflowRunIdsByWorkspace[workspaceId] ?? EMPTY_IDS,
      openRunIds,
      workflowRunsById,
    );
    return buildTabHistoryItems(closedTabs, closedRuns);
  }, [closedTabs, openRunIds, workflowRunIdsByWorkspace, workflowRunsById, workspaceId]);

  const { workflowGroups, freeSessions } = grouped;
  const effectiveActiveRunId = grouped.activeWorkflowRunId;
  const effectiveActiveSessionId = grouped.activeMainSessionId;
  const canCloseFree = !isArchived && freeSessions.length + workflowGroups.length > 1;

  return (
    <MobileBottomSheet open={open} title="会话列表" onClose={onClose}>
      <div className="flex flex-col gap-3">
        {ws ? (
          <div className="flex items-center gap-2">
            <Input
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              aria-label="工作区标题"
              className="h-10 flex-1 rounded-xl bg-card text-[16px]"
            />
            <Button
              type="button"
              variant="soft"
              size="sm"
              disabled={!titleDraft.trim() || titleDraft.trim() === ws.title}
              onClick={() => void renameWorkspace(ws.id, titleDraft.trim())}
              className="h-10 shrink-0 rounded-xl px-3"
            >
              <Check className="size-4" />
            </Button>
          </div>
        ) : null}

        {workspaceId && !isArchived ? (
          <Button
            type="button"
            variant="surface"
            onClick={() => {
              openDraftTab(workspaceId);
              onClose();
            }}
            className="h-11 w-full justify-center gap-1.5 rounded-xl text-[13.5px] font-medium"
          >
            <Plus className="size-4" />
            <span>新建对话</span>
          </Button>
        ) : null}

        {workflowGroups.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {workflowGroups.map((group) => {
              const { rootRun, orderedChildSessions, previewSession } = group;
              const isRootActive = group.isRootTabActive;

              return (
                <div
                  key={rootRun.id}
                  data-mobile-sheet-group={rootRun.id}
                  className="flex flex-col gap-1 rounded-2xl border border-border/65 bg-card/75 p-1.5"
                >
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (workspaceId) {
                        if (onOpenWorkflowRun) onOpenWorkflowRun(workspaceId, rootRun.id);
                        else selectWorkflowRunTab(workspaceId, rootRun.id);
                      }
                      onClose();
                    }}
                    className={cn(
                      'h-9 w-full justify-between rounded-xl px-2.5 text-[13px]',
                      isRootActive
                        ? 'bg-primary-soft/50 font-semibold text-foreground'
                        : 'font-medium text-secondary-foreground',
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <Workflow
                        className={cn(
                          'size-4 shrink-0',
                          getWorkflowRunTabIconClass(rootRun.status),
                        )}
                      />
                      <span className="truncate">{rootRun.name}</span>
                    </span>
                    {orderedChildSessions.length > 0 ? (
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums',
                          getCollapsedBadgeClass(group.aggregateAttention),
                        )}
                      >
                        {orderedChildSessions.length}
                      </span>
                    ) : null}
                  </Button>

                  {orderedChildSessions.length > 0 ? (
                    <div className="flex flex-col gap-1 pl-3">
                      {orderedChildSessions.map((ses) => {
                        const isPreview = previewSession?.id === ses.id;
                        const isActive = !isRootActive && ses.id === effectiveActiveSessionId;
                        const isWaiting = Boolean(pendingUserInputsBySession[ses.id]);
                        const isRunning = ses.status === 'running';
                        const isUnread = Boolean(unreadCompletedSessionIds[ses.id]);
                        const label = resolveNodeTabLabel(ses, workflowRunsById);

                        return (
                          <div
                            key={ses.id}
                            data-preview={isPreview ? 'true' : 'false'}
                            className={cn(
                              'flex items-center gap-1 rounded-xl px-1',
                              isPreview
                                ? isActive
                                  ? 'border border-dashed border-primary/50 bg-primary-soft/35'
                                  : 'border border-dashed border-border-strong/65'
                                : isActive
                                  ? 'border border-primary/40 bg-primary-soft/50'
                                  : 'bg-transparent',
                            )}
                          >
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => {
                                if (workspaceId) {
                                  if (onSelectNodeSession) {
                                    onSelectNodeSession(workspaceId, rootRun.id, ses.id);
                                  } else {
                                    openWorkflowNodeSessionPreview(ses.id);
                                  }
                                }
                                onClose();
                              }}
                              className="h-8 min-w-0 flex-1 justify-start gap-2 rounded-xl px-2 text-[12px] hover:bg-transparent"
                            >
                              <GitCommitHorizontal
                                className={cn(
                                  'size-3.5 shrink-0',
                                  isWaiting
                                    ? 'text-warning'
                                    : isRunning
                                      ? 'animate-pulse text-primary'
                                      : isUnread
                                        ? 'text-success'
                                        : 'text-workflow-text',
                                )}
                              />
                              <span className="truncate">
                                {label.prefix ? (
                                  <span className="mr-1 text-muted-foreground">
                                    {label.prefix} ·
                                  </span>
                                ) : null}
                                {label.title}
                              </span>
                            </Button>

                            {isPreview && !isArchived ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label="固定标签页"
                                onClick={() => {
                                  if (!workspaceId) return;
                                  if (onPinNodeTab) onPinNodeTab(workspaceId, rootRun.id, ses.id);
                                  else void pinWorkflowNodeTab(workspaceId, rootRun.id, ses.id);
                                }}
                                className="size-6 rounded-md text-muted-foreground hover:text-primary-text"
                              >
                                <Pin className="size-3" />
                              </Button>
                            ) : null}

                            {!isArchived ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`关闭 ${ses.title}`}
                                onClick={() => {
                                  if (!workspaceId) return;
                                  if (onCloseNodeTab) {
                                    onCloseNodeTab(workspaceId, rootRun.id, ses.id);
                                  } else {
                                    void closeWorkflowNodeGroupTab(workspaceId, rootRun.id, ses.id);
                                  }
                                }}
                                className="size-6 rounded-md text-muted-foreground hover:text-foreground"
                              >
                                <X className="size-3" />
                              </Button>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {workflowGroups.length > 0 && freeSessions.length > 0 ? (
          <div className="h-px bg-border/65" />
        ) : null}

        {freeSessions.length > 0 ? (
          <div className="flex flex-col gap-1">
            {freeSessions.map((s) => {
              const active = effectiveActiveRunId === null && s.id === effectiveActiveSessionId;
              const waiting = Boolean(pendingUserInputsBySession[s.id]);
              const running = s.status === 'running';
              return (
                <div
                  key={s.id}
                  className={cn(
                    'flex items-center gap-1 rounded-xl border px-2 py-1',
                    active ? 'border-primary/40 bg-primary-soft/50' : 'border-border/70 bg-card',
                  )}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      if (workspaceId) void selectSessionTab(workspaceId, s.id);
                      onClose();
                    }}
                    className="h-9 min-w-0 flex-1 justify-start gap-2 rounded-lg px-2 text-[13px] font-medium"
                  >
                    {waiting ? (
                      <span className="size-1.5 shrink-0 rounded-full bg-warning" />
                    ) : running ? (
                      <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                    ) : null}
                    <span className="truncate">{s.title}</span>
                  </Button>
                  {canCloseFree ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`关闭 ${s.title}`}
                      onClick={() => void closeSessionTab(s.id, 'single')}
                      className="size-8 shrink-0 text-muted-foreground"
                    >
                      <X className="size-3.5" />
                    </Button>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        {closedHistoryItems.length > 0 ? (
          <div className="flex flex-col gap-1.5 pt-1">
            <span className="px-1 text-[11.5px] font-medium text-muted-foreground">已关闭</span>
            {closedHistoryItems.map((item) => {
              if (item.kind === 'workflow_run') {
                const { run } = item;
                return (
                  <Button
                    key={`wf:${run.id}`}
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      if (workspaceId) {
                        if (onOpenWorkflowRun) onOpenWorkflowRun(workspaceId, run.id);
                        else selectWorkflowRunTab(workspaceId, run.id);
                      }
                      onClose();
                    }}
                    className="h-10 w-full justify-between gap-2 rounded-xl border border-dashed border-border px-3 text-[13px] font-normal text-secondary-foreground"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                      <Workflow
                        className={cn('size-3.5 shrink-0', getWorkflowRunTabIconClass(run.status))}
                      />
                      <span className="truncate">{run.name}</span>
                    </span>
                    <RotateCcw className="size-3.5 shrink-0 text-muted-foreground" />
                  </Button>
                );
              }
              const s = item.session;
              return (
                <Button
                  key={`ses:${s.id}`}
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    if (isArchived) {
                      if (workspaceId) void selectSessionTab(workspaceId, s.id);
                    } else {
                      void reopenSessionTab(s.id);
                    }
                    onClose();
                  }}
                  className="h-10 w-full justify-between rounded-xl border border-dashed border-border px-3 text-[13px] font-normal text-secondary-foreground"
                >
                  <span className="truncate">{s.title}</span>
                  <RotateCcw className="size-3.5 shrink-0 text-muted-foreground" />
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>
    </MobileBottomSheet>
  );
}
