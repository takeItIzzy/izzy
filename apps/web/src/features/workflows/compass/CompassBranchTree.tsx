import { isSubworkflowNode, type WorkflowNodeRunStatus, type WorkflowRun } from '@izzy/shared';
import { Check, ChevronRight, Circle, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { resolveWorkflowProgressDisplay } from '@/features/workflows/inlineWorkflowCardHelpers';
import {
  resolveDeepAttention,
  selectSubworkflowRuntimeSummary,
} from '@/features/workflows/workflowHierarchySelectors';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';

export function StatusNodeDot({
  status,
  dimmed,
}: {
  readonly status: WorkflowNodeRunStatus;
  readonly dimmed?: boolean;
}) {
  const isDone = status === 'done';
  const isRunning = status === 'running' || status === 'waiting_subworkflow';
  const isWaiting = status === 'waiting_input';
  const isError = status === 'error';

  return (
    <span
      className={cn(
        'inline-flex size-3 shrink-0 items-center justify-center',
        dimmed && 'opacity-50',
      )}
    >
      {isDone ? (
        <Check className="size-3 stroke-[2.2] text-success/90" aria-hidden="true" />
      ) : isRunning ? (
        <LoaderCircle
          className={cn('size-3 stroke-[1.9] text-primary/90', motionStyles.compassSpinSlow)}
          aria-hidden="true"
        />
      ) : isWaiting ? (
        <span className="size-[6px] rounded-full bg-warning" aria-hidden="true" />
      ) : isError ? (
        <X className="size-3 stroke-[2.2] text-destructive/90" aria-hidden="true" />
      ) : (
        <Circle className="size-[11px] stroke-[1.65] text-muted-foreground/45" aria-hidden="true" />
      )}
    </span>
  );
}

export interface CompassBranchTreeProps {
  readonly run: WorkflowRun;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly mode: 'graph' | 'chat';
  readonly rootRunId: string;
  readonly viewedRunId: string;
  readonly focusedNodeId: string | null;
  readonly focusedSessionId: string | null;
  readonly ancestrySet: ReadonlySet<string>;
  readonly manualExpand: Readonly<Record<string, boolean>>;
  readonly onToggleExpand: (childRunId: string, next: boolean) => void;
  readonly onJumpToRun: (runId: string) => void;
  readonly onSelectNode: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onSelectNodeSession: (sessionId: string) => void;
}

/**
 * Weightless ambient minimap tree:
 * - Zero connector lines, zero nested boxes, crisp 12px matte vector status icons.
 * - Pure spatial indentation and typographic depth-of-field express hierarchy calmly.
 * - Shows a compact round switcher strip (R1 / R2 / ...) for the focused multi-round node.
 */
export function CompassBranchTree({
  run,
  workflowRunsById,
  mode,
  rootRunId,
  viewedRunId,
  focusedNodeId,
  focusedSessionId,
  ancestrySet,
  manualExpand,
  onToggleExpand,
  onJumpToRun,
  onSelectNode,
  onSelectNodeSession,
}: CompassBranchTreeProps) {
  const isViewedLevel = run.id === viewedRunId;

  return (
    <div
      data-compass-run={run.id}
      data-viewport-active={isViewedLevel ? 'true' : 'false'}
      className={cn('relative flex flex-col gap-0.5', isViewedLevel && 'py-1')}
    >
      {run.graph.nodes.map((node) => {
        const ns = run.nodeStates[node.id];
        const isSub = isSubworkflowNode(node);
        const subSummary = isSub
          ? selectSubworkflowRuntimeSummary(run, node, workflowRunsById)
          : null;
        const childRun = subSummary?.activeChildRun ?? null;
        const bubbled = childRun ? resolveDeepAttention(childRun, workflowRunsById) : null;
        const sessionIds = ns?.sessionIds ?? [];
        const latestSid = sessionIds[sessionIds.length - 1] ?? null;
        const activeSid =
          focusedSessionId && sessionIds.includes(focusedSessionId) ? focusedSessionId : latestSid;
        const isCurrentNode =
          (focusedSessionId !== null && sessionIds.includes(focusedSessionId)) ||
          (focusedNodeId === node.id && viewedRunId === run.id);
        const effectiveStatus: WorkflowNodeRunStatus =
          isSub && bubbled
            ? bubbled.kind === 'error'
              ? 'error'
              : 'waiting_input'
            : isSub
              ? (subSummary?.status ?? ns?.status ?? 'pending')
              : (ns?.status ?? 'pending');
        const defaultExpanded = Boolean(childRun && ancestrySet.has(childRun.id));
        const isExpanded = childRun ? (manualExpand[childRun.id] ?? defaultExpanded) : false;
        const isAncestorHeading = Boolean(childRun && ancestrySet.has(childRun.id));

        if (isSub && childRun) {
          const isChildViewed = childRun.id === viewedRunId;
          const progress = resolveWorkflowProgressDisplay({
            run: childRun,
            doneCount: subSummary?.completedCount ?? 0,
            totalCount: subSummary?.totalCount ?? 0,
            completedExitLabel: subSummary?.completedExitLabel,
            partialCompletedFallback: 'label',
          });
          return (
            <div
              key={node.id}
              data-compass-row={`${run.id}:${node.id}`}
              className="relative flex flex-col"
            >
              <div className="group/subrow relative flex items-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-compass-sub={childRun.id}
                  onClick={() => onJumpToRun(childRun.id)}
                  className={cn(
                    'w-full min-w-0 flex-1 justify-between gap-2 rounded-[10px] py-0 pr-5 pl-2 transition-colors hover:bg-foreground/[0.035]',
                    isViewedLevel ? 'h-[29px] text-[12px]' : 'h-[24px] text-[11.5px]',
                    isChildViewed || isAncestorHeading
                      ? 'font-medium text-foreground/75'
                      : isViewedLevel
                        ? 'font-normal text-foreground/85'
                        : 'font-normal text-muted-foreground/55 hover:text-foreground/85',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <StatusNodeDot
                      status={effectiveStatus}
                      dimmed={!isViewedLevel && !isChildViewed && !isAncestorHeading}
                    />
                    <span className="truncate">{node.title}</span>
                  </span>
                  {!isExpanded ? (
                    progress.kind === 'exit' ? (
                      <span className="inline-flex h-[18px] max-w-[84px] shrink-0 items-center rounded-full bg-workflow-soft/80 px-1.5 text-[9px] font-medium text-workflow-text">
                        <span className="truncate">{progress.label}</span>
                      </span>
                    ) : (
                      <span className="shrink-0 font-mono text-[9.5px] text-muted-foreground/45 tabular-nums">
                        {progress.kind === 'count'
                          ? `${progress.done}/${progress.total}`
                          : progress.label}
                      </span>
                    )
                  ) : null}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={isExpanded ? '折叠子流' : '展开子流'}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpand(childRun.id, !isExpanded);
                  }}
                  className="absolute right-0 size-5 rounded-md text-muted-foreground/50 opacity-0 transition-opacity group-hover/subrow:opacity-100 hover:bg-foreground/[0.04] hover:text-foreground focus-visible:opacity-100"
                >
                  <ChevronRight
                    className={cn(
                      'size-3 transition-transform duration-200',
                      isExpanded && 'rotate-90',
                    )}
                  />
                </Button>
              </div>
              {isExpanded ? (
                <div className="pl-3.5">
                  <CompassBranchTree
                    run={childRun}
                    workflowRunsById={workflowRunsById}
                    mode={mode}
                    rootRunId={rootRunId}
                    viewedRunId={viewedRunId}
                    focusedNodeId={focusedNodeId}
                    focusedSessionId={focusedSessionId}
                    ancestrySet={ancestrySet}
                    manualExpand={manualExpand}
                    onToggleExpand={onToggleExpand}
                    onJumpToRun={onJumpToRun}
                    onSelectNode={onSelectNode}
                    onSelectNodeSession={onSelectNodeSession}
                  />
                </div>
              ) : null}
            </div>
          );
        }

        const showRoundStrip = isCurrentNode && sessionIds.length > 1;
        return (
          <div
            key={node.id}
            data-compass-row={`${run.id}:${node.id}`}
            className="relative flex flex-col gap-0.5"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-compass-node={node.id}
              disabled={!activeSid}
              onClick={() => {
                if (activeSid) onSelectNode(run.id, node.id, activeSid);
              }}
              className={cn(
                'w-full min-w-0 justify-start gap-2.5 rounded-[10px] px-2 py-0 text-left transition-colors',
                isViewedLevel ? 'h-[29px] text-[12px]' : 'h-[24px] text-[11.5px]',
                isCurrentNode
                  ? cn(
                      'font-medium text-foreground hover:bg-foreground/[0.055]',
                      motionStyles.compassFocusedRow,
                    )
                  : isViewedLevel
                    ? 'font-normal text-foreground/90 hover:bg-foreground/[0.035] hover:text-foreground'
                    : 'font-normal text-muted-foreground/55 hover:bg-foreground/[0.03] hover:text-foreground/85',
                !activeSid && 'opacity-40',
              )}
            >
              <StatusNodeDot status={effectiveStatus} dimmed={!isViewedLevel && !isCurrentNode} />
              <span className="truncate">{node.title}</span>
            </Button>

            {showRoundStrip ? (
              <div
                data-compass-round-strip={node.id}
                className="flex flex-wrap items-center gap-1 pb-1 pl-7"
              >
                {sessionIds.map((sid, idx) => {
                  const isSelectedRound = focusedSessionId
                    ? sid === focusedSessionId
                    : idx === sessionIds.length - 1;
                  return (
                    <Button
                      key={sid}
                      type="button"
                      variant="ghost"
                      size="xs"
                      data-compass-round-session={sid}
                      aria-pressed={isSelectedRound}
                      onClick={() => onSelectNodeSession(sid)}
                      className={cn(
                        'h-5 rounded-md px-1.5 font-mono text-[10px] tabular-nums',
                        isSelectedRound
                          ? 'bg-primary-soft font-semibold text-primary-text hover:bg-primary-soft'
                          : 'bg-foreground/[0.04] font-medium text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground',
                      )}
                    >
                      R{idx + 1}
                    </Button>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
