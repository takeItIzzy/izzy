import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export function DeleteTaskDialog() {
  const pendingDeleteTaskId = useWorkbenchStore((s) => s.pendingDeleteTaskId);
  const task = useWorkbenchStore((s) =>
    pendingDeleteTaskId ? (s.tasksById[pendingDeleteTaskId] ?? null) : null,
  );
  const cancelDeleteTask = useWorkbenchStore((s) => s.cancelDeleteTask);
  const confirmDeleteTask = useWorkbenchStore((s) => s.confirmDeleteTask);

  return (
    <AlertDialog
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) cancelDeleteTask();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>删除任务</AlertDialogTitle>
          <AlertDialogDescription>
            {task ? `确定永久删除「${task.title}」吗？此操作无法撤销。` : ''}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={cancelDeleteTask}>取消</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => void confirmDeleteTask()}
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
          >
            删除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
