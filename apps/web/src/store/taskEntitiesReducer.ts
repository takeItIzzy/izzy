import type { ServerWsEvent, Task, TaskStatus } from '@izzy/shared';
import { removeTaskFromRightDrawerPrefs } from './rightDrawerPreferences';
import type { WorkbenchState } from './storeTypes';
import type { TaskStoreState } from './taskStoreTypes';

export const INITIAL_TASK_STATE: TaskStoreState = {
  tasksById: {},
  taskOrder: [],
  activeTaskIdsByWorkspace: {},
  mainView: 'workspace',
  activeTaskId: null,
  stackedArtifactId: null,
  stackedArtifactIdByTask: {},
  pendingDeleteTaskId: null,
  taskDirectoryFilter: 'all',
  taskSearchQuery: '',
  showArchivedTasks: false,
  collapsedTaskWorkspaces: {},
  hydratedTaskArtifactWorkspaces: {},
};

const STATUS_RANK: Record<TaskStatus, number> = {
  todo: 0,
  in_progress: 1,
  review: 2,
  done: 3,
};

function compareTaskOrder(a: Task, b: Task): number {
  const rankDiff = STATUS_RANK[a.status] - STATUS_RANK[b.status];
  if (rankDiff !== 0) return rankDiff;
  if (a.status === 'done') {
    return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt;
  }
  return a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt;
}

export function rebuildTaskIndexes(tasksById: Record<string, Task>): {
  taskOrder: string[];
  activeTaskIdsByWorkspace: Record<string, string[]>;
} {
  const all = Object.values(tasksById);
  all.sort(compareTaskOrder);
  const taskOrder = all.map((t) => t.id);
  const activeTaskIdsByWorkspace: Record<string, string[]> = {};
  for (const task of all) {
    if (task.archivedAt !== null) continue;
    for (const wsId of task.workspaceIds) {
      const list = activeTaskIdsByWorkspace[wsId];
      if (list) {
        list.push(task.id);
      } else {
        activeTaskIdsByWorkspace[wsId] = [task.id];
      }
    }
  }
  return { taskOrder, activeTaskIdsByWorkspace };
}

export function hydrateTasksState(
  tasks: readonly Task[],
): Pick<TaskStoreState, 'tasksById' | 'taskOrder' | 'activeTaskIdsByWorkspace'> {
  const tasksById: Record<string, Task> = {};
  for (const task of tasks) {
    tasksById[task.id] = task;
  }
  return { tasksById, ...rebuildTaskIndexes(tasksById) };
}

export function upsertTasksState(
  state: Pick<TaskStoreState, 'tasksById' | 'taskOrder' | 'activeTaskIdsByWorkspace'>,
  tasks: readonly Task[],
): Pick<TaskStoreState, 'tasksById' | 'taskOrder' | 'activeTaskIdsByWorkspace'> {
  if (tasks.length === 0) return state;
  const tasksById = { ...state.tasksById };
  for (const task of tasks) {
    tasksById[task.id] = task;
  }
  return { tasksById, ...rebuildTaskIndexes(tasksById) };
}

export function removeTaskState(state: TaskStoreState, taskId: string): Partial<TaskStoreState> {
  if (!(taskId in state.tasksById)) return {};
  const tasksById = { ...state.tasksById };
  delete tasksById[taskId];
  const nextActive = state.activeTaskId === taskId ? null : state.activeTaskId;
  const nextPending = state.pendingDeleteTaskId === taskId ? null : state.pendingDeleteTaskId;
  let stackedArtifactIdByTaskPatch: Partial<TaskStoreState> = {};
  if (taskId in state.stackedArtifactIdByTask) {
    const nextMap = { ...state.stackedArtifactIdByTask };
    delete nextMap[taskId];
    stackedArtifactIdByTaskPatch = { stackedArtifactIdByTask: nextMap };
  }
  return {
    tasksById,
    ...rebuildTaskIndexes(tasksById),
    activeTaskId: nextActive,
    stackedArtifactId: nextActive === null ? null : state.stackedArtifactId,
    ...stackedArtifactIdByTaskPatch,
    pendingDeleteTaskId: nextPending,
  };
}

