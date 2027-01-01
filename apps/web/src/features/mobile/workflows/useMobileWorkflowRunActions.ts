import { useMemo } from 'react';
import type { UserInputAnswer } from '@izzy/shared';
import { selectRunAncestryPath } from '@/features/workflows/workflowHierarchySelectors';
import type { WorkflowNodePeekTarget } from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { MobileWorkflowRunScreenActions } from './MobileWorkflowStageChrome';

export interface MobileWorkflowRunActionHandlerOptions {
  readonly workspaceId: string;
  readonly rootRunId: string;
  readonly depth: number;
  readonly actions?: Partial<MobileWorkflowRunScreenActions>;
  readonly onCloseCompass?: () => void;
  readonly onOpenSessionExternal?: (workspaceId: string, sessionId: string) => void;
}

export interface MobileWorkflowRunActionHandlers {
  readonly handleDrillIntoRun: (childRunId: string) => void;
  readonly handleFloatUp: () => void;
  readonly handleJumpToRun: (targetRunId: string) => void;
  readonly handleOpenPeek: (targetRunId: string, nodeId: string, sessionId: string) => void;
  readonly handleClosePeek: () => void;
  readonly handleExpandSession: (sessionId: string) => void;
  readonly handleOpenSession: (sessionId: string) => void;
  readonly handleStartDraftRun: (targetRunId: string) => void;
  readonly handleTogglePause: (targetRunId: string) => void;
  readonly handleConfirmTerminate: (targetRunId: string) => void;
  readonly handleSendMessage: (
    sessionId: string,
    text: string,
    isRunning: boolean,
  ) => Promise<boolean>;
  readonly handleChangeUserInputAnswer: (
    requestId: string,
    questionId: string,
    answer: UserInputAnswer,
  ) => void;
  readonly handleResolveUserInput: (
    sessionId: string,
    requestId: string,
    action: 'submit' | 'skip',
    answers?: Record<string, UserInputAnswer>,
  ) => void;
  readonly handleAdvanceRun: (targetRunId: string, explicitEdgeId?: string) => void;
  readonly handleResolveLimit: (
    targetRunId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly handleRetryNode: (targetRunId: string) => void;
  readonly handleRetryLoadTurns: (sessionId: string) => void;
}

/**
 * Wires mobile workflow stage and peek-sheet callbacks to the real Zustand store actions
 * while allowing partial overrides via `actions`.
 */
export function createMobileWorkflowRunActionHandlers({
  workspaceId,
  rootRunId,
  depth,
  actions,
  onCloseCompass,
  onOpenSessionExternal,
}: MobileWorkflowRunActionHandlerOptions): MobileWorkflowRunActionHandlers {
  return {
    handleDrillIntoRun: (childRunId) => {
      onCloseCompass?.();
      if (actions?.onDrillIntoRun) {
        actions.onDrillIntoRun(workspaceId, childRunId);
        return;
      }
      useWorkbenchStore.getState().drillIntoWorkflowRun(workspaceId, childRunId);
    },

    handleFloatUp: () => {
      onCloseCompass?.();
      const nextIndex = Math.max(0, depth - 1);
      if (actions?.onFloatUp) {
        actions.onFloatUp(workspaceId, nextIndex);
        return;
      }
      useWorkbenchStore.getState().navigateWorkflowRunStack(workspaceId, nextIndex);
    },

    handleJumpToRun: (targetRunId) => {
      onCloseCompass?.();
      if (actions?.onJumpToRun) {
        actions.onJumpToRun(workspaceId, targetRunId);
        return;
      }
      const st = useWorkbenchStore.getState();
      const path = selectRunAncestryPath(st.workflowRunsById, targetRunId);
      if (path.length > 0) st.openWorkflowRunPath(workspaceId, path);
    },

    handleOpenPeek: (targetRunId, nodeId, sessionId) => {
      const target: WorkflowNodePeekTarget = {
        rootRunId,
        runId: targetRunId,
        nodeId,
        sessionId,
      };
      if (actions?.onOpenPeek) actions.onOpenPeek(workspaceId, target);
      else useWorkbenchStore.getState().openWorkflowNodePeek(workspaceId, target);
    },

    handleClosePeek: () => {
      if (actions?.onClosePeek) actions.onClosePeek(workspaceId);
      else useWorkbenchStore.getState().closeWorkflowNodePeek(workspaceId);
    },

    handleExpandSession: (sessionId) => {
      if (actions?.onExpandSession) actions.onExpandSession(sessionId);
      else useWorkbenchStore.getState().openWorkflowNodeSessionPreview(sessionId);
    },

    handleOpenSession: (sessionId) => {
      if (actions?.onOpenSession) {
        actions.onOpenSession(sessionId);
        return;
      }
      const st = useWorkbenchStore.getState();
      const ses = st.sessionsById[sessionId];
      const targetId =
        ses?.kind === 'side' && ses.parentSessionId ? ses.parentSessionId : sessionId;
      if (ses && workspaceId && ses.workspaceId !== workspaceId && onOpenSessionExternal) {
        onOpenSessionExternal(ses.workspaceId, targetId);
        return;
      }
      st.openWorkflowNodeSessionPreview(targetId);
    },

    handleStartDraftRun: (targetRunId) => {
      if (actions?.onStartDraftRun) actions.onStartDraftRun(targetRunId);
      else void useWorkbenchStore.getState().startDraftWorkflowRun(targetRunId);
    },

    handleTogglePause: (targetRunId) => {
      if (actions?.onTogglePause) actions.onTogglePause(targetRunId);
      else void useWorkbenchStore.getState().togglePauseWorkflowRun(targetRunId);
    },

    handleConfirmTerminate: (targetRunId) => {
      if (actions?.onConfirmTerminate) actions.onConfirmTerminate(targetRunId);
      else void useWorkbenchStore.getState().terminateWorkflowRun(targetRunId);
    },

    handleSendMessage: async (sessionId, text, isRunning) => {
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

    handleChangeUserInputAnswer: (requestId, questionId, answer) => {
      if (actions?.onChangeUserInputAnswer) {
        actions.onChangeUserInputAnswer(requestId, questionId, answer);
      } else {
        useWorkbenchStore.getState().setUserInputDraftAnswer(requestId, questionId, answer);
      }
    },

    handleResolveUserInput: (sessionId, requestId, action, answers) => {
      if (actions?.onResolveUserInput) {
        actions.onResolveUserInput(sessionId, requestId, action, answers);
      } else {
        void useWorkbenchStore.getState().resolveUserInput(sessionId, requestId, action, answers);
      }
    },

    handleAdvanceRun: (targetRunId, explicitEdgeId) => {
      if (actions?.onAdvanceRun) actions.onAdvanceRun(targetRunId, explicitEdgeId);
      else void useWorkbenchStore.getState().advanceWorkflowRun(targetRunId, explicitEdgeId);
    },

    handleResolveLimit: (targetRunId, action, branchEdgeId) => {
      if (actions?.onResolveLimit) actions.onResolveLimit(targetRunId, action, branchEdgeId);
      else {
        void useWorkbenchStore
          .getState()
          .resolveWorkflowRunLimit(targetRunId, action, branchEdgeId);
      }
    },

    handleRetryNode: (targetRunId) => {
      if (actions?.onRetryNode) actions.onRetryNode(targetRunId);
      else void useWorkbenchStore.getState().retryWorkflowRunNode(targetRunId);
    },

    handleRetryLoadTurns: (sessionId) => {
      if (actions?.onRetryLoadTurns) actions.onRetryLoadTurns(sessionId);
      else void useWorkbenchStore.getState().retrySessionTurns(sessionId);
    },
  };
}

export function useMobileWorkflowRunActions(
  opts: MobileWorkflowRunActionHandlerOptions,
): MobileWorkflowRunActionHandlers {
  const { workspaceId, rootRunId, depth, actions, onCloseCompass, onOpenSessionExternal } = opts;
  return useMemo(
    () =>
      createMobileWorkflowRunActionHandlers({
        workspaceId,
        rootRunId,
        depth,
        actions,
        onCloseCompass,
        onOpenSessionExternal,
      }),
    [actions, depth, onCloseCompass, onOpenSessionExternal, rootRunId, workspaceId],
  );
}
