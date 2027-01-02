import { useState } from 'react';
import type {
  SubworkflowNodeDef,
  WorkflowNodeRunState,
  WorkflowRun,
  WorkflowTemplate,
} from '@izzy/shared';
import { ChevronRight, Layers, SlidersHorizontal } from 'lucide-react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { resolveWorkflowProgressDisplay, SHADOW_CLASS_BY_TONE } from './inlineWorkflowCardHelpers';
import styles from './InlineWorkflowCard.module.css';
import { InlineWorkflowTimeline } from './InlineWorkflowTimeline';
import {
  AURA_TONE_BY_NODE_TONE,
  CARD_BG_CLASS,
  CARD_SELECTED_SHADOW_CLASS,
  GLASS_SHEEN_BG,
  GLASS_VEIL_BG,
  type WorkflowNodeVisualTone,
} from './workflowCardStyles';
import type { NodePosition } from './workflowGraphLayout';
import type { SubworkflowRuntimeSummary } from './workflowHierarchySelectors';
import { WorkflowNodeAttentionPopover } from './WorkflowNodeAttentionPopover';
import { WorkflowNodePortDots, type WorkflowNodePorts } from './WorkflowNodePortDots';

export interface WorkflowSubworkflowNodeCardProps {
  readonly surfaceKey: string;
  readonly node: SubworkflowNodeDef;
  readonly subTemplate?: WorkflowTemplate;
  readonly subSummary: SubworkflowRuntimeSummary | null;
  readonly pos: NodePosition;
  readonly nodeW: number;
  readonly nodeH: number;
  readonly run?: WorkflowRun | null;
  readonly nodeState?: WorkflowNodeRunState;
  readonly selected: boolean;
  readonly ports: WorkflowNodePorts;
  readonly attentionOpen?: boolean;
  readonly onAttentionOpenChange?: (open: boolean) => void;
  readonly onSelect: () => void;
  readonly onDrillIn?: (childRunId: string) => void;
}

