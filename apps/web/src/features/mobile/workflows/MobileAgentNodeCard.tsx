import type {
  AgentWorkflowNodeDef,
  ArtifactMeta,
  WorkflowNodeRunState,
  WorkflowNodeRunStatus,
  WorkflowRun,
} from '@izzy/shared';
import { AlertTriangle, Check, ChevronRight, FileText, Layers } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { SubworkflowRuntimeSummary } from '@/features/workflows/workflowHierarchySelectors';
import { WorkflowNodeSummary } from '@/features/workflows/WorkflowNodeSummary';
import { PROVIDER_META } from '@/lib/providers';
import { cn } from '@/lib/utils';
import { MobileLiquidGlassCard, type MobileGlassTone } from '../shared/MobileLiquidGlassCard';

function getStepTone(status: WorkflowNodeRunStatus): MobileGlassTone {
  if (status === 'done') return 'done';
  if (status === 'running' || status === 'waiting_subworkflow') return 'running';
  if (status === 'waiting_input') return 'waiting_input';
  if (status === 'error') return 'error';
  return 'glass';
}

export interface MobileAgentNodeCardProps {
  readonly run: WorkflowRun;
  readonly node: AgentWorkflowNodeDef;
  readonly index: number;
  readonly nodeState?: WorkflowNodeRunState;
  readonly subSummary: SubworkflowRuntimeSummary | null;
  readonly linkedArtifacts: readonly ArtifactMeta[];
  readonly theme: 'light' | 'dark';
  readonly isCurrentWaiting: boolean;
  readonly isPeekTarget?: boolean;
  readonly hasPeekHere?: boolean;
  readonly onOpenPeek?: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onClosePeek?: () => void;
  readonly onEnterNodeSession?: (workspaceId: string, sessionId: string) => void;
  readonly onOpenArtifact: (workspaceId: string, artifactId: string) => void;
  readonly onOpenArtifactsOverflow?: () => void;
  readonly onAdvance?: (runId: string) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
}

