import { useEffect, useMemo, useRef, useState } from 'react';
import { isSubworkflowNode, type WorkflowNodeRunStatus } from '@izzy/shared';
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  selectNodeArtifactsNewestFirst,
  selectRunAncestryPath,
  selectSubworkflowRuntimeSummary,
} from '@/features/workflows/workflowHierarchySelectors';
import { resolveNodeAttention } from '@/features/workflows/workflowNodeAttention';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import { MobileAgentNodeCard } from './MobileAgentNodeCard';
import { MobileExitFork } from './MobileExitFork';
import { MobileNodeArtifactsSheet } from './MobileNodeArtifactsSheet';
import { MobileSubworkflowCard } from './MobileSubworkflowCard';
import { MobileWorkflowBreadcrumbBar } from './MobileWorkflowBreadcrumbBar';

function WorkflowStepConnector({ status }: { readonly status: WorkflowNodeRunStatus }) {
  const stemClass =
    status === 'done'
      ? 'bg-success/50'
      : status === 'running' || status === 'waiting_subworkflow'
        ? 'bg-primary/55'
        : status === 'waiting_input'
          ? 'bg-warning/55'
          : status === 'error'
            ? 'bg-destructive/55'
            : 'bg-border-strong/60';
  const arrowClass =
    status === 'done'
      ? 'text-success/75'
      : status === 'running' || status === 'waiting_subworkflow'
        ? 'text-primary/80'
        : status === 'waiting_input'
          ? 'text-warning/80'
          : status === 'error'
            ? 'text-destructive/80'
            : 'text-muted-foreground/55';

  return (
    <div aria-hidden="true" className="flex h-[18px] flex-col items-center justify-center">
      <span className={cn('w-[1.5px] flex-1 rounded-full', stemClass)} />
      <ChevronDown className={cn('-mt-1.5 size-3 shrink-0', arrowClass)} />
    </div>
  );
}

export interface MobileWorkflowRunScreenProps {
  readonly runId: string;
  readonly onBack?: () => void;
  readonly onEnterNodeSession: (workspaceId: string, sessionId: string) => void;
  readonly onOpenArtifact: (workspaceId: string, artifactId: string) => void;
  readonly onOpenWorkflowRun?: (workspaceId: string, runId: string) => void;
}

