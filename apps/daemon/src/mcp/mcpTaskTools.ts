import {
  type SessionKind,
  TaskDueDateSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
} from '@izzy/shared';
import { z } from 'zod';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import { toArtifactMeta } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { TaskService } from '../services/taskService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';

export interface McpToolAnnotations {
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

export type McpContentBlock =
  | { readonly type: 'text'; readonly text: string }
  | { readonly type: 'image'; readonly data: string; readonly mimeType: string };

export interface McpToolExecutionOutput {
  readonly __mcpOutput: true;
  readonly content: readonly McpContentBlock[];
  readonly structuredContent?: Record<string, unknown>;
}

export function isMcpToolExecutionOutput(value: unknown): value is McpToolExecutionOutput {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { __mcpOutput?: unknown }).__mcpOutput === true &&
    Array.isArray((value as { content?: unknown }).content)
  );
}

export interface McpToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly annotations?: McpToolAnnotations;
  readonly inputSchema: Record<string, unknown>;
}

export interface TaskMcpContext {
  readonly productSessionId: string;
  readonly workspaceId: string;
  readonly sessionKind: SessionKind;
}

export interface TaskMcpDeps {
  readonly taskService: TaskService;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly orchestrator: SessionOrchestrator;
}

export const TASK_READ_TOOL_NAMES = ['list_tasks', 'get_task'] as const;
export const TASK_WRITE_TOOL_NAMES = ['create_task', 'update_task'] as const;
const ALL_TASK_TOOL_NAMES = new Set<string>([...TASK_READ_TOOL_NAMES, ...TASK_WRITE_TOOL_NAMES]);

export function isTaskMcpTool(toolName: string): boolean {
  return ALL_TASK_TOOL_NAMES.has(toolName);
}

export const ListTasksArgsSchema = z.object({
  status: TaskStatusSchema.optional(),
  workspaceId: z.string().trim().min(1).optional(),
  includeArchived: z.boolean().optional(),
});

export const GetTaskArgsSchema = z.object({
  taskId: z.string().trim().min(1),
});

export const CreateTaskArgsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: TaskDueDateSchema.nullable().optional(),
  workspaceIds: z.array(z.string().trim().min(1)).optional(),
});

export const UpdateTaskArgsSchema = z.object({
  taskId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(200).optional(),
  description: z.string().max(50000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: TaskDueDateSchema.nullable().optional(),
  linkWorkspaceIds: z.array(z.string().trim().min(1)).optional(),
  unlinkWorkspaceIds: z.array(z.string().trim().min(1)).optional(),
  archived: z.boolean().optional(),
});

export const TASK_READ_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'list_tasks',
    description:
      'List Izzy tasks (ID format: tsk_...) optionally filtered by status, linked workspaceId, or archive state.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todo', 'in_progress', 'review', 'done'] },
        workspaceId: { type: 'string', description: 'Optional linked Izzy workspace ID filter' },
        includeArchived: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_task',
    description:
      'Fetch an Izzy task (ID format: tsk_...) along with its live-projected workspaces, sessions, and artifacts.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Izzy task ID (format: tsk_...)' },
      },
      required: ['taskId'],
    },
  },
];

export const TASK_WRITE_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'create_task',
    description:
      'Create a new Izzy task linked to the current workspace by default and record a task card reference in this turn.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string', description: 'Optional Markdown description' },
        status: { type: 'string', enum: ['todo', 'in_progress', 'review', 'done'] },
        priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
        dueDate: { type: ['string', 'null'], description: 'Optional YYYY-MM-DD due date' },
        workspaceIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional workspace IDs to link; defaults to current workspace',
        },
      },
      required: ['title'],
    },
  },
  {
    name: 'update_task',
    description:
      'Update fields, status, archive state, or linked workspaces of an Izzy task (format: tsk_...) and record a task card reference in this turn.',
    inputSchema: {
      type: 'object',
      properties: {
        taskId: { type: 'string', description: 'Izzy task ID (format: tsk_...)' },
        title: { type: 'string', maxLength: 200 },
        description: { type: 'string' },
        status: { type: 'string', enum: ['todo', 'in_progress', 'review', 'done'] },
        priority: { type: 'string', enum: ['none', 'low', 'medium', 'high'] },
        dueDate: { type: ['string', 'null'] },
        linkWorkspaceIds: { type: 'array', items: { type: 'string' } },
        unlinkWorkspaceIds: { type: 'array', items: { type: 'string' } },
        archived: { type: 'boolean' },
      },
      required: ['taskId'],
    },
  },
];

