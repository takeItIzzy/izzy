import {
  type ButlerEntityRef,
  CreateWorkflowTemplateRequestSchema,
  PatchWorkflowTemplateRequestSchema,
  SaveWorkflowRunAsTemplateRequestSchema,
  WorkflowGraphSchema,
} from '@izzy/shared';
import { z } from 'zod';
import type { WorkflowRunService } from '../workflows/workflowRunService';
import type { WorkflowTemplateService } from '../workflows/workflowTemplateService';
import type { ButlerWatchTarget } from './butlerWatchService';

export interface ButlerWorkflowActionDeps {
  readonly workflowTemplateService: WorkflowTemplateService;
  readonly workflowRunService: WorkflowRunService;
}

export interface ButlerWorkflowActionEntry {
  readonly name: string;
  readonly topic: 'workflow';
  readonly schema: z.ZodType<unknown>;
  readonly helpSpec: string;
  readonly formatStep: (args: unknown) => string;
  readonly execute: (
    deps: ButlerWorkflowActionDeps,
    args: unknown,
  ) => Promise<{
    readonly result: unknown;
    readonly entityRefs?: readonly ButlerEntityRef[];
    readonly watchTargets?: readonly ButlerWatchTarget[];
    readonly unwatchWorkflowRunId?: string;
  }>;
}

function clip(value: string, maxLen = 18): string {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
}

const WORKFLOW_STATUS_LABEL: Record<string, string> = {
  draft: '草稿',
  running: '运行中',
  waiting_input: '等待确认',
  paused: '已暂停',
  paused_limit: '达到上限',
  error: '异常',
  stopped_without_handoff: '已停止',
  completed: '已完成',
};

const CreateWorkflowRunSchema = z.object({
  workspaceId: z.string().trim().min(1).nullable().optional(),
  directoryId: z.string().trim().min(1).nullable().optional(),
  templateId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1).max(100).optional(),
  goal: z.string().max(8000).default(''),
  graph: WorkflowGraphSchema.optional(),
  mode: z.enum(['draft', 'start']).default('draft'),
});

const RunIdSchema = z.object({
  runId: z.string().trim().min(1),
});

const UpdateTemplateSchema = PatchWorkflowTemplateRequestSchema.extend({
  templateId: z.string().trim().min(1),
});

const SaveAsTemplateSchema = SaveWorkflowRunAsTemplateRequestSchema.extend({
  runId: z.string().trim().min(1),
});

const AdvanceWorkflowRunSchema = z.object({
  runId: z.string().trim().min(1),
  edgeId: z.string().trim().min(1),
  summary: z.string().max(4000).optional(),
});

const ResolveWorkflowLimitSchema = z.object({
  runId: z.string().trim().min(1),
  action: z.enum(['add_round', 'branch', 'terminate']),
  branchEdgeId: z.string().trim().min(1).optional(),
});

function wfEntry<TArgs>(def: {
  readonly name: string;
  readonly schema: z.ZodType<TArgs>;
  readonly helpSpec: string;
  readonly formatStep: (args: TArgs) => string;
  readonly execute: (
    deps: ButlerWorkflowActionDeps,
    args: TArgs,
  ) => Promise<{
    readonly result: unknown;
    readonly entityRefs?: readonly ButlerEntityRef[];
    readonly watchTargets?: readonly ButlerWatchTarget[];
    readonly unwatchWorkflowRunId?: string;
  }>;
}): ButlerWorkflowActionEntry {
  return { ...def, topic: 'workflow' } as unknown as ButlerWorkflowActionEntry;
}

