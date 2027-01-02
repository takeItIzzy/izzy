import {
  CreateWorkflowTemplateRequestSchema,
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  PatchWorkflowTemplateRequestSchema,
  SaveWorkflowRunAsTemplateRequestSchema,
  WorkflowGraphSchema,
  type SessionKind,
} from '@izzy/shared';
import { z } from 'zod';
import type { ModelCatalogService } from '../services/modelCatalogService';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowExecutionEngine } from '../workflows/workflowExecutionEngine';
import type { WorkflowHierarchyCoordinator } from '../workflows/workflowHierarchyCoordinator';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import type { McpToolDefinition } from './mcpTaskTools';
import {
  formatCompactWorkflowRun,
  formatCompactWorkflowRunListItem,
  formatCompleteWorkflowNodeReceipt,
} from './mcpWorkflowView';

export const WORKFLOW_READ_TOOL_NAMES = ['workflow_inspect'] as const;
export const WORKFLOW_WRITE_TOOL_NAMES = ['workflow_manage'] as const;
export const WORKFLOW_NODE_ONLY_TOOL_NAMES = ['complete_workflow_node'] as const;

const ALL_WORKFLOW_TOOL_NAMES = new Set<string>([
  ...WORKFLOW_READ_TOOL_NAMES,
  ...WORKFLOW_WRITE_TOOL_NAMES,
  ...WORKFLOW_NODE_ONLY_TOOL_NAMES,
]);

export function isWorkflowMcpTool(toolName: string): boolean {
  return ALL_WORKFLOW_TOOL_NAMES.has(toolName);
}

const SCHEMA_HINT =
  'Call workflow_inspect(target="schema") for the full WorkflowGraph contract and live available models.';

const WorkflowInspectArgsSchema = z.object({
  target: z.enum(['templates', 'template', 'runs', 'run', 'schema']),
  id: z.string().trim().min(1).optional(),
  workspaceId: z.string().trim().min(1).optional(),
  view: z.enum(['compact', 'full']).default('compact'),
});

const WorkflowManageArgsSchema = z.object({
  action: z.enum([
    'create_run',
    'start_run',
    'dispatch_subworkflow',
    'save_as_template',
    'create_template',
    'update_template',
  ]),
  payload: z.record(z.string(), z.unknown()).default({}),
});

export const DispatchSubworkflowPayloadSchema = z
  .object({
    templateId: z.string().trim().min(1).optional(),
    graph: WorkflowGraphSchema.optional(),
    name: z.string().trim().min(1).max(100).optional(),
    goal: z.string().trim().min(1).max(8000),
    suspendParent: z.boolean().default(true),
  })
  .refine((p) => Boolean(p.templateId) || Boolean(p.graph), {
    message: 'Either templateId or graph must be provided',
  });

const CreateRunPayloadSchema = z.object({
  workspaceId: z.string().trim().min(1).nullable().optional(),
  directoryId: z.string().trim().min(1).nullable().optional(),
  templateId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  goal: z.string().max(8000).default(''),
  graph: WorkflowGraphSchema.optional(),
  mode: z.enum(['start', 'draft']).default('draft'),
  seedSessionId: z.string().trim().min(1).optional(),
  summary: z.string().trim().min(1).max(MAX_WORKFLOW_NODE_SUMMARY_CHARS).optional(),
  artifactPaths: z.array(z.string().trim().min(1)).max(50).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(50).optional(),
});

const StartRunPayloadSchema = z.object({
  runId: z.string().trim().min(1),
  summary: z.string().trim().min(1).max(MAX_WORKFLOW_NODE_SUMMARY_CHARS).optional(),
  artifactPaths: z.array(z.string().trim().min(1)).max(50).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(50).optional(),
});

const SaveTemplatePayloadSchema = SaveWorkflowRunAsTemplateRequestSchema.extend({
  runId: z.string().trim().min(1),
});

const UpdateTemplatePayloadSchema = PatchWorkflowTemplateRequestSchema.extend({
  templateId: z.string().trim().min(1),
});

export const CompleteWorkflowNodeArgsSchema = z.object({
  edgeId: z.string().trim().min(1).optional(),
  summary: z.string().trim().min(1).max(MAX_WORKFLOW_NODE_SUMMARY_CHARS),
  artifactPaths: z.array(z.string().trim().min(1)).max(50).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(50).optional(),
});