export function executeTaskMcpTool(
  deps: TaskMcpDeps,
  ctx: TaskMcpContext,
  toolName: string,
  rawArgs: unknown,
): unknown {
  if (toolName === 'list_tasks') {
    const args = ListTasksArgsSchema.parse(rawArgs);
    const tasks = deps.taskService.listTasks({
      status: args.status,
      workspaceId: args.workspaceId,
      archived: args.includeArchived ? 'all' : 'active',
    });
    return { tasks };
  }

  if (toolName === 'get_task') {
    const args = GetTaskArgsSchema.parse(rawArgs);
    const task = deps.taskService.getTaskOrThrow(args.taskId);
    const wsIdSet = new Set(task.workspaceIds);
    const workspaces = task.workspaceIds
      .map((id) => deps.workspaceRepo.findById(id))
      .filter((w): w is NonNullable<typeof w> => Boolean(w));
    const sessions = deps.sessionRepo
      .listAll()
      .filter((s) => wsIdSet.has(s.workspaceId))
      .map((s) => ({
        id: s.id,
        workspaceId: s.workspaceId,
        title: s.title,
        kind: s.kind,
        provider: s.provider,
        status: s.status,
        turnCount: s.turnCount,
        closedAt: s.closedAt ?? null,
      }));
    const artifacts = task.workspaceIds.flatMap((wsId) =>
      deps.artifactRepo.listByWorkspace(wsId).map(toArtifactMeta),
    );
    return { task, workspaces, sessions, artifacts };
  }

  if (toolName === 'create_task') {
    if (ctx.sessionKind === 'side') {
      throw new Error('create_task is not permitted in read-only side sessions');
    }
    const args = CreateTaskArgsSchema.parse(rawArgs);
    const task = deps.taskService.createTask({
      title: args.title,
      description: args.description,
      status: args.status,
      priority: args.priority,
      dueDate: args.dueDate,
      workspaceIds: args.workspaceIds ?? [ctx.workspaceId],
    });
    deps.orchestrator.appendTurnTaskRef(ctx.productSessionId, task.id, 'created');
    return { task };
  }

  if (toolName === 'update_task') {
    if (ctx.sessionKind === 'side') {
      throw new Error('update_task is not permitted in read-only side sessions');
    }
    const args = UpdateTaskArgsSchema.parse(rawArgs);
    let task = deps.taskService.getTaskOrThrow(args.taskId);

    const hasPatch =
      args.title !== undefined ||
      args.description !== undefined ||
      args.status !== undefined ||
      args.priority !== undefined ||
      args.dueDate !== undefined;
    if (hasPatch) {
      task = deps.taskService.updateTask(args.taskId, {
        title: args.title,
        description: args.description,
        status: args.status,
        priority: args.priority,
        dueDate: args.dueDate,
      });
    }
    for (const wsId of args.linkWorkspaceIds ?? []) {
      task = deps.taskService.linkWorkspace(args.taskId, wsId);
    }
    for (const wsId of args.unlinkWorkspaceIds ?? []) {
      task = deps.taskService.unlinkWorkspace(args.taskId, wsId);
    }
    if (args.archived === true) {
      task = deps.taskService.archiveTask(args.taskId);
    } else if (args.archived === false) {
      task = deps.taskService.unarchiveTask(args.taskId);
    }

    deps.orchestrator.appendTurnTaskRef(ctx.productSessionId, task.id, 'updated');
    return { task };
  }

  throw new Error(`Unknown task MCP tool: ${toolName}`);
}
