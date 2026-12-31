import { z } from 'zod';
import { SessionSchema } from '../domain/session';
import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  WorkflowGraphSchema,
  WorkflowRunSchema,
  WorkflowTemplateSchema,
} from '../domain/workflow';
import { WorkspaceSchema } from '../domain/workspace';

const EvictedRefSchema = z.object({
  id: z.string().trim().min(1),
  title: z.string().trim().min(1),
});

export const ListWorkflowTemplatesResponseSchema = z.object({
  templates: z.array(WorkflowTemplateSchema),
});
export type ListWorkflowTemplatesResponse = z.infer<typeof ListWorkflowTemplatesResponseSchema>;

export const WorkflowTemplateResponseSchema = z.object({
  template: WorkflowTemplateSchema,
});
export type WorkflowTemplateResponse = z.infer<typeof WorkflowTemplateResponseSchema>;

export const CreateWorkflowTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(400).default(''),
  graph: WorkflowGraphSchema,
});
export type CreateWorkflowTemplateRequest = z.infer<typeof CreateWorkflowTemplateRequestSchema>;

export const PatchWorkflowTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  graph: WorkflowGraphSchema.optional(),
});
export type PatchWorkflowTemplateRequest = z.infer<typeof PatchWorkflowTemplateRequestSchema>;

export const ListWorkflowRunsResponseSchema = z.object({
  runs: z.array(WorkflowRunSchema),
});
export type ListWorkflowRunsResponse = z.infer<typeof ListWorkflowRunsResponseSchema>;

export const WorkflowRunResponseSchema = z.object({
  run: WorkflowRunSchema,
  affectedRuns: z.array(WorkflowRunSchema).optional(),
});
export type WorkflowRunResponse = z.infer<typeof WorkflowRunResponseSchema>;

export const CreateWorkflowRunRequestSchema = z.object({
  workspaceId: z.string().trim().min(1).nullable().optional(),
  directoryId: z.string().trim().min(1).nullable().optional(),
  templateId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  goal: z.string().max(8000).default(''),
  graph: WorkflowGraphSchema.optional(),
  mode: z.enum(['start', 'draft']).default('start'),
  seedSessionId: z.string().trim().min(1).optional(),
  summary: z.string().trim().min(1).max(MAX_WORKFLOW_NODE_SUMMARY_CHARS).optional(),
  artifactPaths: z.array(z.string().trim().min(1)).max(50).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(50).optional(),
  attachmentIds: z.array(z.string().trim().min(1)).default([]),
  forceEvictWorkspaceId: z.string().trim().min(1).optional(),
});
export type CreateWorkflowRunRequest = z.infer<typeof CreateWorkflowRunRequestSchema>;

export const CreateWorkflowRunResponseSchema = z.object({
  run: WorkflowRunSchema,
  workspace: WorkspaceSchema,
  landingSession: SessionSchema.optional(),
  evictedWorkspace: EvictedRefSchema.optional(),
  fallbackWarning: z.string().optional(),
});
export type CreateWorkflowRunResponse = z.infer<typeof CreateWorkflowRunResponseSchema>;

export const AdoptWorkflowSessionRequestSchema = z.object({
  sessionId: z.string().trim().min(1),
  templateId: z.string().trim().min(1),
  nodeId: z.string().trim().min(1),
  advanceAfterAdopt: z.boolean().default(false),
});
export type AdoptWorkflowSessionRequest = z.infer<typeof AdoptWorkflowSessionRequestSchema>;

export const AdoptWorkflowSessionResponseSchema = z.object({
  run: WorkflowRunSchema,
  session: SessionSchema,
});
export type AdoptWorkflowSessionResponse = z.infer<typeof AdoptWorkflowSessionResponseSchema>;

export const StartWorkflowRunRequestSchema = z.object({
  summary: z.string().trim().min(1).max(MAX_WORKFLOW_NODE_SUMMARY_CHARS).optional(),
  artifactPaths: z.array(z.string().trim().min(1)).max(50).optional(),
  artifactIds: z.array(z.string().trim().min(1)).max(50).optional(),
});
export type StartWorkflowRunRequest = z.infer<typeof StartWorkflowRunRequestSchema>;

export const StartWorkflowRunResponseSchema = z.object({
  run: WorkflowRunSchema,
  landingSession: SessionSchema.optional(),
});
export type StartWorkflowRunResponse = z.infer<typeof StartWorkflowRunResponseSchema>;

export const PatchWorkflowRunGraphRequestSchema = z.object({
  graph: WorkflowGraphSchema,
});
export type PatchWorkflowRunGraphRequest = z.infer<typeof PatchWorkflowRunGraphRequestSchema>;

export const AdvanceWorkflowRunRequestSchema = z.object({
  edgeId: z.string().trim().min(1).optional(),
  summary: z.string().max(4000).optional(),
});
export type AdvanceWorkflowRunRequest = z.infer<typeof AdvanceWorkflowRunRequestSchema>;

export const ResolveWorkflowLimitRequestSchema = z.object({
  action: z.enum(['branch', 'add_round', 'terminate']),
  branchEdgeId: z.string().trim().min(1).optional(),
});
export type ResolveWorkflowLimitRequest = z.infer<typeof ResolveWorkflowLimitRequestSchema>;

export const SaveWorkflowRunAsTemplateRequestSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
});
export type SaveWorkflowRunAsTemplateRequest = z.infer<
  typeof SaveWorkflowRunAsTemplateRequestSchema
>;

export const SaveWorkflowRunAsTemplateResponseSchema = z.object({
  template: WorkflowTemplateSchema,
  run: WorkflowRunSchema,
});
export type SaveWorkflowRunAsTemplateResponse = z.infer<
  typeof SaveWorkflowRunAsTemplateResponseSchema
>;

export const PatchWorkflowRunRequestSchema = z.object({
  name: z.string().trim().min(1).max(100),
});
export type PatchWorkflowRunRequest = z.infer<typeof PatchWorkflowRunRequestSchema>;

export const PatchWorkflowRunTabRequestSchema = z.object({
  open: z.boolean(),
});
export type PatchWorkflowRunTabRequest = z.infer<typeof PatchWorkflowRunTabRequestSchema>;
