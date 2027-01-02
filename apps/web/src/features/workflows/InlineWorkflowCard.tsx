import { useEffect, useRef, useState } from 'react';
import { isSubworkflowNode } from '@izzy/shared';
import { ArrowRight, Check, ChevronRight, Layers, Play, Workflow } from 'lucide-react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Button } from '@/components/ui/button';
import { useWorkbenchNavigation } from '@/features/navigation/WorkbenchNavigationContext';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  extractWorkflowGoalSubtitle,
  getStepStatusTextClass,
  getStepTitleClass,
  InlineWorkflowStepGlyph,
  resolveStatusMeta,
  resolveStepState,
  resolveTone,
  resolveWorkflowProgressDisplay,
  SHADOW_CLASS_BY_TONE,
  startDraftAndOpenIfNeeded,
} from './inlineWorkflowCardHelpers';
import styles from './InlineWorkflowCard.module.css';
import { InlineWorkflowTimeline } from './InlineWorkflowTimeline';
import {
  AURA_TONE_BY_NODE_TONE,
  CARD_BG_CLASS,
  GLASS_SHEEN_BG,
  GLASS_VEIL_BG,
} from './workflowCardStyles';
import { resolveDeepAttention } from './workflowHierarchySelectors';

export interface InlineWorkflowCardProps {
  readonly runId: string;
  readonly compact?: boolean;
  readonly onOpenRun?: (workspaceId: string, runId: string) => void;
}

