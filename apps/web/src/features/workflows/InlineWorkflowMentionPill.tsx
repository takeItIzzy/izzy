import type { MentionKind } from '@izzy/shared';
import { Workflow, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export interface InlineWorkflowMentionPillProps {
  readonly kind: Extract<MentionKind, 'workflow' | 'workflow_run'>;
  readonly id: string;
  readonly removable?: boolean;
  readonly onRemove?: () => void;
}

export function InlineWorkflowMentionPill({
  kind,
  id,
  removable = false,
  onRemove,
}: InlineWorkflowMentionPillProps) {
  const tpl = useWorkbenchStore((s) => (kind === 'workflow' ? s.workflowsById[id] : undefined));
  const run = useWorkbenchStore((s) =>
    kind === 'workflow_run' ? s.workflowRunsById[id] : undefined,
  );
  const selectWorkflowTemplate = useWorkbenchStore((s) => s.selectWorkflowTemplate);
  const openWorkflowTemplates = useWorkbenchStore((s) => s.openWorkflowTemplates);
  const selectWorkflowRunTab = useWorkbenchStore((s) => s.selectWorkflowRunTab);

  const label = kind === 'workflow' ? tpl?.name : run?.name;

  return (
    <span
      data-inline-workflow-pill={id}
      className={cn(
        'mx-0.5 inline-flex h-[22px] items-center gap-[5px] rounded-[7px] border border-border-strong bg-card align-[-1px] text-[12px] leading-none font-medium text-foreground shadow-card transition-colors select-none whitespace-nowrap',
        removable ? 'pr-1 pl-[7px]' : 'px-2',
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="xs"
        tabIndex={removable ? -1 : undefined}
        onMouseDown={(e) => {
          if (removable) e.preventDefault();
        }}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (kind === 'workflow' && tpl) {
            selectWorkflowTemplate(tpl.id);
            openWorkflowTemplates();
          } else if (kind === 'workflow_run' && run) {
            selectWorkflowRunTab(run.workspaceId, run.id);
          }
        }}
        className="h-full gap-[5px] rounded-none border-0 bg-transparent p-0 text-[12px] font-medium text-current hover:bg-transparent active:not-aria-[haspopup]:translate-y-0"
      >
        <Workflow className="size-3 shrink-0" />
        <span className="max-w-[200px] truncate">{label ?? id}</span>
      </Button>
      {removable && onRemove ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          tabIndex={-1}
          aria-label={`移除引用 ${label ?? id}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onRemove();
          }}
          className="size-[15px] shrink-0 rounded-[4px] p-0 text-current/70 hover:bg-destructive-soft hover:text-destructive active:not-aria-[haspopup]:translate-y-0"
        >
          <X className="size-3" />
        </Button>
      ) : null}
    </span>
  );
}
