import {
  type ButlerEntityRef,
  type ButlerModelConfig,
  type ButlerWatchTargetKind,
  ProviderIdSchema,
  TaskDueDateSchema,
  TaskPrioritySchema,
  TaskStatusSchema,
  ThinkingLevelSchema,
} from '@izzy/shared';
import { z } from 'zod';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { McpCallGuard } from '../mcp/guard';
import { executeSendToProductSession } from '../mcp/mcpSessionReaders';
import { buildWorkflowSchemaPayload } from '../mcp/mcpWorkflowTools';
import type { ModelCatalogService } from '../services/modelCatalogService';
import type { TaskService } from '../services/taskService';
import type { WorkspaceService } from '../services/workspaceService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import type { WorktreeService } from '../worktree/worktreeService';
import { resolveActionModel } from './butlerModelPolicy';
import { BUTLER_WATCH_ACTIONS } from './butlerWatchActions';
import type { ButlerWatchService, ButlerWatchTarget } from './butlerWatchService';
import { BUTLER_WORKFLOW_ACTIONS } from './butlerWorkflowActions';

export type ButlerActionTopic = 'workspace' | 'session' | 'task' | 'workflow' | 'watch';

export interface ButlerActionDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly workspaceService: WorkspaceService;
  readonly worktreeService: WorktreeService;
  readonly orchestrator: SessionOrchestrator;
  readonly taskService: TaskService;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
  readonly modelCatalogService: ModelCatalogService;
  readonly mcpGuard: McpCallGuard;
  readonly artifactRepo?: ArtifactRepo;
  readonly workflowRunRepo?: WorkflowRunRepo;
  readonly watchService?: Pick<ButlerWatchService, 'isSessionCoveredByWorkflowWatch'>;
  readonly getDispatchModel?: () => ButlerModelConfig | null;
}

export interface ButlerActionResult {
  readonly result: unknown;
  readonly entityRefs?: readonly ButlerEntityRef[];
  readonly watchTargets?: readonly ButlerWatchTarget[];
  readonly unwatchWorkflowRunId?: string;
  readonly unwatchTargets?: ReadonlyArray<{
    readonly kind: ButlerWatchTargetKind;
    readonly id: string;
  }>;
  readonly clearSessionWatchTurnId?: string;
}

export interface ButlerActionDefinition<TArgs = unknown> {
  readonly name: string;
  readonly topic: ButlerActionTopic;
  readonly schema: z.ZodType<TArgs>;
  readonly helpSpec: string;
  readonly formatStep: (args: TArgs) => string;
  readonly execute: (deps: ButlerActionDeps, args: TArgs) => Promise<ButlerActionResult>;
}

function clip(value: string, maxLen = 18): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

function defineAction<TArgs>(def: ButlerActionDefinition<TArgs>): ButlerActionDefinition<unknown> {
  return def as unknown as ButlerActionDefinition<unknown>;
}

const TASK_STATUS_LABEL = {
  todo: '待办',
  in_progress: '进行中',
  review: '待验收',
  done: '已完成',
} as const;

const CreateWorkspaceSchema = z.object({
  directoryId: z.string().trim().min(1).nullable().optional(),
  title: z.string().trim().min(1).max(120).optional(),
  initialPrompt: z.string().trim().min(1).max(8000).optional(),
  provider: ProviderIdSchema.optional(),
  modelId: z.string().trim().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

const UpdateWorkspaceSchema = z.object({
  workspaceId: z.string().trim().min(1),
  title: z.string().trim().min(1).max(120),
});

const ArchiveWorkspaceSchema = z.object({
  workspaceId: z.string().trim().min(1),
  forceDiscardDirty: z.boolean().optional(),
});

const WorkspaceIdSchema = z.object({
  workspaceId: z.string().trim().min(1),
});

const CreateSessionSchema = z.object({
  workspaceId: z.string().trim().min(1),
  message: z.string().trim().min(1).max(8000),
  provider: ProviderIdSchema.optional(),
  modelId: z.string().trim().min(1).optional(),
  thinkingLevel: ThinkingLevelSchema.optional(),
});

const SendToSessionSchema = z.object({
  targetSessionId: z.string().trim().min(1),
  message: z.string().trim().min(1).max(8000),
  mode: z.enum(['async', 'wait']).optional(),
});

const CreateTaskSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(50000).optional(),
  status: TaskStatusSchema.optional(),
  priority: TaskPrioritySchema.optional(),
  dueDate: TaskDueDateSchema.nullable().optional(),
  workspaceIds: z.array(z.string().trim().min(1)).optional(),
});

