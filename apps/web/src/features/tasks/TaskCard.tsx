import { isTaskOverdue, type Task, type TaskRefAction, type Workspace } from '@izzy/shared';
import { Calendar, Folder, FolderGit2, Sparkles } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { getTaskLinkedWorkspaces } from './taskSelectors';
import {
  getTaskPriorityLabel,
  getTaskStatusLabel,
  TASK_PRIORITY_BADGE_CLASS,
  TASK_REF_ACTION_LABELS,
  TASK_STATUS_DOT_CLASS,
  todayIsoLocal,
} from './taskVisuals';

export interface TaskCardProps {
  task: Task;
  workspacesById: Record<string, Workspace>;
  selected?: boolean;
  dragging?: boolean;
  inlineAction?: TaskRefAction;
  showStatus?: boolean;
  draggable?: boolean;
  todayIso?: string;
  className?: string;
  onOpen: (taskId: string) => void;
  onJumpWorkspace: (workspaceId: string) => void;
  onDragStart?: (event: React.DragEvent<HTMLDivElement>, taskId: string) => void;
  onDragEnd?: () => void;
}

const MAX_VISIBLE_WORKSPACES = 4;

function WorkspaceChipIcon({ kind }: { kind: Workspace['kind'] }) {
  if (kind === 'git') return <FolderGit2 className="size-3 shrink-0 text-muted-foreground" />;
  if (kind === 'scratch') return <Sparkles className="size-3 shrink-0 text-muted-foreground" />;
  return <Folder className="size-3 shrink-0 text-muted-foreground" />;
}

/**
 * Shared task summary card rendered both inside Kanban columns and inline in chat turns.
 */
export function TaskCard({
  task,
  workspacesById,
  selected = false,
  dragging = false,
  inlineAction,
  showStatus,
  draggable = !inlineAction,
  todayIso,
  className,
  onOpen,
  onJumpWorkspace,
  onDragStart,
  onDragEnd,
}: TaskCardProps) {
  const effectiveToday = todayIso ?? todayIsoLocal();
  const overdue = isTaskOverdue(task, effectiveToday);
  const linkedWorkspaces = getTaskLinkedWorkspaces(task, workspacesById);
  const visibleWorkspaces = linkedWorkspaces.slice(0, MAX_VISIBLE_WORKSPACES);
  const overflowCount = Math.max(0, linkedWorkspaces.length - visibleWorkspaces.length);
  const shouldShowStatus = showStatus ?? Boolean(inlineAction);
  const hasMetaRow = shouldShowStatus || task.priority !== 'none' || task.dueDate !== null;

  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      data-task-card-id={task.id}
      data-dragging={dragging ? 'true' : undefined}
      data-inline-action={inlineAction}
      onClick={() => onOpen(task.id)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(task.id);
        }
      }}
      onDragStart={
        draggable && onDragStart
          ? (e) => {
              onDragStart(e, task.id);
            }
          : undefined
      }
      onDragEnd={draggable ? onDragEnd : undefined}
      className={cn(
        'group flex flex-col gap-2 rounded-xl border border-border bg-card p-3 text-left shadow-card transition-[border-color,opacity] outline-none hover:border-border-strong focus-visible:border-ring',
        draggable ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer',
        inlineAction && 'w-full max-w-[360px]',
        selected && 'border-primary ring-1 ring-primary/30 hover:border-primary',
        dragging && 'opacity-45',
        className,
      )}
    >
      <p className="line-clamp-2 text-[13px] leading-snug font-medium text-foreground">
        {task.title}
      </p>

      {hasMetaRow ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {shouldShowStatus ? (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-secondary-foreground">
              <span
                aria-hidden="true"
                className={cn('size-2 shrink-0 rounded-full', TASK_STATUS_DOT_CLASS[task.status])}
              />
              {getTaskStatusLabel(task.status)}
            </span>
          ) : null}
          {inlineAction ? (
            <Badge variant="soft" className="h-4 px-1.5 text-[10px]">
              {TASK_REF_ACTION_LABELS[inlineAction]}
            </Badge>
          ) : null}

          {task.priority !== 'none' ? (
            <span
              className={cn(
                'inline-flex h-4 items-center rounded-full px-1.5 text-[10.5px] font-medium',
                TASK_PRIORITY_BADGE_CLASS[task.priority],
              )}
            >
              {getTaskPriorityLabel(task.priority)}
            </span>
          ) : null}

          {task.dueDate ? (
            <span
              className={cn(
                'inline-flex items-center gap-1 font-mono text-[10.5px]',
                overdue ? 'font-medium text-destructive' : 'text-muted-foreground',
              )}
            >
              <Calendar className="size-3 shrink-0" />
              <span>{task.dueDate}</span>
            </span>
          ) : null}
        </div>
      ) : null}

      {visibleWorkspaces.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1">
          {visibleWorkspaces.map((ws) => (
            <Button
              key={ws.id}
              type="button"
              variant="secondary"
              size="xs"
              data-task-ws-chip={ws.id}
              onClick={(e) => {
                e.stopPropagation();
                onJumpWorkspace(ws.id);
              }}
              className="h-5 max-w-[140px] gap-1 rounded-md px-1.5 text-[11px] font-normal text-secondary-foreground hover:bg-accent hover:text-foreground"
            >
              <WorkspaceChipIcon kind={ws.kind} />
              <span className="truncate">{ws.title}</span>
            </Button>
          ))}
          {overflowCount > 0 ? (
            <span className="inline-flex h-5 items-center rounded-md bg-secondary px-1.5 font-mono text-[10.5px] text-muted-foreground">
              +{overflowCount}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
