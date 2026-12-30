import { useRef, useState, type DragEvent } from 'react';
import type { Task, TaskStatus, Workspace } from '@izzy/shared';
import { Archive, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { TaskCard } from './TaskCard';
import { getTaskStatusLabel, TASK_STATUS_DOT_CLASS } from './taskVisuals';

export interface KanbanColumnProps {
  status: TaskStatus;
  tasks: readonly Task[];
  workspacesById: Record<string, Workspace>;
  activeTaskId: string | null;
  draggingTaskId?: string | null;
  todayIso: string;
  onCreateInColumn: (status: TaskStatus) => void;
  onArchiveCompleted?: () => void;
  onOpenTask: (taskId: string) => void;
  onJumpWorkspace: (workspaceId: string) => void;
  onMoveTask: (taskId: string, status: TaskStatus, targetIndex?: number) => void;
  onDragTaskStart?: (taskId: string) => void;
  onDragTaskEnd?: () => void;
}

const DRAG_MIME = 'application/x-izzy-task-id';

export function resolveKanbanDragVisuals(args: {
  status: TaskStatus;
  tasks: readonly Task[];
  draggingTaskId: string | null;
  isDraggingOver: boolean;
  dragOverIndex: number | null;
}): { showDropHighlight: boolean; effectiveDropIndex: number | null } {
  const { status, tasks, draggingTaskId, isDraggingOver, dragOverIndex } = args;
  const draggedIndex = draggingTaskId ? tasks.findIndex((t) => t.id === draggingTaskId) : -1;
  const isSameColumn = draggedIndex !== -1;
  const showDropHighlight = isDraggingOver && !isSameColumn;
  const isNoOpDropIndex =
    isSameColumn &&
    dragOverIndex !== null &&
    (dragOverIndex === draggedIndex || dragOverIndex === draggedIndex + 1);
  const effectiveDropIndex =
    status !== 'done' &&
    isDraggingOver &&
    tasks.length > 0 &&
    dragOverIndex !== null &&
    !isNoOpDropIndex
      ? dragOverIndex
      : null;

  return { showDropHighlight, effectiveDropIndex };
}

function ColumnDropLine({ position }: { readonly position: 'top' | 'bottom' }) {
  return (
    <div
      aria-hidden="true"
      data-kanban-drop-indicator={position}
      className={cn(
        'pointer-events-none absolute inset-x-1 z-10 flex h-1.5 items-center',
        position === 'top' ? '-top-[7px]' : '-bottom-[7px]',
      )}
    >
      <span className="size-1.5 shrink-0 rounded-full bg-primary" />
      <span className="h-[2px] flex-1 rounded-full bg-primary/85" />
    </div>
  );
}

/**
 * Borderless, transparent Kanban column with local-only drag-over state and independent scroll.
 */
export function KanbanColumn({
  status,
  tasks,
  workspacesById,
  activeTaskId,
  draggingTaskId = null,
  todayIso,
  onCreateInColumn,
  onArchiveCompleted,
  onOpenTask,
  onJumpWorkspace,
  onMoveTask,
  onDragTaskStart,
  onDragTaskEnd,
}: KanbanColumnProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [prevDraggingTaskId, setPrevDraggingTaskId] = useState(draggingTaskId);

  if (draggingTaskId !== prevDraggingTaskId) {
    setPrevDraggingTaskId(draggingTaskId);
    if (prevDraggingTaskId !== null && draggingTaskId === null) {
      setIsDraggingOver(false);
      setDragOverIndex(null);
    }
  }

  const readDraggedTaskId = (e: DragEvent): string =>
    e.dataTransfer.getData(DRAG_MIME) || e.dataTransfer.getData('text/plain');

  const handleDragStart = (e: DragEvent<HTMLDivElement>, taskId: string) => {
    e.dataTransfer.setData(DRAG_MIME, taskId);
    e.dataTransfer.setData('text/plain', taskId);
    e.dataTransfer.effectAllowed = 'move';
    onDragTaskStart?.(taskId);
  };

  const handleDragEnd = () => {
    setIsDraggingOver(false);
    setDragOverIndex(null);
    onDragTaskEnd?.();
  };

  const handleCardDragOver = (e: DragEvent<HTMLDivElement>, index: number) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME) && !e.dataTransfer.types.includes('text/plain')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'move';
    const rect = e.currentTarget.getBoundingClientRect();
    const insertIndex = e.clientY < rect.top + rect.height / 2 ? index : index + 1;
    setIsDraggingOver(true);
    setDragOverIndex(insertIndex);
  };

  const handleColumnDragOver = (e: DragEvent<HTMLElement>) => {
    if (!e.dataTransfer.types.includes(DRAG_MIME) && !e.dataTransfer.types.includes('text/plain')) {
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    setIsDraggingOver(true);
    if (tasks.length === 0) {
      setDragOverIndex(0);
      return;
    }
    const firstRect = listRef.current?.firstElementChild?.getBoundingClientRect();
    const lastRect = listRef.current?.lastElementChild?.getBoundingClientRect();
    if (firstRect && e.clientY < firstRect.top) {
      setDragOverIndex(0);
    } else if (lastRect && e.clientY > lastRect.bottom) {
      setDragOverIndex(tasks.length);
    } else if (dragOverIndex === null) {
      setDragOverIndex(tasks.length);
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const taskId = readDraggedTaskId(e);
    const targetIndex = dragOverIndex ?? tasks.length;
    setIsDraggingOver(false);
    setDragOverIndex(null);
    if (!taskId) return;
    onMoveTask(taskId, status, status === 'done' ? undefined : targetIndex);
  };

  const handleDragLeave = (e: DragEvent<HTMLElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setIsDraggingOver(false);
    setDragOverIndex(null);
  };

  const { showDropHighlight, effectiveDropIndex } = resolveKanbanDragVisuals({
    status,
    tasks,
    draggingTaskId,
    isDraggingOver,
    dragOverIndex,
  });

  return (
    <section
      data-kanban-column={status}
      data-drag-over={showDropHighlight ? 'true' : undefined}
      aria-label={getTaskStatusLabel(status)}
      onDragOver={handleColumnDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        'group/col flex min-w-0 flex-col rounded-2xl border border-transparent bg-transparent p-2 transition-[background-color,border-color] duration-150 @min-[860px]/board:min-h-0',
        showDropHighlight &&
          'border-primary/15 bg-primary/6 dark:border-primary/20 dark:bg-primary/8',
      )}
    >
      <div className="mb-0.5 flex shrink-0 items-center justify-between gap-2 px-1">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            aria-hidden="true"
            className={cn('size-2 shrink-0 rounded-full', TASK_STATUS_DOT_CLASS[status])}
          />
          <h2 className="truncate text-[12.5px] font-semibold text-foreground">
            {getTaskStatusLabel(status)}
          </h2>
          <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-secondary px-1.5 py-0.5 font-mono text-[10.5px] leading-none text-muted-foreground">
            {tasks.length}
          </span>
          {status === 'done' && tasks.length > 0 && onArchiveCompleted ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="归档已完成任务"
              title="归档已完成任务"
              onClick={onArchiveCompleted}
              className="size-5 text-muted-foreground hover:text-foreground"
            >
              <Archive className="size-3.5" />
            </Button>
          ) : null}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={`在${getTaskStatusLabel(status)}列新建任务`}
          onClick={() => onCreateInColumn(status)}
          className="size-5 text-muted-foreground opacity-0 transition-opacity group-hover/col:opacity-100 hover:text-foreground focus-visible:opacity-100"
        >
          <Plus className="size-3.5" />
        </Button>
      </div>

      <div
        ref={listRef}
        className="flex flex-1 flex-col gap-2 pt-2 pb-4 @min-[860px]/board:min-h-0 @min-[860px]/board:overflow-y-auto @min-[860px]/board:pr-0.5"
      >
        {tasks.map((task, idx) => (
          <div key={task.id} className="relative" onDragOver={(e) => handleCardDragOver(e, idx)}>
            {effectiveDropIndex === idx ? <ColumnDropLine position="top" /> : null}
            <TaskCard
              task={task}
              workspacesById={workspacesById}
              selected={task.id === activeTaskId}
              dragging={task.id === draggingTaskId}
              todayIso={todayIso}
              draggable
              onOpen={onOpenTask}
              onJumpWorkspace={onJumpWorkspace}
              onDragStart={handleDragStart}
              onDragEnd={handleDragEnd}
            />
            {idx === tasks.length - 1 && effectiveDropIndex === tasks.length ? (
              <ColumnDropLine position="bottom" />
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
