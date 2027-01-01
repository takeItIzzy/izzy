import { useCallback, useMemo, useState } from 'react';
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
import type { UserInputAnswer, WorkflowEdgeDef } from '@izzy/shared';
import { WorkflowCompass } from './compass/WorkflowCompass';
import { selectRunAncestryPath } from './workflowHierarchySelectors';
import { WorkflowRuntimeStage } from './stage/WorkflowRuntimeStage';

export interface WorkflowRunViewProps {
  readonly runId: string;
}

/**
 * Desktop workflow runtime view composing the single-parent optical deep-dive stage, top-right
 * WorkflowCompass, live peek hydration/actions, and an always-mounted terminate confirmation dialog.
 */
export function WorkflowRunView({ runId }: WorkflowRunViewProps) {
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

  const [containerWidth, setContainerWidth] = useState(1180);
  const [terminateRunId, setTerminateRunId] = useState<string | null>(null);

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

  const peekMatchesDisplayedNode = Boolean(
    storePeek &&
    displayedRun &&
    storePeek.runId === displayedRun.id &&
    displayedRun.graph.nodes.some((n) => n.id === storePeek.nodeId),
  );
  const peekRunId = peekMatchesDisplayedNode ? (storePeek?.runId ?? null) : null;
  const peekNodeId = peekMatchesDisplayedNode ? (storePeek?.nodeId ?? null) : null;
  const peekSessionId = peekMatchesDisplayedNode ? (storePeek?.sessionId ?? null) : null;

  const stagePeekTarget = useMemo(
    () =>
      peekRunId && peekNodeId && peekSessionId
        ? { runId: peekRunId, nodeId: peekNodeId, sessionId: peekSessionId }
        : null,
    [peekNodeId, peekRunId, peekSessionId],
  );

  useEnsureSessionHydrated({
    sessionId: stagePeekTarget?.sessionId ?? null,
    enabled: Boolean(stagePeekTarget?.sessionId),
  });

  const workspaceId = rootRun?.workspaceId ?? '';
  const rootRunId = rootRun?.id ?? runId;

  const handleDrillIntoRun = useCallback(
    (childRunId: string) => {
      useWorkbenchStore.getState().drillIntoWorkflowRun(workspaceId, childRunId);
    },
    [workspaceId],
  );

  const handleFloatUpCommit = useCallback(() => {
    useWorkbenchStore.getState().navigateWorkflowRunStack(workspaceId, Math.max(0, depth - 1));
  }, [depth, workspaceId]);

  const handleJumpToRun = useCallback(
    (targetRunId: string) => {
      const st = useWorkbenchStore.getState();
      const path = selectRunAncestryPath(st.workflowRunsById, targetRunId);
      if (path.length > 0) st.openWorkflowRunPath(workspaceId, path);
    },
    [workspaceId],
  );

  const handleOpenPeek = useCallback(
    (targetRunId: string, nodeId: string, sessionId: string) => {
      const target: WorkflowNodePeekTarget = {
        rootRunId,
        runId: targetRunId,
        nodeId,
        sessionId,
      };
      useWorkbenchStore.getState().openWorkflowNodePeek(workspaceId, target);
    },
    [rootRunId, workspaceId],
  );

  const handleClosePeek = useCallback(() => {
    useWorkbenchStore.getState().closeWorkflowNodePeek(workspaceId);
  }, [workspaceId]);

  const handleExpandSession = useCallback((sessionId: string) => {
    useWorkbenchStore.getState().openWorkflowNodeSessionPreview(sessionId);
  }, []);

  const handleOpenSession = useCallback((sessionId: string) => {
    const st = useWorkbenchStore.getState();
    const ses = st.sessionsById[sessionId];
    const targetId = ses?.kind === 'side' && ses.parentSessionId ? ses.parentSessionId : sessionId;
    st.openWorkflowNodeSessionPreview(targetId);
  }, []);

  const handleSelectNode = useCallback(
    (nodeId: string) => {
      const st = useWorkbenchStore.getState();
      st.closeWorkflowNodePeek(workspaceId);
      st.openWorkflowInspector({ type: 'node', id: nodeId });
    },
    [workspaceId],
  );

  const handleClearSelection = useCallback(() => {
    useWorkbenchStore.getState().closeWorkflowInspector();
  }, []);

  const handleOpenArtifact = useCallback((artifactId: string, nodeId?: string) => {
    useWorkbenchStore.getState().openWorkflowStackedArtifact(artifactId, nodeId);
  }, []);

  const handleUpdateEdge = useCallback(
    (scope: WorkflowGraphScope, edgeId: string, patch: Partial<Omit<WorkflowEdgeDef, 'id'>>) => {
      useWorkbenchStore.getState().updateWorkflowEdge(scope, edgeId, patch);
    },
    [],
  );

  const handleDeleteEdge = useCallback((scope: WorkflowGraphScope, edgeId: string) => {
    useWorkbenchStore.getState().deleteWorkflowEdge(scope, edgeId);
  }, []);

  const handleAddNode = useCallback(() => {
    useWorkbenchStore.getState().addWorkflowNode('instance');
  }, []);

  const handleAddEdge = useCallback(() => {
    useWorkbenchStore.getState().openAddEdgeDialog('instance');
  }, []);

  const handleStartDraftRun = useCallback((targetRunId: string) => {
    void useWorkbenchStore.getState().startDraftWorkflowRun(targetRunId);
  }, []);

  const handleTogglePause = useCallback((targetRunId: string) => {
    void useWorkbenchStore.getState().togglePauseWorkflowRun(targetRunId);
  }, []);

  const handleConfirmTerminate = useCallback((targetRunId: string) => {
    void useWorkbenchStore.getState().terminateWorkflowRun(targetRunId);
  }, []);

  const handleSaveTemplate = useCallback((targetRunId: string) => {
    void useWorkbenchStore.getState().saveWorkflowRunAsTemplate(targetRunId);
  }, []);

  const handleSendMessage = useCallback(
    async (sessionId: string, text: string, isRunning: boolean): Promise<boolean> => {
      const st = useWorkbenchStore.getState();
      const liveStatus = st.sessionsById[sessionId]?.status;
      if (liveStatus === 'running' || (liveStatus === undefined && isRunning)) {
        const outcome = await st.enqueueMessage(sessionId, text);
        return outcome !== 'failed';
      }
      return st.sendMessage(sessionId, text);
    },
    [],
  );

  const handleChangeUserInputAnswer = useCallback(
    (requestId: string, questionId: string, answer: UserInputAnswer) => {
      useWorkbenchStore.getState().setUserInputDraftAnswer(requestId, questionId, answer);
    },
    [],
  );

  const handleResolveUserInput = useCallback(
    (
      sessionId: string,
      requestId: string,
      action: 'submit' | 'skip',
      answers?: Record<string, UserInputAnswer>,
    ) => {
      void useWorkbenchStore.getState().resolveUserInput(sessionId, requestId, action, answers);
    },
    [],
  );

  const handleAdvanceRun = useCallback((targetRunId: string, explicitEdgeId?: string) => {
    void useWorkbenchStore.getState().advanceWorkflowRun(targetRunId, explicitEdgeId);
  }, []);

  const handleResolveLimit = useCallback(
    (targetRunId: string, action: 'branch' | 'add_round' | 'terminate', branchEdgeId?: string) => {
      void useWorkbenchStore.getState().resolveWorkflowRunLimit(targetRunId, action, branchEdgeId);
    },
    [],
  );

  const handleRetryNode = useCallback((targetRunId: string) => {
    void useWorkbenchStore.getState().retryWorkflowRunNode(targetRunId);
  }, []);

  const handleRetryLoadTurns = useCallback((sessionId: string) => {
    void useWorkbenchStore.getState().retrySessionTurns(sessionId);
  }, []);

  if (!rootRun || !displayedRun) return null;

  const focusedNodeId =
    stagePeekTarget?.nodeId ?? (selectedTarget?.type === 'node' ? selectedTarget.id : null);
  const focusedSessionId = stagePeekTarget?.sessionId ?? null;
  const terminateRunName = terminateRunId ? workflowRunsById[terminateRunId]?.name : undefined;

  return (
    <div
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
