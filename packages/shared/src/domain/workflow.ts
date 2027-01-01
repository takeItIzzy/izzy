import { z } from 'zod';
import { ProviderIdSchema, ThinkingLevelSchema } from './provider';

export const WorkflowNodeModeSchema = z.enum(['manual', 'auto']);
export type WorkflowNodeMode = z.infer<typeof WorkflowNodeModeSchema>;

export const WorkflowReentryStrategySchema = z.enum(['reuse', 'new']);
export type WorkflowReentryStrategy = z.infer<typeof WorkflowReentryStrategySchema>;

export const WorkflowLimitPolicySchema = z.enum(['pause', 'auto_branch']);
export type WorkflowLimitPolicy = z.infer<typeof WorkflowLimitPolicySchema>;

export const WorkflowRunStatusSchema = z.enum([
  'draft',
  'running',
  'waiting_input',
  'paused',
  'paused_limit',
  'error',
  'stopped_without_handoff',
  'completed',
]);
export type WorkflowRunStatus = z.infer<typeof WorkflowRunStatusSchema>;

export const MAX_WORKFLOW_NESTING_DEPTH = 3;
export const MAX_WORKFLOW_EXITS = 8;
export const MAX_WORKFLOW_NODE_SUMMARY_CHARS = 6000;
export const MAX_RECENT_WORKFLOW_TRANSITIONS = 12;

export const WorkflowTransitionRecordSchema = z.object({
  seq: z.number().int().positive(),
  fromNodeId: z.string().trim().min(1).max(64),
  toNodeId: z.string().trim().min(1).max(64).nullable(),
  edgeId: z.string().trim().min(1).max(64),
  edgeLabel: z.string().max(80),
  fromRound: z.number().int().nonnegative(),
  at: z.number().int().nonnegative(),
});
export type WorkflowTransitionRecord = z.infer<typeof WorkflowTransitionRecordSchema>;

export const WorkflowNodeRunStatusSchema = z.enum([
  'pending',
  'running',
  'waiting_input',
  'waiting_subworkflow',
  'done',
  'error',
]);
export type WorkflowNodeRunStatus = z.infer<typeof WorkflowNodeRunStatusSchema>;

export const WorkflowExitDefSchema = z.object({
  id: z.string().trim().min(1).max(64),
  label: z.string().trim().min(1).max(40),
});
export type WorkflowExitDef = z.infer<typeof WorkflowExitDefSchema>;

const WorkflowNodeBaseSchema = z.object({
  id: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(80),
  reentry: WorkflowReentryStrategySchema,
});

export const AgentWorkflowNodeDefSchema = WorkflowNodeBaseSchema.extend({
  kind: z.literal('agent'),
  mode: WorkflowNodeModeSchema,
  provider: ProviderIdSchema,
  modelId: z.string().trim().min(1),
  thinkingLevel: ThinkingLevelSchema.default('high'),
  sop: z.string().max(16000),
});
export type AgentWorkflowNodeDef = z.infer<typeof AgentWorkflowNodeDefSchema>;

export const SubworkflowNodeDefSchema = WorkflowNodeBaseSchema.extend({
  kind: z.literal('subworkflow'),
  subTemplateId: z.string().trim().min(1).max(64),
  goalOverride: z.string().max(4000).optional(),
});
export type SubworkflowNodeDef = z.infer<typeof SubworkflowNodeDefSchema>;

/**
 * Normalizes legacy persisted nodes missing `kind` to `kind: 'agent'` while keeping
 * the parsed result a strict discriminated union.
 */
export const WorkflowNodeDefSchema = z.preprocess(
  (raw) =>
    raw && typeof raw === 'object' && !('kind' in raw)
      ? { ...(raw as Record<string, unknown>), kind: 'agent' }
      : raw,
  z.discriminatedUnion('kind', [AgentWorkflowNodeDefSchema, SubworkflowNodeDefSchema]),
);
export type WorkflowNodeDef = AgentWorkflowNodeDef | SubworkflowNodeDef;

export function isAgentWorkflowNode(node: WorkflowNodeDef): node is AgentWorkflowNodeDef {
  return node.kind === 'agent';
}

export function isSubworkflowNode(node: WorkflowNodeDef): node is SubworkflowNodeDef {
  return node.kind === 'subworkflow';
}

export const WorkflowEdgeDefSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    from: z.string().trim().min(1).max(64),
    sourceExitId: z.string().trim().min(1).max(64).optional(),
    to: z.string().trim().min(1).max(64).nullable(),
    targetExitId: z.string().trim().min(1).max(64).optional(),
    label: z.string().max(80),
    maxTraversals: z.number().int().min(1).max(50).nullable(),
    onLimitReached: WorkflowLimitPolicySchema,
  })
  .refine((edge) => Boolean(edge.to) !== Boolean(edge.targetExitId), {
    message: 'Workflow edge must specify exactly one of "to" or "targetExitId"',
  });
export type WorkflowEdgeDef = z.infer<typeof WorkflowEdgeDefSchema>;

export const WorkflowGraphSchema = z.object({
  nodes: z.array(WorkflowNodeDefSchema).min(1).max(32),
  edges: z.array(WorkflowEdgeDefSchema).max(64),
  exits: z.array(WorkflowExitDefSchema).max(MAX_WORKFLOW_EXITS).optional(),
});
export type WorkflowGraph = z.infer<typeof WorkflowGraphSchema>;

