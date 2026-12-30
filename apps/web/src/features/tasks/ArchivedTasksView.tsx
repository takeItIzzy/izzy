import type { Task, Workspace } from '@izzy/shared';
import { Archive, ArchiveRestore, Folder, FolderGit2, Sparkles, Trash2 } from 'lucide-react';
import { ResourceState } from '@/components/patterns/ResourceState';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getTaskLinkedWorkspaces } from './taskSelectors';
import { formatShortDate, getTaskStatusLabel, TASK_STATUS_DOT_CLASS } from './taskVisuals';

export interface ArchivedTasksViewProps {
  tasks: readonly Task[];
  workspacesById: Record<string, Workspace>;
  onOpenTask: (taskId: string) => void;
  onUnarchiveTask: (taskId: string) => void;
  onRequestDeleteTask: (taskId: string) => void;
  onJumpWorkspace: (workspaceId: string) => void;
}

function WorkspaceMiniIcon({ kind }: { kind: Workspace['kind'] }) {
  if (kind === 'git') return <FolderGit2 className="size-3 shrink-0 text-muted-foreground" />;
  if (kind === 'scratch') return <Sparkles className="size-3 shrink-0 text-muted-foreground" />;
  return <Folder className="size-3 shrink-0 text-muted-foreground" />;
}

export function ArchivedTasksView({
  tasks,
  workspacesById,
  onOpenTask,
  onUnarchiveTask,
  onRequestDeleteTask,
  onJumpWorkspace,
}: ArchivedTasksViewProps) {
  if (tasks.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <ResourceState icon={<Archive className="size-7" />} title="暂无已归档任务" />
      </div>
    );
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4">
      <div className="mx-auto flex max-w-4xl flex-col divide-y divide-border border-y border-border">
        {tasks.map((task) => {
          const linked = getTaskLinkedWorkspaces(task, workspacesById);
          return (
            <div
              key={task.id}
              data-archived-task-id={task.id}
              className="flex flex-wrap items-center justify-between gap-3 py-3"
            >
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex min-w-0 items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2 shrink-0 rounded-full',
                      TASK_STATUS_DOT_CLASS[task.status],
                    )}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => onOpenTask(task.id)}
                    className="h-auto min-w-0 shrink justify-start px-1 py-0.5 text-[13px] font-medium text-foreground hover:bg-accent"
                  >
                    <span className="truncate">{task.title}</span>
                  </Button>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {getTaskStatusLabel(task.status)}
                  </span>
                  {task.archivedAt ? (
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {formatShortDate(task.archivedAt)}
                    </span>
                  ) : null}
                </div>

                {linked.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1 pl-4">
                    {linked.slice(0, 4).map((ws) => (
                      <Button
                        key={ws.id}
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={() => onJumpWorkspace(ws.id)}
                        className="h-5 max-w-[160px] gap-1 rounded-md px-1.5 text-[11px] font-normal text-secondary-foreground"
                      >
                        <WorkspaceMiniIcon kind={ws.kind} />
                        <span className="truncate">{ws.title}</span>
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <Button
                  type="button"
                  variant="outline"
                  size="xs"
                  onClick={() => onUnarchiveTask(task.id)}
                  className="gap-1 text-xs"
                >
                  <ArchiveRestore className="size-3.5" />
                  <span>取消归档</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="删除任务"
                  title="删除任务"
                  onClick={() => onRequestDeleteTask(task.id)}
                  className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
