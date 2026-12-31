import {
  TASK_STATUS_ORDER,
  type CreateTaskRequest,
  type PatchTaskRequest,
  type Task,
} from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { daemonClient } from '@/api/daemonClient';
import { taskApi } from '@/api/taskApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { upsertWorkspaceAndSession, upsertWorkspaceArtifacts } from './entitiesSlice';
import {
  removeTaskFromRightDrawerPrefs,
  resolveButlerRightDrawerState,
  resolveTasksRightDrawerState,
  updateTasksRightDrawerPref,
} from './rightDrawerPreferences';
import { resolveDraftModel, type WorkbenchState } from './storeTypes';
import {
  applyTaskWsEvent,
  computeOptimisticSortOrder,
  hydrateTasksState,
  INITIAL_TASK_STATE,
  pruneDeletedWorkspaceFromTasks,
  rebuildTaskIndexes,
  removeTaskState,
  upsertTasksState,
} from './taskEntitiesReducer';
import type { TaskStoreActions, TaskStoreState } from './taskStoreTypes';

export {
  applyTaskWsEvent,
  hydrateTasksState,
  INITIAL_TASK_STATE,
  pruneDeletedWorkspaceFromTasks,
  rebuildTaskIndexes,
  removeTaskState,
  upsertTasksState,
};

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

function resolveRememberedTaskArtifactId(
  state: WorkbenchState,
  taskId: string | null,
): string | null {
  if (!taskId) return null;
  const artId = state.stackedArtifactIdByTask[taskId] ?? null;
  if (!artId) return null;
  const task = state.tasksById[taskId];
  const art = state.artifactsById[artId];
  return task && art && task.workspaceIds.includes(art.workspaceId) ? artId : null;
}

