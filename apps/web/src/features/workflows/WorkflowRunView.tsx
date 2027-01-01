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
import { useEnsureSessionHydrated } from '@/features/chat/useEnsureSessionHydrated';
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

export interface WorkflowRunViewProps {
  readonly runId: string;
  readonly actions?: Partial<WorkflowRunViewActions>;
}

/**
 * Desktop workflow runtime view composing the single-parent optical deep-dive stage, top-right
 * WorkflowCompass, live peek hydration/actions, and an always-mounted terminate confirmation dialog.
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

  const stack = useMemo(() => {
    if (!rootRun) return [];
    if (rawStack && rawStack.length > 0 && rawStack[0] === rootRun.id) {
      const valid = rawStack.filter((id) => Boolean(workflowRunsById[id]));
      if (valid.length > 0) return valid;
    }
    return [rootRun.id];
  }, [rawStack, rootRun, workflowRunsById]);

  const depth = Math.max(0, stack.length - 1);
  const displayedRun = stack.length > 0 ? workflowRunsById[stack[depth]!] : rootRun;
  const immediateParentRun = depth > 0 ? (workflowRunsById[stack[depth - 1]!] ?? null) : null;

  const stagePeekTarget =
    storePeek &&
    displayedRun &&
    storePeek.runId === displayedRun.id &&
    displayedRun.graph.nodes.some((n) => n.id === storePeek.nodeId)
      ? { runId: storePeek.runId, nodeId: storePeek.nodeId, sessionId: storePeek.sessionId }
      : null;

  useEnsureSessionHydrated({
    sessionId: stagePeekTarget?.sessionId ?? null,
    enabled: Boolean(stagePeekTarget?.sessionId),
  });

  const workspaceId = rootRun?.workspaceId ?? '';
  const rootRunId = rootRun?.id ?? runId;

  const handleDrillIntoRun = useCallback(
    (childRunId: string) => {
      if (actions?.onDrillIntoRun) actions.onDrillIntoRun(workspaceId, childRunId);
      else useWorkbenchStore.getState().drillIntoWorkflowRun(workspaceId, childRunId);
    },
    [actions, workspaceId],
  );

  const handleFloatUpCommit = useCallback(() => {
    const nextIndex = Math.max(0, depth - 1);
    if (actions?.onFloatUp) actions.onFloatUp(workspaceId, nextIndex);
    else useWorkbenchStore.getState().navigateWorkflowRunStack(workspaceId, nextIndex);
  }, [actions, depth, workspaceId]);

  const handleJumpToRun = useCallback(
    (targetRunId: string) => {
      if (actions?.onJumpToRun) {
        actions.onJumpToRun(workspaceId, targetRunId);
        return;
      }
      const st = useWorkbenchStore.getState();
      const path = selectRunAncestryPath(st.workflowRunsById, targetRunId);
      if (path.length > 0) st.openWorkflowRunPath(workspaceId, path);
    },
    [actions, workspaceId],
  );

  const handleOpenPeek = useCallback(
    (targetRunId: string, nodeId: string, sessionId: string) => {
      const target: WorkflowNodePeekTarget = {
        rootRunId,
        runId: targetRunId,
        nodeId,
        sessionId,
      };
      if (actions?.onOpenPeek) actions.onOpenPeek(workspaceId, target);
      else useWorkbenchStore.getState().openWorkflowNodePeek(workspaceId, target);
    },
    [actions, rootRunId, workspaceId],
  );

  const handleClosePeek = useCallback(() => {
    if (actions?.onClosePeek) actions.onClosePeek(workspaceId);
    else useWorkbenchStore.getState().closeWorkflowNodePeek(workspaceId);
  }, [actions, workspaceId]);

  const handleExpandSession = useCallback(
    (sessionId: string) => {
      if (actions?.onExpandSession) actions.onExpandSession(sessionId);
      else useWorkbenchStore.getState().openWorkflowNodeSessionPreview(sessionId);
    },
    [actions],
  );

  const handleOpenSession = useCallback(
    (sessionId: string) => {
      if (actions?.onOpenSession) {
        actions.onOpenSession(sessionId);
        return;
      }
      const st = useWorkbenchStore.getState();
      const ses = st.sessionsById[sessionId];
      const targetId =
        ses?.kind === 'side' && ses.parentSessionId ? ses.parentSessionId : sessionId;
      st.openWorkflowNodeSessionPreview(targetId);
    },
    [actions],
  );

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      if (actions?.onSelectNode) {
        actions.onSelectNode(nodeId);
        return;
      }
      const st = useWorkbenchStore.getState();
      st.closeWorkflowNodePeek(workspaceId);
      st.openWorkflowInspector({ type: 'node', id: nodeId });
    },
    [actions, workspaceId],
  );

  const handleClearSelection = useCallback(() => {
    if (actions?.onClearSelection) actions.onClearSelection();
    else useWorkbenchStore.getState().closeWorkflowInspector();
  }, [actions]);

  const handleOpenArtifact = useCallback(
    (artifactId: string, nodeId?: string) => {
      if (actions?.onOpenArtifact) actions.onOpenArtifact(artifactId, nodeId);
      else useWorkbenchStore.getState().openWorkflowStackedArtifact(artifactId, nodeId);
    },
    [actions],
  );

  const handleUpdateEdge = useCallback(
    (scope: WorkflowGraphScope, edgeId: string, patch: Partial<Omit<WorkflowEdgeDef, 'id'>>) => {
      if (actions?.onUpdateEdge) actions.onUpdateEdge(scope, edgeId, patch);
      else useWorkbenchStore.getState().updateWorkflowEdge(scope, edgeId, patch);
    },
    [actions],
  );

  const handleDeleteEdge = useCallback(
    (scope: WorkflowGraphScope, edgeId: string) => {
      if (actions?.onDeleteEdge) actions.onDeleteEdge(scope, edgeId);
      else useWorkbenchStore.getState().deleteWorkflowEdge(scope, edgeId);
    },
    [actions],
  );

  const handleAddNode = useCallback(() => {
    if (actions?.onAddNode) actions.onAddNode();
    else useWorkbenchStore.getState().addWorkflowNode('instance');
  }, [actions]);

  const handleAddEdge = useCallback(() => {
    if (actions?.onAddEdge) actions.onAddEdge();
    else useWorkbenchStore.getState().openAddEdgeDialog('instance');
  }, [actions]);

  const handleStartDraftRun = useCallback(
    (targetRunId: string) => {
      if (actions?.onStartDraftRun) actions.onStartDraftRun(targetRunId);
      else void useWorkbenchStore.getState().startDraftWorkflowRun(targetRunId);
    },
    [actions],
  );

  const handleTogglePause = useCallback(
    (targetRunId: string) => {
      if (actions?.onTogglePause) actions.onTogglePause(targetRunId);
      else void useWorkbenchStore.getState().togglePauseWorkflowRun(targetRunId);
    },
    [actions],
  );

  const handleConfirmTerminate = useCallback(
    (targetRunId: string) => {
      if (actions?.onConfirmTerminate) actions.onConfirmTerminate(targetRunId);
      else void useWorkbenchStore.getState().terminateWorkflowRun(targetRunId);
    },
    [actions],
  );

  const handleSaveTemplate = useCallback(
    (targetRunId: string) => {
      if (actions?.onSaveTemplate) actions.onSaveTemplate(targetRunId);
      else void useWorkbenchStore.getState().saveWorkflowRunAsTemplate(targetRunId);
    },
    [actions],
  );

  const handleSendMessage = useCallback(
    async (sessionId: string, text: string, isRunning: boolean): Promise<boolean> => {
      if (actions?.onSendMessage) {
        const result = await actions.onSendMessage(sessionId, text, isRunning);
        return result !== false;
      }
      const st = useWorkbenchStore.getState();
      const liveStatus = st.sessionsById[sessionId]?.status;
      if (liveStatus === 'running' || (liveStatus === undefined && isRunning)) {
        const outcome = await st.enqueueMessage(sessionId, text);
        return outcome !== 'failed';
      }
      return st.sendMessage(sessionId, text);
    },
    [actions],
  );

  const handleChangeUserInputAnswer = useCallback(
    (requestId: string, questionId: string, answer: UserInputAnswer) => {
      if (actions?.onChangeUserInputAnswer) {
        actions.onChangeUserInputAnswer(requestId, questionId, answer);
      } else {
        useWorkbenchStore.getState().setUserInputDraftAnswer(requestId, questionId, answer);
      }
    },
    [actions],
  );

  const handleResolveUserInput = useCallback(
    (
      sessionId: string,
      requestId: string,
      action: 'submit' | 'skip',
      answers?: Record<string, UserInputAnswer>,
    ) => {
      if (actions?.onResolveUserInput) {
        actions.onResolveUserInput(sessionId, requestId, action, answers);
      } else {
        void useWorkbenchStore.getState().resolveUserInput(sessionId, requestId, action, answers);
      }
    },
    [actions],
  );

  const handleAdvanceRun = useCallback(
    (targetRunId: string, explicitEdgeId?: string) => {
      if (actions?.onAdvanceRun) actions.onAdvanceRun(targetRunId, explicitEdgeId);
      else void useWorkbenchStore.getState().advanceWorkflowRun(targetRunId, explicitEdgeId);
    },
    [actions],
  );

  const handleResolveLimit = useCallback(
    (targetRunId: string, action: 'branch' | 'add_round' | 'terminate', branchEdgeId?: string) => {
      if (actions?.onResolveLimit) actions.onResolveLimit(targetRunId, action, branchEdgeId);
      else
        void useWorkbenchStore
          .getState()
          .resolveWorkflowRunLimit(targetRunId, action, branchEdgeId);
    },
    [actions],
  );

  const handleRetryNode = useCallback(
    (targetRunId: string) => {
      if (actions?.onRetryNode) actions.onRetryNode(targetRunId);
      else void useWorkbenchStore.getState().retryWorkflowRunNode(targetRunId);
    },
    [actions],
  );

  const handleRetryLoadTurns = useCallback(
    (sessionId: string) => {
      if (actions?.onRetryLoadTurns) actions.onRetryLoadTurns(sessionId);
      else void useWorkbenchStore.getState().retrySessionTurns(sessionId);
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
          onSendMessage: handleSendMessage,
          onOpenSession: handleOpenSession,
          onRetryLoadTurns: handleRetryLoadTurns,
          onChangeUserInputAnswer: handleChangeUserInputAnswer,
          onResolveUserInput: handleResolveUserInput,
          onAdvanceRun: handleAdvanceRun,
          onResolveLimit: handleResolveLimit,
          onRetryNode: handleRetryNode,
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
        onClearSelection={handleClearSelection}
        onOpenArtifact={handleOpenArtifact}
        onUpdateEdge={handleUpdateEdge}
        onDeleteEdge={handleDeleteEdge}
        onStartDraftRun={handleStartDraftRun}
        onTogglePause={handleTogglePause}
        onRequestTerminate={(targetRunId) => setTerminateRunId(targetRunId)}
        onAddNode={handleAddNode}
        onAddEdge={handleAddEdge}
        onSaveTemplate={handleSaveTemplate}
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
                handleConfirmTerminate(targetId);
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
