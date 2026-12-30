import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  CircleArrowRight,
  CornerDownRight,
  HelpCircle,
  RotateCcw,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { WorkflowRun } from '@/store/workflowStoreTypes';
import type { SubworkflowBubbledAttention } from './workflowHierarchySelectors';
import {
  resolveNodeAttention,
  type WorkflowNodeAttention,
  type WorkflowNodeAttentionKind,
} from './workflowNodeAttention';

export function renderAttentionIcon(kind: WorkflowNodeAttentionKind, className = 'size-3.5') {
  switch (kind) {
    case 'error':
      return <AlertCircle className={className} aria-hidden="true" />;
    case 'paused_limit':
      return <AlertTriangle className={className} aria-hidden="true" />;
    case 'waiting_input':
      return <HelpCircle className={className} aria-hidden="true" />;
    case 'stopped_without_handoff':
      return <CircleArrowRight className={className} aria-hidden="true" />;
  }
}

const ROW_BASE =
  'group/row flex h-auto w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-left font-normal whitespace-normal';
const ROW_PRIMARY = 'bg-primary-soft/55 text-foreground hover:bg-primary-soft';
const ROW_STANDARD = 'text-secondary-foreground hover:bg-accent hover:text-foreground';
const ROW_DESTRUCTIVE = 'text-destructive hover:bg-destructive-soft hover:text-destructive';

export interface WorkflowNodeAttentionPopoverBodyProps {
  readonly run: WorkflowRun;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly attention?: WorkflowNodeAttention | null;
  readonly bubbledAttention?: SubworkflowBubbledAttention | null;
  readonly lastSessionId?: string;
  readonly onRetry: (runId: string) => void;
  readonly onResolveLimit: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onAdvance: (runId: string, edgeId?: string) => void;
  readonly onDrillToBubbled: (workspaceId: string, attention: SubworkflowBubbledAttention) => void;
  readonly onActionDone?: () => void;
}

function resolveDirectDescription(run: WorkflowRun, attention: WorkflowNodeAttention): string {
  if (attention.kind === 'paused_limit' && attention.limitEdge) {
    const count = run.edgeTraversals[attention.limitEdge.id] ?? 0;
    return `「${attention.limitEdge.label}」已达 ${count}/${attention.limitEdge.maxTraversals} 次`;
  }
  if (attention.kind === 'stopped_without_handoff') {
    return attention.message.replace(/，可手动推进。$/, '');
  }
  return attention.message;
}

