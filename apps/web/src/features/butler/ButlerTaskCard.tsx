import type { ButlerEntityRef, Workspace } from '@izzy/shared';
import { ArrowUpRight, ListTodo } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { Button } from '@/components/ui/button';
import { TaskCard } from '@/features/tasks/TaskCard';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const EMPTY_WORKSPACES: Record<string, Workspace> = {};

export interface ButlerTaskCardProps {
  readonly entity: ButlerEntityRef;
  readonly mobile: boolean;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
}

export function ButlerTaskCard({ entity, mobile, onOpenEntity }: ButlerTaskCardProps) {
  const task = useWorkbenchStore((s) => s.tasksById[entity.id]);
  const linkedWorkspacesById = useWorkbenchStore(
    useShallow((s) => {
      const t = s.tasksById[entity.id];
      if (!t || t.workspaceIds.length === 0) return EMPTY_WORKSPACES;
      const map: Record<string, Workspace> = {};
      let count = 0;
      for (const wsId of t.workspaceIds) {
        const ws = s.workspacesById[wsId];
        if (ws) {
          map[wsId] = ws;
          count += 1;
        }
      }
      return count > 0 ? map : EMPTY_WORKSPACES;
    }),
  );

  if (!task) {
    return (
      <Button
        type="button"
        variant="outline"
        data-butler-task-fallback={entity.id}
        onClick={() => onOpenEntity(entity)}
        className={cn(
          'h-auto w-full justify-between gap-3 rounded-xl border-border bg-card px-3 py-2.5 text-left shadow-card hover:border-border-strong hover:bg-card',
          mobile
            ? 'min-h-12 max-w-full rounded-2xl [background:var(--ds-mobile-glass-bg-elevated)] backdrop-blur-md'
            : 'max-w-[min(92%,420px)]',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
            <ListTodo className="size-4 text-warning-text" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[13px] font-medium text-foreground">{entity.title}</span>
            <span className="truncate text-[11px] font-normal text-muted-foreground">
              {entity.subtitle || '任务已删除'}
            </span>
          </span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
      </Button>
    );
  }

  return (
    <TaskCard
      task={task}
      workspacesById={linkedWorkspacesById}
      showStatus
      draggable={false}
      onOpen={() => onOpenEntity(entity)}
      onJumpWorkspace={(wsId) => {
        const ws = linkedWorkspacesById[wsId];
        onOpenEntity({
          kind: 'workspace',
          id: wsId,
          title: ws?.title ?? '',
          subtitle: '工作区',
        });
      }}
      className={cn(
        'w-full',
        mobile
          ? 'max-w-full rounded-2xl [background:var(--ds-mobile-glass-bg-elevated)] backdrop-blur-md'
          : 'max-w-[min(92%,420px)]',
      )}
    />
  );
}
