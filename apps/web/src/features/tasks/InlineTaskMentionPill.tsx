import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { TASK_STATUS_DOT_CLASS } from './taskVisuals';

export interface InlineTaskMentionPillProps {
  readonly taskId: string;
  readonly removable?: boolean;
  readonly onRemove?: () => void;
}

/**
 * Compact white inline mention pill displaying status dot, task title, and optional remove icon.
 */
export function InlineTaskMentionPill({
  taskId,
  removable = false,
  onRemove,
}: InlineTaskMentionPillProps) {
  const nav = useWorkbenchNavigation();
  const task = useWorkbenchStore((s) => s.tasksById[taskId]);

  if (!task) {
    return (
      <span
        data-inline-task-pill={taskId}
        data-inline-task-deleted="true"
        className={cn(
          'mx-0.5 inline-flex h-[22px] items-center gap-1.5 rounded-[7px] border border-border bg-secondary align-[-1px] text-[12px] font-medium text-muted-foreground shadow-card select-none whitespace-nowrap',
          removable ? 'pr-1 pl-2' : 'px-2',
        )}
      >
        <span>任务已删除</span>
        {removable && onRemove ? (
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            tabIndex={-1}
            aria-label="移除已删除任务引用"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onRemove();
            }}
            className="size-[15px] rounded-[4px] p-0 text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <X className="size-3" />
          </Button>
        ) : null}
      </span>
    );
  }

  return (
    <span
      data-inline-task-pill={task.id}
      className={cn(
        'mx-0.5 inline-flex h-[22px] items-center gap-[5px] rounded-[7px] border border-border-strong bg-card align-[-1px] text-[12px] leading-none font-medium text-foreground shadow-card transition-colors select-none whitespace-nowrap hover:border-primary/50',
        removable ? 'pr-1 pl-[7px]' : 'px-2',
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="xs"
        tabIndex={removable ? -1 : undefined}
        title="查看任务详情"
        onMouseDown={(e) => {
          if (removable) e.preventDefault();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          nav.openTask(task.id);
        }}
        className="h-full gap-[5px] rounded-none border-0 bg-transparent p-0 text-[12px] font-medium text-foreground hover:bg-transparent active:not-aria-[haspopup]:translate-y-0"
      >
        <span
          aria-hidden="true"
          className={cn('size-[7px] shrink-0 rounded-full', TASK_STATUS_DOT_CLASS[task.status])}
        />
        <span className="max-w-[210px] truncate">{task.title}</span>
      </Button>
      {removable && onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          aria-label={`移除引用 ${task.title}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove();
          }}
          className="size-[15px] shrink-0 rounded-[4px] p-0 text-muted-foreground hover:bg-destructive-soft hover:text-destructive active:not-aria-[haspopup]:translate-y-0"
        >
          <X className="size-3" />
        </Button>
      ) : null}
    </span>
  );
}
