import type { StoreApi } from 'zustand';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import type { WorkbenchState } from './storeTypes';

export type UserInputStoreActions = Pick<
  WorkbenchState,
  'setUserInputDraftAnswer' | 'resolveUserInput'
>;

export function createUserInputStoreActions(
  set: StoreApi<WorkbenchState>['setState'],
  get: StoreApi<WorkbenchState>['getState'],
): UserInputStoreActions {
  return {
    setUserInputDraftAnswer: (requestId, questionId, answer) => {
      set((s) => ({
        userInputDraftsByRequestId: {
          ...s.userInputDraftsByRequestId,
          [requestId]: {
            ...s.userInputDraftsByRequestId[requestId],
            [questionId]: answer,
          },
        },
      }));
    },

    resolveUserInput: async (sessionId, requestId, action, answers) => {
      if (get().submittingUserInputBySession[sessionId]) {
        return false;
      }

      set((s) => ({
        submittingUserInputBySession: { ...s.submittingUserInputBySession, [sessionId]: true },
      }));

      try {
        await daemonClient.resolveUserInput(
          sessionId,
          action === 'submit'
            ? { requestId, action: 'submit', answers: answers ?? {} }
            : { requestId, action: 'skip' },
        );

        set((s) => {
          const current = s.pendingUserInputsBySession[sessionId];
          if (!current || current.requestId !== requestId) return s;
          const nextPending = { ...s.pendingUserInputsBySession };
          delete nextPending[sessionId];
          const nextDrafts = { ...s.userInputDraftsByRequestId };
          delete nextDrafts[requestId];
          return {
            pendingUserInputsBySession: nextPending,
            userInputDraftsByRequestId: nextDrafts,
          };
        });
        return true;
      } catch (err) {
        if (err instanceof DaemonApiError && err.code === 'USER_INPUT_NOT_PENDING') {
          set((s) => {
            const current = s.pendingUserInputsBySession[sessionId];
            if (!current || current.requestId !== requestId) return s;
            const nextPending = { ...s.pendingUserInputsBySession };
            delete nextPending[sessionId];
            const nextDrafts = { ...s.userInputDraftsByRequestId };
            delete nextDrafts[requestId];
            return {
              pendingUserInputsBySession: nextPending,
              userInputDraftsByRequestId: nextDrafts,
            };
          });
          notifyToast('warning', '该提问已结束或被跳过');
          return false;
        }
        notifyToast('error', err instanceof Error ? err.message : '提交回答失败');
        return false;
      } finally {
        set((s) => {
          const nextSubmitting = { ...s.submittingUserInputBySession };
          delete nextSubmitting[sessionId];
          return { submittingUserInputBySession: nextSubmitting };
        });
      }
    },
  };
}
