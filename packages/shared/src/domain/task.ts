import { z } from 'zod';

export const TaskStatusSchema = z.enum(['todo', 'in_progress', 'review', 'done']);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;

export const TaskPrioritySchema = z.enum(['none', 'low', 'medium', 'high']);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const TaskRefActionSchema = z.enum(['created', 'updated']);
export type TaskRefAction = z.infer<typeof TaskRefActionSchema>;

export const TaskDueDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export type TaskDueDate = z.infer<typeof TaskDueDateSchema>;

export const TASK_STATUS_ORDER: readonly TaskStatus[] = ['todo', 'in_progress', 'review', 'done'];

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  todo: '待办',
  in_progress: '进行中',
  review: '待确认',
  done: '已完成',
};

export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  none: '无',
  low: '低',
  medium: '中',
  high: '高',
};

export const TaskSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
  description: z.string(),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  dueDate: TaskDueDateSchema.nullable(),
  workspaceIds: z.array(z.string().trim().min(1)),
  sortOrder: z.number().int(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  archivedAt: z.number().int().nonnegative().nullable(),
});
export type Task = z.infer<typeof TaskSchema>;

export const TaskRefTurnItemSchema = z.object({
  id: z.string().trim().min(1),
  seq: z.number().int().nonnegative(),
  type: z.literal('task_ref'),
  taskId: z.string().trim().min(1),
  action: TaskRefActionSchema,
});
export type TaskRefTurnItem = z.infer<typeof TaskRefTurnItemSchema>;

export function isTaskOverdue(
  task: Pick<Task, 'dueDate' | 'status'>,
  todayIso: string,
): boolean {
  return Boolean(task.dueDate && task.status !== 'done' && task.dueDate < todayIso);
}