export function createTaskStoreSlice(
  set: StoreSet,
  get: StoreGet,
): TaskStoreState & TaskStoreActions {
  const inFlightArtifactWorkspaces = new Set<string>();

  const ensureTaskWorkspaceArtifacts = async (taskId: string) => {
    const task = get().tasksById[taskId];
    if (!task) return;
    const toFetch = task.workspaceIds.filter((wsId) => {
      const s = get();
      if (!s.workspacesById[wsId]) return false;
      if (s.hydratedTaskArtifactWorkspaces[wsId]) return false;
      if (inFlightArtifactWorkspaces.has(wsId)) return false;
      if (s.artifactIdsByWorkspace[wsId] !== undefined) return false;
      return true;
    });
    if (toFetch.length === 0) return;
    for (const wsId of toFetch) inFlightArtifactWorkspaces.add(wsId);
    await Promise.all(
      toFetch.map(async (wsId) => {
        try {
          const res = await daemonClient.listArtifacts(wsId);
          set((s) => ({
            ...upsertWorkspaceArtifacts(s, wsId, res.artifacts, res.turnBindings),
            hydratedTaskArtifactWorkspaces: {
              ...s.hydratedTaskArtifactWorkspaces,
              [wsId]: true,
            },
          }));
        } catch {
          /* ignore transient artifact fetch failures */
        } finally {
          inFlightArtifactWorkspaces.delete(wsId);
        }
      }),
    );
  };

  return {
    ...INITIAL_TASK_STATE,

    openButler: () =>
      set((s) => ({
        mainView: 'butler',
        butlerPreviewArtifactId: null,
        ...resolveButlerRightDrawerState(s.rightDrawerPrefs),
      })),

    openTasksBoard: () => {
      let taskToEnsure: string | null = null;
      let artifactToEnsure: string | null = null;
      set((s) => {
        if (s.rightDrawerMode === 'task' && s.activeTaskId && s.tasksById[s.activeTaskId]) {
          taskToEnsure = s.activeTaskId;
          artifactToEnsure = s.stackedArtifactId;
          const nextCollapsed = s.mainView === 'tasks' ? s.mainPaneCollapsed : false;
          return {
            mainView: 'tasks',
            butlerPreviewArtifactId: null,
            rightDrawerMode: 'task',
            mainPaneCollapsed: nextCollapsed,
            rightDrawerPrefs: updateTasksRightDrawerPref(s.rightDrawerPrefs, {
              mode: 'task',
              taskId: s.activeTaskId,
              mainCollapsed: nextCollapsed,
            }),
          };
        }
        const resolved = resolveTasksRightDrawerState(s.rightDrawerPrefs, s.tasksById);
        const nextPrefs =
          resolved.rightDrawerMode === 'closed' && s.rightDrawerPrefs.tasks.mode === 'task'
            ? updateTasksRightDrawerPref(s.rightDrawerPrefs, { mode: 'closed' })
            : s.rightDrawerPrefs;
        const restoredStackedArtifactId = resolveRememberedTaskArtifactId(s, resolved.activeTaskId);
        taskToEnsure = resolved.activeTaskId;
        artifactToEnsure = restoredStackedArtifactId;
        return {
          mainView: 'tasks',
          butlerPreviewArtifactId: null,
          activeTaskId: resolved.activeTaskId,
          stackedArtifactId: restoredStackedArtifactId,
          rightDrawerMode: resolved.rightDrawerMode,
          mainPaneCollapsed: resolved.mainPaneCollapsed,
          rightDrawerPrefs: nextPrefs,
        };
      });
      if (taskToEnsure !== null) {
        void ensureTaskWorkspaceArtifacts(taskToEnsure);
      }
      if (artifactToEnsure !== null) {
        void get().ensureArtifactContent(artifactToEnsure);
      }
    },

    openTaskDrawer: (taskId) => {
      if (!get().tasksById[taskId]) return;
      let artifactToEnsure: string | null = null;
      set((s) => {
        const restoredStackedArtifactId = resolveRememberedTaskArtifactId(s, taskId);
        artifactToEnsure = restoredStackedArtifactId;
        return {
          activeTaskId: taskId,
          stackedArtifactId: restoredStackedArtifactId,
          rightDrawerMode: 'task',
          ...(s.mainView === 'tasks'
            ? {
                rightDrawerPrefs: updateTasksRightDrawerPref(s.rightDrawerPrefs, {
                  mode: 'task',
                  taskId,
                  mainCollapsed: s.rightDrawerMode !== 'closed' && s.mainPaneCollapsed,
                }),
              }
            : {}),
        };
      });
      void ensureTaskWorkspaceArtifacts(taskId);
      if (artifactToEnsure !== null) {
        void get().ensureArtifactContent(artifactToEnsure);
      }
    },

    closeTaskDrawer: () => {
      set((s) => ({
        activeTaskId: null,
        stackedArtifactId: null,
        ...(s.rightDrawerMode === 'task'
          ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
          : {}),
        ...(s.mainView === 'tasks'
          ? { rightDrawerPrefs: updateTasksRightDrawerPref(s.rightDrawerPrefs, { mode: 'closed' }) }
          : {}),
      }));
    },

    openStackedArtifact: (artifactId) => {
      set((s) => ({
        stackedArtifactId: artifactId,
        ...(s.activeTaskId
          ? {
              stackedArtifactIdByTask: {
                ...s.stackedArtifactIdByTask,
                [s.activeTaskId]: artifactId,
              },
            }
          : {}),
      }));
      void get().ensureArtifactContent(artifactId);
    },

    closeStackedArtifact: () => {
      set((s) => ({
        stackedArtifactId: null,
        ...(s.activeTaskId
          ? {
              stackedArtifactIdByTask: {
                ...s.stackedArtifactIdByTask,
                [s.activeTaskId]: null,
              },
            }
          : {}),
      }));
    },

    requestDeleteTask: (taskId) => {
      if (!get().tasksById[taskId]) return;
      set({ pendingDeleteTaskId: taskId });
    },

    cancelDeleteTask: () => {
      set({ pendingDeleteTaskId: null });
    },

    confirmDeleteTask: async () => {
      const taskId = get().pendingDeleteTaskId;
      if (!taskId) return false;
      set({ pendingDeleteTaskId: null });
      try {
        await taskApi.deleteTask(taskId);
        set((s) => {
          const removed = removeTaskState(s, taskId);
          return {
            ...removed,
            rightDrawerPrefs: removeTaskFromRightDrawerPrefs(s.rightDrawerPrefs, taskId),
            ...(s.activeTaskId === taskId && s.rightDrawerMode === 'task'
              ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
              : {}),
          };
        });
        notifyToast('success', '任务已删除');
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '删除任务失败');
        return false;
      }
    },

    setTaskDirectoryFilter: (filter) => set({ taskDirectoryFilter: filter }),
    setTaskSearchQuery: (query) => set({ taskSearchQuery: query }),
    setShowArchivedTasks: (show) => set({ showArchivedTasks: show }),

    toggleTaskWorkspaceCollapsed: (taskId, workspaceId) => {
      const key = `${taskId}:${workspaceId}`;
      set((s) => ({
        collapsedTaskWorkspaces: {
          ...s.collapsedTaskWorkspaces,
          [key]: !s.collapsedTaskWorkspaces[key],
        },
      }));
    },

    createTask: async (input: CreateTaskRequest = {}, options) => {
      try {
        const res = await taskApi.createTask(input);
        set((s) => upsertTasksState(s, [res.task]));
        if (options?.openDrawer) {
          get().openTaskDrawer(res.task.id);
        }
        return res.task;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '创建任务失败');
        return null;
      }
    },

    updateTask: async (taskId, patch: PatchTaskRequest) => {
      const prev = get().tasksById[taskId];
      if (!prev) return null;
      try {
        const res = await taskApi.patchTask(taskId, patch);
        set((s) => upsertTasksState(s, [res.task]));
        return res.task;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '更新任务失败');
        return null;
      }
    },

    moveTask: async (taskId, status, targetIndex) => {
      const state = get();
      const prev = state.tasksById[taskId];
      if (!prev || prev.archivedAt !== null) return false;
      if (!TASK_STATUS_ORDER.includes(status)) return false;

      const snapshot = {
        tasksById: state.tasksById,
        taskOrder: state.taskOrder,
        activeTaskIdsByWorkspace: state.activeTaskIdsByWorkspace,
      };
      const optimisticTask: Task = {
        ...prev,
        status,
        sortOrder: computeOptimisticSortOrder(
          state.tasksById,
          state.taskOrder,
          taskId,
          status,
          targetIndex,
        ),
        updatedAt: Date.now(),
      };
      set((s) => upsertTasksState(s, [optimisticTask]));

      try {
        const res = await taskApi.moveTask(taskId, {
          status,
          ...(targetIndex !== undefined ? { targetIndex } : {}),
        });
        set((s) => upsertTasksState(s, [res.task, ...res.updatedTasks]));
        return true;
      } catch (err) {
        set(snapshot);
        notifyToast('error', err instanceof Error ? err.message : '移动任务失败');
        return false;
      }
    },

    archiveTask: async (taskId) => {
      try {
        const res = await taskApi.archiveTask(taskId);
        set((s) => upsertTasksState(s, [res.task]));
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '归档任务失败');
        return false;
      }
    },

    unarchiveTask: async (taskId) => {
      try {
        const res = await taskApi.unarchiveTask(taskId);
        set((s) => upsertTasksState(s, [res.task]));
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '取消归档失败');
        return false;
      }
    },

    archiveCompletedTasks: async () => {
      try {
        const res = await taskApi.archiveCompletedTasks();
        if (res.tasks.length > 0) {
          set((s) => upsertTasksState(s, res.tasks));
          notifyToast('success', `已归档 ${res.tasks.length} 个已完成任务`);
        }
        return res.tasks.length;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '批量归档失败');
        return 0;
      }
    },

    linkWorkspaceToTask: async (taskId, workspaceId) => {
      try {
        const res = await taskApi.linkWorkspace(taskId, { workspaceId });
        set((s) => upsertTasksState(s, [res.task]));
        if (get().activeTaskId === taskId) {
          void ensureTaskWorkspaceArtifacts(taskId);
        }
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '关联工作区失败');
        return false;
      }
    },

    unlinkWorkspaceFromTask: async (taskId, workspaceId) => {
      try {
        const res = await taskApi.unlinkWorkspace(taskId, workspaceId);
        set((s) => {
          const rememberedId = s.stackedArtifactIdByTask[taskId] ?? null;
          const clearRemembered =
            rememberedId !== null && s.artifactsById[rememberedId]?.workspaceId === workspaceId;
          const clearActive =
            s.activeTaskId === taskId &&
            s.stackedArtifactId !== null &&
            s.artifactsById[s.stackedArtifactId]?.workspaceId === workspaceId;
          return {
            ...upsertTasksState(s, [res.task]),
            ...(clearRemembered
              ? {
                  stackedArtifactIdByTask: {
                    ...s.stackedArtifactIdByTask,
                    [taskId]: null,
                  },
                }
              : {}),
            ...(clearActive ? { stackedArtifactId: null } : {}),
          };
        });
        return true;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '解除关联失败');
        return false;
      }
    },

    createWorkspaceForTask: async (taskId) => {
      const state = get();
      const task = state.tasksById[taskId];
      if (!task) return;

      const firstLinkedDir = task.workspaceIds
        .map((id) => state.workspacesById[id]?.directoryId ?? null)
        .find((d) => d !== null);
      const filterDir =
        state.taskDirectoryFilter !== 'all' &&
        state.taskDirectoryFilter !== '__scratch__' &&
        state.taskDirectoryFilter !== '__unassigned__' &&
        state.directoriesById[state.taskDirectoryFilter]
          ? state.taskDirectoryFilter
          : null;
      const directoryId = firstLinkedDir ?? filterDir ?? null;
      const model = resolveDraftModel(state.models, state.lastSelectedModel ?? state.draftComposer);

      try {
        const created = await daemonClient.createWorkspace({
          directoryId,
          provider: model.provider,
          modelId: model.modelId,
          thinkingLevel: model.thinkingLevel,
        });
        let workspace = created.workspace;
        const desiredTitle = task.title.trim().slice(0, 48);
        if (desiredTitle && desiredTitle !== '新任务') {
          try {
            const patched = await daemonClient.patchWorkspace(workspace.id, {
              title: desiredTitle,
            });
            workspace = patched.workspace;
          } catch {
            /* keep default workspace title */
          }
        }
        set((s) => upsertWorkspaceAndSession(s, workspace, created.session));
        const linked = await taskApi.linkWorkspace(taskId, { workspaceId: workspace.id });
        set((s) => ({
          ...upsertTasksState(s, [linked.task]),
          mainView: 'workspace',
          stackedArtifactId: null,
        }));
        await get().selectWorkspace(workspace.id);
        notifyToast('success', '已关联工作区');
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '创建工作区失败');
      }
    },

    jumpToWorkspaceFromTask: async (workspaceId) => {
      if (!get().workspacesById[workspaceId]) return;
      set({ mainView: 'workspace', stackedArtifactId: null });
      await get().selectWorkspace(workspaceId);
    },

    jumpToSessionFromTask: async (sessionId) => {
      const state = get();
      const ses = state.sessionsById[sessionId];
      if (!ses) return;
      const ws = state.workspacesById[ses.workspaceId];
      if (!ws) return;
      set({ mainView: 'workspace', stackedArtifactId: null, mainPaneCollapsed: false });
      await get().selectWorkspace(ws.id);
      if (ses.closedAt && ws.status !== 'archived') {
        await get().reopenSessionTab(ses.id);
      } else {
        await get().selectSessionTab(ws.id, ses.id);
      }
    },

    ensureTaskWorkspaceArtifacts,
  };
}