export function WorkflowSubworkflowNodeCard({
  surfaceKey,
  node,
  subTemplate,
  subSummary,
  pos,
  nodeW,
  nodeH,
  run,
  nodeState,
  selected,
  ports,
  attentionOpen,
  onAttentionOpenChange,
  onSelect,
  onDrillIn,
}: WorkflowSubworkflowNodeCardProps) {
  const activeChildRun = run ? (subSummary?.activeChildRun ?? null) : null;
  const rawStatus = subSummary ? subSummary.status : (nodeState?.status ?? 'pending');
  const bubbledAttention = run ? (subSummary?.bubbledAttention ?? null) : null;

  const tone: WorkflowNodeVisualTone = !run
    ? 'template'
    : bubbledAttention?.kind === 'error'
      ? 'error'
      : bubbledAttention
        ? 'waiting_input'
        : rawStatus === 'waiting_subworkflow'
          ? 'running'
          : rawStatus;

  const isPending = tone === 'pending';
  const isGlassOnly = tone === 'pending' || tone === 'template';
  const isActiveAura = tone === 'running' || tone === 'waiting_input';

  const innerNodes = activeChildRun?.graph.nodes ?? subTemplate?.graph.nodes ?? [];
  const nCount = innerNodes.length;
  const eCount = activeChildRun?.graph.exits?.length ?? subTemplate?.graph.exits?.length ?? 0;
  const totalCount = subSummary && subSummary.totalCount > 0 ? subSummary.totalCount : nCount;
  const completedCount = subSummary?.completedCount ?? 0;
  const progress = resolveWorkflowProgressDisplay({
    run: activeChildRun,
    doneCount: completedCount,
    totalCount,
    completedExitLabel: subSummary?.completedExitLabel,
    partialCompletedFallback: 'hide',
  });
  const templateMeta = eCount > 0 ? `${nCount} 节点 · ${eCount} 出口` : `${nCount} 节点`;
  const canDrill = Boolean(run && activeChildRun && onDrillIn);

  const [countTickState, setCountTickState] = useState({ prev: completedCount, ticked: false });
  if (countTickState.prev !== completedCount) {
    setCountTickState({ prev: completedCount, ticked: true });
  }

  const handleActivate = () => {
    if (run && activeChildRun && onDrillIn) {
      onDrillIn(activeChildRun.id);
      return;
    }
    onSelect();
  };

  return (
    <div
      style={{ left: `${pos.x}px`, top: `${pos.y}px`, width: `${nodeW}px`, height: `${nodeH}px` }}
      className="absolute z-10"
    >
      <div
        role="button"
        tabIndex={0}
        data-workflow-node={node.id}
        data-node-kind="subworkflow"
        data-subworkflow-container={node.id}
        data-node-status={tone}
        onClick={(e) => {
          e.stopPropagation();
          handleActivate();
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            handleActivate();
          } else if (e.key === ' ') {
            e.preventDefault();
          }
        }}
        onKeyUp={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === ' ') {
            e.preventDefault();
            handleActivate();
          }
        }}
        className="group/node relative z-10 h-full w-full cursor-pointer rounded-[20px] select-none hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-safe:transition-transform motion-safe:duration-150"
      >
        <WorkflowNodePortDots ports={ports} />

        {run && bubbledAttention ? (
          <div
            data-node-attention-anchor
            onClick={(e) => e.stopPropagation()}
            className="absolute bottom-full left-3 z-20 pb-1.5"
          >
            <WorkflowNodeAttentionPopover
              run={run}
              bubbledAttention={bubbledAttention}
              open={attentionOpen}
              onOpenChange={onAttentionOpenChange}
            />
          </div>
        ) : null}

        <div
          className={cn(
            'relative flex h-full w-full flex-col justify-between overflow-hidden rounded-[20px] border-0 px-4 py-3.5 motion-safe:transition-[box-shadow,background-color] motion-safe:duration-200',
            run ? 'gap-2.5' : 'gap-2',
            CARD_BG_CLASS[tone],
            selected ? CARD_SELECTED_SHADOW_CLASS[tone] : SHADOW_CLASS_BY_TONE[tone],
          )}
        >
          <AuraSurfaceLayer
            surfaceId={surfaceKey}
            tone={AURA_TONE_BY_NODE_TONE[tone]}
            width={nodeW}
            height={nodeH}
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

          <div className="relative z-10 flex min-h-0 flex-1 flex-col justify-between gap-2">
            <div
              data-subworkflow-header={node.id}
              className="flex h-[22px] shrink-0 items-center justify-between gap-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <Layers className="size-3.5 shrink-0 text-workflow-text" aria-hidden="true" />
                <span
                  data-node-title
                  className={cn(
                    'truncate text-[13px] leading-tight font-semibold tracking-[-0.02em]',
                    isPending ? 'text-foreground/75' : 'text-foreground',
                  )}
                >
                  {node.title}
                </span>
                {nodeState && nodeState.round > 0 ? (
                  <span className="shrink-0 font-mono text-[10px] font-medium text-secondary-foreground/65">
                    R{nodeState.round}
                  </span>
                ) : null}
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {!run ? (
                  <span className="font-mono text-[10px] font-medium text-muted-foreground/85 tabular-nums">
                    {templateMeta}
                  </span>
                ) : progress.kind === 'exit' ? (
                  <span className="inline-flex h-[18px] max-w-[104px] items-center rounded-full bg-workflow-soft/80 px-2 text-[10px] font-medium text-workflow-text">
                    <span className="truncate">{progress.label}</span>
                  </span>
                ) : progress.kind === 'count' ? (
                  <span className="font-mono text-[10.5px] font-medium text-muted-foreground tabular-nums">
                    <span
                      key={countTickState.ticked ? `done-${progress.done}` : 'done-init'}
                      className={countTickState.ticked ? styles.countTick : undefined}
                    >
                      {progress.done}
                    </span>
                    /{progress.total}
                  </span>
                ) : null}

                {canDrill ? (
                  <ChevronRight
                    data-subworkflow-drill-chevron
                    className="size-3.5 shrink-0 text-muted-foreground/75 motion-safe:transition-transform motion-safe:duration-150 group-hover/node:translate-x-0.5 group-hover/node:text-foreground"
                    aria-hidden="true"
                  />
                ) : null}

                {run ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        data-node-inspector-btn
                        aria-label="配置与运行"
                        aria-expanded={selected}
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelect();
                        }}
                        className={cn(
                          'size-6 shrink-0 rounded-lg hover:bg-card/70 hover:text-primary-text hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                          selected
                            ? 'bg-card/70 text-primary-text opacity-100'
                            : 'text-secondary-foreground/80 opacity-45 group-hover/node:text-foreground group-hover/node:opacity-100 group-focus-within/node:opacity-100',
                        )}
                      >
                        <SlidersHorizontal className="size-3.5" aria-hidden="true" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={6}>
                      配置与运行
                    </TooltipContent>
                  </Tooltip>
                ) : null}
              </div>
            </div>

            <div
              data-subworkflow-mini-canvas={node.id}
              className={cn('min-w-0', !run && 'my-auto pb-1')}
            >
              <InlineWorkflowTimeline
                run={activeChildRun}
                nodes={innerNodes}
                showStatusLabel={Boolean(run)}
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