function renderActionRows(opts: {
  readonly run: WorkflowRun;
  readonly attention: WorkflowNodeAttention;
  readonly lastSessionId?: string;
  readonly includeTerminateRow: boolean;
  readonly onRetry: (runId: string) => void;
  readonly onResolveLimit: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onAdvance: (runId: string, edgeId?: string) => void;
  readonly onActionDone?: () => void;
}) {
  const {
    run,
    attention,
    lastSessionId,
    includeTerminateRow,
    onRetry,
    onResolveLimit,
    onOpenSession,
    onAdvance,
    onActionDone,
  } = opts;

  if (attention.kind === 'paused_limit') {
    const branchOptions = attention.branchOptions ?? [];
    const maxTraversals = attention.limitEdge?.maxTraversals;
    return (
      <div className="flex flex-col gap-0.5 border-t border-border p-1.5">
        {branchOptions.map(({ edge, targetTitle }, idx) => {
          const isPrimary = idx === 0;
          const subtitle = edge.label && edge.label !== targetTitle ? edge.label : null;
          return (
            <Button
              key={edge.id}
              type="button"
              variant="ghost"
              data-limit-branch-btn={edge.id}
              onClick={() => {
                onResolveLimit(run.id, 'branch', edge.id);
                onActionDone?.();
              }}
              className={cn(ROW_BASE, isPrimary ? ROW_PRIMARY : ROW_STANDARD)}
            >
              <span className="flex min-w-0 flex-1 items-start gap-2">
                <CornerDownRight
                  className={cn(
                    'mt-[3px] size-3.5 shrink-0',
                    isPrimary ? 'text-primary-text' : 'text-muted-foreground',
                  )}
                  aria-hidden="true"
                />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-[12.5px] leading-snug font-medium break-words text-foreground">
                    {targetTitle}
                  </span>
                  {subtitle ? (
                    <span className="truncate text-[11px] leading-tight text-muted-foreground">
                      {subtitle}
                    </span>
                  ) : null}
                </span>
              </span>
              <ArrowRight
                className={cn(
                  'size-3.5 shrink-0',
                  isPrimary ? 'text-primary-text' : 'text-muted-foreground/75',
                )}
                aria-hidden="true"
              />
            </Button>
          );
        })}

        <Button
          type="button"
          variant="ghost"
          data-limit-add-round-btn
          onClick={() => {
            onResolveLimit(run.id, 'add_round');
            onActionDone?.();
          }}
          className={cn(ROW_BASE, branchOptions.length === 0 ? ROW_PRIMARY : ROW_STANDARD)}
        >
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <RotateCcw
              className={cn(
                'mt-[3px] size-3.5 shrink-0',
                branchOptions.length === 0 ? 'text-primary-text' : 'text-muted-foreground',
              )}
              aria-hidden="true"
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="text-[12.5px] leading-snug font-medium text-foreground">
                再加 1 轮
              </span>
              {maxTraversals != null ? (
                <span className="font-mono text-[11px] leading-tight text-muted-foreground tabular-nums">
                  上限 {maxTraversals} → {maxTraversals + 1}
                </span>
              ) : null}
            </span>
          </span>
          <ArrowRight
            className={cn(
              'size-3.5 shrink-0',
              branchOptions.length === 0 ? 'text-primary-text' : 'text-muted-foreground/75',
            )}
            aria-hidden="true"
          />
        </Button>

        {includeTerminateRow ? (
          <Button
            type="button"
            variant="ghost"
            data-limit-terminate-btn
            onClick={() => {
              onResolveLimit(run.id, 'terminate');
              onActionDone?.();
            }}
            className={cn(ROW_BASE, ROW_DESTRUCTIVE)}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <Square className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="text-[12.5px] leading-snug font-medium">终止</span>
            </span>
          </Button>
        ) : null}
      </div>
    );
  }

  if (attention.kind === 'stopped_without_handoff') {
    const outEdges = attention.outEdges ?? [];
    return (
      <div className="flex flex-col gap-0.5 border-t border-border p-1.5">
        {outEdges.length > 0 ? (
          outEdges.map((edge, idx) => {
            const isPrimary = idx === 0;
            const targetTitle = edge.targetExitId
              ? (run.graph.exits?.find((ex) => ex.id === edge.targetExitId)?.label ?? '')
              : (run.graph.nodes.find((n) => n.id === edge.to)?.title ?? '');
            const primaryLabel = edge.label || targetTitle || '流转';
            const subtitle =
              targetTitle && edge.label && targetTitle !== edge.label
                ? `目标：${targetTitle}`
                : null;
            return (
              <Button
                key={edge.id}
                type="button"
                variant="ghost"
                data-inspector-advance-edge={edge.id}
                onClick={() => {
                  onAdvance(run.id, edge.id);
                  onActionDone?.();
                }}
                className={cn(ROW_BASE, isPrimary ? ROW_PRIMARY : ROW_STANDARD)}
              >
                <span className="flex min-w-0 flex-1 items-start gap-2">
                  <CornerDownRight
                    className={cn(
                      'mt-[3px] size-3.5 shrink-0',
                      isPrimary ? 'text-primary-text' : 'text-muted-foreground',
                    )}
                    aria-hidden="true"
                  />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-[12.5px] leading-snug font-medium break-words text-foreground">
                      {primaryLabel}
                    </span>
                    {subtitle ? (
                      <span className="truncate text-[11px] leading-tight text-muted-foreground">
                        {subtitle}
                      </span>
                    ) : null}
                  </span>
                </span>
                <ArrowRight
                  className={cn(
                    'size-3.5 shrink-0',
                    isPrimary ? 'text-primary-text' : 'text-muted-foreground/75',
                  )}
                  aria-hidden="true"
                />
              </Button>
            );
          })
        ) : (
          <Button
            type="button"
            variant="ghost"
            data-inspector-advance-complete
            onClick={() => {
              onAdvance(run.id);
              onActionDone?.();
            }}
            className={cn(ROW_BASE, ROW_PRIMARY)}
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <CornerDownRight className="size-3.5 shrink-0 text-primary-text" aria-hidden="true" />
              <span className="text-[12.5px] leading-snug font-medium text-foreground">
                继续推进
              </span>
            </span>
            <ArrowRight className="size-3.5 shrink-0 text-primary-text" aria-hidden="true" />
          </Button>
        )}
      </div>
    );
  }

  if (attention.kind === 'waiting_input') {
    if (!lastSessionId) return null;
    return (
      <div className="flex flex-col gap-0.5 border-t border-border p-1.5">
        <Button
          type="button"
          variant="ghost"
          data-inspector-answer-btn
          onClick={() => {
            onOpenSession(lastSessionId);
            onActionDone?.();
          }}
          className={cn(ROW_BASE, ROW_PRIMARY)}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            <CornerDownRight className="size-3.5 shrink-0 text-primary-text" aria-hidden="true" />
            <span className="text-[12.5px] leading-snug font-medium text-foreground">去回答</span>
          </span>
          <ArrowUpRight className="size-3.5 shrink-0 text-primary-text" aria-hidden="true" />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5 border-t border-border p-1.5">
      <Button
        type="button"
        variant="ghost"
        data-inspector-retry
        onClick={() => {
          onRetry(run.id);
          onActionDone?.();
        }}
        className={cn(ROW_BASE, ROW_DESTRUCTIVE)}
      >
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <RotateCcw className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="text-[12.5px] leading-snug font-medium">重试</span>
        </span>
        <ArrowRight className="size-3.5 shrink-0" aria-hidden="true" />
      </Button>
    </div>
  );
}

export function WorkflowNodeAttentionPopoverBody({
  run,
  workflowRunsById,
  attention,
  bubbledAttention,
  lastSessionId,
  onRetry,
  onResolveLimit,
  onOpenSession,
  onAdvance,
  onDrillToBubbled,
  onActionDone,
}: WorkflowNodeAttentionPopoverBodyProps) {
  if (attention) {
    const isDestructive = attention.severity === 'destructive';
    return (
      <section data-attention-popover-body={attention.kind} className="flex flex-col">
        <div className="flex flex-col gap-1 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className={cn('shrink-0', isDestructive ? 'text-destructive' : 'text-warning')}>
                {renderAttentionIcon(attention.kind)}
              </span>
              <span className="truncate text-[12.5px] font-semibold text-foreground">
                {attention.headerLabel}
              </span>
            </div>
            {attention.kind === 'paused_limit' ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-inspector-limit-terminate
                onClick={() => {
                  onResolveLimit(run.id, 'terminate');
                  onActionDone?.();
                }}
                className="-mr-1.5 h-6 shrink-0 rounded-md px-1.5 text-[11.5px] font-medium text-destructive hover:bg-destructive-soft hover:text-destructive"
              >
                终止
              </Button>
            ) : null}
          </div>
          <p
            className={cn(
              'pl-5 text-[11.5px] leading-relaxed break-words',
              attention.kind === 'error'
                ? 'font-mono text-destructive/90'
                : 'text-muted-foreground',
            )}
          >
            {resolveDirectDescription(run, attention)}
          </p>
        </div>

        {renderActionRows({
          run,
          attention,
          lastSessionId,
          includeTerminateRow: false,
          onRetry,
          onResolveLimit,
          onOpenSession,
          onAdvance,
          onActionDone,
        })}
      </section>
    );
  }

  if (!bubbledAttention) return null;

  const deepRun = workflowRunsById[bubbledAttention.deepRunId];
  const deepNode = deepRun?.graph.nodes.find((n) => n.id === bubbledAttention.deepNodeId);
  const deepNodeState = deepRun && deepNode ? deepRun.nodeStates[deepNode.id] : undefined;
  const deepAttention =
    deepRun && deepNode ? resolveNodeAttention(deepRun, deepNode, deepNodeState) : null;
  const deepLastSessionId =
    deepNodeState && deepNodeState.sessionIds.length > 0
      ? deepNodeState.sessionIds[deepNodeState.sessionIds.length - 1]
      : undefined;
  const isDestructive = bubbledAttention.severity === 'destructive';

  return (
    <section data-attention-bubbled className="flex flex-col">
      <div className="flex flex-col gap-1 px-3 py-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className={cn('shrink-0', isDestructive ? 'text-destructive' : 'text-warning')}>
              {renderAttentionIcon(bubbledAttention.kind)}
            </span>
            <span className="truncate text-[12.5px] font-semibold text-foreground">
              {bubbledAttention.label}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-attention-drill-btn
            onClick={() => {
              onDrillToBubbled(run.workspaceId, bubbledAttention);
              onActionDone?.();
            }}
            className="-mr-1.5 h-6 shrink-0 gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-primary-text hover:bg-accent hover:text-primary-text"
          >
            <span>直达处理</span>
            <ArrowUpRight className="size-3" />
          </Button>
        </div>
        <p
          className={cn(
            'pl-5 text-[11.5px] leading-relaxed break-words',
            isDestructive ? 'font-mono text-destructive/90' : 'text-muted-foreground',
          )}
        >
          {bubbledAttention.tooltip}
        </p>
      </div>

      {deepRun && deepAttention
        ? renderActionRows({
            run: deepRun,
            attention: deepAttention,
            lastSessionId: deepLastSessionId,
            includeTerminateRow: true,
            onRetry,
            onResolveLimit,
            onOpenSession,
            onAdvance,
            onActionDone,
          })
        : null}
    </section>
  );
}
