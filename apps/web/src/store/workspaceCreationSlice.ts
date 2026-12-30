import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { notifyToast } from '@/components/patterns/notifyToast';
import {
  createPendingAttachment,
  revokePendingAttachment,
  type PendingAttachment,
} from '@/lib/attachments';
import { findModelDescriptor } from '@/lib/providers';
import {
  mergeSendTurnResult,
  reduceTurnsPage,
  removeDirectoryState,
  removeWorkspaceEntities,
  upsertDirectoryState,
  upsertWorkspaceAndSession,
  upsertWorkspaceArtifacts,
} from './entitiesSlice';
import { removeWorkspaceRightDrawerPref } from './rightDrawerPreferences';
import { DRAFT_WORKSPACE_COMPOSER_KEY } from './sessionTabsSlice';
import { saveModelPreference, type ModelPreference, type WorkbenchState } from './storeTypes';
import {
  advanceStepsAfterDone,
  applySetupProgressEventToJob,
  buildCancelingJob,
  buildCompletingJob,
  buildInitialWorkspaceCreationJob,
  buildRestoredDraftPatch,
  buildRetryingJob,
  buildSetupFailurePatch,
  buildWorkspaceCreationSteps,
  formatWorkspaceCreationErrorToast,
  insertGitStepsAfterDirectory,
  isSetupAbortError,
  raceWithAbort,
  shouldNotifyWorkspaceCreationError,
  type WorkspaceCreationStepKey,
} from './workspaceCreationSteps';

import {
  abortJobController,
  applyAttachmentUploadProgress,
  clearCompletionTimer,
  createDraftAttachmentActions,
  deleteCompletionTimer,
  releaseJobAbortController,
  replaceJobAbortController,
  sendDraftTurnWithWebAnnotations,
  setCompletionTimer,
} from './workspaceCreationUpload';

export { buildWorkspaceCreationSteps };
export type {
  BuildWorkspaceCreationStepsInput,
  WorkspaceCreationJob,
  WorkspaceCreationRollbackSnapshot,
  WorkspaceCreationStepKey,
} from './workspaceCreationSteps';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function createWorkspaceCreationSlice(
  set: StoreSet,
  get: StoreGet,
  onSyncSessions: () => void,
): Pick<
  WorkbenchState,
  | 'draftPendingAttachments'
  | 'workspaceCreationJob'
  | 'addDraftAttachments'
  | 'removeDraftAttachment'
  | 'clearDraftAttachments'
  | 'startDraftWorkspaceCreation'
  | 'cancelWorkspaceCreation'
  | 'retryWorkspaceCreation'
  | 'applyWorkspaceSetupProgress'
  | 'onSessionStreamActivityForCreation'
