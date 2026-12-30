import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { WorkflowRun } from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { SubworkflowBubbledAttention } from './workflowHierarchySelectors';
import type { WorkflowNodeAttention } from './workflowNodeAttention';
import {
  renderAttentionIcon,
  WorkflowNodeAttentionPopoverBody,
  type WorkflowNodeAttentionPopoverBodyProps,
} from './WorkflowNodeAttentionPopoverBody';

export {
  renderAttentionIcon,
  WorkflowNodeAttentionPopoverBody,
  type WorkflowNodeAttentionPopoverBodyProps,
};

export interface WorkflowNodeAttentionPopoverProps {
  readonly run: WorkflowRun;
  readonly attention?: WorkflowNodeAttention | null;
  readonly bubbledAttention?: SubworkflowBubbledAttention | null;
  readonly lastSessionId?: string;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
}

export function WorkflowNodeAttentionPopover({
  run,
  attention,
  bubbledAttention,
  lastSessionId,
  open,
  onOpenChange,
}: WorkflowNodeAttentionPopoverProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const retryWorkflowRunNode = useWorkbenchStore((s) => s.retryWorkflowRunNode);
  const resolveWorkflowRunLimit = useWorkbenchStore((s) => s.resolveWorkflowRunLimit);
  const advanceWorkflowRun = useWorkbenchStore((s) => s.advanceWorkflowRun);
  const openWorkflowNodeSession = useWorkbenchStore((s) => s.openWorkflowNodeSession);
  const openWorkflowRunPath = useWorkbenchStore((s) => s.openWorkflowRunPath);
  const openWorkflowInspector = useWorkbenchStore((s) => s.openWorkflowInspector);

  const displayAttention = attention ?? bubbledAttention;
  if (!displayAttention) return null;

  const pillLabel = attention?.shortLabel ?? bubbledAttention?.label ?? '';
  const isDestructive = displayAttention.severity === 'destructive';
  const isOpen = open ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (open === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  return (
    <Popover open={isOpen} onOpenChange={setOpen}>
      <Tooltip open={isOpen ? false : undefined} disableHoverableContent>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-node-attention={displayAttention.kind}
              data-node-error-icon={displayAttention.kind === 'error' ? '' : undefined}
              data-node-attention-trigger
              aria-label={displayAttention.tooltip}
              onClick={(e) => e.stopPropagation()}
              className={cn(
                'h-6 shrink-0 gap-1 rounded-full border bg-popover pr-1.5 pl-2 text-[11px] font-medium shadow-card motion-safe:transition-[border-color,box-shadow,transform] motion-safe:active:scale-[0.97]',
                isDestructive
                  ? 'border-destructive/35 text-destructive [background-image:linear-gradient(var(--destructive-soft),var(--destructive-soft))] hover:border-destructive/60 hover:bg-popover hover:text-destructive hover:shadow-panel aria-[haspopup]:aria-expanded:border-destructive/70 aria-[haspopup]:aria-expanded:bg-popover aria-[haspopup]:aria-expanded:text-destructive aria-[haspopup]:aria-expanded:ring-2 aria-[haspopup]:aria-expanded:ring-destructive/20'
                  : 'border-warning/40 text-warning-text [background-image:linear-gradient(var(--warning-soft),var(--warning-soft))] hover:border-warning/65 hover:bg-popover hover:text-warning-text hover:shadow-panel aria-[haspopup]:aria-expanded:border-warning/75 aria-[haspopup]:aria-expanded:bg-popover aria-[haspopup]:aria-expanded:text-warning-text aria-[haspopup]:aria-expanded:ring-2 aria-[haspopup]:aria-expanded:ring-warning/25',
              )}
            >
              <span className={cn('shrink-0', isDestructive ? 'text-destructive' : 'text-warning')}>
                {renderAttentionIcon(displayAttention.kind, 'size-3')}
              </span>
              <span className="leading-none">{pillLabel}</span>
              <ChevronDown
                className="size-3 shrink-0 opacity-70 group-aria-expanded/button:rotate-180 motion-safe:transition-transform motion-safe:duration-150"
                aria-hidden="true"
              />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={6} className="max-w-[280px] leading-snug">
          {displayAttention.tooltip}
        </TooltipContent>
      </Tooltip>
      <PopoverContent
        ref={contentRef}
        tabIndex={-1}
        data-node-attention-popover={displayAttention.kind}
        side="top"
        sideOffset={8}
        align="start"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current?.focus({ preventScroll: true });
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onClick={(e) => e.stopPropagation()}
        className="w-80 gap-0 rounded-xl p-0"
      >
        <WorkflowNodeAttentionPopoverBody
          run={run}
          workflowRunsById={workflowRunsById}
          attention={attention}
          bubbledAttention={bubbledAttention}
          lastSessionId={lastSessionId}
          onRetry={retryWorkflowRunNode}
          onResolveLimit={resolveWorkflowRunLimit}
          onOpenSession={openWorkflowNodeSession}
          onAdvance={advanceWorkflowRun}
          onDrillToBubbled={(workspaceId, att) => {
            openWorkflowRunPath(workspaceId, att.deepRunPath);
            openWorkflowInspector({ type: 'node', id: att.deepNodeId });
          }}
          onActionDone={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
