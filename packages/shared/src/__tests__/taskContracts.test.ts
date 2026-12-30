import { describe, expect, it } from 'vitest';
import {
  ArchiveCompletedTasksResponseSchema,
  CreateTaskRequestSchema,
  isTaskOverdue,
  LinkTaskWorkspaceRequestSchema,
  ListTasksQuerySchema,
  MoveTaskRequestSchema,
  MoveTaskResponseSchema,
  PatchTaskRequestSchema,
  ServerWsEventSchema,
  TASK_PRIORITY_LABELS,
  TASK_STATUS_LABELS,
  TASK_STATUS_ORDER,
  TaskSchema,
  TurnItemSchema,
} from '../index';

const sampleTask = {
  id: 'tsk_abc12345',
  title: '实现任务看板',
  description: '包含四列响应式布局',
  status: 'in_progress' as const,
  priority: 'high' as const,
  dueDate: '2026-12-20',
  workspaceIds: ['ws_1'],
  sortOrder: 1000,
  createdAt: 1700000000000,
  updatedAt: 1700000001000,
  archivedAt: null,
};

describe('task domain contracts', () => {
  it('defines canonical status and priority labels in order', () => {
    expect(TASK_STATUS_ORDER).toEqual(['todo', 'in_progress', 'review', 'done']);
    expect(TASK_STATUS_LABELS).toEqual({
      todo: '待办',
      in_progress: '进行中',
      review: '待确认',
      done: '已完成',
    });
    expect(TASK_PRIORITY_LABELS).toEqual({
      none: '无',
      low: '低',
      medium: '中',
      high: '高',
    });
  });

  it('validates TaskSchema and rejects invalid dueDate format', () => {
    expect(TaskSchema.parse(sampleTask)).toEqual(sampleTask);
    expect(TaskSchema.safeParse({ ...sampleTask, dueDate: null, archivedAt: 1700000002000 }).success).toBe(true);
    expect(TaskSchema.safeParse({ ...sampleTask, dueDate: '2026/12/20' }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...sampleTask, status: 'blocked' }).success).toBe(false);
    expect(TaskSchema.safeParse({ ...sampleTask, priority: 'urgent' }).success).toBe(false);
  });

  it('computes isTaskOverdue strictly against active non-done tasks', () => {
    expect(isTaskOverdue({ dueDate: '2026-12-18', status: 'todo' }, '2026-12-19')).toBe(true);
    expect(isTaskOverdue({ dueDate: '2026-12-19', status: 'todo' }, '2026-12-19')).toBe(false);
    expect(isTaskOverdue({ dueDate: '2026-12-20', status: 'in_progress' }, '2026-12-19')).toBe(false);
    expect(isTaskOverdue({ dueDate: '2026-12-18', status: 'done' }, '2026-12-19')).toBe(false);
    expect(isTaskOverdue({ dueDate: null, status: 'todo' }, '2026-12-19')).toBe(false);
  });

  it('validates task_ref turn item variant', () => {
    const parsed = TurnItemSchema.parse({
      id: 'tref_1',
      seq: 3,
      type: 'task_ref',
      taskId: 'tsk_abc12345',
      action: 'created',
    });
    expect(parsed.type).toBe('task_ref');
    expect(
      TurnItemSchema.safeParse({
        id: 'tref_2',
        seq: 4,
        type: 'task_ref',
        taskId: 'tsk_abc12345',
        action: 'deleted',
      }).success,
    ).toBe(false);
  });

  it('validates task HTTP and WS protocol schemas', () => {
    expect(ListTasksQuerySchema.parse({})).toEqual({ archived: 'all' });
    expect(CreateTaskRequestSchema.parse({ workspaceIds: ['ws_1'] })).toEqual({ workspaceIds: ['ws_1'] });
    expect(PatchTaskRequestSchema.safeParse({ title: '   ' }).success).toBe(false);
    expect(MoveTaskRequestSchema.parse({ status: 'review', targetIndex: 0 })).toEqual({
      status: 'review',
      targetIndex: 0,
    });
    expect(
      MoveTaskResponseSchema.parse({ task: sampleTask, updatedTasks: [sampleTask] }).updatedTasks,
    ).toHaveLength(1);
    expect(ArchiveCompletedTasksResponseSchema.parse({ tasks: [] }).tasks).toEqual([]);
    expect(LinkTaskWorkspaceRequestSchema.parse({ workspaceId: 'ws_1' })).toEqual({
      workspaceId: 'ws_1',
    });

    expect(
      ServerWsEventSchema.parse({ eventSeq: 1, type: 'task_upserted', task: sampleTask }).type,
    ).toBe('task_upserted');
    expect(
      ServerWsEventSchema.parse({ eventSeq: 2, type: 'tasks_batch_updated', tasks: [sampleTask] }).type,
    ).toBe('tasks_batch_updated');
    expect(
      ServerWsEventSchema.safeParse({ eventSeq: 3, type: 'tasks_batch_updated', tasks: [] }).success,
    ).toBe(false);
    expect(
      ServerWsEventSchema.parse({ eventSeq: 4, type: 'task_deleted', taskId: 'tsk_abc12345' }).type,
    ).toBe('task_deleted');
  });
});
