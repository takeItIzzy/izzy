import { ListTodo, PlayCircle, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface MobileMentionStripProps {
  readonly open: boolean;
  readonly onInsert: (token: string) => void;
  readonly onClose: () => void;
}

export function MobileMentionStrip({ open, onInsert, onClose }: MobileMentionStripProps) {
  const taskOrder = useWorkbenchStore((s) => s.taskOrder);
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);

  if (!open) return null;

  const tasks = taskOrder
    .map((id) => tasksById[id])
    .filter((t): t is NonNullable<typeof t> => Boolean(t && t.archivedAt === undefined))
    .slice(0, 4);
  const templates = workflowOrder
    .map((id) => workflowsById[id])
    .filter((t): t is NonNullable<typeof t> => Boolean(t))
    .slice(0, 3);
  const runs = Object.values(workflowRunsById)
    .filter((r) => r.status !== 'draft')
    .slice(0, 3);

  return (
    <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-2xl border border-border-strong bg-popover p-1.5 shadow-popover">
      {tasks.map((task) => (
        <Button
          key={`task:${task.id}`}
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            onInsert(`@${task.title} `);
            onClose();
          }}
          className="h-9 justify-between rounded-xl px-2.5 text-[12.5px] font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <ListTodo className="size-3.5 shrink-0 text-primary-text" />
            <span className="truncate">{task.title}</span>
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">任务</span>
        </Button>
      ))}
      {templates.map((tpl) => (
        <Button
          key={`tpl:${tpl.id}`}
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            onInsert(`@${tpl.name} `);
            onClose();
          }}
          className="h-9 justify-between rounded-xl px-2.5 text-[12.5px] font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Workflow className="size-3.5 shrink-0 text-workflow-text" />
            <span className="truncate">{tpl.name}</span>
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">模板</span>
        </Button>
      ))}
      {runs.map((run) => (
        <Button
          key={`run:${run.id}`}
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => {
            onInsert(`@${run.name} `);
            onClose();
          }}
          className="h-9 justify-between rounded-xl px-2.5 text-[12.5px] font-normal"
        >
          <span className="flex min-w-0 items-center gap-2">
            <PlayCircle className="size-3.5 shrink-0 text-success" />
            <span className="truncate">{run.name}</span>
          </span>
          <span className="shrink-0 text-[11px] text-muted-foreground">运行</span>
        </Button>
      ))}
      {tasks.length === 0 && templates.length === 0 && runs.length === 0 ? (
        <div className="py-3 text-center text-[12px] text-muted-foreground">暂无可引用项</div>
      ) : null}
    </div>
  );
}
