import { useState } from 'react';
import type { Turn } from '@izzy/shared';
import { Archive, ArchiveRestore, Copy, GitCompare, ListTodo, Workflow } from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { useWorktreeDiffStat } from '@/features/chat/WorktreeDiffBadge';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileAdoptWorkflowSheet } from './MobileAdoptWorkflowSheet';

export interface MobileWorkspaceMoreSheetProps {
  readonly open: boolean;
  readonly workspaceId: string | null;
  readonly activeSessionId: string | null;
  readonly lastTurn?: Turn;
  readonly onClose: () => void;
  readonly onArchived?: () => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
}

export function MobileWorkspaceMoreSheet({
  open,
  workspaceId,
  activeSessionId,
  lastTurn,
  onClose,
  onArchived,
  onOpenWorkflowRun,
}: MobileWorkspaceMoreSheetProps) {
  const [adoptSheetOpen, setAdoptSheetOpen] = useState(false);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const activeTaskIdsByWorkspace = useWorkbenchStore((s) => s.activeTaskIdsByWorkspace);
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const requestArchiveWorkspace = useWorkbenchStore((s) => s.requestArchiveWorkspace);
  const unarchiveWorkspace = useWorkbenchStore((s) => s.unarchiveWorkspace);

  const ws = workspaceId ? workspacesById[workspaceId] : undefined;
  const activeSession = activeSessionId ? sessionsById[activeSessionId] : undefined;
  const canAdoptWorkflow = Boolean(
    activeSession?.kind === 'primary' &&
    activeSession.status !== 'running' &&
    ws?.status === 'active' &&
    workflowOrder.length > 0,
  );
  const diffStat = useWorktreeDiffStat(ws, lastTurn, { enabled: open, refreshTrigger: open });

  const linkedTasks = workspaceId
    ? (activeTaskIdsByWorkspace[workspaceId] ?? [])
        .map((id) => tasksById[id])
        .filter((t): t is NonNullable<typeof t> => Boolean(t))
    : [];

  const handleCopySessionId = async () => {
    if (!activeSessionId) return;
    const ok = await copyTextToClipboard(activeSessionId);
    notifyToast(ok ? 'success' : 'error', ok ? '已复制' : '复制失败');
  };

  return (
    <>
      <MobileBottomSheet open={open} title="更多操作" onClose={onClose}>
        <div className="flex flex-col gap-2.5">
          {diffStat?.available ? (
            <div className="flex items-center justify-between rounded-2xl border border-border/75 bg-card px-3.5 py-2.5 text-[13px]">
              <span className="flex items-center gap-2 text-secondary-foreground">
                <GitCompare className="size-4" />
                <span>Diff</span>
              </span>
              <span className="font-mono text-[12.5px] tabular-nums">
                <span className="text-success">+{diffStat.additions}</span>{' '}
                <span className="text-destructive">-{diffStat.deletions}</span>
              </span>
            </div>
          ) : null}

          {linkedTasks.length > 0 ? (
            <div className="flex flex-col gap-1.5 rounded-2xl border border-border/75 bg-card p-3">
              <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-muted-foreground">
                <ListTodo className="size-3.5" />
                <span>关联任务</span>
              </span>
              {linkedTasks.map((t) => (
                <div key={t.id} className="truncate text-[13px] text-foreground">
                  {t.title}
                </div>
              ))}
            </div>
          ) : null}

          {canAdoptWorkflow ? (
            <Button
              type="button"
              variant="surface"
              data-mobile-adopt-workflow-btn
              onClick={() => {
                onClose();
                setAdoptSheetOpen(true);
              }}
              className="h-11 w-full justify-center gap-2 rounded-xl text-[13.5px]"
            >
              <Workflow className="size-4 text-workflow-text" />
              <span>接入工作流</span>
            </Button>
          ) : null}

          {activeSessionId ? (
            <Button
              type="button"
              variant="surface"
              onClick={() => void handleCopySessionId()}
              className="h-11 w-full justify-between rounded-xl px-3.5 text-[13px]"
            >
              <span className="font-mono text-[12px] text-secondary-foreground">
                {activeSessionId}
              </span>
              <Copy className="size-4 text-muted-foreground" />
            </Button>
          ) : null}

          {ws ? (
            ws.status === 'archived' ? (
              <Button
                type="button"
                variant="soft"
                onClick={() => {
                  void unarchiveWorkspace(ws.id);
                  onClose();
                }}
                className="h-11 w-full justify-center gap-2 rounded-xl text-[13.5px]"
              >
                <ArchiveRestore className="size-4" />
                <span>恢复工作区</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="destructive-soft"
                onClick={() => {
                  void requestArchiveWorkspace(ws.id);
                  onClose();
                  onArchived?.();
                }}
                className="h-11 w-full justify-center gap-2 rounded-xl text-[13.5px]"
              >
                <Archive className="size-4" />
                <span>归档工作区</span>
              </Button>
            )
          ) : null}
        </div>
      </MobileBottomSheet>
      <MobileAdoptWorkflowSheet
        open={adoptSheetOpen}
        sessionId={activeSessionId}
        onClose={() => setAdoptSheetOpen(false)}
        onAdopted={(run) => onOpenWorkflowRun?.(run.workspaceId, run.id)}
      />
    </>
  );
}
