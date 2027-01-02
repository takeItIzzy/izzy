import { useEffect, useRef, useState } from 'react';
import {
  isSubworkflowNode,
  type SubworkflowNodeDef,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import { ChevronRight, Layers } from 'lucide-react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import {
  getStepStatusTextClass,
  getStepTitleClass,
  InlineWorkflowStepGlyph,
  resolveStatusMeta,
  resolveStepState,
  resolveWorkflowProgressDisplay,
  SHADOW_CLASS_BY_TONE,
} from '@/features/workflows/inlineWorkflowCardHelpers';
import {
  AURA_TONE_BY_NODE_TONE,
  CARD_BG_CLASS,
  GLASS_SHEEN_BG,
  GLASS_VEIL_BG,
  type WorkflowNodeVisualTone,
} from '@/features/workflows/workflowCardStyles';
import type { SubworkflowRuntimeSummary } from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';

export interface MobileSubworkflowCardProps {
  readonly surfaceKey: string;
  readonly node: SubworkflowNodeDef;
  readonly subTemplate?: WorkflowTemplate;
  readonly round: number;
  readonly subSummary: SubworkflowRuntimeSummary | null;
  readonly onDrillIn: (childRunId: string) => void;
}

function resolveCardTone(
  attention: SubworkflowRuntimeSummary['bubbledAttention'],
  rawStatus: string | undefined,
): WorkflowNodeVisualTone {
  if (attention?.kind === 'error') return 'error';
  if (attention) return 'waiting_input';
  if (rawStatus === 'done') return 'done';
  if (rawStatus === 'running' || rawStatus === 'waiting_subworkflow') return 'running';
  if (rawStatus === 'waiting_input') return 'waiting_input';
  if (rawStatus === 'error') return 'error';
  return 'pending';
}

/**
 * Single continuous liquid-glass aura subworkflow card with a borderless `items-start`
 * vertical timeline stepper (zero nested mini-cards, zero separate bubbled alert strip).
 */
export function MobileSubworkflowCard({
  surfaceKey,
  node,
  subTemplate,
  round,
  subSummary,
  onDrillIn,
}: MobileSubworkflowCardProps) {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 340, h: 168 });

  const activeChildRun: WorkflowRun | null = subSummary?.activeChildRun ?? null;
  const attention = subSummary?.bubbledAttention ?? null;
  const tone = resolveCardTone(attention, subSummary?.status);
  const isActiveAura = tone === 'running' || tone === 'waiting_input';
  const isGlassOnly = tone === 'pending' || tone === 'template';
  const statusMeta = activeChildRun ? resolveStatusMeta(activeChildRun, attention) : null;
  const innerNodes = activeChildRun?.graph.nodes ?? subTemplate?.graph.nodes ?? [];
  const totalCount =
    subSummary && subSummary.totalCount > 0 ? subSummary.totalCount : innerNodes.length;
  const completedCount = subSummary?.completedCount ?? 0;
  const progress = resolveWorkflowProgressDisplay({
    run: activeChildRun,
    doneCount: completedCount,
    totalCount,
    completedExitLabel: subSummary?.completedExitLabel,
    partialCompletedFallback: 'hide',
  });
  const canDrill = Boolean(activeChildRun);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setSize((prev) => (Math.abs(prev.w - w) > 2 || Math.abs(prev.h - h) > 2 ? { w, h } : prev));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeChildRun?.id, innerNodes.length]);

  const cardClass = cn(
    'group/msub relative flex flex-col overflow-hidden rounded-[20px] border-0 px-4 py-3.5 select-none',
    CARD_BG_CLASS[tone],
    SHADOW_CLASS_BY_TONE[tone],
    canDrill &&
      'cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-[transform,box-shadow,background-color] motion-safe:duration-200 active:scale-[0.985]',
  );

  const innerContent = (
    <>
      <AuraSurfaceLayer
        surfaceId={surfaceKey}
        tone={AURA_TONE_BY_NODE_TONE[tone]}
        width={size.w}
        height={size.h}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden rounded-[inherit]"
      >
        {isActiveAura ? (
          <div className="absolute inset-0" style={{ background: GLASS_VEIL_BG }} />
        ) : null}
        <div
          className={cn('absolute inset-0', isGlassOnly && 'opacity-75')}
          style={{ background: GLASS_SHEEN_BG }}
        />
      </div>

      <div className="relative z-10 flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Layers className="size-4 shrink-0 text-workflow-text" aria-hidden="true" />
            <span className="truncate text-[13.5px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
              {node.title}
            </span>
            {round > 0 ? (
              <span className="shrink-0 font-mono text-[10px] font-medium text-secondary-foreground/65">
                R{round}
              </span>
            ) : null}
            {statusMeta ? (
              <span
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium motion-safe:transition-colors motion-safe:duration-200',
                  statusMeta.textClass,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn('size-1.5 rounded-full', statusMeta.dotClass)}
                />
                <span>{statusMeta.label}</span>
              </span>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {progress.kind === 'exit' ? (
              <span className="inline-flex h-[18px] max-w-[104px] items-center rounded-full bg-workflow-soft/80 px-2 text-[10px] font-medium text-workflow-text">
                <span className="truncate">{progress.label}</span>
              </span>
            ) : progress.kind === 'count' ? (
              <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                {progress.done}/{progress.total}
              </span>
            ) : null}
            {canDrill ? (
              <ChevronRight
                className="size-3.5 shrink-0 text-muted-foreground/80"
                aria-hidden="true"
              />
            ) : null}
          </div>
        </div>

        <div className="flex flex-col pt-0.5">
          {innerNodes.map((inner, idx) => {
            const step = resolveStepState(activeChildRun, inner);
            const nextNode = innerNodes[idx + 1];
            const nextSkipped = nextNode
              ? resolveStepState(activeChildRun, nextNode).skipped
              : false;
            const isLast = idx === innerNodes.length - 1;
            return (
              <div
                key={inner.id}
                data-mobile-timeline-step={inner.id}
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
                        step.status === 'done' && !nextSkipped
                          ? 'bg-success/55'
                          : 'bg-foreground/18',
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
                      <Layers
                        className="size-3 shrink-0 text-workflow-text/80"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  <div className="flex h-6 shrink-0 items-center gap-1.5">
                    {step.round > 0 ? (
                      <span className="font-mono text-[10px] font-medium text-secondary-foreground/70">
                        R{step.round}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        'text-[11px] leading-none',
                        getStepStatusTextClass(step.status),
                      )}
                    >
                      {step.statusLabel}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </>
  );

  if (activeChildRun) {
    return (
      <div
        ref={surfaceRef}
        role="button"
        tabIndex={0}
        data-mobile-subworkflow-card={node.id}
        onClick={() => onDrillIn(activeChildRun.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onDrillIn(activeChildRun.id);
          }
        }}
        className={cardClass}
      >
        {innerContent}
      </div>
    );
  }

  return (
    <div ref={surfaceRef} data-mobile-subworkflow-card={node.id} className={cardClass}>
      {innerContent}
    </div>
  );
}
