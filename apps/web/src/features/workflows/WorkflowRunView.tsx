import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UserInputAnswer, WorkflowEdgeDef } from '@izzy/shared';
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
import type { WorkflowGraphScope, WorkflowNodePeekTarget } from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowCompass } from './compass/WorkflowCompass';
import { selectRunAncestryPath } from './workflowHierarchySelectors';
import { WorkflowRuntimeStage } from './stage/WorkflowRuntimeStage';

export interface WorkflowRunViewActions {
  readonly onDrillIntoRun: (workspaceId: string, childRunId: string) => void;
  readonly onFloatUp: (workspaceId: string, targetIndex: number) => void;
  readonly onJumpToRun: (workspaceId: string, runId: string) => void;
  readonly onOpenPeek: (workspaceId: string, target: WorkflowNodePeekTarget) => void;
  readonly onClosePeek: (workspaceId: string) => void;
  readonly onExpandSession: (sessionId: string) => void;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onClearSelection: () => void;
  readonly onOpenArtifact: (artifactId: string, nodeId?: string) => void;
  readonly onOpenSession: (sessionId: string) => void;
  readonly onUpdateEdge: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
  readonly onDeleteEdge: (scope: WorkflowGraphScope, edgeId: string) => void;
  readonly onAddNode: () => void;
  readonly onAddEdge: () => void;
  readonly onStartDraftRun: (runId: string) => void;
  readonly onTogglePause: (runId: string) => void;
  readonly onConfirmTerminate: (runId: string) => void;
  readonly onSaveTemplate: (runId: string) => void;
  readonly onSendMessage: (sessionId: string, text: string, isRunning: boolean) => void;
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

export interface WorkflowRunViewProps {
  readonly runId: string;
  readonly actions?: Partial<WorkflowRunViewActions>;
}

const noop = () => {};

/**
 * Desktop workflow runtime view composing the single-parent optical deep-dive stage, top-right
 * WorkflowCompass, and an always-mounted terminate confirmation AlertDialog.
 *
 * TODO(n_fe_logic): Wire store/API orchestration (`useEnsureSessionHydrated`, workflow mutators,
 * peek actions, `openWorkflowNodeSessionPreview`, `openWorkflowRunPath`, `sendMessage` /
 * `enqueueMessage`, `resolveUserInput`, `advanceWorkflowRun`, `resolveWorkflowRunLimit`,
 * `retryWorkflowRunNode`) and remove local UI preview overlay state.
 */
export function WorkflowRunView({ runId, actions }: WorkflowRunViewProps) {
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const tasksById = useWorkbenchStore((s) => s.tasksById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const turnsBySession = useWorkbenchStore((s) => s.turnsBySession);
  const loadingTurnsBySession = useWorkbenchStore((s) => s.loadingTurnsBySession);
  const turnLoadErrorBySession = useWorkbenchStore((s) => s.turnLoadErrorBySession);
  const pendingUserInputsBySession = useWorkbenchStore((s) => s.pendingUserInputsBySession);
  const userInputDraftsByRequestId = useWorkbenchStore((s) => s.userInputDraftsByRequestId);
  const submittingUserInputBySession = useWorkbenchStore((s) => s.submittingUserInputBySession);
  const theme = useWorkbenchStore((s) => s.theme);
  const selectedTarget = useWorkbenchStore((s) => s.workflowInspectorTarget);

  const rootRun = workflowRunsById[runId];
  const rawStack = useWorkbenchStore((s) =>
    rootRun ? s.workflowRunStackByWorkspace[rootRun.workspaceId] : undefined,
  );
  const storePeek = useWorkbenchStore((s) =>
    rootRun ? (s.workflowPeekByWorkspace[rootRun.workspaceId] ?? null) : null,
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState(1180);
  const [terminateRunId, setTerminateRunId] = useState<string | null>(null);

  // Local UI-only preview overlay so navigation & peek interactions can be self-checked before n_fe_logic wires store actions.
  const [previewStack, setPreviewStack] = useState<string[] | null>(null);
  const [previewPeek, setPreviewPeek] = useState<WorkflowNodePeekTarget | null | undefined>(
    undefined,
  );
  const stackSyncKey = `${runId}:${rawStack?.join('/') ?? ''}`;
  const [prevStackSyncKey, setPrevStackSyncKey] = useState(stackSyncKey);
  if (stackSyncKey !== prevStackSyncKey) {
    setPrevStackSyncKey(stackSyncKey);
    setPreviewStack(null);
  }
  const peekSyncKey = `${runId}:${storePeek?.runId ?? ''}:${storePeek?.nodeId ?? ''}:${storePeek?.sessionId ?? ''}`;
  const [prevPeekSyncKey, setPrevPeekSyncKey] = useState(peekSyncKey);
  if (peekSyncKey !== prevPeekSyncKey) {
    setPrevPeekSyncKey(peekSyncKey);
    setPreviewPeek(undefined);
  }

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setContainerWidth((prev) => (prev === w ? prev : w));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(measure);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const baseStack = useMemo(() => {
    if (!rootRun) return [];
    if (rawStack && rawStack.length > 0 && rawStack[0] === rootRun.id) {
      const valid = rawStack.filter((id) => Boolean(workflowRunsById[id]));
      if (valid.length > 0) return valid;
    }
    return [rootRun.id];
  }, [rawStack, rootRun, workflowRunsById]);

  const stack = useMemo(() => {
    if (!previewStack || previewStack.length === 0) return baseStack;
    const valid = previewStack.filter((id) => Boolean(workflowRunsById[id]));
    return valid.length > 0 ? valid : baseStack;
  }, [baseStack, previewStack, workflowRunsById]);

  const depth = Math.max(0, stack.length - 1);
  const displayedRun = stack.length > 0 ? workflowRunsById[stack[depth]!] : rootRun;
  const immediateParentRun = depth > 0 ? (workflowRunsById[stack[depth - 1]!] ?? null) : null;

  const activePeek = previewPeek !== undefined ? previewPeek : storePeek;
  const stagePeekTarget =
    activePeek && displayedRun && activePeek.runId === displayedRun.id
      ? {
          runId: activePeek.runId,
          nodeId: activePeek.nodeId,
          sessionId: activePeek.sessionId,
        }
      : null;

  const workspaceId = rootRun?.workspaceId ?? '';
  const rootRunId = rootRun?.id ?? runId;

  const handleDrillIntoRun = useCallback(
    (childRunId: string) => {
      if (actions?.onDrillIntoRun) {
        actions.onDrillIntoRun(workspaceId, childRunId);
        return;
      }
      if (!workflowRunsById[childRunId]) return;
      setPreviewPeek(null);
      setPreviewStack(selectRunAncestryPath(workflowRunsById, childRunId));
    },
    [actions, workflowRunsById, workspaceId],
  );

  const handleFloatUpCommit = useCallback(() => {
    const nextIndex = Math.max(0, depth - 1);
    if (actions?.onFloatUp) {
      actions.onFloatUp(workspaceId, nextIndex);
      return;
    }
    setPreviewPeek(null);
    setPreviewStack(stack.slice(0, nextIndex + 1));
  }, [actions, depth, stack, workspaceId]);

  const handleJumpToRun = useCallback(
    (targetRunId: string) => {
      if (actions?.onJumpToRun) {
        actions.onJumpToRun(workspaceId, targetRunId);
        return;
      }
      if (!workflowRunsById[targetRunId]) return;
      setPreviewPeek(null);
      setPreviewStack(selectRunAncestryPath(workflowRunsById, targetRunId));
    },
    [actions, workflowRunsById, workspaceId],
  );

  const handleOpenPeek = useCallback(
    (targetRunId: string, nodeId: string, sessionId: string) => {
      const target: WorkflowNodePeekTarget = {
        rootRunId,
        runId: targetRunId,
        nodeId,
        sessionId,
      };
      if (actions?.onOpenPeek) {
        actions.onOpenPeek(workspaceId, target);
        return;
      }
      if (displayedRun?.id !== targetRunId && workflowRunsById[targetRunId]) {
        setPreviewStack(selectRunAncestryPath(workflowRunsById, targetRunId));
      }
      setPreviewPeek(target);
    },
    [actions, displayedRun?.id, rootRunId, workflowRunsById, workspaceId],
  );

  const handleClosePeek = useCallback(() => {
    if (actions?.onClosePeek) {
      actions.onClosePeek(workspaceId);
      return;
    }
    setPreviewPeek(null);
  }, [actions, workspaceId]);

  const handleExpandSession = useCallback(
    (sessionId: string) => {
      actions?.onExpandSession?.(sessionId);
    },
    [actions],
  );

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      actions?.onSelectNode?.(nodeId);
    },
    [actions],
  );

  const handleAdvanceRun = useCallback(
    (targetRunId: string, explicitEdgeId?: string) => {
      actions?.onAdvanceRun?.(targetRunId, explicitEdgeId);
    },
    [actions],
  );

  if (!rootRun || !displayedRun) return null;

  const focusedNodeId =
    stagePeekTarget?.nodeId ?? (selectedTarget?.type === 'node' ? selectedTarget.id : null);
  const focusedSessionId = stagePeekTarget?.sessionId ?? null;
  const terminateRunName = terminateRunId ? workflowRunsById[terminateRunId]?.name : undefined;

  return (
    <div
      ref={rootRef}
      data-workflow-run-view={displayedRun.id}
      className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <WorkflowRuntimeStage
        displayedRun={displayedRun}
        immediateParentRun={immediateParentRun}
        depth={depth}
        theme={theme}
        selectedTarget={selectedTarget}
        peekTarget={stagePeekTarget}
        workflowRunsById={workflowRunsById}
        workflowsById={workflowsById}
        artifactsById={artifactsById}
        peekFeed={{
          tasksById,
          sessionsById,
          onExpandSession: handleExpandSession,
          onSendMessage: actions?.onSendMessage ?? noop,
          onOpenSession: actions?.onOpenSession,
          onRetryLoadTurns: actions?.onRetryLoadTurns,
          onChangeUserInputAnswer: actions?.onChangeUserInputAnswer,
          onResolveUserInput: actions?.onResolveUserInput,
          onAdvanceRun: handleAdvanceRun,
          onResolveLimit: actions?.onResolveLimit,
          onRetryNode: actions?.onRetryNode,
        }}
        turnsBySession={turnsBySession}
        loadingTurnsBySession={loadingTurnsBySession}
        turnLoadErrorBySession={turnLoadErrorBySession}
        pendingUserInputsBySession={pendingUserInputsBySession}
        userInputDraftsByRequestId={userInputDraftsByRequestId}
        submittingUserInputBySession={submittingUserInputBySession}
        onStageWidthChange={setContainerWidth}
        onDrillIntoRun={handleDrillIntoRun}
        onFloatUpCommit={handleFloatUpCommit}
        onOpenPeek={handleOpenPeek}
        onClosePeek={handleClosePeek}
        onSelectNode={handleSelectNode}
        onClearSelection={actions?.onClearSelection ?? noop}
        onOpenArtifact={actions?.onOpenArtifact}
        onUpdateEdge={actions?.onUpdateEdge ?? noop}
        onDeleteEdge={actions?.onDeleteEdge ?? noop}
        onStartDraftRun={actions?.onStartDraftRun ?? noop}
        onTogglePause={actions?.onTogglePause ?? noop}
        onRequestTerminate={(targetRunId) => setTerminateRunId(targetRunId)}
        onAddNode={actions?.onAddNode ?? noop}
        onAddEdge={actions?.onAddEdge ?? noop}
        onSaveTemplate={actions?.onSaveTemplate ?? noop}
      />

      <WorkflowCompass
        mode="graph"
        containerWidth={containerWidth}
        workspaceId={rootRun.workspaceId}
        rootRunId={rootRun.id}
        viewedRunId={displayedRun.id}
        focusedNodeId={focusedNodeId}
        focusedSessionId={focusedSessionId}
        hasPeekOpen={Boolean(stagePeekTarget)}
        onSelectNodeInGraph={handleOpenPeek}
        onSelectNodeSession={handleExpandSession}
        onJumpToRun={handleJumpToRun}
        onAdvanceRun={handleAdvanceRun}
        onFocusAttentionNode={(targetRunId, nodeId, sid) => {
          if (sid) {
            handleOpenPeek(targetRunId, nodeId, sid);
            return;
          }
          handleJumpToRun(targetRunId);
          handleSelectNode(nodeId);
        }}
      />

      <AlertDialog
        open={terminateRunId !== null}
        onOpenChange={(open) => {
          if (!open) setTerminateRunId(null);
        }}
      >
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>终止工作流运行？</AlertDialogTitle>
            <AlertDialogDescription>
              {terminateRunName
                ? `确认终止「${terminateRunName}」的当前执行。`
                : '确认终止当前工作流执行。'}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              data-confirm-terminate-run=""
              onClick={() => {
                if (!terminateRunId) return;
                const targetId = terminateRunId;
                setTerminateRunId(null);
                actions?.onConfirmTerminate?.(targetId);
              }}
            >
              终止运行
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
