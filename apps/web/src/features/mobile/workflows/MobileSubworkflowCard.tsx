import type { SubworkflowNodeDef, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import { AlertCircle, AlertTriangle, Check, ChevronDown, ChevronRight, Layers } from 'lucide-react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import {
  AURA_TONE_BY_NODE_TONE,
  CARD_BG_CLASS,
  GLASS_SHEEN_BG,
  GLASS_VEIL_BG,
  type WorkflowNodeVisualTone,
} from '@/features/workflows/workflowCardStyles';
import type { SubworkflowRuntimeSummary } from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';

const MINI_SHADOW_CLASS: Record<WorkflowNodeVisualTone, string> = {
  running: '[box-shadow:var(--ds-wf-node-shadow-running)]',
  waiting_input: '[box-shadow:var(--ds-wf-node-shadow-waiting)]',
  done: '[box-shadow:var(--ds-wf-node-shadow-done)]',
  error: '[box-shadow:var(--ds-wf-node-shadow-error)]',
  pending: '[box-shadow:var(--ds-mobile-glass-shadow)]',
  template: '[box-shadow:var(--ds-mobile-glass-shadow)]',
};

function toVisualTone(status: string | undefined): WorkflowNodeVisualTone {
  if (status === 'done') return 'done';
  if (status === 'running' || status === 'waiting_subworkflow') return 'running';
  if (status === 'waiting_input') return 'waiting_input';
  if (status === 'error') return 'error';
  return 'pending';
}

function getTrayShadowClass(tone: WorkflowNodeVisualTone): string {
  if (tone === 'waiting_input') return '[box-shadow:var(--ds-wf-node-shadow-waiting)]';
  if (tone === 'error') return '[box-shadow:var(--ds-wf-node-shadow-error)]';
  return '[box-shadow:var(--ds-mobile-glass-shadow)]';
}

export interface MobileSubworkflowCardProps {
  readonly surfaceKey: string;
  readonly node: SubworkflowNodeDef;
  readonly subTemplate?: WorkflowTemplate;
  readonly round: number;
  readonly subSummary: SubworkflowRuntimeSummary | null;
  readonly onDrillIn: (childRunId: string) => void;
}

