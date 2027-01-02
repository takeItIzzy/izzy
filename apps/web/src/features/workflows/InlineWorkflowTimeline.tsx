import { useState, type CSSProperties } from 'react';
import { isSubworkflowNode, type WorkflowNodeDef, type WorkflowRun } from '@izzy/shared';
import { Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import styles from './InlineWorkflowCard.module.css';
import {
  getStepStatusTextClass,
  getStepTitleClass,
  InlineWorkflowStepGlyph,
  OVERFLOW_PILL_CLASS_BY_TONE,
  resolveInlineWorkflowWindow,
  resolveOverflowBadgeTone,
  resolveStepState,
} from './inlineWorkflowCardHelpers';

function useRetainedPositive(value: number): number {
  const [lastPositive, setLastPositive] = useState(value > 0 ? value : 0);
  if (value > 0 && value !== lastPositive) {
    setLastPositive(value);
  }
  return value > 0 ? value : lastPositive;
}

function useTickedPositiveCount(value: number): boolean {
  const [state, setState] = useState({ prev: value, ticked: false });
  if (state.prev !== value) {
    setState({ prev: value, ticked: state.ticked || (state.prev > 0 && value > 0) });
  }
  return state.ticked;
}

function getUnwindowedItemClass(nodeCount: number, isLastItem: boolean): string {
  if (nodeCount <= 1) return 'flex-1';
  if (!isLastItem) return 'flex-1 pr-2.5';
  if (nodeCount === 2) return 'max-w-[46%] shrink-0';
  if (nodeCount === 3) return 'max-w-[34%] shrink-0';
  return 'max-w-[26%] shrink-0';
}

export interface InlineWorkflowTimelineProps {
  readonly run?: WorkflowRun | null;
  readonly nodes?: readonly WorkflowNodeDef[];
  readonly showStatusLabel?: boolean;
}

export function InlineWorkflowTimeline({
  run,
  nodes,
  showStatusLabel = true,
}: InlineWorkflowTimelineProps) {
  const innerNodes = run?.graph.nodes ?? nodes ?? [];
  const win = resolveInlineWorkflowWindow(run, innerNodes);
  const displayLeftCount = useRetainedPositive(win.leftOverflow);
  const displayRightCount = useRetainedPositive(win.rightOverflow);
  const leftChanged = useTickedPositiveCount(win.leftOverflow);
  const rightChanged = useTickedPositiveCount(win.rightOverflow);

  if (innerNodes.length === 0) {
    return (
      <span className="w-full py-2 text-center text-[11px] text-muted-foreground">空子工作流</span>
    );
  }

  if (!win.isWindowed) {
    return (
      <div className={styles.timelineRow}>
        {innerNodes.map((inner, idx) => {
          const step = resolveStepState(run, inner);
          const nextNode = innerNodes[idx + 1];
          const nextSkipped = nextNode ? resolveStepState(run, nextNode).skipped : false;
          const isLastItem = idx === innerNodes.length - 1;
          return (
            <div
              key={inner.id}
              data-step-node={inner.id}
              data-step-visible="true"
              data-step-status={step.status}
              className={cn(
                'flex min-w-0 flex-col gap-1.5',
                getUnwindowedItemClass(innerNodes.length, isLastItem),
              )}
            >
              <div className="flex h-4 items-center gap-2">
                <InlineWorkflowStepGlyph status={step.status} />
                {!isLastItem ? (
                  <span
                    aria-hidden="true"
                    className="relative h-[1.5px] flex-1 overflow-hidden rounded-full bg-foreground/18"
                  >
                    <span
                      className={cn(
                        'absolute inset-0 rounded-full bg-success/60',
                        styles.connectorFill,
                        step.status === 'done' && !nextSkipped ? 'scale-x-100' : 'scale-x-0',
                      )}
                    />
                  </span>
                ) : null}
              </div>
              <div className="flex min-w-0 flex-col gap-0.5 pr-1">
                <div className="flex min-w-0 items-center gap-1">
                  <span
                    className={cn(
                      'truncate text-[12.5px] leading-snug tracking-[-0.01em] motion-safe:transition-colors motion-safe:duration-200',
                      getStepTitleClass(step.status),
                    )}
                  >
                    {inner.title}
                  </span>
                  {isSubworkflowNode(inner) ? (
                    <Layers className="size-3 shrink-0 text-workflow-text/80" aria-hidden="true" />
                  ) : null}
                </div>
                {showStatusLabel ? (
                  <span
                    className={cn(
                      'text-[10.5px] leading-none motion-safe:transition-colors motion-safe:duration-200',
                      getStepStatusTextClass(step.status),
                    )}
                  >
                    {step.statusLabel}
                  </span>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  const leftOpen = win.leftOverflow > 0;
  const rightOpen = win.rightOverflow > 0;
  const leftTone = resolveOverflowBadgeTone(run, win.leftHiddenNodes);
  const rightTone = resolveOverflowBadgeTone(run, win.rightHiddenNodes);
  const lastLeftNode = win.leftHiddenNodes[win.leftHiddenNodes.length - 1];
  const firstVisibleNode = win.visibleNodes[0];
  const leftEdgeDone = Boolean(
    lastLeftNode &&
    resolveStepState(run, lastLeftNode).status === 'done' &&
    !(firstVisibleNode && resolveStepState(run, firstVisibleNode).skipped),
  );

  return (
    <div className={styles.timelineRow}>
      <div
        className={styles.overflowSlot}
        data-overflow-left={win.leftOverflow}
        data-open={leftOpen ? 'true' : 'false'}
        aria-hidden={!leftOpen}
      >
        <div className={styles.overflowSlotInner}>
          {displayLeftCount > 0 ? (
            <div className="flex flex-col gap-1.5 pr-2">
              <div className="flex h-4 items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex h-4 shrink-0 items-center rounded-full border px-1.5 font-mono text-[9.5px] font-medium tabular-nums motion-safe:transition-colors motion-safe:duration-200',
                    OVERFLOW_PILL_CLASS_BY_TONE[leftTone],
                  )}
                >
                  <span
                    key={leftChanged ? `l-${displayLeftCount}` : 'l-init'}
                    className={leftChanged ? styles.countTick : undefined}
                  >
                    +{displayLeftCount}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className="relative h-[1.5px] w-3.5 shrink-0 overflow-hidden rounded-full bg-foreground/18"
                >
                  <span
                    className={cn(
                      'absolute inset-0 rounded-full bg-success/60',
                      styles.connectorFill,
                      leftEdgeDone ? 'scale-x-100' : 'scale-x-0',
                    )}
                  />
                </span>
              </div>
              <span className="text-[11px] whitespace-nowrap text-muted-foreground">
                {leftTone === 'done' ? '已完成' : '更多节点'}
              </span>
            </div>
          ) : null}
        </div>
      </div>

      <div className={styles.windowViewport}>
        <div
          className={styles.windowTrack}
          data-window-start={win.startIndex}
          style={{ '--wf-window-start': win.startIndex } as CSSProperties}
        >
          {innerNodes.map((inner, idx) => {
            const step = resolveStepState(run, inner);
            const nextNode = innerNodes[idx + 1];
            const nextSkipped = nextNode ? resolveStepState(run, nextNode).skipped : false;
            const isVisible = idx >= win.startIndex && idx < win.endIndex;
            const isLastNode = idx === innerNodes.length - 1;
            return (
              <div
                key={inner.id}
                data-step-node={inner.id}
                data-step-visible={isVisible ? 'true' : 'false'}
                data-step-status={step.status}
                aria-hidden={!isVisible}
                className={cn(
                  styles.windowSlide,
                  'flex flex-col gap-1.5',
                  isLastNode ? 'pr-1' : 'pr-2.5',
                )}
              >
                <div className="flex h-4 items-center gap-2">
                  <InlineWorkflowStepGlyph status={step.status} />
                  {!isLastNode ? (
                    <span
                      aria-hidden="true"
                      className="relative h-[1.5px] flex-1 overflow-hidden rounded-full bg-foreground/18"
                    >
                      <span
                        className={cn(
                          'absolute inset-0 rounded-full bg-success/60',
                          styles.connectorFill,
                          step.status === 'done' && !nextSkipped ? 'scale-x-100' : 'scale-x-0',
                        )}
                      />
                    </span>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 pr-1">
                  <div className="flex min-w-0 items-center gap-1">
                    <span
                      className={cn(
                        'truncate text-[12.5px] leading-snug tracking-[-0.01em] motion-safe:transition-colors motion-safe:duration-200',
                        getStepTitleClass(step.status),
                      )}
                    >
                      {inner.title}
                    </span>
                    {isSubworkflowNode(inner) ? (
                      <Layers
                        className="size-3 shrink-0 text-workflow-text/80"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  {showStatusLabel ? (
                    <span
                      className={cn(
                        'text-[10.5px] leading-none motion-safe:transition-colors motion-safe:duration-200',
                        getStepStatusTextClass(step.status),
                      )}
                    >
                      {step.statusLabel}
                    </span>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div
        className={styles.overflowSlot}
        data-overflow-right={win.rightOverflow}
        data-open={rightOpen ? 'true' : 'false'}
        aria-hidden={!rightOpen}
      >
        <div className={styles.overflowSlotInner}>
          {displayRightCount > 0 ? (
            <div className="flex flex-col gap-1.5 pl-1">
              <div className="flex h-4 items-center">
                <span
                  className={cn(
                    'inline-flex h-4 shrink-0 items-center rounded-full border px-1.5 font-mono text-[9.5px] font-medium tabular-nums motion-safe:transition-colors motion-safe:duration-200',
                    OVERFLOW_PILL_CLASS_BY_TONE[rightTone],
                  )}
                >
                  <span
                    key={rightChanged ? `r-${displayRightCount}` : 'r-init'}
                    className={rightChanged ? styles.countTick : undefined}
                  >
                    +{displayRightCount}
                  </span>
                </span>
              </div>
              <span className="text-[11px] whitespace-nowrap text-muted-foreground">更多节点</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
