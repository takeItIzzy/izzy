import { useState } from 'react';
import type { Workspace } from '@izzy/shared';
import { Archive, ArchiveRestore, Folder, FolderGit2, Loader2, TerminalSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { selectWorkspaceUnreadShareComments } from '@/store/shareStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface WorkspaceRowProps {
  workspace: Workspace;
  isSelected: boolean;
  directoryLabel?: string;
  onSelect: () => void;
}

export function WorkspaceRow({
  workspace,
  isSelected,
  directoryLabel,
  onSelect,
}: WorkspaceRowProps) {
  const [editing, setEditing] = useState(false);
  const [draftTitle, setDraftTitle] = useState(workspace.title);

  const workspaceCreationJob = useWorkbenchStore((s) => s.workspaceCreationJob);
  const isProvisioning =
    workspace.id === '__provisioning__' || workspaceCreationJob?.workspaceId === workspace.id;
  const isWaitingInput = useWorkbenchStore(
    (s) =>
      Object.keys(s.pendingUserInputsBySession).some(
        (sid) => s.sessionsById[sid]?.workspaceId === workspace.id,
      ) ||
      (s.workflowRunIdsByWorkspace[workspace.id] ?? []).some((rid) => {
        const st = s.workflowRunsById[rid]?.status;
        return st === 'waiting_input' || st === 'paused_limit' || st === 'error';
      }),
  );
  const isRunning = useWorkbenchStore((s) => {
    if (isProvisioning) return true;
    if (
      (s.workflowRunIdsByWorkspace[workspace.id] ?? []).some(
        (rid) => s.workflowRunsById[rid]?.status === 'running',
      )
    ) {
      return true;
    }
    const primaryIds = s.primarySessionIdsByWorkspace[workspace.id];
    if (!primaryIds) return false;
    for (const pid of primaryIds) {
      if (s.sessionsById[pid]?.status === 'running') return true;
      const sideIds = s.sideSessionIdsByParent[pid];
      if (sideIds?.some((sid) => s.sessionsById[sid]?.status === 'running')) return true;
    }
    return false;
  });
  const hasUnreadCompleted = useWorkbenchStore((s) => {
    const primaryIds = s.primarySessionIdsByWorkspace[workspace.id];
    return Boolean(primaryIds?.some((sid) => s.unreadCompletedSessionIds[sid]));
  });
  const unreadShareComments = useWorkbenchStore((s) =>
    selectWorkspaceUnreadShareComments(s, workspace.id),
  );
  const isArchiving = useWorkbenchStore((s) => Boolean(s.archivingWorkspaceIds[workspace.id]));
  const requestArchiveWorkspace = useWorkbenchStore((s) => s.requestArchiveWorkspace);
  const unarchiveWorkspace = useWorkbenchStore((s) => s.unarchiveWorkspace);
  const renameWorkspace = useWorkbenchStore((s) => s.renameWorkspace);

  const commitRename = () => {
    if (draftTitle.trim()) {
      void renameWorkspace(workspace.id, draftTitle);
    }
    setEditing(false);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (!editing && (e.key === 'Enter' || e.key === ' ')) onSelect();
      }}
      className={cn(
        'group flex h-8 cursor-pointer items-center justify-between gap-1.5 rounded-xl border px-2.5 transition-all',
        isSelected ? 'border-border bg-card shadow-card' : 'border-transparent hover:bg-accent',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        {directoryLabel ? (
          workspace.kind === 'scratch' ? (
            <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
          ) : workspace.kind === 'dir' ? (
            <Folder className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
          )
        ) : null}

        {editing ? (
          <Input
            type="text"
            autoFocus
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            onClick={(e) => e.stopPropagation()}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            className="h-6 min-w-0 flex-1 rounded-lg border-primary bg-card px-1.5 py-0.5 text-[12px] font-medium"
          />
        ) : (
          <span
            onDoubleClick={(e) => {
              if (workspace.status !== 'active' || isProvisioning) return;
              e.stopPropagation();
              setDraftTitle(workspace.title);
              setEditing(true);
            }}
            className={cn(
              'truncate text-[12.5px] font-medium',
              workspace.status === 'archived' ? 'text-secondary-foreground' : 'text-foreground',
            )}
          >
            {workspace.title}
          </span>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {directoryLabel ? (
          <span className="max-w-[84px] truncate text-[10.5px] text-muted-foreground group-hover:hidden">
            {directoryLabel}
          </span>
        ) : null}
        {unreadShareComments > 0 ? (
          <span
            aria-label={`${unreadShareComments} 条未读评论`}
            className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-primary-foreground tabular-nums"
          >
            {unreadShareComments}
          </span>
        ) : null}
        {isWaitingInput ? (
          <span aria-label="等待回答" className="inline-flex size-1.5 rounded-full bg-warning" />
        ) : isRunning ? (
          <span
            aria-label="执行中"
            className="inline-flex size-1.5 animate-pulse rounded-full bg-primary"
          />
        ) : hasUnreadCompleted && workspace.status === 'active' ? (
          <span aria-label="已完成" className="inline-flex size-1.5 rounded-full bg-success" />
        ) : null}
        {workspace.status === 'active' && !isProvisioning ? (
          <Button
            variant="ghost"
            size="icon-xs"
            title="归档"
            aria-label="归档工作区"
            disabled={isArchiving}
            aria-busy={isArchiving || undefined}
            onClick={(e) => {
              e.stopPropagation();
              void requestArchiveWorkspace(workspace.id);
            }}
            className={cn(
              'size-5 text-muted-foreground hover:text-foreground',
              isArchiving ? 'inline-flex' : 'hidden group-hover:inline-flex',
            )}
          >
            {isArchiving ? (
              <Loader2 className="size-3 animate-spin" aria-hidden="true" />
            ) : (
              <Archive className="size-3" />
            )}
          </Button>
        ) : workspace.status === 'archived' ? (
          <Button
            variant="ghost"
            size="icon-xs"
            title="恢复"
            aria-label="恢复工作区"
            onClick={(e) => {
              e.stopPropagation();
              void unarchiveWorkspace(workspace.id);
            }}
            className="hidden size-5 text-muted-foreground hover:text-primary-text group-hover:inline-flex"
          >
            <ArchiveRestore className="size-3" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