export function pruneDeletedWorkspaceFromTasks(
  state: Pick<
    TaskStoreState,
    'tasksById' | 'taskOrder' | 'activeTaskIdsByWorkspace' | 'hydratedTaskArtifactWorkspaces'
  >,
  workspaceId: string,
): Partial<TaskStoreState> {
  let changed = false;
  const tasksById: Record<string, Task> = { ...state.tasksById };
  for (const [id, task] of Object.entries(tasksById)) {
    if (!task.workspaceIds.includes(workspaceId)) continue;
    changed = true;
    tasksById[id] = {
      ...task,
      workspaceIds: task.workspaceIds.filter((wsId) => wsId !== workspaceId),
    };
  }

  let nextHydrated = state.hydratedTaskArtifactWorkspaces;
  if (workspaceId in state.hydratedTaskArtifactWorkspaces) {
    nextHydrated = { ...state.hydratedTaskArtifactWorkspaces };
    delete nextHydrated[workspaceId];
  }

  if (!changed && nextHydrated === state.hydratedTaskArtifactWorkspaces) return {};
  return {
    ...(changed ? { tasksById, ...rebuildTaskIndexes(tasksById) } : {}),
    hydratedTaskArtifactWorkspaces: nextHydrated,
  };
}

function pruneDeletedWorkspaceStackedArtifacts(
  state: WorkbenchState,
  workspaceId: string,
): Partial<TaskStoreState> {
  let nextMap: Record<string, string | null> | null = null;
  for (const [tid, artId] of Object.entries(state.stackedArtifactIdByTask)) {
    if (artId !== null && state.artifactsById[artId]?.workspaceId === workspaceId) {
      if (!nextMap) nextMap = { ...state.stackedArtifactIdByTask };
      nextMap[tid] = null;
    }
  }
  const clearActive =
    state.stackedArtifactId !== null &&
    state.artifactsById[state.stackedArtifactId]?.workspaceId === workspaceId;
  if (!nextMap && !clearActive) return {};
  return {
    ...(clearActive ? { stackedArtifactId: null } : {}),
    ...(nextMap ? { stackedArtifactIdByTask: nextMap } : {}),
  };
}

export function applyTaskWsEvent(
  state: WorkbenchState,
  event: ServerWsEvent,
): Partial<WorkbenchState> {
  switch (event.type) {
    case 'task_upserted':
      return upsertTasksState(state, [event.task]);
    case 'tasks_batch_updated':
      return upsertTasksState(state, event.tasks);
    case 'task_deleted': {
      const removed = removeTaskState(state, event.taskId);
      const nextPrefs = removeTaskFromRightDrawerPrefs(state.rightDrawerPrefs, event.taskId);
      const prefsPatch =
        nextPrefs !== state.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {};
      if (state.activeTaskId === event.taskId && state.rightDrawerMode === 'task') {
        return { ...removed, ...prefsPatch, rightDrawerMode: 'closed', mainPaneCollapsed: false };
      }
      return { ...removed, ...prefsPatch };
    }
    case 'workspace_deleted':
      return {
        ...pruneDeletedWorkspaceFromTasks(state, event.workspaceId),
        ...pruneDeletedWorkspaceStackedArtifacts(state, event.workspaceId),
      };
    default:
      return {};
  }
}

export function computeOptimisticSortOrder(
  tasksById: Record<string, Task>,
  taskOrder: readonly string[],
  movingTaskId: string,
  targetStatus: TaskStatus,
  targetIndex?: number,
): number {
  const columnTasks: Task[] = [];
  for (const id of taskOrder) {
    const t = tasksById[id];
    if (!t || t.id === movingTaskId || t.archivedAt !== null || t.status !== targetStatus) continue;
    columnTasks.push(t);
  }
  if (targetStatus === 'done') {
    return tasksById[movingTaskId]?.sortOrder ?? 0;
  }
  if (columnTasks.length === 0) return 1000;
  const idx =
    targetIndex === undefined
      ? columnTasks.length
      : Math.max(0, Math.min(columnTasks.length, targetIndex));
  if (idx === 0) return columnTasks[0]!.sortOrder - 1000;
  if (idx >= columnTasks.length) return columnTasks[columnTasks.length - 1]!.sortOrder + 1000;
  const prev = columnTasks[idx - 1]!.sortOrder;
  const next = columnTasks[idx]!.sortOrder;
  return Math.round((prev + next) / 2);
}
