import type {
  CreateTaskRequest,
  MoveTaskResponse,
  PatchTaskRequest,
  Task,
  TaskStatus,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { ListTasksFilter, TaskRepo } from '../db/repos/taskRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';

const DEFAULT_TASK_TITLE = '新任务';
const SORT_ORDER_STEP = 1000;

export class TaskService {
  constructor(
    private readonly db: DaemonDatabase,
    private readonly taskRepo: TaskRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly eventBus: EventBus,
  ) {}

  listTasks(filter: ListTasksFilter = {}): Task[] {
    return this.taskRepo.listAll(filter);
  }

  getTaskOrThrow(id: string): Task {
    const task = this.taskRepo.getById(id);
    if (!task) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    return task;
  }

  private assertWorkspacesExist(workspaceIds: readonly string[]): string[] {
    const unique = [...new Set(workspaceIds)];
    for (const workspaceId of unique) {
      if (!this.workspaceRepo.findById(workspaceId)) {
        throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
      }
    }
    return unique;
  }

  createTask(input: CreateTaskRequest): Task {
    const now = Date.now();
    const title = input.title?.trim() || DEFAULT_TASK_TITLE;
    const status: TaskStatus = input.status ?? 'todo';
    const task = this.db.runInTransaction(() => {
      const workspaceIds = this.assertWorkspacesExist(input.workspaceIds ?? []);
      const sortOrder = this.taskRepo.getMaxSortOrder(status) + SORT_ORDER_STEP;
      return this.taskRepo.create({
        title,
        description: input.description ?? '',
        status,
        priority: input.priority ?? 'none',
        dueDate: input.dueDate ?? null,
        workspaceIds,
        sortOrder,
        now,
      });
    });
    this.eventBus.publish({ type: 'task_upserted', task });
    return task;
  }

  updateTask(id: string, patch: PatchTaskRequest): Task {
    const now = Date.now();
    const updated = this.db.runInTransaction(() => {
      const existing = this.getTaskOrThrow(id);
      let nextSortOrder: number | undefined;
      if (patch.status !== undefined && patch.status !== existing.status) {
        nextSortOrder = this.taskRepo.getMaxSortOrder(patch.status) + SORT_ORDER_STEP;
      }
      return this.taskRepo.update(id, {
        title: patch.title !== undefined ? patch.title.trim() || DEFAULT_TASK_TITLE : undefined,
        description: patch.description,
        status: patch.status,
        priority: patch.priority,
        dueDate: patch.dueDate,
        sortOrder: nextSortOrder,
        updatedAt: now,
      });
    });
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    this.eventBus.publish({ type: 'task_upserted', task: updated });
    return updated;
  }

  moveTask(id: string, status: TaskStatus, targetIndex?: number): MoveTaskResponse {
    const result = this.taskRepo.move(id, status, targetIndex, Date.now());
    if (!result) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    if (result.updatedTasks.length > 1) {
      this.eventBus.publish({ type: 'tasks_batch_updated', tasks: result.updatedTasks });
    } else {
      this.eventBus.publish({ type: 'task_upserted', task: result.task });
    }
    return result;
  }

  archiveTask(id: string): Task {
    const task = this.taskRepo.archive(id, Date.now());
    if (!task) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    this.eventBus.publish({ type: 'task_upserted', task });
    return task;
  }

  unarchiveTask(id: string): Task {
    const task = this.taskRepo.unarchive(id, Date.now());
    if (!task) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    this.eventBus.publish({ type: 'task_upserted', task });
    return task;
  }

  archiveCompletedTasks(): Task[] {
    const tasks = this.taskRepo.archiveCompleted(Date.now());
    if (tasks.length > 0) {
      this.eventBus.publish({ type: 'tasks_batch_updated', tasks });
    }
    return tasks;
  }

  deleteTask(id: string): void {
    const deleted = this.taskRepo.delete(id);
    if (!deleted) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${id}`);
    }
    this.eventBus.publish({ type: 'task_deleted', taskId: id });
  }

  linkWorkspace(taskId: string, workspaceId: string): Task {
    if (!this.workspaceRepo.findById(workspaceId)) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }
    const task = this.taskRepo.linkWorkspace(taskId, workspaceId, Date.now());
    if (!task) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${taskId}`);
    }
    this.eventBus.publish({ type: 'task_upserted', task });
    return task;
  }

  unlinkWorkspace(taskId: string, workspaceId: string): Task {
    const task = this.taskRepo.unlinkWorkspace(taskId, workspaceId, Date.now());
    if (!task) {
      throw new AppError(404, 'NOT_FOUND', `Task not found: ${taskId}`);
    }
    this.eventBus.publish({ type: 'task_upserted', task });
    return task;
  }
}
