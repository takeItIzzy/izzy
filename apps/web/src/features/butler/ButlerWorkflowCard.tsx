import type { ButlerEntityRef } from '@izzy/shared';
import { ArrowUpRight, PlayCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { InlineWorkflowCard } from '@/features/workflows/InlineWorkflowCard';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface ButlerWorkflowCardProps {
  readonly entity: ButlerEntityRef;
  readonly mobile: boolean;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
}

export function ButlerWorkflowCard({ entity, mobile, onOpenEntity }: ButlerWorkflowCardProps) {
  const hasRun = useWorkbenchStore((s) => Boolean(s.workflowRunsById[entity.id]));

  if (!hasRun) {
    return (
      <Button
        type="button"
        variant="outline"
        data-butler-workflow-fallback={entity.id}
        onClick={() => onOpenEntity(entity)}
        className={cn(
          'h-auto w-full justify-between gap-3 rounded-xl border-border bg-card px-3 py-2.5 text-left shadow-card hover:border-border-strong hover:bg-card',
          mobile
            ? 'min-h-12 max-w-full [background:var(--ds-mobile-glass-bg-elevated)] backdrop-blur-md'
            : 'max-w-[min(92%,360px)]',
        )}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2.5">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
            <PlayCircle className="size-4 text-workflow-text" />
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[13px] font-medium text-foreground">{entity.title}</span>
            <span className="truncate text-[11px] font-normal text-muted-foreground">
              工作流已不存在
            </span>
          </span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
      </Button>
    );
  }

  return (
    <div
      data-butler-workflow-card={entity.id}
      className={cn('w-full [&>*]:my-0', mobile ? 'max-w-full' : 'max-w-[min(92%,540px)]')}
    >
      <InlineWorkflowCard
        runId={entity.id}
        compact={mobile}
        onOpenRun={(workspaceId, runId) => onOpenEntity({ ...entity, id: runId, workspaceId })}
      />
    </div>
  );
}