export function InlineWorkflowCard({ runId, compact = false, onOpenRun }: InlineWorkflowCardProps) {
  const run = useWorkbenchStore((s) => s.workflowRunsById[runId]);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const parentSuspended = useWorkbenchStore((s) => {
    const child = s.workflowRunsById[runId];
    if (!child || !child.parentRunId || !child.parentNodeId) return false;
    const parent = s.workflowRunsById[child.parentRunId];
    return (
      parent?.status === 'running' &&
      parent.nodeStates[child.parentNodeId]?.waitingSubworkflowRunId === child.id
    );
  });
  const nav = useWorkbenchNavigation();
  const startDraftWorkflowRun = useWorkbenchStore((s) => s.startDraftWorkflowRun);

  const surfaceRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 540, h: 132 });
  const doneCountForHook = run
    ? run.graph.nodes.filter((n) => run.nodeStates[n.id]?.status === 'done').length
    : 0;
  const prevDoneRef = useRef(doneCountForHook);
  const [doneChanged, setDoneChanged] = useState(false);

  useEffect(() => {
    if (prevDoneRef.current !== doneCountForHook) {
      prevDoneRef.current = doneCountForHook;
      setDoneChanged(true);
    }
  }, [doneCountForHook]);

  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const update = () => {
      const w = Math.max(200, Math.round(el.offsetWidth));
      const h = Math.max(80, Math.round(el.offsetHeight));
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [run?.id, run?.status]);

  if (!run) return null;

  const effectiveOpenRun = onOpenRun ?? nav.openWorkflowRun;
  const openRun = () => {
    effectiveOpenRun(run.workspaceId, run.id);
  };
  const goalSubtitle = extractWorkflowGoalSubtitle(run.goal, run.name);

  if (run.status === 'draft') {
    return (
      <div
        data-inline-workflow-card={run.id}
        className="my-1.5 flex w-full max-w-[520px] flex-col gap-2.5 rounded-2xl border border-border bg-card p-3.5 shadow-card"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Workflow className="size-3.5 shrink-0 text-workflow-text" />
            <span className="truncate text-[13px] font-semibold text-foreground">{run.name}</span>
            <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
              <span
                aria-hidden="true"
                className="size-1.5 rounded-full border border-muted-foreground/70 bg-transparent"
              />
              <span>草稿</span>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-inline-workflow-open
              onClick={openRun}
              className="h-7 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
            >
              查看流程图
            </Button>
            <Button
              type="button"
              size="xs"
              data-inline-workflow-start
              onClick={() =>
                void startDraftAndOpenIfNeeded({
                  runId: run.id,
                  workspaceId: run.workspaceId,
                  startDraftWorkflowRun,
                  getActiveRunByWorkspace: () =>
                    useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace,
                  onOpenRun: effectiveOpenRun,
                })
              }
              className="h-7 gap-1 rounded-full px-3 text-[11.5px]"
            >
              <Play className="size-3" />
              <span>开始运行</span>
            </Button>
          </div>
        </div>
        {goalSubtitle ? (
          <p
            data-inline-workflow-goal=""
            title={goalSubtitle}
            className="truncate text-[11.5px] leading-snug text-muted-foreground"
          >
            {goalSubtitle}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-1.5">
          {run.graph.nodes.map((node, idx) => {
            const isDone = run.nodeStates[node.id]?.status === 'done';
            return (
              <div key={node.id} className="inline-flex items-center gap-1.5">
                <span
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11.5px] text-foreground',
                    isDone ? 'border-success/35 bg-success/10' : 'border-border/80 bg-secondary/70',
                  )}
                >
                  {isDone ? (
                    <Check
                      aria-hidden="true"
                      data-draft-node-done={node.id}
                      className="size-3 shrink-0 text-success"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="size-1.5 rounded-full border border-muted-foreground/60 bg-transparent"
                    />
                  )}
                  <span>{node.title}</span>
                </span>
                {idx < run.graph.nodes.length - 1 ? (
                  <ArrowRight className="size-3 shrink-0 text-muted-foreground/60" />
                ) : null}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  const bubbled = run.status === 'completed' ? null : resolveDeepAttention(run, workflowRunsById);
  const tone = resolveTone(run, bubbled);
  const isActiveAura = tone === 'running' || tone === 'waiting_input';
  const meta = resolveStatusMeta(run, bubbled);
  const innerNodes = run.graph.nodes;
  const doneCount = doneCountForHook;
  const totalCount = innerNodes.length;
  const progress = resolveWorkflowProgressDisplay({
    run,
    doneCount,
    totalCount,
    partialCompletedFallback: 'hide',
  });

  return (
    <div className={cn('relative my-2 w-full', !compact && 'max-w-[540px]')}>
      <div
        ref={surfaceRef}
        role="button"
        tabIndex={0}
        data-inline-workflow-card={run.id}
        data-inline-workflow-open
        data-inline-suspended={parentSuspended ? 'true' : 'false'}
        onClick={openRun}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            openRun();
          } else if (e.key === ' ') {
            e.preventDefault();
          }
        }}
        onKeyUp={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === ' ') openRun();
        }}
        className={cn(
          'group/inline relative z-10 cursor-pointer overflow-hidden rounded-[20px] border-0 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:duration-300',
          compact
            ? 'px-4 py-3.5 motion-safe:transition-[transform,box-shadow,background-color] active:scale-[0.985]'
            : 'px-[18px] py-4 hover:-translate-y-0.5 motion-safe:transition-[transform,box-shadow,background-color]',
          CARD_BG_CLASS[tone],
          SHADOW_CLASS_BY_TONE[tone],
        )}
      >
        <AuraSurfaceLayer
          surfaceId={`inline-workflow:${run.id}`}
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
          <div className="absolute inset-0" style={{ background: GLASS_SHEEN_BG }} />
        </div>

        <div className="relative z-10 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Layers className="size-4 shrink-0 text-workflow-text" aria-hidden="true" />
              <span className="truncate text-[13.5px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
                {run.name}
              </span>
              <span
                className={cn(
                  'inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium motion-safe:transition-colors motion-safe:duration-200',
                  meta.textClass,
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'size-1.5 rounded-full motion-safe:transition-colors motion-safe:duration-200',
                    meta.dotClass,
                  )}
                />
                <span>{meta.label}</span>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {progress.kind === 'exit' ? (
                <span className="inline-flex h-[18px] max-w-[104px] items-center rounded-full bg-workflow-soft/80 px-2 text-[10px] font-medium text-workflow-text">
                  <span className="truncate">{progress.label}</span>
                </span>
              ) : progress.kind === 'count' ? (
                <span className="font-mono text-[11px] font-medium text-muted-foreground tabular-nums">
                  <span
                    key={doneChanged ? `done-${progress.done}` : 'done-init'}
                    className={doneChanged ? styles.countTick : undefined}
                  >
                    {progress.done}
                  </span>
                  /{progress.total}
                </span>
              ) : null}
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground/80',
                  !compact &&
                    'motion-safe:transition-transform motion-safe:duration-150 group-hover/inline:translate-x-0.5 group-hover/inline:text-foreground',
                )}
                aria-hidden="true"
              />
            </div>
          </div>

          {goalSubtitle ? (
            <p
              data-inline-workflow-goal=""
              title={goalSubtitle}
              className="-mt-1.5 truncate pl-6 text-[11.5px] leading-snug text-muted-foreground"
            >
              {goalSubtitle}
            </p>
          ) : null}

          {compact ? (
            <div className="flex flex-col pt-0.5">
              {innerNodes.map((inner, idx) => {
                const step = resolveStepState(run, inner);
                const nextNode = innerNodes[idx + 1];
                const nextSkipped = nextNode ? resolveStepState(run, nextNode).skipped : false;
                const isLast = idx === innerNodes.length - 1;
                return (
                  <div key={inner.id} className="flex items-stretch gap-2.5">
                    <div className="flex w-4 shrink-0 flex-col items-center">
                      <div className="flex h-6 shrink-0 items-center justify-center">
                        <InlineWorkflowStepGlyph status={step.status} />
                      </div>
                      {!isLast ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            'my-0.5 min-h-3 w-[1.5px] flex-1 rounded-full motion-safe:transition-colors motion-safe:duration-300',
                            step.status === 'done' && !nextSkipped
                              ? 'bg-success/55'
                              : 'bg-foreground/18',
                          )}
                        />
                      ) : null}
                    </div>
                    <div
                      className={cn(
                        'flex min-w-0 flex-1 items-center justify-between gap-2',
                        !isLast && 'pb-2.5',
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
          ) : (
            <InlineWorkflowTimeline run={run} />
          )}

          {parentSuspended && run.status !== 'completed' ? (
            <div className="flex items-center gap-2 border-t border-border/55 pt-2.5 text-[11.5px] text-secondary-foreground">
              <AuraOrbLoader pulseSeq={1} className="shrink-0" />
              <span className="truncate">等待子流完成后自动唤醒</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