export function MobileWorkflowRunScreen({
  runId,
  onBack,
  onEnterNodeSession,
  onOpenArtifact,
  onOpenWorkflowRun,
}: MobileWorkflowRunScreenProps) {
  const [confirmStopOpen, setConfirmStopOpen] = useState(false);
  const [resolvingLimit, setResolvingLimit] = useState(false);
  const [artifactSheetNodeId, setArtifactSheetNodeId] = useState<string | null>(null);
  const [prevRunId, setPrevRunId] = useState(runId);
  if (runId !== prevRunId) {
    setPrevRunId(runId);
    setArtifactSheetNodeId(null);
  }
  const mountedRef = useRef(true);
  const currentRunIdRef = useRef(runId);

  useEffect(() => {
    currentRunIdRef.current = runId;
  }, [runId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const run = workflowRunsById[runId];
  const theme = useWorkbenchStore((s) => s.theme);
  const workspace = useWorkbenchStore((s) => (run ? s.workspacesById[run.workspaceId] : undefined));
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const startDraftWorkflowRun = useWorkbenchStore((s) => s.startDraftWorkflowRun);
  const togglePauseWorkflowRun = useWorkbenchStore((s) => s.togglePauseWorkflowRun);
  const terminateWorkflowRun = useWorkbenchStore((s) => s.terminateWorkflowRun);
  const retryWorkflowRunNode = useWorkbenchStore((s) => s.retryWorkflowRunNode);
  const resolveWorkflowRunLimit = useWorkbenchStore((s) => s.resolveWorkflowRunLimit);
  const advanceWorkflowRun = useWorkbenchStore((s) => s.advanceWorkflowRun);

  const runPath = useMemo(
    () => selectRunAncestryPath(workflowRunsById, runId),
    [workflowRunsById, runId],
  );

  if (!run) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        {onBack ? (
          <header className="flex h-12 shrink-0 items-center px-2">
            <Button
              type="button"
              variant="ghost"
              size="icon-circle"
              aria-label="返回"
              onClick={onBack}
            >
              <ChevronLeft className="size-5" />
            </Button>
          </header>
        ) : null}
        <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
          未找到工作流运行记录
        </div>
      </div>
    );
  }

  const nodes = run.graph.nodes;
  const doneCount = nodes.filter((n) => run.nodeStates[n.id]?.status === 'done').length;
  const canPause = run.status !== 'completed' && run.status !== 'draft';
  const isPaused = run.status === 'paused' || run.status === 'error';
  const currentNode = run.currentNodeId ? nodes.find((n) => n.id === run.currentNodeId) : undefined;
  const limitAttention =
    run.status === 'paused_limit' && currentNode
      ? resolveNodeAttention(run, currentNode, run.nodeStates[currentNode.id])
      : null;

  const handleResolveLimitBranch = async (edgeId: string) => {
    if (resolvingLimit) return;
    setResolvingLimit(true);
    try {
      await resolveWorkflowRunLimit(run.id, 'branch', edgeId);
      const updated = useWorkbenchStore.getState().workflowRunsById[run.id];
      if (
        updated?.status === 'completed' &&
        updated.parentRunId &&
        mountedRef.current &&
        currentRunIdRef.current === run.id &&
        onBack
      ) {
        onBack();
      }
    } finally {
      if (mountedRef.current) setResolvingLimit(false);
    }
  };

  const artifactSheetArtifacts = artifactSheetNodeId
    ? selectNodeArtifactsNewestFirst(
        run.nodeStates[artifactSheetNodeId]?.artifactIds,
        artifactsById,
      )
    : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {onBack ? (
        <header
          data-mobile-workflow-header="true"
          className="flex h-12 shrink-0 items-center gap-2 border-b border-border/55 px-2"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="返回"
            onClick={onBack}
            className="size-10"
          >
            <ChevronLeft className="size-5" />
          </Button>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[14.5px] font-semibold tracking-tight text-foreground">
                {run.name}
              </span>
              {run.parentRunId && run.roundInParent ? (
                <span className="shrink-0 font-mono text-[11px] font-medium text-muted-foreground">
                  R{run.roundInParent}
                </span>
              ) : null}
            </div>
            {workspace ? (
              <div className="truncate text-[11px] text-muted-foreground">{workspace.title}</div>
            ) : null}
          </div>
        </header>
      ) : null}

      <MobileWorkflowBreadcrumbBar
        runPath={runPath}
        runsById={workflowRunsById}
        onSelectRun={(targetRunId) => onOpenWorkflowRun?.(run.workspaceId, targetRunId)}
      />

      <div
        data-mobile-workflow-body="true"
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden [background-image:radial-gradient(var(--ds-wf-dot)_1.1px,transparent_1.1px)] [background-size:16px_16px]"
      >
        <div
          data-mobile-workflow-toolbar="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-20 px-3.5 pt-2.5"
        >
          <MobileLiquidGlassCard
            tone="glass"
            elevation="elevated"
            className="pointer-events-auto rounded-full p-1.5 pl-3.5"
          >
            <div className="flex min-h-7 items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <div className="flex w-20 items-center gap-1">
                  {nodes.map((node) => {
                    const st = run.nodeStates[node.id]?.status ?? 'pending';
                    return (
                      <span
                        key={node.id}
                        aria-hidden="true"
                        className={cn(
                          'h-1.5 flex-1 rounded-full transition-colors duration-300',
                          st === 'done'
                            ? 'bg-success'
                            : st === 'running' || st === 'waiting_subworkflow'
                              ? 'bg-primary'
                              : st === 'waiting_input'
                                ? 'bg-warning'
                                : st === 'error'
                                  ? 'bg-destructive'
                                  : 'bg-border-strong/60',
                        )}
                      />
                    );
                  })}
                </div>
                <span className="font-mono text-[11px] font-medium text-secondary-foreground tabular-nums">
                  {doneCount} / {nodes.length}
                </span>
              </div>

              {run.status !== 'completed' ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  {run.status === 'draft' ? (
                    <Button
                      type="button"
                      size="xs"
                      data-mobile-workflow-start
                      onClick={() => void startDraftWorkflowRun(run.id)}
                      className="h-7 gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                    >
                      <Play className="size-3" />
                      <span>开始运行</span>
                    </Button>
                  ) : null}
                  {canPause ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      onClick={() => void togglePauseWorkflowRun(run.id)}
                      className="h-7 gap-1 rounded-full px-2.5 text-[11.5px] font-medium text-foreground"
                    >
                      {isPaused ? <Play className="size-3" /> : <Pause className="size-3" />}
                      <span>{isPaused ? '恢复' : '暂停'}</span>
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="destructive-soft"
                    size="xs"
                    onClick={() => setConfirmStopOpen(true)}
                    className="h-7 gap-1 rounded-full px-2.5 text-[11.5px] font-medium"
                  >
                    <Square className="size-2.5" />
                    <span>终止</span>
                  </Button>
                </div>
              ) : (
                <Badge
                  variant="secondary"
                  className="mr-1.5 rounded-full bg-success-soft text-success"
                >
                  已完成
                </Badge>
              )}
            </div>
          </MobileLiquidGlassCard>
        </div>

        <div
          data-mobile-workflow-scroll="true"
          className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain scroll-pt-[64px] px-3.5 pt-[62px] pb-[max(20px,env(safe-area-inset-bottom,0px))]"
        >
          {run.status === 'paused_limit' ? (
            <div
              data-mobile-limit-banner="true"
              className="mb-2.5 flex flex-col gap-2 rounded-2xl border border-warning/40 bg-warning-soft/60 px-3 py-2.5 backdrop-blur-md"
            >
              <div className="flex items-start gap-1.5 text-[12px] text-warning-text">
                <AlertTriangle
                  className="mt-0.5 size-3.5 shrink-0 text-warning"
                  aria-hidden="true"
                />
                <span className="min-w-0 leading-snug">
                  {limitAttention?.message ?? '循环已达上限，请裁决下一步'}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(limitAttention?.branchOptions ?? []).map(({ edge, targetTitle, isExit }) => (
                  <Button
                    key={edge.id}
                    type="button"
                    size="xs"
                    data-mobile-limit-branch-btn={edge.id}
                    disabled={resolvingLimit}
                    onClick={() => void handleResolveLimitBranch(edge.id)}
                    className="h-7 rounded-lg px-2.5 text-[11.5px] font-medium"
                  >
                    {isExit ? `走「${targetTitle}」` : `进入「${targetTitle}」`}
                  </Button>
                ))}
                <Button
                  type="button"
                  variant="surface"
                  size="xs"
                  disabled={resolvingLimit}
                  onClick={() => void resolveWorkflowRunLimit(run.id, 'add_round')}
                  className="h-7 rounded-lg px-2.5 text-[11.5px]"
                >
                  加一轮
                </Button>
                <Button
                  type="button"
                  variant="destructive-soft"
                  size="xs"
                  disabled={resolvingLimit}
                  onClick={() => void resolveWorkflowRunLimit(run.id, 'terminate')}
                  className="h-7 rounded-lg px-2.5 text-[11.5px]"
                >
                  终止
                </Button>
              </div>
            </div>
          ) : null}

          {run.status === 'error' && run.errorMessage ? (
            <div className="mb-2.5 flex items-center justify-between gap-2 rounded-2xl border border-destructive/40 bg-destructive-soft/60 px-3 py-2 backdrop-blur-md">
              <span className="min-w-0 truncate text-[12px] text-destructive">
                {run.errorMessage}
              </span>
              <Button
                type="button"
                variant="surface"
                size="xs"
                onClick={() => void retryWorkflowRunNode(run.id)}
                className="h-7 shrink-0 gap-1 rounded-lg px-2 text-[11.5px]"
              >
                <RotateCcw className="size-3" />
                <span>重试</span>
              </Button>
            </div>
          ) : null}

          <div className="flex flex-col">
            {nodes.map((node, idx) => {
              const ns = run.nodeStates[node.id];
              const subSummary = selectSubworkflowRuntimeSummary(run, node, workflowRunsById);
              const linkedArts = selectNodeArtifactsNewestFirst(ns?.artifactIds, artifactsById);
              const isCurrentWaiting =
                run.currentNodeId === node.id &&
                (run.status === 'waiting_input' || run.status === 'stopped_without_handoff');

              return (
                <div key={node.id} className="flex flex-col">
                  {idx > 0 ? (
                    <WorkflowStepConnector
                      status={run.nodeStates[nodes[idx - 1]!.id]?.status ?? 'pending'}
                    />
                  ) : null}
                  {isSubworkflowNode(node) ? (
                    <MobileSubworkflowCard
                      surfaceKey={`mwf:${run.id}:${node.id}`}
                      node={node}
                      subTemplate={workflowsById[node.subTemplateId]}
                      round={ns?.round ?? 0}
                      subSummary={subSummary}
                      onDrillIn={(childRunId) => onOpenWorkflowRun?.(run.workspaceId, childRunId)}
                    />
                  ) : (
                    <MobileAgentNodeCard
                      run={run}
                      node={node}
                      index={idx}
                      nodeState={ns}
                      subSummary={subSummary}
                      linkedArtifacts={linkedArts}
                      theme={theme}
                      isCurrentWaiting={isCurrentWaiting}
                      onEnterNodeSession={onEnterNodeSession}
                      onOpenArtifact={onOpenArtifact}
                      onOpenArtifactsOverflow={() => setArtifactSheetNodeId(node.id)}
                      onAdvance={(targetRunId) => void advanceWorkflowRun(targetRunId)}
                      onOpenWorkflowRun={onOpenWorkflowRun}
                    />
                  )}
                </div>
              );
            })}
          </div>

          <MobileExitFork
            exits={run.graph.exits ?? []}
            runCompleted={run.status === 'completed'}
            completedExitId={run.completedExitId}
          />
        </div>
      </div>

      <MobileNodeArtifactsSheet
        open={artifactSheetNodeId !== null && artifactSheetArtifacts.length > 0}
        workspaceId={run.workspaceId}
        artifacts={artifactSheetArtifacts}
        onClose={() => setArtifactSheetNodeId(null)}
        onOpenArtifact={onOpenArtifact}
      />

      <AlertDialog open={confirmStopOpen} onOpenChange={setConfirmStopOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>终止工作流？</AlertDialogTitle>
            <AlertDialogDescription>运行中的节点将被中断。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setConfirmStopOpen(false);
                void terminateWorkflowRun(run.id);
              }}
            >
              终止
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
