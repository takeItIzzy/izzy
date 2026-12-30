import { isAgentWorkflowNode, type ArtifactMeta, type ProviderId } from '@izzy/shared';
import { ChevronRight, FileText, Layers, SlidersHorizontal } from 'lucide-react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type {
  WorkflowNodeDef,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
  WorkflowRun,
} from '@/store/workflowStoreTypes';
import {
  AURA_TONE_BY_NODE_TONE,
  CARD_BG_CLASS,
  CARD_SELECTED_SHADOW_CLASS,
  CARD_SHADOW_CLASS,
  GLASS_SHEEN_BG,
  GLASS_VEIL_BG,
  type WorkflowNodeVisualTone,
} from './workflowCardStyles';
import type { NodePosition } from './workflowGraphLayout';
import type { SubworkflowRuntimeSummary } from './workflowHierarchySelectors';
import { resolveNodeAttention } from './workflowNodeAttention';
import { WorkflowNodeAttentionPopover } from './WorkflowNodeAttentionPopover';
import {
  WorkflowNodePortDots,
  type WorkflowNodePorts,
  type WorkflowPortDot,
  type WorkflowPortTone,
} from './WorkflowNodePortDots';

export type { WorkflowNodePorts, WorkflowPortDot, WorkflowPortTone };

export interface WorkflowNodeCardProps {
  readonly node: WorkflowNodeDef;
  readonly pos: NodePosition;
  readonly nodeW: number;
  readonly nodeH: number;
  readonly run?: WorkflowRun | null;
  readonly nodeState?: WorkflowNodeRunState;
  readonly artifacts: readonly ArtifactMeta[];
  readonly selected: boolean;
  readonly ports: WorkflowNodePorts;
  readonly subSummary?: SubworkflowRuntimeSummary | null;
  readonly attentionOpen?: boolean;
  readonly onAttentionOpenChange?: (open: boolean) => void;
  readonly onSelect: () => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onOpenArtifact?: (artifactId: string) => void;
  readonly onDrillIntoRun?: (childRunId: string) => void;
}

function resolveModelLabel(
  provider: ProviderId,
  modelId: string,
  catalogLabel?: string,
): { label: string; isCodex: boolean } {
  return {
    label: catalogLabel || modelId || '默认模型',
    isCodex: provider === 'codex',
  };
}