export function normalizeWorkflowGraph(graph: WorkflowGraph): WorkflowGraph {
  return {
    ...graph,
    nodes: graph.nodes.map((node) => {
      const rec = node as unknown as Record<string, unknown>;
      if (!('kind' in rec) || rec.kind === undefined) {
        return { ...rec, kind: 'agent' } as AgentWorkflowNodeDef;
      }
      return node;
    }),
  };
}

export const WorkflowTemplateSchema = z.object({
  id: z.string().trim().min(1),
  name: z.string().trim().min(1).max(80),
  description: z.string().max(400),
  graph: WorkflowGraphSchema,
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
});
export type WorkflowTemplate = z.infer<typeof WorkflowTemplateSchema>;

export const WorkflowSeedSummarySourceSchema = z.enum(['explicit', 'turn', 'fallback']);
export type WorkflowSeedSummarySource = z.infer<typeof WorkflowSeedSummarySourceSchema>;

export const WorkflowNodeRunStateSchema = z.object({
  status: WorkflowNodeRunStatusSchema,
  round: z.number().int().nonnegative(),
  summary: z.string(),
  artifactIds: z.array(z.string().trim().min(1)),
  latestArtifactIds: z.array(z.string().trim().min(1)).optional(),
  lastCompletedAt: z.number().int().nonnegative().optional(),
  lastEdgeId: z.string().trim().min(1).nullable().optional(),
  sessionIds: z.array(z.string().trim().min(1)),
  childRunIds: z.array(z.string().trim().min(1)).optional(),
  completedExitId: z.string().trim().min(1).nullable().optional(),
  dispatchedChildRunIds: z.array(z.string().trim().min(1)).optional(),
  waitingSubworkflowRunId: z.string().trim().min(1).nullable().optional(),
  seedSummarySource: WorkflowSeedSummarySourceSchema.optional(),
  seedSnapshotTurnSeq: z.number().int().nonnegative().optional(),
});
export type WorkflowNodeRunState = z.infer<typeof WorkflowNodeRunStateSchema>;

export const WorkflowRunSchema = z.object({
  id: z.string().trim().min(1),
  workspaceId: z.string().trim().min(1),
  templateId: z.string().trim().min(1).nullable(),
  seedSessionId: z.string().trim().min(1).nullable(),
  parentRunId: z.string().trim().min(1).nullable().default(null),
  parentNodeId: z.string().trim().min(1).nullable().default(null),
  parentSessionId: z.string().trim().min(1).nullable().default(null),
  depth: z
    .number()
    .int()
    .min(0)
    .max(MAX_WORKFLOW_NESTING_DEPTH - 1)
    .default(0),
  roundInParent: z.number().int().min(1).nullable().default(null),
  completedExitId: z.string().trim().min(1).nullable().default(null),
  name: z.string().trim().min(1).max(100),
  goal: z.string().max(8000),
  status: WorkflowRunStatusSchema,
  currentNodeId: z.string().trim().min(1).nullable(),
  graph: WorkflowGraphSchema,
  edgeTraversals: z.record(z.string(), z.number().int().nonnegative()),
  lastTraversedEdgeId: z.string().trim().min(1).nullable(),
  recentTransitions: z.array(WorkflowTransitionRecordSchema).max(MAX_RECENT_WORKFLOW_TRANSITIONS).optional(),
  nodeStates: z.record(z.string(), WorkflowNodeRunStateSchema),
  limitEdgeId: z.string().trim().min(1).nullable(),
  errorMessage: z.string().nullable(),
  pendingQuestionPrompt: z.string().nullable(),
  tabOpen: z.boolean(),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  completedAt: z.number().int().nonnegative().nullable(),
});
export type WorkflowRun = z.infer<typeof WorkflowRunSchema>;

export const WorkflowRunRefTurnItemSchema = z.object({
  id: z.string().trim().min(1),
  seq: z.number().int().nonnegative(),
  type: z.literal('workflow_run_ref'),
  runId: z.string().trim().min(1),
});
export type WorkflowRunRefTurnItem = z.infer<typeof WorkflowRunRefTurnItemSchema>;

export function parseWorkflowNodeRunLink(
  workflowNodeRunId: string | null | undefined,
): { readonly runId: string; readonly nodeId: string } | null {
  if (!workflowNodeRunId) return null;
  const sep = workflowNodeRunId.indexOf(':');
  if (sep <= 0 || sep >= workflowNodeRunId.length - 1) return null;
  return {
    runId: workflowNodeRunId.slice(0, sep),
    nodeId: workflowNodeRunId.slice(sep + 1),
  };
}

export function isSessionActivelyBoundToWorkflow(
  session:
    | { readonly id: string; readonly kind: string; readonly workflowNodeRunId?: string }
    | null
    | undefined,
  run: Pick<WorkflowRun, 'id' | 'status' | 'currentNodeId' | 'nodeStates'> | null | undefined,
): boolean {
  if (!session || session.kind !== 'workflow_node' || !run) return false;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link || run.id !== link.runId) return false;
  if (run.status === 'completed' || run.status === 'draft') return false;
  if (run.currentNodeId !== link.nodeId) return false;
  const sessionIds = run.nodeStates[link.nodeId]?.sessionIds;
  return Boolean(sessionIds && sessionIds.length > 0 && sessionIds[sessionIds.length - 1] === session.id);
}
