import { useMemo, useState } from 'react';
import type { Session, WorkflowRun } from '@izzy/shared';
import { Check, GitCommitHorizontal, Plus, RotateCcw, Workflow, X } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  buildTabHistoryItems,
  selectClosedWorkflowRuns,
} from '@/features/chat/tabs/TabHistoryPopover';
import { getWorkflowRunTabIconClass } from '@/features/chat/tabs/WorkflowRunTabItem';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_IDS: readonly string[] = [];

export interface MobileTabSheetProps {
  readonly open: boolean;
  readonly workspaceId: string | null;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
  readonly onClose: () => void;
}

export function MobileTabSheet({
  open,
  workspaceId,
  onOpenWorkflowRun,
  onClose,
}: MobileTabSheetProps) {
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const workflowRunIdsByWorkspace = useWorkbenchStore((s) => s.workflowRunIdsByWorkspace);
  const openWorkflowRunTabsByWorkspace = useWorkbenchStore((s) => s.openWorkflowRunTabsByWorkspace);
  const activeWorkflowRunIdByWorkspace = useWorkbenchStore((s) => s.activeWorkflowRunIdByWorkspace);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const selectSessionTab = useWorkbenchStore((s) => s.selectSessionTab);
  const openDraftTab = useWorkbenchStore((s) => s.openDraftTab);
  const closeSessionTab = useWorkbenchStore((s) => s.closeSessionTab);
  const reopenSessionTab = useWorkbenchStore((s) => s.reopenSessionTab);
  const renameWorkspace = useWorkbenchStore((s) => s.renameWorkspace);
  const selectWorkflowRunTab = useWorkbenchStore((s) => s.selectWorkflowRunTab);

  const ws = workspaceId ? workspacesById[workspaceId] : undefined;
  const [titleDraft, setTitleDraft] = useState(ws?.title ?? '');
  const [prevWsTitle, setPrevWsTitle] = useState(ws?.title ?? '');
  if ((ws?.title ?? '') !== prevWsTitle) {
    setPrevWsTitle(ws?.title ?? '');
    setTitleDraft(ws?.title ?? '');
  }

  const { openTabs, closedTabs } = useMemo(() => {
    if (!workspaceId) return { openTabs: [] as Session[], closedTabs: [] as Session[] };
    const ids = primarySessionIdsByWorkspace[workspaceId] ?? EMPTY_IDS;
    const opened: Session[] = [];
    const closed: Session[] = [];
    for (const id of ids) {
      const s = sessionsById[id];
      if (!s) continue;
      if (s.closedAt === undefined) opened.push(s);
      else closed.push(s);
    }
    const nodeTabs = Object.values(sessionsById)
      .filter(
        (s) =>
          s.workspaceId === workspaceId && s.kind === 'workflow_node' && s.closedAt === undefined,
      )
      .sort((a, b) => a.openedAt - b.openedAt || a.createdAt - b.createdAt);
    closed.sort((a, b) => (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt));
    return { openTabs: [...nodeTabs, ...opened], closedTabs: closed };
  }, [primarySessionIdsByWorkspace, sessionsById, workspaceId]);

  const openRuns = useMemo(() => {
    if (!workspaceId) return [] as WorkflowRun[];
    return (openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS)
      .map((id) => workflowRunsById[id])
      .filter((r): r is WorkflowRun => Boolean(r));
  }, [openWorkflowRunTabsByWorkspace, workflowRunsById, workspaceId]);

  const closedHistoryItems = useMemo(() => {
    if (!workspaceId) return [];
    const closedRuns = selectClosedWorkflowRuns(
      workflowRunIdsByWorkspace[workspaceId] ?? EMPTY_IDS,
      openWorkflowRunTabsByWorkspace[workspaceId] ?? EMPTY_IDS,
      workflowRunsById,
    );
    return buildTabHistoryItems(closedTabs, closedRuns);
  }, [
    closedTabs,
    openWorkflowRunTabsByWorkspace,
    workflowRunIdsByWorkspace,
    workflowRunsById,
    workspaceId,
  ]);

  const activeRunId = onOpenWorkflowRun
    ? null
    : workspaceId
      ? (activeWorkflowRunIdByWorkspace[workspaceId] ?? null)
      : null;
  const activeSessionId = workspaceId
    ? (activeSessionIdByWorkspace[workspaceId] ?? openTabs[0]?.id ?? null)
    : null;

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

        {workspaceId ? (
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

        <div className="flex flex-col gap-1">
          {openTabs.map((s) => {
            const active = !activeRunId && s.id === activeSessionId;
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
                  {s.kind === 'workflow_node' ? (
                    <GitCommitHorizontal
                      className={cn(
                        'size-3.5 shrink-0',
                        waiting ? 'text-warning' : running ? 'text-primary' : 'text-workflow-text',
                      )}
                    />
                  ) : waiting ? (
                    <span className="size-1.5 shrink-0 rounded-full bg-warning" />
                  ) : running ? (
                    <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary" />
                  ) : null}
                  <span className="truncate">{s.title}</span>
                </Button>
                {openTabs.length > 1 ? (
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

          {openRuns.map((wf) => (
            <Button
              key={wf.id}
              type="button"
              variant={activeRunId === wf.id ? 'soft' : 'surface'}
              onClick={() => {
                if (workspaceId) {
                  if (onOpenWorkflowRun) onOpenWorkflowRun(workspaceId, wf.id);
                  else selectWorkflowRunTab(workspaceId, wf.id);
                }
                onClose();
              }}
              className="h-11 w-full justify-start gap-2 rounded-xl px-4 text-[13px] font-medium"
            >
              <Workflow className={cn('size-4 shrink-0', getWorkflowRunTabIconClass(wf.status))} />
              <span className="truncate">{wf.name}</span>
            </Button>
          ))}
        </div>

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
                    if (ws?.status === 'archived') {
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