export const WORKFLOW_READ_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'workflow_inspect',
    description:
      'Inspect Izzy workflow templates (wf_*), runs (wfr_*), or fetch the compact WorkflowGraph schema + live available models via target="schema" before authoring graphs.',
    annotations: { readOnlyHint: true, openWorldHint: false },
    inputSchema: {
      type: 'object',
      properties: {
        target: {
          type: 'string',
          enum: ['templates', 'template', 'runs', 'run', 'schema'],
          description: 'Use "schema" to discover WorkflowGraph fields, constraints, and live models.',
        },
        id: { type: 'string', description: 'Required for target="template" (wf_*) or target="run" (wfr_*).' },
        workspaceId: { type: 'string', description: 'Optional workspace filter for target="runs".' },
        view: {
          type: 'string',
          enum: ['compact', 'full'],
          default: 'compact',
          description:
            'Defaults to "compact" (omits node SOPs and hydrates latest artifact paths for target="run"; omits graph and nodeStates for target="runs"). Pass "full" only when raw graph editing is required.',
        },
      },
      required: ['target'],
    },
  },
];

export const WORKFLOW_WRITE_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'workflow_manage',
    description:
      'Create a workflow run from a templateId or ad-hoc graph (defaults to mode="draft" and attaches a card in the current turn; pass mode="start" from a primary session to adopt the current session as the completed first manual node and immediately advance to the next node), start an existing draft run (action="start_run"), dispatch a managed subworkflow with optional parent suspend/wakeup (action="dispatch_subworkflow"), promote a run to a template, or create/update templates. Call workflow_inspect(target="schema") first if unsure about graph fields or models.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'create_run',
            'start_run',
            'dispatch_subworkflow',
            'save_as_template',
            'create_template',
            'update_template',
          ],
        },
        payload: {
          type: 'object',
          description:
            'Action-specific payload: create_run { templateId?, graph?, name?, goal?, mode?: "draft"|"start", seedSessionId?, workspaceId?, summary?, artifactPaths?, artifactIds? }; start_run { runId, summary?, artifactPaths?, artifactIds? }; dispatch_subworkflow { templateId?, graph?, name?, goal, suspendParent? } (pass a task-specific name when dispatching the same template multiple times); save_as_template { runId, name?, description? }.',
        },
      },
      required: ['action', 'payload'],
    },
  },
];

export const WORKFLOW_NODE_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'complete_workflow_node',
    description:
      'Complete the current workflow node and hand off a concise summary plus local deliverable artifactPaths (registered synchronously before handoff) or optional existing upstream artifactIds along an outgoing edge (omit edgeId for terminal nodes).',
    inputSchema: {
      type: 'object',
      properties: {
        edgeId: {
          type: 'string',
          description: 'Exact outgoing edgeId from Workflow Node Context. Required when multiple outgoing edges exist.',
        },
        summary: {
          type: 'string',
          maxLength: MAX_WORKFLOW_NODE_SUMMARY_CHARS,
          description: `Concise 2-5 bullet handoff summary (max ${MAX_WORKFLOW_NODE_SUMMARY_CHARS} chars; write long details into an artifactPaths markdown file).`,
        },
        artifactPaths: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Local deliverable file paths (.md, .html, image, or video under the workspace, provider artifact dir, or /tmp) to register synchronously before handoff.',
        },
        artifactIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional existing upstream art_* IDs already referenced in Workflow Run Context.',
        },
      },
      required: ['summary'],
    },
  },
];

export interface WorkflowMcpContext {
  readonly productSessionId: string;
  readonly workspaceId: string;
  readonly sessionKind: SessionKind;
}

export interface WorkflowMcpDeps {
  readonly workflowExecutionEngine: WorkflowExecutionEngine;
  readonly workflowHierarchyCoordinator?: WorkflowHierarchyCoordinator;
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
  readonly modelCatalogService: ModelCatalogService;
  readonly orchestrator: SessionOrchestrator;
}

function parseWithSchemaHint<T>(schema: z.ZodType<T>, raw: unknown, label: string): T {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const issues = parsed.error.issues
    .slice(0, 6)
    .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('; ');
  throw new Error(`Invalid ${label}: ${issues}. ${SCHEMA_HINT}`);
}

