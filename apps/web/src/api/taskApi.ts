import type {
  ArchiveCompletedTasksResponse,
  CreateTaskRequest,
  LinkTaskWorkspaceRequest,
  ListTasksQuery,
  ListTasksResponse,
  MoveTaskRequest,
  MoveTaskResponse,
  PatchTaskRequest,
  TaskResponse,
} from '@izzy/shared';
import { daemonClient } from './daemonClient';

export const taskApi = {
  listTasks(query: Partial<ListTasksQuery> = {}): Promise<ListTasksResponse> {
    const params = new URLSearchParams();
    if (query.status) params.set('status', query.status);
    if (query.archived) params.set('archived', query.archived);
    if (query.workspaceId) params.set('workspaceId', query.workspaceId);
    const qs = params.toString();
    return daemonClient.requestJson(`/api/tasks${qs ? `?${qs}` : ''}`);
  },

  createTask(input: CreateTaskRequest = {}): Promise<TaskResponse> {
    return daemonClient.requestJson('/api/tasks', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  patchTask(taskId: string, input: PatchTaskRequest): Promise<TaskResponse> {
    return daemonClient.requestJson(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
  },

  moveTask(taskId: string, input: MoveTaskRequest): Promise<MoveTaskResponse> {
    return daemonClient.requestJson(`/api/tasks/${encodeURIComponent(taskId)}/move`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  archiveTask(taskId: string): Promise<TaskResponse> {
    return daemonClient.requestJson(`/api/tasks/${encodeURIComponent(taskId)}/archive`, {
      method: 'POST',
    });
  },

  unarchiveTask(taskId: string): Promise<TaskResponse> {
    return daemonClient.requestJson(`/api/tasks/${encodeURIComponent(taskId)}/unarchive`, {
      method: 'POST',
    });
  },

  archiveCompletedTasks(): Promise<ArchiveCompletedTasksResponse> {
    return daemonClient.requestJson('/api/tasks/archive-completed', {
      method: 'POST',
    });
  },

  deleteTask(taskId: string): Promise<void> {
    return daemonClient.requestVoid(`/api/tasks/${encodeURIComponent(taskId)}`, {
      method: 'DELETE',
    });
  },

  linkWorkspace(taskId: string, input: LinkTaskWorkspaceRequest): Promise<TaskResponse> {
    return daemonClient.requestJson(`/api/tasks/${encodeURIComponent(taskId)}/workspaces`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  unlinkWorkspace(taskId: string, workspaceId: string): Promise<TaskResponse> {
    return daemonClient.requestJson(
      `/api/tasks/${encodeURIComponent(taskId)}/workspaces/${encodeURIComponent(workspaceId)}`,
      { method: 'DELETE' },
    );
  },
};