> {
  const completeJob = (clientJobId: string) => {
    const job = get().workspaceCreationJob;
    if (!job || job.clientJobId !== clientJobId) return;
    if (job.phase === 'completing' || job.phase === 'canceling') return;
    const now = Date.now();
    for (const att of job.rollback.attachments) revokePendingAttachment(att);
    set((s) => {
      const cur = s.workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId) return s;
      return { workspaceCreationJob: buildCompletingJob(cur, now) };
    });
    const timer = globalThis.setTimeout(() => {
      deleteCompletionTimer(clientJobId);
      set((s) =>
        s.workspaceCreationJob?.clientJobId === clientJobId ? { workspaceCreationJob: null } : s,
      );
    }, 240);
    setCompletionTimer(clientJobId, timer);
  };

  const runFlow = async (clientJobId: string, forceEvictWorkspaceId?: string): Promise<boolean> => {
    const controller = replaceJobAbortController(clientJobId);
    const { signal } = controller;

    const failJob = (
      err: unknown,
      explicitStage: WorkspaceCreationStepKey | null = null,
    ): false => {
      if (signal.aborted || isSetupAbortError(err)) return false;
      const cur = get().workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId || cur.phase === 'canceling') return false;
      const wasAlreadyError = cur.phase === 'error';
      const patch = buildSetupFailurePatch(cur, err, explicitStage, Date.now());
      set(patch);
      if (!wasAlreadyError && !patch.pendingDirtyLru) {
        notifyToast(
          'error',
          formatWorkspaceCreationErrorToast(err instanceof Error ? err.message : undefined),
        );
      }
      return false;
    };

    try {
      let cur = get().workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId) return false;

      let resolvedDirId =
        cur.rollback.directoryId && get().directoriesById[cur.rollback.directoryId]
          ? cur.rollback.directoryId
          : (cur.createdDirectoryId ?? null);
      let createdDirId = cur.createdDirectoryId;

      if (!resolvedDirId && cur.rollback.pendingDirectoryPath) {
        const addPromise = daemonClient.addDirectory({ path: cur.rollback.pendingDirectoryPath });
        let dirRes;
        try {
          dirRes = await raceWithAbort(addPromise, signal);
        } catch (err) {
          if (signal.aborted) {
            void addPromise
              .then(({ directory }) => daemonClient.removeDirectory(directory.id).catch(() => {}))
              .catch(() => {});
            return false;
          }
          return failJob(err, 'directory');
        }
        resolvedDirId = dirRes.directory.id;
        createdDirId = dirRes.directory.id;

        set((s) => {
          const latest = s.workspaceCreationJob;
          if (!latest || latest.clientJobId !== clientJobId) return s;
          const upserted = upsertDirectoryState(s, dirRes.directory);
          const withDone = advanceStepsAfterDone(
            latest.steps,
            'directory',
            Date.now(),
            dirRes.directory.path,
          );
          return {
            ...upserted,
            workspaceCreationJob: {
              ...latest,
              createdDirectoryId: createdDirId,
              steps: insertGitStepsAfterDirectory(
                withDone,
                dirRes.directory,
                upserted.activeWorktreeCount,
                upserted.maxWorktrees,
              ),
            },
          };
        });
      }

      if (signal.aborted) return false;
      cur = get().workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId) return false;

      let wsId = cur.workspaceId;
      let sesId = cur.sessionId;
      if (!wsId || !sesId) {
        const createPromise = daemonClient.createWorkspace({
          directoryId: resolvedDirId,
          provider: cur.rollback.model.provider,
          modelId: cur.rollback.model.modelId,
          thinkingLevel: cur.rollback.model.thinkingLevel,
        });
        let created;
        try {
          created = await raceWithAbort(createPromise, signal);
        } catch (err) {
          if (signal.aborted) {
            void createPromise
              .then(({ workspace }) =>
                daemonClient
                  .cancelWorkspaceSetup(
                    workspace.id,
                    createdDirId ? { removeDirectoryId: createdDirId } : {},
                  )
                  .catch(() => {}),
              )
              .catch(() => {});
            return false;
          }
          return failJob(err);
        }

        wsId = created.workspace.id;
        sesId = created.session.id;
        const pref: ModelPreference = {
          provider: created.session.provider,
          modelId: created.session.modelId,
          thinkingLevel: created.session.thinkingLevel,
        };
        saveModelPreference(pref);

        set((s) => {
          const latest = s.workspaceCreationJob;
          if (!latest || latest.clientJobId !== clientJobId) return s;
          const withEntities = upsertWorkspaceAndSession(s, created.workspace, created.session);
          const withTurns = reduceTurnsPage(
            withEntities,
            created.session.id,
            [],
            false,
            false,
            created.session.id,
          );
          const shouldFocusCreated = s.activeWorkspaceId === null && s.mainView === 'workspace';
          return {
            ...upsertWorkspaceArtifacts(withTurns, created.workspace.id, []),
            ...(shouldFocusCreated
              ? {
                  activeWorkspaceId: created.workspace.id,
                  rightDrawerMode: 'closed' as const,
                  mainPaneCollapsed: false,
                  pendingDirtyLru: null,
                }
              : {}),
            activeSessionIdByWorkspace: {
              ...s.activeSessionIdByWorkspace,
              [created.workspace.id]: created.session.id,
            },
            lastSelectedModel: pref,
            draftComposer: { directoryId: resolvedDirId, ...pref },
            activeArtifactIdByWorkspace: {
              ...s.activeArtifactIdByWorkspace,
              [created.workspace.id]: null,
            },
            workspaceCreationJob: { ...latest, workspaceId: wsId, sessionId: sesId },
          };
        });
        onSyncSessions();
        if (created.workspace.directoryId) {
          void get().toggleDirectoryCollapsed(created.workspace.directoryId, true);
        } else if (get().scratchCollapsed) {
          get().toggleScratchCollapsed();
        }
      }

      if (signal.aborted) return false;
      cur = get().workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId || !wsId || !sesId) return false;

      let attachmentIds = [...cur.uploadedAttachmentIds];
      if (cur.rollback.attachments.length > 0 && attachmentIds.length === 0) {
        try {
          const uploaded = await daemonClient.uploadAttachments(
            wsId,
            cur.rollback.attachments.map((a) => a.file),
            {
              signal,
              onProgress: (progress) =>
                set((s) => applyAttachmentUploadProgress(s, clientJobId, progress)),
            },
          );
          attachmentIds = uploaded.attachments.map((a) => a.id);
          set((s) => {
            const latest = s.workspaceCreationJob;
            if (!latest || latest.clientJobId !== clientJobId) return s;
            return {
              workspaceCreationJob: {
                ...latest,
                uploadedAttachmentIds: attachmentIds,
                steps: advanceStepsAfterDone(latest.steps, 'attachments', Date.now()),
              },
            };
          });
        } catch (err) {
          return failJob(err, 'attachments');
        }
      }

      if (signal.aborted) return false;
      cur = get().workspaceCreationJob;
      if (!cur || cur.clientJobId !== clientJobId || !sesId) return false;

      const sendPromise = sendDraftTurnWithWebAnnotations({
        workspaceId: wsId,
        sessionId: sesId,
        text: cur.promptText,
        attachmentIds,
        forceEvictWorkspaceId,
        getState: get,
        signal,
      });

      let res;
      try {
        res = await raceWithAbort(sendPromise, signal);
      } catch (err) {
        return failJob(err);
      }
      if (signal.aborted) return false;

      set((s) => ({
        ...mergeSendTurnResult(s, sesId!, res),
        pendingDirtyLru: null,
      }));
      if (res.evictedWorkspace) {
        notifyToast('info', `Worktree 已满，已清理「${res.evictedWorkspace.title}」`);
      }
      if (res.fallbackWarning) {
        notifyToast('warning', res.fallbackWarning);
      }
      onSyncSessions();
      return true;
    } finally {
      releaseJobAbortController(clientJobId, controller);
    }
  };

  return {
    draftPendingAttachments: [],
    workspaceCreationJob: null,
    ...createDraftAttachmentActions(set),

    startDraftWorkspaceCreation: async (text, filesOverride) => {
      const state = get();
      if (state.workspaceCreationJob && state.workspaceCreationJob.phase !== 'error') {
        notifyToast('info', '已有工作区正在创建中，请稍候');
        return false;
      }

      const draft = state.draftComposer;
      const dir = draft.directoryId ? (state.directoriesById[draft.directoryId] ?? null) : null;
      const pendingPath = !dir ? draft.pendingDirectoryPath : undefined;
      const storeAttachments = state.draftPendingAttachments;
      const rollbackAttachments: PendingAttachment[] =
        filesOverride && filesOverride.length > 0 && storeAttachments.length === 0
          ? filesOverride.map(createPendingAttachment)
          : [...storeAttachments];

      const modelDesc = findModelDescriptor(state.models, draft.modelId, draft.provider);
      const clientJobId = `wcj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const job = buildInitialWorkspaceCreationJob({
        clientJobId,
        promptText: text,
        draft,
        directory: dir,
        pendingDirectoryPath: pendingPath,
        rollbackAttachments,
        activeWorktreeCount: state.activeWorktreeCount,
        maxWorktrees: state.maxWorktrees,
        modelLabel: modelDesc?.label ?? draft.modelId,
      });

      set((s) => ({
        workspaceCreationJob: job,
        draftPendingAttachments: [],
        composerTextBySessionKey: {
          ...s.composerTextBySessionKey,
          [DRAFT_WORKSPACE_COMPOSER_KEY]: '',
        },
      }));

      return runFlow(clientJobId);
    },

    cancelWorkspaceCreation: async () => {
      const job = get().workspaceCreationJob;
      if (!job || job.phase === 'canceling') return;
      clearCompletionTimer(job.clientJobId);

      set((s) => {
        const cur = s.workspaceCreationJob;
        if (!cur || cur.clientJobId !== job.clientJobId) return s;
        return {
          workspaceCreationJob: buildCancelingJob(cur),
          pendingDirtyLru: null,
        };
      });

      abortJobController(job.clientJobId);

      const latestAfterAbort = get().workspaceCreationJob;
      const wsId = latestAfterAbort?.workspaceId ?? job.workspaceId;
      const createdDirId = latestAfterAbort?.createdDirectoryId ?? job.createdDirectoryId;

      if (wsId) {
        try {
          await daemonClient.cancelWorkspaceSetup(
            wsId,
            createdDirId ? { removeDirectoryId: createdDirId } : {},
          );
        } catch (err) {
          notifyToast('error', err instanceof Error ? err.message : '取消创建工作区失败');
        }
      } else if (createdDirId) {
        await daemonClient.removeDirectory(createdDirId).catch(() => {});
      }

      set((s) => {
        let next: WorkbenchState = { ...s };
        if (wsId && next.workspacesById[wsId]) {
          next = removeWorkspaceEntities(next, wsId, createdDirId ?? undefined);
        } else if (createdDirId && next.directoriesById[createdDirId]) {
          next = removeDirectoryState(next, createdDirId) as WorkbenchState;
        }
        return {
          ...next,
          ...buildRestoredDraftPatch(job),
          rightDrawerMode: 'closed',
          mainPaneCollapsed: false,
          ...(wsId
            ? {
                rightDrawerPrefs: removeWorkspaceRightDrawerPref(s.rightDrawerPrefs, wsId),
              }
            : {}),
          composerTextBySessionKey: {
            ...next.composerTextBySessionKey,
            [DRAFT_WORKSPACE_COMPOSER_KEY]: job.rollback.text,
          },
        };
      });
      notifyToast('info', '已取消创建工作区，已恢复输入内容');
      onSyncSessions();
    },

    retryWorkspaceCreation: async (forceEvictWorkspaceId) => {
      const job = get().workspaceCreationJob;
      if (!job || job.phase === 'canceling') return;
      set({
        workspaceCreationJob: buildRetryingJob(job, Date.now()),
        pendingDirtyLru: null,
      });
      await runFlow(job.clientJobId, forceEvictWorkspaceId);
    },

    applyWorkspaceSetupProgress: (event) => {
      const job = get().workspaceCreationJob;
      if (!job || job.phase === 'canceling' || job.phase === 'completing') return;
      if (job.workspaceId !== event.workspaceId || job.sessionId !== event.sessionId) return;

      const wasAlreadyError = job.phase === 'error';
      const { job: nextJob, completedSessionConnect } = applySetupProgressEventToJob(job, event);
      set({ workspaceCreationJob: nextJob });
      if (shouldNotifyWorkspaceCreationError(wasAlreadyError, nextJob.phase, event.errorCode)) {
        notifyToast('error', formatWorkspaceCreationErrorToast(event.errorMessage));
      }
      if (completedSessionConnect) {
        completeJob(job.clientJobId);
      }
    },

    onSessionStreamActivityForCreation: (sessionId) => {
      const job = get().workspaceCreationJob;
      if (!job || job.sessionId !== sessionId) return;
      if (job.phase === 'provisioning') {
        completeJob(job.clientJobId);
      }
    },
  };
}