export async function buildWorkflowSchemaPayload(modelCatalogService: ModelCatalogService) {
  const cached = modelCatalogService.getCachedCatalog();
  const catalog = cached.models.length > 0 ? cached : await modelCatalogService.ensureWarmCatalog();
  const defaultModel = catalog.models[0] ?? {
    provider: 'antigravity',
    id: 'claude-sonnet-4-6',
    defaultThinking: 'high',
  };
  return {
    graphSchema: {
      nodes:
        'Array<AgentNode | SubworkflowNode>, where AgentNode = { id, kind?: "agent", title, mode: "manual"|"auto", reentry: "reuse"|"new", provider, modelId, thinkingLevel, sop } and SubworkflowNode = { id, kind: "subworkflow", title, reentry: "reuse"|"new", subTemplateId, goalOverride? }',
      exits: 'Optional Array<{ id, label }> (0..8 named exits for composable subworkflows)',
      edges:
        'Array<{ id, from, sourceExitId?, to: nodeId|null, targetExitId?, label, maxTraversals: int>=1|null, onLimitReached: "pause"|"auto_branch" }>',
    },
    constraints: [
      '1..32 nodes with unique id; 0..64 edges with unique id; 0..8 exits with unique id.',
      'Each edge must specify exactly one of "to" (existing node id) or "targetExitId" (existing exit id), and cannot self-loop (from !== to).',
      'sourceExitId may only be used on outgoing edges from kind="subworkflow" nodes.',
      'Nested templates must be acyclic with MAX_WORKFLOW_NESTING_DEPTH = 3 (depth 0, 1, 2).',
      'Bounded loops use maxTraversals on the looping edge plus explicit visible alternate edges (including targetExitId edges).',
      'Use workflow_manage(action="dispatch_subworkflow", payload={ templateId?, graph?, name?, goal, suspendParent?=true }) from primary or workflow_node sessions to spawn a managed child run that wakes the caller on completion; when dispatching the same template multiple times, pass a task-specific name to distinguish each run.',
    ],
    availableModels: catalog.models.map((m) => ({
      provider: m.provider,
      modelId: m.id,
      label: m.label,
      defaultThinking: m.defaultThinking,
      thinkingOptions: m.thinkingOptions.map((o) => o.id),
    })),
    exampleGraph: {
      nodes: [
        {
          id: 'n_plan',
          title: '方案讨论',
          mode: 'manual',
          reentry: 'reuse',
          provider: defaultModel.provider,
          modelId: defaultModel.id,
          thinkingLevel: defaultModel.defaultThinking,
          sop: '澄清需求与范围后交接。',
        },
        {
          id: 'n_impl',
          title: '代码实现',
          mode: 'auto',
          reentry: 'reuse',
          provider: defaultModel.provider,
          modelId: defaultModel.id,
          thinkingLevel: defaultModel.defaultThinking,
          sop: '完成实现并调用 complete_workflow_node 汇报摘要。',
        },
      ],
      edges: [
        {
          id: 'e_plan_impl',
          from: 'n_plan',
          to: 'n_impl',
          label: '方案定稿',
          maxTraversals: null,
          onLimitReached: 'pause',
        },
      ],
    },
  };
}