export function MobileSubworkflowCard({
  surfaceKey,
  node,
  subTemplate,
  round,
  subSummary,
  onDrillIn,
}: MobileSubworkflowCardProps) {
  const childRun: WorkflowRun | null = subSummary?.activeChildRun ?? null;
  const attention = subSummary?.bubbledAttention ?? null;
  const tone: WorkflowNodeVisualTone =
    attention?.kind === 'error'
      ? 'error'
      : attention?.kind === 'paused_limit' ||
          attention?.kind === 'waiting_input' ||
          attention?.kind === 'stopped_without_handoff'
        ? 'waiting_input'
        : toVisualTone(subSummary?.status);
  const innerNodes = childRun?.graph.nodes ?? subTemplate?.graph.nodes ?? [];
  const headerMeta =
    subSummary?.completedExitLabel ??
    `${subSummary?.completedCount ?? 0}/${subSummary?.totalCount ?? innerNodes.length}`;
  const canDrill = Boolean(childRun);

  const innerContent = (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden rounded-[inherit]"
      >
        <div className="absolute inset-0 opacity-60" style={{ background: GLASS_SHEEN_BG }} />
      </div>

      <div className="relative z-10 flex flex-col">
        <div className="mb-3 flex items-center justify-between gap-2 px-0.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <Layers className="size-4 shrink-0 text-workflow-text" aria-hidden="true" />
            <span className="truncate text-[14px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
              {node.title}
            </span>
            {round > 0 ? (
              <span className="shrink-0 font-mono text-[10.5px] font-medium text-secondary-foreground/70">
                R{round}
              </span>
            ) : null}
            {attention ? (
              attention.severity === 'destructive' ? (
                <AlertCircle className="size-3.5 shrink-0 text-destructive" aria-hidden="true" />
              ) : (
                <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
              )
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {subSummary?.completedExitLabel ? (
              <span className="inline-flex h-5 items-center rounded-full bg-workflow-soft/85 px-2 text-[10.5px] font-medium text-workflow-text">
                {headerMeta}
              </span>
            ) : (
              <span className="font-mono text-[10.5px] font-medium text-muted-foreground tabular-nums">
                {headerMeta}
              </span>
            )}
            {canDrill ? (
              <ChevronRight className="size-3.5 text-muted-foreground/75" aria-hidden="true" />
            ) : null}
          </div>
        </div>

        {attention ? (
          <div
            data-mobile-bubbled-alert={node.id}
            className={cn(
              'mb-2.5 flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium',
              attention.severity === 'destructive'
                ? 'bg-destructive-soft/80 text-destructive'
                : 'bg-warning-soft/80 text-warning-text',
            )}
          >
            <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
            <span className="truncate">
              {attention.label} · {attention.message}
            </span>
          </div>
        ) : null}

        <div className="flex flex-col">
          {innerNodes.map((inner, idx) => {
            const isAtLimitOrWait = Boolean(
              childRun &&
              childRun.currentNodeId === inner.id &&
              (childRun.status === 'paused_limit' ||
                childRun.status === 'waiting_input' ||
                childRun.status === 'stopped_without_handoff'),
            );
            const innerNs = childRun?.nodeStates[inner.id];
            const innerStatus: WorkflowNodeVisualTone = !childRun
              ? 'pending'
              : isAtLimitOrWait
                ? 'waiting_input'
                : toVisualTone(innerNs?.status);
            const innerRound = innerNs?.round ?? 0;
            const isActiveAura = innerStatus === 'running' || innerStatus === 'waiting_input';
            const statusText = isAtLimitOrWait
              ? childRun?.status === 'paused_limit'
                ? '达上限'
                : childRun?.status === 'stopped_without_handoff'
                  ? '待推进'
                  : '待确认'
              : innerStatus === 'done'
                ? '已完成'
                : innerStatus === 'running'
                  ? innerNs?.status === 'waiting_subworkflow'
                    ? '等待子流'
                    : '运行中'
                  : innerStatus === 'error'
                    ? '报错'
                    : innerStatus === 'waiting_input'
                      ? '待确认'
                      : inner.kind === 'subworkflow'
                        ? '子工作流'
                        : '待执行';

            return (
              <div key={inner.id} className="flex flex-col">
                {idx > 0 ? (
                  <div
                    aria-hidden="true"
                    className="flex h-3.5 flex-col items-center justify-center"
                  >
                    <span
                      className={cn(
                        'w-px flex-1',
                        (childRun?.nodeStates[innerNodes[idx - 1]!.id]?.status ?? 'pending') ===
                          'done'
                          ? 'bg-success/45'
                          : 'bg-border-strong/70',
                      )}
                    />
                    <ChevronDown
                      className={cn(
                        '-mt-1.5 size-2.5 shrink-0',
                        (childRun?.nodeStates[innerNodes[idx - 1]!.id]?.status ?? 'pending') ===
                          'done'
                          ? 'text-success/75'
                          : 'text-muted-foreground/60',
                      )}
                    />
                  </div>
                ) : null}

                <div
                  data-mobile-mini-step={inner.id}
                  className={cn(
                    'relative flex min-h-[42px] items-center justify-between gap-2 overflow-hidden rounded-[12px] border-0 px-3 py-2',
                    CARD_BG_CLASS[innerStatus],
                    MINI_SHADOW_CLASS[innerStatus],
                  )}
                >
                  <AuraSurfaceLayer
                    surfaceId={`${surfaceKey}:mini:${inner.id}`}
                    tone={AURA_TONE_BY_NODE_TONE[innerStatus]}
                    width={310}
                    height={44}
                  />
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-[1] overflow-hidden rounded-[inherit]"
                  >
                    {isActiveAura ? (
                      <div className="absolute inset-0" style={{ background: GLASS_VEIL_BG }} />
                    ) : null}
                    <div
                      className="absolute inset-0 opacity-65"
                      style={{ background: GLASS_SHEEN_BG }}
                    />
                  </div>

                  <div className="relative z-10 flex min-w-0 flex-1 items-center gap-2">
                    {innerStatus === 'running' ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                      />
                    ) : innerStatus === 'waiting_input' ? (
                      <AlertTriangle className="size-3 shrink-0 text-warning" aria-hidden="true" />
                    ) : innerStatus === 'error' ? (
                      <AlertCircle
                        className="size-3 shrink-0 text-destructive"
                        aria-hidden="true"
                      />
                    ) : innerStatus === 'done' ? (
                      <Check className="size-3 shrink-0 text-success" aria-hidden="true" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full border border-muted-foreground/55"
                      />
                    )}
                    <span
                      className={cn(
                        'truncate text-[12.5px] leading-tight font-semibold tracking-[-0.015em]',
                        innerStatus === 'pending' ? 'text-foreground/72' : 'text-foreground',
                      )}
                    >
                      {inner.title}
                    </span>
                    {inner.kind === 'subworkflow' ? (
                      <Layers
                        className="size-3 shrink-0 text-workflow-text/80"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>

                  <div className="relative z-10 flex shrink-0 items-center gap-1.5">
                    {innerRound > 0 ? (
                      <span className="font-mono text-[9.5px] font-medium text-secondary-foreground/65">
                        R{innerRound}
                      </span>
                    ) : null}
                    <span
                      className={cn(
                        'text-[10.5px] leading-none',
                        innerStatus === 'waiting_input'
                          ? 'font-medium text-warning-text'
                          : innerStatus === 'error'
                            ? 'font-medium text-destructive'
                            : innerStatus === 'running'
                              ? 'text-foreground/82'
                              : 'text-muted-foreground',
                      )}
                    >
                      {statusText}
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

  const trayClass = cn(
    'group/mtray relative flex flex-col overflow-hidden rounded-[22px] border-0 p-3.5 backdrop-blur-xl select-none [background:var(--ds-surface-panel)]',
    canDrill &&
      'cursor-pointer motion-safe:transition-transform motion-safe:duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring active:scale-[0.985]',
    getTrayShadowClass(tone),
  );

  if (childRun) {
    return (
      <div
        role="button"
        tabIndex={0}
        data-mobile-subworkflow-card={node.id}
        onClick={() => onDrillIn(childRun.id)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onDrillIn(childRun.id);
          }
        }}
        className={trayClass}
      >
        {innerContent}
      </div>
    );
  }

  return (
    <div data-mobile-subworkflow-card={node.id} className={trayClass}>
      {innerContent}
    </div>
  );
}
