import type { CreateTaskRequest, PatchTaskRequest, Task, TaskStatus } from '@izzy/shared';

export type MainView = 'workspace' | 'tasks' | 'workflows' | 'butler';
export type TaskDirectoryFilter = 'all' | '__scratch__' | '__unassigned__' | (string & {});

export interface TaskStoreState {
  readonly tasksById: Record<string, Task>;
  readonly taskOrder: string[];
  readonly activeTaskIdsByWorkspace: Record<string, string[]>;
  readonly mainView: MainView;
  readonly activeTaskId: string | null;
  readonly stackedArtifactId: string | null;
  readonly stackedArtifactIdByTask: Record<string, string | null>;
  readonly pendingDeleteTaskId: string | null;
  readonly taskDirectoryFilter: TaskDirectoryFilter;
  readonly taskSearchQuery: string;
  readonly showArchivedTasks: boolean;
  readonly collapsedTaskWorkspaces: Record<string, boolean>;
  readonly hydratedTaskArtifactWorkspaces: Record<string, boolean>;
}

export interface TaskStoreActions {
  openTasksBoard: () => void;
  openButler: () => void;
  openTaskDrawer: (taskId: string) => void;
  closeTaskDrawer: () => void;
  openStackedArtifact: (artifactId: string) => void;
  closeStackedArtifact: () => void;
  requestDeleteTask: (taskId: string) => void;
  cancelDeleteTask: () => void;
  confirmDeleteTask: () => Promise<boolean>;
  setTaskDirectoryFilter: (filter: TaskDirectoryFilter) => void;
  setTaskSearchQuery: (query: string) => void;
  setShowArchivedTasks: (show: boolean) => void;
  toggleTaskWorkspaceCollapsed: (taskId: string, workspaceId: string) => void;
  createTask: (
    input?: CreateTaskRequest,
    options?: { readonly openDrawer?: boolean },
  ) => Promise<Task | null>;
  updateTask: (taskId: string, patch: PatchTaskRequest) => Promise<Task | null>;
  moveTask: (taskId: string, status: TaskStatus, targetIndex?: number) => Promise<boolean>;
  archiveTask: (taskId: string) => Promise<boolean>;
  unarchiveTask: (taskId: string) => Promise<boolean>;
  archiveCompletedTasks: () => Promise<number>;
  linkWorkspaceToTask: (taskId: string, workspaceId: string) => Promise<boolean>;
  unlinkWorkspaceFromTask: (taskId: string, workspaceId: string) => Promise<boolean>;
  createWorkspaceForTask: (taskId: string) => Promise<void>;
  jumpToWorkspaceFromTask: (workspaceId: string) => Promise<void>;
  jumpToSessionFromTask: (sessionId: string) => Promise<void>;
  ensureTaskWorkspaceArtifacts: (taskId: string) => Promise<void>;
}

export type TaskStoreSlice = TaskStoreState & TaskStoreActions;
