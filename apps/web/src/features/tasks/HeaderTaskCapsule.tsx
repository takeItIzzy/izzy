import { useMemo, useState } from 'react';
import { TASK_STATUS_ORDER, type Task, type TaskStatus } from '@izzy/shared';
import { ListTodo, X } from 'lucide-react';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Separator } from '@/components/ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { getTaskStatusLabel, TASK_STATUS_DOT_CLASS } from './taskVisuals';

export interface HeaderTaskCapsuleProps {
  workspaceId: string;
}

const EMPTY_IDS: readonly string[] = [];

export function HeaderTaskCapsule({ workspaceId }: HeaderTaskCapsuleProps) {
  const [open, setOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');

  const activeTaskIds = useWorkbenchStore(
    (s) => s.activeTaskIdsByWorkspace[workspaceId] ?? EMPTY_IDS,
  );
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const taskOrder = useWorkbenchStore((s) => s.taskOrder);
  const createTask = useWorkbenchStore((s) => s.createTask);
  const updateTask = useWorkbenchStore((s) => s.updateTask);
  const linkWorkspaceToTask = useWorkbenchStore((s) => s.linkWorkspaceToTask);
  const unlinkWorkspaceFromTask = useWorkbenchStore((s) => s.unlinkWorkspaceFromTask);
  const openTaskDrawer = useWorkbenchStore((s) => s.openTaskDrawer);
  const openTasksBoard = useWorkbenchStore((s) => s.openTasksBoard);

  const linkedTasks = useMemo(
    () => activeTaskIds.map((id) => tasksById[id]).filter((t): t is Task => Boolean(t)),
    [activeTaskIds, tasksById],
  );

  const unlinkedTasks = useMemo(() => {
    const linkedSet = new Set(activeTaskIds);
    const result: Task[] = [];
    for (const id of taskOrder) {
      const task = tasksById[id];
      if (!task || task.archivedAt !== null || linkedSet.has(id)) continue;
      result.push(task);
    }
    return result;
  }, [activeTaskIds, taskOrder, tasksById]);

  const firstTask = linkedTasks[0] ?? null;
  const extraCount = Math.max(0, linkedTasks.length - 1);
  const tooltipText = firstTask
    ? extraCount > 0
      ? `${firstTask.title} 等 ${linkedTasks.length} 个任务`
      : firstTask.title
    : '任务';

  const handleQuickCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const created = await createTask(
      { title, status: 'todo', workspaceIds: [workspaceId] },
      { openDrawer: false },
    );
    if (created) setNewTitle('');
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={open ? false : undefined} disableHoverableContent>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <ShellCapsuleButton
              data-header-task-capsule
              aria-label={firstTask ? `任务：${tooltipText}` : '任务'}
              className="desktop-no-drag relative"
            >
              <ListTodo className="size-3.5" />
              {firstTask ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-0 right-0 size-2 rounded-full ring-2 ring-card',
                    TASK_STATUS_DOT_CLASS[firstTask.status],
                  )}
                />
              ) : null}
            </ShellCapsuleButton>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={8}>
          {tooltipText}
        </TooltipContent>
      </Tooltip>

      <PopoverContent align="end" className="w-80 gap-2 p-2.5">
        {linkedTasks.length > 0 ? (
          <div className="flex max-h-48 flex-col gap-1 overflow-y-auto">
            {linkedTasks.map((task) => (
              <div
                key={task.id}
                data-capsule-linked-task={task.id}
                className="flex items-center gap-1.5 rounded-lg px-1 py-1 hover:bg-accent"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setOpen(false);
                    openTaskDrawer(task.id);
                  }}
                  className="h-6 min-w-0 flex-1 justify-start gap-1.5 px-1 text-left text-[12px] font-medium text-foreground hover:bg-transparent"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      TASK_STATUS_DOT_CLASS[task.status],
                    )}
                  />
                  <span className="truncate">{task.title}</span>
                </Button>

                <Select
                  value={task.status}
                  onValueChange={(value) => {
                    if (value !== task.status) {
                      void updateTask(task.id, { status: value as TaskStatus });
                    }
                  }}
                >
                  <SelectTrigger
                    size="sm"
                    aria-label={`${task.title} 状态`}
                    className="h-6 w-[78px] shrink-0 px-1.5 text-[11px]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TASK_STATUS_ORDER.map((status) => (
                      <SelectItem key={status} value={status} className="text-[11.5px]">
                        {getTaskStatusLabel(status)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`解除关联 ${task.title}`}
                  onClick={() => void unlinkWorkspaceFromTask(task.id, workspaceId)}
                  className="size-5 shrink-0 text-muted-foreground hover:text-destructive"
                >
                  <X className="size-3" />
                </Button>
              </div>
            ))}
          </div>
        ) : null}

        {linkedTasks.length > 0 ? <Separator /> : null}

        <form onSubmit={(e) => void handleQuickCreate(e)} className="flex items-center gap-1.5">
          <Input
            type="text"
            size="sm"
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            placeholder="新建并关联"
            aria-label="新建并关联"
            className="flex-1"
          />
          <Button type="submit" size="xs" disabled={!newTitle.trim()} className="h-7 px-2.5">
            添加
          </Button>
        </form>

        {unlinkedTasks.length > 0 ? (
          <>
            <Separator />
            <div className="flex flex-col gap-1">
              <span className="px-1 text-[11px] font-medium text-muted-foreground">
                关联已有任务
              </span>
              <div className="flex max-h-36 flex-col gap-0.5 overflow-y-auto">
                {unlinkedTasks.map((task) => (
                  <Button
                    key={task.id}
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={() => void linkWorkspaceToTask(task.id, workspaceId)}
                    className="h-7 w-full justify-start gap-1.5 rounded-lg px-2 text-left text-[12px] font-normal text-foreground"
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        TASK_STATUS_DOT_CLASS[task.status],
                      )}
                    />
                    <span className="truncate">{task.title}</span>
                  </Button>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <Separator />
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            setOpen(false);
            openTasksBoard();
          }}
          className="h-7 w-full justify-center rounded-lg text-[12px] font-medium text-primary-text hover:bg-primary-soft"
        >
          查看全部
        </Button>
      </PopoverContent>
    </Popover>
  );
}