export async function executeWorkflowMcpTool(
  deps: WorkflowMcpDeps,
  ctx: WorkflowMcpContext,
  toolName: string,
  rawArgs: unknown,
): Promise<unknown> {
  if (toolName === 'workflow_inspect') {
    const args = WorkflowInspectArgsSchema.parse(rawArgs);
    if (args.target === 'templates') {
      return { templates: deps.workflowTemplateService.listTemplates() };
    }
    if (args.target === 'template') {
      if (!args.id) throw new Error('workflow_inspect(target="template") requires id (wf_*)');
      return { template: deps.workflowTemplateService.getTemplateOrThrow(args.id) };
    }
    if (args.target === 'runs') {
      const runs = deps.workflowRunService.listRuns(args.workspaceId);
      return {
        runs: args.view === 'full' ? runs : runs.map(formatCompactWorkflowRunListItem),
      };
    }
    if (args.target === 'run') {
      if (!args.id) throw new Error('workflow_inspect(target="run") requires id (wfr_*)');
      const run = deps.workflowRunService.getRunOrThrow(args.id);
      if (args.view === 'full') return { run };
      const artifacts = deps.workflowExecutionEngine.listWorkspaceArtifacts(run.workspaceId);
      return { run: formatCompactWorkflowRun(run, artifacts) };
    }
    return buildWorkflowSchemaPayload(deps.modelCatalogService);
  }

  if (toolName === 'workflow_manage') {
    if (ctx.sessionKind === 'side') {
      throw new Error('workflow_manage is not permitted in read-only side sessions');
    }
    const args = parseWithSchemaHint(WorkflowManageArgsSchema, rawArgs, 'workflow_manage arguments');
    if (args.action === 'create_run') {
      const payload = parseWithSchemaHint(CreateRunPayloadSchema, args.payload, 'create_run payload');
      const res = await deps.workflowRunService.createRun({
        workspaceId: payload.workspaceId ?? ctx.workspaceId,
        directoryId: payload.directoryId,
        templateId: payload.templateId,
        name: payload.name,
        goal: payload.goal,
        graph: payload.graph,
        mode: payload.mode,
        seedSessionId:
          payload.seedSessionId ?? (ctx.sessionKind === 'primary' ? ctx.productSessionId : undefined),
        summary: payload.summary,
        artifactPaths: payload.artifactPaths,
        artifactIds: payload.artifactIds,
        attachmentIds: [],
      });
      deps.orchestrator.appendTurnWorkflowRunRef(ctx.productSessionId, res.run.id);
      return {
        run: res.run,
        workspaceId: res.workspace.id,
        ...(res.landingSession ? { landingSessionId: res.landingSession.id } : {}),
      };
    }
    if (args.action === 'start_run') {
      const payload = parseWithSchemaHint(StartRunPayloadSchema, args.payload, 'start_run payload');
      const res = await deps.workflowRunService.startDraftRun(payload.runId, {
        summary: payload.summary,
        artifactPaths: payload.artifactPaths,
        artifactIds: payload.artifactIds,
      });
      deps.orchestrator.appendTurnWorkflowRunRef(ctx.productSessionId, res.run.id);
      return {
        run: res.run,
        ...(res.landingSession ? { landingSessionId: res.landingSession.id } : {}),
      };
    }
    if (args.action === 'dispatch_subworkflow') {
      if (!deps.workflowHierarchyCoordinator) {
        throw new Error('Subworkflow dispatch is unavailable');
      }
      const payload = parseWithSchemaHint(
        DispatchSubworkflowPayloadSchema,
        args.payload,
        'dispatch_subworkflow payload',
      );
      return deps.workflowHierarchyCoordinator.dispatchDynamicSubworkflow({
        callerSessionId: ctx.productSessionId,
        workspaceId: ctx.workspaceId,
        sessionKind: ctx.sessionKind,
        templateId: payload.templateId,
        graph: payload.graph,
        name: payload.name,
        goal: payload.goal,
        suspendParent: payload.suspendParent,
      });
    }
    if (args.action === 'save_as_template') {
      const payload = parseWithSchemaHint(SaveTemplatePayloadSchema, args.payload, 'save_as_template payload');
      return deps.workflowRunService.saveRunAsTemplate(payload.runId, {
        name: payload.name,
        description: payload.description,
      });
    }
    if (args.action === 'create_template') {
      const payload = parseWithSchemaHint(CreateWorkflowTemplateRequestSchema, args.payload, 'create_template payload');
      return { template: deps.workflowTemplateService.createTemplate(payload) };
    }
    const payload = parseWithSchemaHint(UpdateTemplatePayloadSchema, args.payload, 'update_template payload');
    return {
      template: deps.workflowTemplateService.updateTemplate(payload.templateId, {
        name: payload.name,
        description: payload.description,
        graph: payload.graph,
      }),
    };
  }

  if (toolName === 'complete_workflow_node') {
    if (ctx.sessionKind !== 'workflow_node') {
      throw new Error('complete_workflow_node is only available inside workflow_node sessions');
    }
    const parsed = CompleteWorkflowNodeArgsSchema.safeParse(rawArgs);
    if (!parsed.success) {
      const summaryTooBig = parsed.error.issues.find(
        (i) => i.code === 'too_big' && i.path[0] === 'summary',
      );
      if (summaryTooBig) {
        const rawSummary =
          rawArgs && typeof rawArgs === 'object' && 'summary' in rawArgs
            ? String((rawArgs as { summary?: unknown }).summary ?? '')
            : '';
        const rawLen = rawSummary.trim().length;
        throw new Error(
          `Invalid complete_workflow_node arguments: summary is ${rawLen} chars (max ${MAX_WORKFLOW_NODE_SUMMARY_CHARS}); shorten by at least ${Math.max(1, rawLen - MAX_WORKFLOW_NODE_SUMMARY_CHARS)} chars or put full details into an artifactPaths markdown file.`,
        );
      }
      throw new Error(
        `Invalid complete_workflow_node arguments: ${parsed.error.issues
          .slice(0, 4)
          .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
          .join('; ')}`,
      );
    }
    const args = parsed.data;
    const outcome = await deps.workflowExecutionEngine.handleCompleteWorkflowNode({
      sessionId: ctx.productSessionId,
      edgeId: args.edgeId,
      summary: args.summary,
      artifactPaths: args.artifactPaths,
      artifactIds: args.artifactIds,
    });
    return formatCompleteWorkflowNodeReceipt(outcome);
  }

  throw new Error(`Unknown workflow MCP tool: ${toolName}`);
}