export function WorkflowNodeCard({
  node,
  pos,
  nodeW,
  nodeH,
  run,
  nodeState,
  artifacts,
  selected,
  ports,
  subSummary,
  attentionOpen,
  onAttentionOpenChange,
  onSelect,
  onOpenSession,
  onOpenArtifact,
  onDrillIntoRun,
}: WorkflowNodeCardProps) {
  const status: WorkflowNodeRunStatus = nodeState?.status ?? 'pending';
  const attention = resolveNodeAttention(run, node, nodeState);
  const bubbled = subSummary?.bubbledAttention ?? null;
  const displayAttention = attention
    ? {
        kind: attention.kind,
        severity: attention.severity,
        tooltip: attention.tooltip,
      }
    : bubbled
      ? {
          kind: bubbled.kind,
          severity: bubbled.severity,
          tooltip: bubbled.tooltip,
        }
      : null;
  const tone: WorkflowNodeVisualTone = !run
    ? 'template'
    : bubbled?.kind === 'error'
      ? 'error'
      : bubbled || attention?.kind === 'paused_limit' || status === 'waiting_subworkflow'
        ? 'waiting_input'
        : status;
  const isPending = tone === 'pending';
  const isGlassOnly = tone === 'pending' || tone === 'template';
  const isActiveAura = tone === 'running' || tone === 'waiting_input';
  const agentProvider = isAgentWorkflowNode(node) ? node.provider : undefined;
  const agentModelId = isAgentWorkflowNode(node) ? node.modelId : undefined;
  const catalogLabel = useWorkbenchStore((s) =>
    agentProvider && agentModelId
      ? s.models.find((m) => m.provider === agentProvider && m.id === agentModelId)?.label
      : undefined,
  );
  const modelInfo = resolveModelLabel(
    agentProvider ?? 'antigravity',
    agentModelId ?? '子工作流',
    catalogLabel,
  );
  const latestSid =
    nodeState && nodeState.sessionIds.length > 0
      ? nodeState.sessionIds[nodeState.sessionIds.length - 1]
      : undefined;
  const handleCardActivate = () => {
    if (run && latestSid && onOpenSession) {
      onOpenSession(latestSid);
      return;
    }
    onSelect();
  };

  return (
    <div
      role="button"
      tabIndex={0}
      data-workflow-node={node.id}
      data-node-status={tone}
      onClick={(e) => {
        e.stopPropagation();
        handleCardActivate();
      }}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') {
          e.preventDefault();
          handleCardActivate();
        } else if (e.key === ' ') {
          e.preventDefault();
        }
      }}
      onKeyUp={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === ' ') {
          e.preventDefault();
          handleCardActivate();
        }
      }}
      style={{
        left: `${pos.x}px`,
        top: `${pos.y}px`,
        width: `${nodeW}px`,
        height: `${nodeH}px`,
      }}
      className={cn(
        'group/node absolute z-10 flex cursor-pointer flex-col rounded-[18px] border-0 px-3.5 py-3 transition-transform duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
        CARD_BG_CLASS[tone],
        selected ? CARD_SELECTED_SHADOW_CLASS[tone] : CARD_SHADOW_CLASS[tone],
      )}
    >
      {/* Layer 1: Luminous viscous gas (or asymmetric bottom-right jade wash on done) */}
      <AuraSurfaceLayer
        surfaceId={node.id}
        tone={AURA_TONE_BY_NODE_TONE[tone]}
        width={nodeW}
        height={nodeH}
      />

      {/* Layer 2: Optical glass veil (active aura only) + feather-light catchlight */}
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

      <WorkflowNodePortDots ports={ports} />

      {run && displayAttention ? (
        <div
          data-node-attention-anchor
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-full left-2 z-20 pb-1.5"
        >
          <WorkflowNodeAttentionPopover
            run={run}
            attention={attention}
            bubbledAttention={bubbled}
            lastSessionId={latestSid}
            open={attentionOpen}
            onOpenChange={onAttentionOpenChange}
          />
        </div>
      ) : null}

      <div className="relative z-10 flex min-h-0 min-w-0 flex-1 flex-col justify-between gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start gap-1.5">
              <span
                data-node-title
                className={cn(
                  'line-clamp-2 text-[13px] leading-[1.28] font-semibold tracking-[-0.02em]',
                  isPending ? 'text-foreground/72' : 'text-foreground',
                )}
              >
                {node.title}
              </span>
              {nodeState && nodeState.round > 0 ? (
                <span className="mt-[2px] shrink-0 font-mono text-[10px] font-medium text-secondary-foreground/75">
                  R{nodeState.round}
                </span>
              ) : null}
            </div>
            <div
              className={cn(
                'mt-1 flex items-center gap-1.5 text-[11px]',
                isPending ? 'text-muted-foreground/82' : 'text-secondary-foreground',
              )}
            >
              <span
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  modelInfo.isCodex ? 'bg-provider-codex' : 'bg-provider-antigravity',
                )}
              />
              <span className="truncate">{modelInfo.label}</span>
            </div>
          </div>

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
                    'size-6 shrink-0 rounded-lg transition-[opacity,color,background-color] hover:bg-card/70 hover:text-primary-text hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                    selected
                      ? 'bg-card/70 text-primary-text opacity-100'
                      : 'text-secondary-foreground/80 opacity-55 group-hover/node:text-foreground group-hover/node:opacity-100 group-focus-within/node:opacity-100',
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

        {subSummary?.activeChildRun ? (
          <div data-node-dynamic-subflow className="flex min-w-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-node-subflow-chip={subSummary.activeChildRun.id}
              onClick={(e) => {
                e.stopPropagation();
                onDrillIntoRun?.(subSummary.activeChildRun!.id);
              }}
              className="h-[22px] max-w-full min-w-0 shrink gap-1.5 rounded-md border border-border/55 bg-card/85 px-2 text-[10.5px] font-normal text-secondary-foreground hover:border-border-strong hover:bg-muted hover:text-foreground dark:bg-card/80"
            >
              <Layers className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
              <span className="min-w-0 truncate">
                {subSummary.activeChildRun.name}
                {subSummary.activeStepTitle ? ` · ${subSummary.activeStepTitle}` : ''}
              </span>
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            </Button>
          </div>
        ) : artifacts.length > 0 ? (
          <div data-node-artifacts className="flex min-w-0 items-center gap-1">
            {(() => {
              const primaryArtifact = artifacts[0]!;
              const overflowArtifacts = artifacts.slice(1);
              return (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenArtifact?.(primaryArtifact.id);
                    }}
                    className="h-[22px] max-w-full min-w-0 shrink gap-1.5 rounded-md border border-border/55 bg-card/85 px-2 text-[10.5px] font-normal text-secondary-foreground hover:border-border-strong hover:bg-muted hover:text-foreground dark:bg-card/80"
                  >
                    <FileText className="size-3 shrink-0 text-muted-foreground transition-colors group-hover/button:text-foreground" />
                    <span className="min-w-0 truncate">{primaryArtifact.title}</span>
                  </Button>
                  {overflowArtifacts.length > 0 ? (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span
                          data-node-artifacts-overflow
                          className="inline-flex h-[22px] shrink-0 items-center rounded-md border border-border/55 bg-card/85 px-1.5 font-mono text-[10px] font-medium text-muted-foreground tabular-nums dark:bg-card/80"
                        >
                          +{overflowArtifacts.length}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" sideOffset={6} className="max-w-[240px]">
                        <div className="flex flex-col gap-0.5">
                          {overflowArtifacts.map((art) => (
                            <span key={art.id} className="truncate">
                              {art.title}
                            </span>
                          ))}
                        </div>
                      </TooltipContent>
                    </Tooltip>
                  ) : null}
                </>
              );
            })()}
          </div>
        ) : null}
      </div>
    </div>
  );
}