const UpdateTaskSchema = z.object({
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

const CORE_ACTIONS: readonly ButlerActionDefinition<unknown>[] = [
  defineAction({
    name: 'create_workspace',
    topic: 'workspace',
    schema: CreateWorkspaceSchema,
    helpSpec:
      '{ directoryId?: string|null, title?: string, initialPrompt?: string, provider?: "codex"|"antigravity", modelId?: string, thinkingLevel?: string }',
    formatStep: (args) =>
      args.title ? `创建工作区「${clip(args.title)}」` : '创建新工作区',
    execute: async (deps, args) => {
      const model = resolveActionModel(deps, {
        provider: args.provider,
        modelId: args.modelId,
        thinkingLevel: args.thinkingLevel,
      });
      const created = deps.workspaceService.createDraftWorkspace({
        directoryId: args.directoryId,
        provider: model.provider,
        modelId: model.modelId,
        thinkingLevel: model.thinkingLevel,
      });
      let workspace = created.workspace;
      if (args.title) {
        workspace = (await deps.workspaceService.patchWorkspace(workspace.id, { title: args.title }))
          .workspace;
      }
      let watchTargets: ButlerWatchTarget[] | undefined;
      if (args.initialPrompt) {
        const sent = await deps.orchestrator.sendTurn(
          created.session.id,
          { text: args.initialPrompt, attachmentIds: [] },
          { origin: { kind: 'butler_dispatch', label: '管家派发' } },
        );
        workspace = sent.workspace;
        watchTargets = [
          {
            kind: 'session',
            sessionId: created.session.id,
            workspaceId: workspace.id,
            title: workspace.title,
            turnId: sent.turn.id,
          },
        ];
      }
      return {
        result: { id: workspace.id, title: workspace.title, primarySessionId: created.session.id },
        entityRefs: [
          {
            kind: 'workspace',
            id: workspace.id,
            title: workspace.title,
            subtitle: args.initialPrompt ? '工作区 · 已开始处理' : '工作区',
          },
        ],
        ...(watchTargets ? { watchTargets } : {}),
      };
    },
  }),
  defineAction({
    name: 'update_workspace',
    topic: 'workspace',
    schema: UpdateWorkspaceSchema,
    helpSpec: '{ workspaceId: string, title: string }',
    formatStep: (args) => `重命名工作区为「${clip(args.title)}」`,
    execute: async (deps, args) => {
      const { workspace } = await deps.workspaceService.patchWorkspace(args.workspaceId, {
        title: args.title,
      });
      return {
        result: { id: workspace.id, title: workspace.title },
        entityRefs: [{ kind: 'workspace', id: workspace.id, title: workspace.title, subtitle: '工作区' }],
      };
    },
  }),
  defineAction({
    name: 'archive_workspace',
    topic: 'workspace',
    schema: ArchiveWorkspaceSchema,
    helpSpec: '{ workspaceId: string, forceDiscardDirty?: boolean }',
    formatStep: () => '归档工作区',
    execute: async (deps, args) => {
      const { workspace } = await deps.worktreeService.archiveWorkspace(
        args.workspaceId,
        Boolean(args.forceDiscardDirty),
      );
      return {
        result: { id: workspace.id, status: workspace.status },
        entityRefs: [
          { kind: 'workspace', id: workspace.id, title: workspace.title, subtitle: '工作区 · 已归档' },
        ],
      };
    },
  }),
  defineAction({
    name: 'unarchive_workspace',
    topic: 'workspace',
    schema: WorkspaceIdSchema,
    helpSpec: '{ workspaceId: string }',
    formatStep: () => '恢复已归档工作区',
    execute: async (deps, args) => {
      const { workspace } = await deps.worktreeService.unarchiveWorkspace(args.workspaceId);
      return {
        result: { id: workspace.id, status: workspace.status },
        entityRefs: [{ kind: 'workspace', id: workspace.id, title: workspace.title, subtitle: '工作区' }],
      };
    },
  }),
  defineAction({
    name: 'create_session',
    topic: 'session',
    schema: CreateSessionSchema,
    helpSpec:
      '{ workspaceId: string, message: string, provider?: "codex"|"antigravity", modelId?: string, thinkingLevel?: string }',
    formatStep: () => '新建会话并派发任务',
    execute: async (deps, args) => {
      const model = resolveActionModel(deps, {
        workspaceId: args.workspaceId,
        provider: args.provider,
        modelId: args.modelId,
        thinkingLevel: args.thinkingLevel,
      });
      const res = await deps.orchestrator.createAndSendPrimarySession(
        args.workspaceId,
        {
          provider: model.provider,
          modelId: model.modelId,
          thinkingLevel: model.thinkingLevel,
          text: args.message,
          attachmentIds: [],
        },
        { origin: { kind: 'butler_dispatch', label: '管家派发' } },
      );
      return {
        result: { sessionId: res.session.id, workspaceId: res.workspace.id, title: res.session.title },
        entityRefs: [
          {
            kind: 'session',
            id: res.session.id,
            title: res.session.title,
            subtitle: `会话 · ${res.workspace.title}`,
            workspaceId: res.workspace.id,
          },
        ],
        watchTargets: [
          {
            kind: 'session',
            sessionId: res.session.id,
            workspaceId: res.workspace.id,
            title: res.session.title,
            turnId: res.turn.id,
          },
        ],
      };
    },
  }),
  defineAction({
    name: 'send_to_session',
    topic: 'session',
    schema: SendToSessionSchema,
    helpSpec: '{ targetSessionId: string, message: string }',
    formatStep: () => '向会话发送指令',
    execute: async (deps, args) => {
      const activeTurnIdBeforeSend = deps.orchestrator.getActiveTurnId(args.targetSessionId);
      const rawResult = await executeSendToProductSession(
        { sessionRepo: deps.sessionRepo, orchestrator: deps.orchestrator },
        deps.mcpGuard,
        'butler',
        { targetSessionId: args.targetSessionId, message: args.message, mode: 'async' },
        { origin: { kind: 'butler_dispatch', label: '管家派发' } },
      );
      const result =
        args.mode === 'wait'
          ? {
              ...rawResult,
              note: 'Butler always dispatches send_to_session asynchronously and automatically reports completion.',
            }
          : rawResult;
      const session = deps.sessionRepo.findById(args.targetSessionId);
      const workspace = session ? deps.workspaceRepo.findById(session.workspaceId) : null;
      let watchTargets: ButlerWatchTarget[] | undefined;
      const coveredByWorkflow =
        session?.kind === 'workflow_node'
          ? Boolean(deps.watchService?.isSessionCoveredByWorkflowWatch(session.id))
          : false;
      if (session && !coveredByWorkflow) {
        if (result.delivery === 'started') {
          watchTargets = [
            {
              kind: 'session',
              sessionId: session.id,
              workspaceId: session.workspaceId,
              title: session.title,
              turnId: result.turnId,
            },
          ];
        } else if (result.delivery === 'queued') {
          watchTargets = [
            {
              kind: 'session',
              sessionId: session.id,
              workspaceId: session.workspaceId,
              title: session.title,
              ...(activeTurnIdBeforeSend ? { skipTurnId: activeTurnIdBeforeSend } : {}),
            },
          ];
        }
      }
      return {
        result,
        entityRefs: session
          ? [
              {
                kind: 'session',
                id: session.id,
                title: session.title,
                subtitle: workspace ? `会话 · ${workspace.title}` : '会话',
                workspaceId: session.workspaceId,
              },
            ]
          : undefined,
        ...(watchTargets ? { watchTargets } : {}),
      };
    },
  }),
  defineAction({
    name: 'create_task',
    topic: 'task',
    schema: CreateTaskSchema,
    helpSpec:
      '{ title: string, description?: string, status?: "todo"|"in_progress"|"review"|"done", priority?: "none"|"low"|"medium"|"high", dueDate?: "YYYY-MM-DD"|null, workspaceIds?: string[] }',
    formatStep: (args) => `创建任务「${clip(args.title)}」`,
    execute: async (deps, args) => {
      const task = deps.taskService.createTask(args);
      return {
        result: { id: task.id, title: task.title, status: task.status, priority: task.priority },
        entityRefs: [
          {
            kind: 'task',
            id: task.id,
            title: task.title,
            subtitle: `任务 · ${TASK_STATUS_LABEL[task.status]}`,
          },
        ],
      };
    },
  }),
  defineAction({
    name: 'update_task',
    topic: 'task',
    schema: UpdateTaskSchema,
    helpSpec:
      '{ taskId: string, title?: string, description?: string, status?: "todo"|"in_progress"|"review"|"done", priority?: "none"|"low"|"medium"|"high", dueDate?: "YYYY-MM-DD"|null, linkWorkspaceIds?: string[], unlinkWorkspaceIds?: string[], archived?: boolean }',
    formatStep: (args) => (args.title ? `更新任务「${clip(args.title)}」` : '更新任务状态'),
    execute: async (deps, args) => {
      let task = deps.taskService.updateTask(args.taskId, {
        title: args.title,
        description: args.description,
        status: args.status,
        priority: args.priority,
        dueDate: args.dueDate,
      });
      for (const wsId of args.linkWorkspaceIds ?? []) task = deps.taskService.linkWorkspace(task.id, wsId);
      for (const wsId of args.unlinkWorkspaceIds ?? []) task = deps.taskService.unlinkWorkspace(task.id, wsId);
      if (args.archived === true) task = deps.taskService.archiveTask(task.id);
      else if (args.archived === false) task = deps.taskService.unarchiveTask(task.id);
      return {
        result: { id: task.id, title: task.title, status: task.status, priority: task.priority, archivedAt: task.archivedAt },
        entityRefs: [
          {
            kind: 'task',
            id: task.id,
            title: task.title,
            subtitle: `任务 · ${TASK_STATUS_LABEL[task.status]}`,
          },
        ],
      };
    },
  }),
  ...BUTLER_WORKFLOW_ACTIONS,
  ...BUTLER_WATCH_ACTIONS,
];

export const BUTLER_ACTION_REGISTRY: ReadonlyMap<string, ButlerActionDefinition<unknown>> = new Map(
  CORE_ACTIONS.map((def) => [def.name, def]),
);

export function validateButlerAction(
  action: string,
  rawPayload: unknown,
): { readonly def: ButlerActionDefinition<unknown>; readonly args: unknown } {
  const def = BUTLER_ACTION_REGISTRY.get(action);
  if (!def) {
    throw new Error(
      `Unknown action "${action}". Available actions: ${[...BUTLER_ACTION_REGISTRY.keys()].join(', ')}`,
    );
  }
  const parsed = def.schema.safeParse(rawPayload ?? {});
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 4)
      .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid payload for "${action}": ${issues}. Expected schema: ${def.helpSpec}`);
  }
  return { def, args: parsed.data };
}

export async function executeButlerAction(
  deps: ButlerActionDeps,
  action: string,
  rawPayload: unknown,
): Promise<ButlerActionResult> {
  const { def, args } = validateButlerAction(action, rawPayload);
  return def.execute(deps, args);
}

export function formatButlerActionStep(action: string, rawPayload: unknown): string {
  const def = BUTLER_ACTION_REGISTRY.get(action);
  if (!def) return `执行操作「${action}」`;
  const parsed = def.schema.safeParse(rawPayload ?? {});
  return parsed.success ? def.formatStep(parsed.data) : `执行「${action}」`;
}

export async function buildButlerTopicHelp(
  topic: ButlerActionTopic,
  deps: Pick<ButlerActionDeps, 'modelCatalogService'>,
) {
  const actions = [...BUTLER_ACTION_REGISTRY.values()]
    .filter((def) => def.topic === topic)
    .map((def) => ({ action: def.name, schema: def.helpSpec }));
  if (topic === 'workflow') {
    return {
      topic,
      actions,
      workflowSchema: await buildWorkflowSchemaPayload(deps.modelCatalogService),
    };
  }
  return { topic, actions };
}
