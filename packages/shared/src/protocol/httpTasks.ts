import { z } from 'zod';
import {
  TaskDueDateSchema,
  TaskPrioritySchema,
  TaskSchema,
  TaskStatusSchema,
} from '../domain/task';

export const ListTasksQuerySchema = z.object({
  status: TaskStatusSchema.optional(),
  archived: z.enum(['active', 'archived', 'all']).default('all'),
  workspaceId: z.string().trim().min(1).optional(),
});
export type ListTasksQuery = z.infer<typeof ListTasksQuerySchema>;

export const ListTasksResponseSchema = z.object({
  tasks: z.array(TaskSchema),
});
export type ListTasksResponse = z.infer<typeof ListTasksResponseSchema>;

export const TaskResponseSchema = z.object({
  task: TaskSchema,
});
export type TaskResponse = z.infer<typeof TaskResponseSchema>;

export const CreateTaskRequestSchema = z.object({
  title: z.string().max(200).optional(),
  description: z.string().max(50000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: TaskDueDateSchema.nullable().optional(),
  workspaceIds: z.array(z.string().trim().min(1)).optional(),
});
export type CreateTaskRequest = z.infer<typeof CreateTaskRequestSchema>;

export const PatchTaskRequestSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(50000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: TaskDueDateSchema.nullable().optional(),
});
export type PatchTaskRequest = z.infer<typeof PatchTaskRequestSchema>;

export const MoveTaskRequestSchema = z.object({
  status: TaskStatusSchema,
  targetIndex: z.number().int().min(0).optional(),
});
export type MoveTaskRequest = z.infer<typeof MoveTaskRequestSchema>;

export const MoveTaskResponseSchema = z.object({
  task: TaskSchema,
  updatedTasks: z.array(TaskSchema),
});
export type MoveTaskResponse = z.infer<typeof MoveTaskResponseSchema>;

export const ArchiveCompletedTasksResponseSchema = z.object({
  tasks: z.array(TaskSchema),
});
export type ArchiveCompletedTasksResponse = z.infer<typeof ArchiveCompletedTasksResponseSchema>;

export const LinkTaskWorkspaceRequestSchema = z.object({
  workspaceId: z.string().trim().min(1),
});
export type LinkTaskWorkspaceRequest = z.infer<typeof LinkTaskWorkspaceRequestSchema>;
