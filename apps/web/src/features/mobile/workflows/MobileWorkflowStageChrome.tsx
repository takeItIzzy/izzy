import type { UserInputAnswer, WorkflowRun } from '@izzy/shared';
import { AlertTriangle, RotateCcw } from 'lucide-react';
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
import { Button } from '@/components/ui/button';
import { resolveNodeAttention } from '@/features/workflows/workflowNodeAttention';
import { cn } from '@/lib/utils';
import type { WorkflowNodePeekTarget } from '@/store/workflowStoreTypes';

export interface MobileWorkflowRunScreenActions {
  readonly onDrillIntoRun: (workspaceId: string, childRunId: string) => void;
  readonly onFloatUp: (workspaceId: string, targetIndex: number) => void;
  readonly onJumpToRun: (workspaceId: string, runId: string) => void;
  readonly onOpenPeek: (workspaceId: string, target: WorkflowNodePeekTarget) => void;
  readonly onClosePeek: (workspaceId: string) => void;
  readonly onExpandSession: (sessionId: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onStartDraftRun: (runId: string) => void;
  readonly onTogglePause: (runId: string) => void;
  readonly onConfirmTerminate: (runId: string) => void;
  readonly onSendMessage: (
    sessionId: string,
    text: string,
    isRunning: boolean,
  ) => void | boolean | Promise<void | boolean>;
  readonly onChangeUserInputAnswer: (
    requestId: string,
    questionId: string,
    answer: UserInputAnswer,
  ) => void;
  readonly onResolveUserInput: (
    sessionId: string,
    requestId: string,
    action: 'submit' | 'skip',
    answers?: Record<string, UserInputAnswer>,
  ) => void;
  readonly onAdvanceRun: (runId: string, explicitEdgeId?: string) => void;
  readonly onResolveLimit: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onRetryNode: (runId: string) => void;
  readonly onRetryLoadTurns: (sessionId: string) => void;
}

export function MobileParentGhostBackdrop({
  immediateParentRun,
  parentNodeId,
  ghostRef,
}: {
  readonly immediateParentRun: WorkflowRun | null;
  readonly parentNodeId: string | null;
  readonly ghostRef: React.RefObject<HTMLDivElement | null>;
}) {
  if (!immediateParentRun) return null;
  return (
    <div
      ref={ghostRef}
      aria-hidden="true"
      data-mobile-parent-ghost={immediateParentRun.id}
      className="pointer-events-none absolute inset-0 z-0 flex scale-[1.04] flex-col gap-4 overflow-hidden px-4 pt-[70px] opacity-[0.28] blur-[3.5px] select-none"
    >
      <div className="px-1 text-[11px] font-medium tracking-wide text-muted-foreground">
        {immediateParentRun.name}
      </div>
      {immediateParentRun.graph.nodes.map((pNode) => (
        <div
          key={pNode.id}
          className={cn(
            'rounded-2xl border px-3.5 py-4',
            pNode.id === parentNodeId
              ? 'border-primary/40 bg-primary-soft/20'
              : 'border-border/55 bg-card/55',
          )}
        >
          <div className="text-[13px] font-semibold text-foreground/85">{pNode.title}</div>
          <div className="mt-1 h-2 w-28 rounded-full bg-foreground/10" />
        </div>
      ))}
    </div>
  );
}

export function MobileWorkflowStatusBanners({
  run,
  onResolveLimit,
  onRetryNode,
}: {
  readonly run: WorkflowRun;
  readonly onResolveLimit?: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onRetryNode?: (runId: string) => void;
}) {
  const currentNode = run.currentNodeId
    ? run.graph.nodes.find((n) => n.id === run.currentNodeId)
    : undefined;
  const limitAttention =
    run.status === 'paused_limit' && currentNode
      ? resolveNodeAttention(run, currentNode, run.nodeStates[currentNode.id])
      : null;

  return (
    <>
      {run.status === 'paused_limit' ? (
        <div
          data-mobile-limit-banner="true"
          className="mb-2.5 flex flex-col gap-2 rounded-2xl border border-warning/40 bg-warning-soft/60 px-3 py-2.5 backdrop-blur-md"
        >
          <div className="flex items-start gap-1.5 text-[12px] text-warning-text">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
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
                onClick={() => onResolveLimit?.(run.id, 'branch', edge.id)}
                className="h-7 rounded-lg px-2.5 text-[11.5px] font-medium"
              >
                {isExit ? `走「${targetTitle}」` : `进入「${targetTitle}」`}
              </Button>
            ))}
            <Button
              type="button"
              variant="surface"
              size="xs"
              onClick={() => onResolveLimit?.(run.id, 'add_round')}
              className="h-7 rounded-lg px-2.5 text-[11.5px]"
            >
              加一轮
            </Button>
            <Button
              type="button"
              variant="destructive-soft"
              size="xs"
              onClick={() => onResolveLimit?.(run.id, 'terminate')}
              className="h-7 rounded-lg px-2.5 text-[11.5px]"
            >
              终止
            </Button>
          </div>
        </div>
      ) : null}

      {run.status === 'error' && run.errorMessage ? (
        <div className="mb-2.5 flex items-center justify-between gap-2 rounded-2xl border border-destructive/40 bg-destructive-soft/60 px-3 py-2 backdrop-blur-md">
          <span className="min-w-0 truncate text-[12px] text-destructive">{run.errorMessage}</span>
          <Button
            type="button"
            variant="surface"
            size="xs"
            onClick={() => onRetryNode?.(run.id)}
            className="h-7 shrink-0 gap-1 rounded-lg px-2 text-[11.5px]"
          >
            <RotateCcw className="size-3" />
            <span>重试</span>
          </Button>
        </div>
      ) : null}
    </>
  );
}

export function MobileWorkflowTerminateDialog({
  terminateRunId,
  terminateRunName,
  onOpenChange,
  onConfirm,
}: {
  readonly terminateRunId: string | null;
  readonly terminateRunName: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onConfirm: (runId: string) => void;
}) {
  return (
    <AlertDialog open={terminateRunId !== null} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader>
          <AlertDialogTitle>终止工作流？</AlertDialogTitle>
          <AlertDialogDescription>
            {terminateRunName
              ? `确认终止「${terminateRunName}」的当前执行。`
              : '运行中的节点将被中断。'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            data-mobile-confirm-terminate-run=""
            onClick={() => {
              if (!terminateRunId) return;
              onConfirm(terminateRunId);
            }}
          >
            终止
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