export function MobileAgentNodeCard({
  run,
  node,
  index,
  nodeState,
  subSummary,
  linkedArtifacts,
  theme,
  isCurrentWaiting,
  isPeekTarget = false,
  hasPeekHere = false,
  onOpenPeek,
  onClosePeek,
  onEnterNodeSession,
  onOpenArtifact,
  onOpenArtifactsOverflow,
  onAdvance,
  onOpenWorkflowRun,
}: MobileAgentNodeCardProps) {
  const status: WorkflowNodeRunStatus = nodeState?.status ?? 'pending';
  const isStoppedWithoutHandoff =
    run.currentNodeId === node.id && run.status === 'stopped_without_handoff';
  const latestSessionId = nodeState?.sessionIds.at(-1) ?? null;
  const roundCount = nodeState?.round ?? nodeState?.sessionIds.length ?? 0;
  const activeChildRun = subSummary?.activeChildRun ?? null;
  const hasFooterRow =
    Boolean(activeChildRun) ||
    linkedArtifacts.length > 0 ||
    (isCurrentWaiting && Boolean(onAdvance));

  const handleCardClick = latestSessionId
    ? () => {
        if (hasPeekHere && !isPeekTarget) {
          onClosePeek?.();
          return;
        }
        if (onOpenPeek) {
          onOpenPeek(run.id, node.id, latestSessionId);
          return;
        }
        onEnterNodeSession?.(run.workspaceId, latestSessionId);
      }
    : undefined;

  return (
    <MobileLiquidGlassCard
      auraId={`wf-node-${run.id}-${node.id}`}
      tone={getStepTone(status)}
      interactive={Boolean(latestSessionId)}
      ariaLabel={node.title}
      onClick={handleCardClick}
      className={cn('p-3.5', isPeekTarget && 'ring-1 ring-primary/35')}
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {status === 'done' ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success-soft text-success">
                <Check className="size-3 stroke-[2.5]" />
              </span>
            ) : status === 'running' || status === 'waiting_subworkflow' ? (
              <AuraOrbLoader size="sm" className="size-4 shrink-0" />
            ) : status === 'waiting_input' ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-warning-soft text-warning">
                <AlertTriangle className="size-3" />
              </span>
            ) : status === 'error' ? (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-destructive-soft text-destructive">
                <AlertTriangle className="size-3" />
              </span>
            ) : (
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-border-strong/70 bg-secondary font-mono text-[10px] font-medium text-muted-foreground tabular-nums">
                {index + 1}
              </span>
            )}
            <span className="truncate text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
              {node.title}
            </span>
            {roundCount > 1 ? (
              <span className="shrink-0 rounded-full bg-secondary/85 px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-muted-foreground tabular-nums">
                R{roundCount}
              </span>
            ) : null}
          </div>
          <Badge
            variant={
              status === 'waiting_input' ||
              (isStoppedWithoutHandoff && status !== 'done' && status !== 'error')
                ? 'warning'
                : status === 'error'
                  ? 'destructive'
                  : status === 'running' || status === 'waiting_subworkflow'
                    ? 'soft'
                    : 'secondary'
            }
            className={cn(
              'h-[18px] shrink-0 px-1.5 text-[10.5px]',
              status === 'done' && 'bg-success-soft text-success',
            )}
          >
            {status === 'done'
              ? '已完成'
              : status === 'error'
                ? '异常'
                : isStoppedWithoutHandoff
                  ? '待推进'
                  : status === 'waiting_subworkflow'
                    ? '等待子流'
                    : status === 'running'
                      ? `第 ${Math.max(1, roundCount)} 轮`
                      : status === 'waiting_input'
                        ? '待确认'
                        : run.status === 'completed'
                          ? '已跳过'
                          : '待执行'}
          </Badge>
        </div>

        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className={cn('size-1.5 rounded-full', PROVIDER_META[node.provider].dotClass)} />
          <span className="truncate">{node.modelId}</span>
          <span>·</span>
          <span>{node.mode === 'manual' ? '人工' : '自动'}</span>
        </div>

        {nodeState?.summary ? (
          <WorkflowNodeSummary
            summary={nodeState.summary}
            theme={theme}
            onOpenUrl={openExternalUrl}
            onOpenExternalUrl={openExternalUrl}
          />
        ) : null}

        {hasFooterRow ? (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex min-w-[132px] flex-1 items-center gap-1">
              {activeChildRun ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  data-mobile-subflow-chip={activeChildRun.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenWorkflowRun?.(run.workspaceId, activeChildRun.id);
                  }}
                  className="h-6 max-w-full min-w-0 shrink gap-1 rounded-md px-1.5 text-[10.5px] font-medium text-secondary-foreground"
                >
                  <Layers className="size-3 shrink-0 text-workflow-text" aria-hidden="true" />
                  <span className="truncate">
                    {activeChildRun.name}
                    {subSummary?.activeStepTitle ? ` · ${subSummary.activeStepTitle}` : ''}
                  </span>
                  <ChevronRight
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </Button>
              ) : null}
              {!activeChildRun && linkedArtifacts.length > 0 ? (
                <div data-mobile-node-artifacts="" className="flex min-w-0 items-center gap-1">
                  {(() => {
                    const primaryArtifact = linkedArtifacts[0]!;
                    const overflowCount = linkedArtifacts.length - 1;
                    return (
                      <>
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          data-mobile-node-artifact-primary={primaryArtifact.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenArtifact(run.workspaceId, primaryArtifact.id);
                          }}
                          className="h-6 max-w-full min-w-0 shrink gap-1.5 rounded-md px-2 text-[10.5px] font-normal text-secondary-foreground"
                        >
                          <FileText
                            className="size-3 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="min-w-0 truncate">{primaryArtifact.title}</span>
                        </Button>
                        {overflowCount > 0 ? (
                          <Button
                            type="button"
                            variant="secondary"
                            size="xs"
                            data-mobile-node-artifacts-overflow=""
                            aria-label={`查看全部 ${linkedArtifacts.length} 个产物`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenArtifactsOverflow?.();
                            }}
                            className="h-6 shrink-0 rounded-md px-1.5 font-mono text-[10.5px] font-medium text-muted-foreground tabular-nums"
                          >
                            +{overflowCount}
                          </Button>
                        ) : null}
                      </>
                    );
                  })()}
                </div>
              ) : null}
            </div>
            {isCurrentWaiting && onAdvance ? (
              <Button
                type="button"
                variant="soft"
                size="xs"
                onClick={(e) => {
                  e.stopPropagation();
                  onAdvance(run.id);
                }}
                className="h-7 shrink-0 rounded-lg px-2 text-[11px]"
              >
                继续推进
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </MobileLiquidGlassCard>
  );
}
