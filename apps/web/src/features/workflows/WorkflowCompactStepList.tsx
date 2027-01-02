import { isSubworkflowNode, type WorkflowNodeDef, type WorkflowRun } from '@izzy/shared';
import { Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  getStepStatusTextClass,
  getStepTitleClass,
  InlineWorkflowStepGlyph,
  resolveStepState,
} from './inlineWorkflowCardHelpers';

export interface WorkflowCompactStepListProps {
  readonly run?: WorkflowRun | null;
  readonly nodes: readonly WorkflowNodeDef[];
  readonly stepDataAttr?: 'mobile-timeline';
}

/**
 * Single shared compact vertical step rail for both `InlineWorkflowCard` (compact mode)
 * and `MobileSubworkflowCard`. Pins icon glyph and text to matching `h-6` top rows with
 * `items-start` so connector stems and bottom padding never skew vertical alignment.
 */
export function WorkflowCompactStepList({
  run,
  nodes,
  stepDataAttr,
}: WorkflowCompactStepListProps) {
  return (
    <div className="flex flex-col pt-0.5">
      {nodes.map((inner, idx) => {
        const step = resolveStepState(run, inner);
        const nextNode = nodes[idx + 1];
        const nextSkipped = nextNode ? resolveStepState(run, nextNode).skipped : false;
        const isLast = idx === nodes.length - 1;
        return (
          <div
            key={inner.id}
            data-workflow-compact-step={inner.id}
            data-mobile-timeline-step={stepDataAttr === 'mobile-timeline' ? inner.id : undefined}
            className="flex items-stretch gap-2.5"
          >
            <div className="flex w-4 shrink-0 flex-col items-center">
              <div className="flex h-6 shrink-0 items-center justify-center">
                <InlineWorkflowStepGlyph status={step.status} />
              </div>
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'my-0.5 min-h-2 w-[1.5px] flex-1 rounded-full motion-safe:transition-colors motion-safe:duration-300',
                    step.status === 'done' && !nextSkipped ? 'bg-success/55' : 'bg-foreground/18',
                  )}
                />
              ) : null}
            </div>
            <div
              className={cn(
                'flex min-w-0 flex-1 items-start justify-between gap-2',
                !isLast && 'pb-3',
              )}
            >
              <div className="flex h-6 min-w-0 items-center gap-1.5">
                <span
                  className={cn(
                    'truncate text-[12.5px] leading-tight tracking-[-0.01em]',
                    getStepTitleClass(step.status),
                  )}
                >
                  {inner.title}
                </span>
                {isSubworkflowNode(inner) ? (
                  <Layers className="size-3 shrink-0 text-workflow-text/80" aria-hidden="true" />
                ) : null}
              </div>
              <div className="flex h-6 shrink-0 items-center gap-1.5">
                {step.round > 0 ? (
                  <span className="font-mono text-[10px] font-medium text-secondary-foreground/70">
                    R{step.round}
                  </span>
                ) : null}
                <span
                  className={cn('text-[11px] leading-none', getStepStatusTextClass(step.status))}
                >
                  {step.statusLabel}
                </span>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
