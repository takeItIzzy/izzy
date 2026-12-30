import type { TaskRefAction } from '@izzy/shared';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { TaskCard } from './TaskCard';

export interface InlineTaskCardProps {
  taskId: string;
  action: TaskRefAction;
}

export function InlineTaskCard({ taskId, action }: InlineTaskCardProps) {
  const task = useWorkbenchStore((s) => s.tasksById[taskId]);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const openTaskDrawer = useWorkbenchStore((s) => s.openTaskDrawer);
  const jumpToWorkspaceFromTask = useWorkbenchStore((s) => s.jumpToWorkspaceFromTask);

  if (!task) {
    return (
      <span
        data-task-ref-deleted={taskId}
        className="inline-flex w-fit items-center rounded-full border border-border bg-secondary px-2.5 py-1 text-[11.5px] text-muted-foreground"
      >
        任务已删除
      </span>
    );
  }

  return (
    <TaskCard
      task={task}
      workspacesById={workspacesById}
      inlineAction={action}
      draggable={false}
      onOpen={openTaskDrawer}
      onJumpWorkspace={(wsId) => void jumpToWorkspaceFromTask(wsId)}
    />
  );
}