export const BUTLER_WORKFLOW_ACTIONS: readonly ButlerWorkflowActionEntry[] = [
  wfEntry({
    name: 'create_workflow_run',
    schema: CreateWorkflowRunSchema,
    helpSpec:
      '{ name?: string, goal?: string, templateId?: string, graph?: WorkflowGraph, workspaceId?: string, directoryId?: string, mode?: "draft"|"start" }',
    formatStep: (args) =>
      args.mode === 'start'
        ? `创建并启动工作流「${clip(args.name ?? '新工作流')}」`
        : `创建工作流草稿「${clip(args.name ?? '新工作流')}」`,
    execute: async (deps, args) => {
      const res = await deps.workflowRunService.createRun({ ...args, attachmentIds: [] });
      const run = res.run;
      const shouldWatch =
        args.mode === 'start' && run.status !== 'draft' && run.status !== 'completed';
      return {
        result: { id: run.id, workspaceId: run.workspaceId, name: run.name, status: run.status },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        ...(shouldWatch
          ? {
              watchTargets: [
                {
                  kind: 'workflow_run',
                  runId: run.id,
                  workspaceId: run.workspaceId,
                  name: run.name,
                },
              ],
            }
          : {}),
      };
    },
  }),
  wfEntry({
    name: 'start_workflow_run',
    schema: RunIdSchema,
    helpSpec: '{ runId: string }',
    formatStep: () => '启动工作流草稿',
    execute: async (deps, args) => {
      const res = await deps.workflowRunService.startDraftRun(args.runId);
      const run = res.run;
      return {
        result: { id: run.id, workspaceId: run.workspaceId, name: run.name, status: run.status },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        ...(run.status !== 'draft' && run.status !== 'completed'
          ? {
              watchTargets: [
                {
                  kind: 'workflow_run',
                  runId: run.id,
                  workspaceId: run.workspaceId,
                  name: run.name,
                },
              ],
            }
          : {}),
      };
    },
  }),
  wfEntry({
    name: 'pause_workflow_run',
    schema: RunIdSchema,
    helpSpec: '{ runId: string }',
    formatStep: () => '暂停工作流',
    execute: async (deps, args) => {
      const run = await deps.workflowRunService.pauseRun(args.runId);
      return {
        result: { id: run.id, status: run.status },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        unwatchWorkflowRunId: run.id,
      };
    },
  }),
  wfEntry({
    name: 'resume_workflow_run',
    schema: RunIdSchema,
    helpSpec: '{ runId: string }',
    formatStep: () => '恢复工作流',
    execute: async (deps, args) => {
      const run = await deps.workflowRunService.resumeRun(args.runId);
      return {
        result: { id: run.id, status: run.status },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        ...(run.status !== 'draft' && run.status !== 'completed'
          ? {
              watchTargets: [
                {
                  kind: 'workflow_run',
                  runId: run.id,
                  workspaceId: run.workspaceId,
                  name: run.name,
                },
              ],
            }
          : {}),
      };
    },
  }),
  wfEntry({
    name: 'create_workflow_template',
    schema: CreateWorkflowTemplateRequestSchema,
    helpSpec: '{ name: string, description?: string, graph: WorkflowGraph }',
    formatStep: (args) => `创建工作流模板「${clip(args.name)}」`,
    execute: async (deps, args) => {
      const tpl = deps.workflowTemplateService.createTemplate(args);
      return {
        result: { id: tpl.id, name: tpl.name, nodeCount: tpl.graph.nodes.length },
        entityRefs: [
          {
            kind: 'workflow_template',
            id: tpl.id,
            title: tpl.name,
            subtitle: `工作流模板 · ${tpl.graph.nodes.length} 个节点`,
          },
        ],
      };
    },
  }),
  wfEntry({
    name: 'update_workflow_template',
    schema: UpdateTemplateSchema,
    helpSpec: '{ templateId: string, name?: string, description?: string, graph?: WorkflowGraph }',
    formatStep: (args) =>
      args.name ? `更新工作流模板「${clip(args.name)}」` : '更新工作流模板',
    execute: async (deps, args) => {
      const { templateId, ...patch } = args;
      const tpl = deps.workflowTemplateService.updateTemplate(templateId, patch);
      return {
        result: { id: tpl.id, name: tpl.name, nodeCount: tpl.graph.nodes.length },
        entityRefs: [
          {
            kind: 'workflow_template',
            id: tpl.id,
            title: tpl.name,
            subtitle: `工作流模板 · ${tpl.graph.nodes.length} 个节点`,
          },
        ],
      };
    },
  }),
  wfEntry({
    name: 'save_workflow_as_template',
    schema: SaveAsTemplateSchema,
    helpSpec: '{ runId: string, name?: string, description?: string }',
    formatStep: (args) =>
      args.name ? `将工作流保存为模板「${clip(args.name)}」` : '将工作流保存为模板',
    execute: async (deps, args) => {
      const { runId, ...rest } = args;
      const res = deps.workflowRunService.saveRunAsTemplate(runId, rest);
      const tpl = res.template;
      return {
        result: { id: tpl.id, name: tpl.name, nodeCount: tpl.graph.nodes.length },
        entityRefs: [
          {
            kind: 'workflow_template',
            id: tpl.id,
            title: tpl.name,
            subtitle: `工作流模板 · ${tpl.graph.nodes.length} 个节点`,
          },
        ],
      };
    },
  }),
  wfEntry({
    name: 'advance_workflow_run',
    schema: AdvanceWorkflowRunSchema,
    helpSpec: '{ runId: string, edgeId: string, summary?: string }',
    formatStep: () => '推进工作流节点',
    execute: async (deps, args) => {
      const run = await deps.workflowRunService.advanceRunManually(args.runId, {
        edgeId: args.edgeId,
        ...(args.summary !== undefined ? { summary: args.summary } : {}),
      });
      return {
        result: { id: run.id, status: run.status, currentNodeId: run.currentNodeId },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
      };
    },
  }),
  wfEntry({
    name: 'resolve_workflow_limit',
    schema: ResolveWorkflowLimitSchema,
    helpSpec: '{ runId: string, action: "add_round"|"branch"|"terminate", branchEdgeId?: string }',
    formatStep: (args) =>
      args.action === 'terminate'
        ? '终止达到上限的工作流'
        : args.action === 'add_round'
          ? '为工作流增加一轮循环'
          : '切换工作流分支出口',
    execute: async (deps, args) => {
      const run = await deps.workflowRunService.resolveLimit(args.runId, {
        action: args.action,
        ...(args.branchEdgeId ? { branchEdgeId: args.branchEdgeId } : {}),
      });
      return {
        result: { id: run.id, status: run.status, currentNodeId: run.currentNodeId },
        entityRefs: [
          {
            kind: 'workflow_run',
            id: run.id,
            title: run.name,
            subtitle: `工作流 · ${WORKFLOW_STATUS_LABEL[run.status] ?? run.status}`,
            workspaceId: run.workspaceId,
          },
        ],
        ...(args.action === 'terminate' ? { unwatchWorkflowRunId: args.runId } : {}),
      };
    },
  }),
];
