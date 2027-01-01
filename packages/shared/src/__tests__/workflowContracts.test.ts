import { describe, expect, it } from 'vitest';
import {
  CreateWorkflowRunRequestSchema,
  MAX_RECENT_WORKFLOW_TRANSITIONS,
  MAX_WORKFLOW_EXITS,
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  PatchWorkflowRunRequestSchema,
  ResolveWorkflowLimitRequestSchema,
  ServerWsEventSchema,
  TurnItemSchema,
  WorkflowEdgeDefSchema,
  WorkflowGraphSchema,
  WorkflowNodeDefSchema,
  WorkflowRunSchema,
  WorkflowTemplateSchema,
  WorkflowTransitionRecordSchema,
  extractMentionIds,
  formatMentionsAsPlainText,
  isAgentWorkflowNode,
  isSubworkflowNode,
  parseMentionSegments,
  serializeMentionToken,
} from '../index';

const NOW = 1_760_000_000_000;

const SAMPLE_GRAPH = {
  nodes: [
    {
      id: 'n_plan',
      title: '聊方案',
      mode: 'manual' as const,
      reentry: 'reuse' as const,
      provider: 'antigravity' as const,
      modelId: 'gemini-3-pro',
      thinkingLevel: 'high',
      sop: '对齐范围与验收标准。',
    },
    {
      id: 'n_impl',
      title: '代码实现',
      mode: 'auto' as const,
      reentry: 'reuse' as const,
      provider: 'codex' as const,
      modelId: 'gpt-5.3-codex',
      thinkingLevel: 'high',
      sop: '实现并运行单测。',
    },
    {
      id: 'n_review',
      title: 'Reviewer',
      mode: 'auto' as const,
      reentry: 'new' as const,
      provider: 'antigravity' as const,
      modelId: 'claude-sonnet-4',
      thinkingLevel: 'high',
      sop: '独立评审改动。',
    },
  ],
  edges: [
    {
      id: 'e_1',
      from: 'n_plan',
      to: 'n_impl',
      label: '定稿',
      maxTraversals: null,
      onLimitReached: 'pause' as const,
    },
    {
      id: 'e_2',
      from: 'n_impl',
      to: 'n_review',
      label: '提交评审',
      maxTraversals: 2,
      onLimitReached: 'auto_branch' as const,
    },
  ],
};

describe('Workflow domain and protocol contracts', () => {
  it('validates WorkflowTemplateSchema with structured provider/modelId fields', () => {
    const tpl = WorkflowTemplateSchema.parse({
      id: 'wf_dev01',
      name: '标准研发流',
      description: '方案 -> 实现 <-> 独立评审',
      graph: SAMPLE_GRAPH,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const implNode = tpl.graph.nodes[1]!;
    expect(isAgentWorkflowNode(implNode)).toBe(true);
    if (isAgentWorkflowNode(implNode)) {
      expect(implNode.provider).toBe('codex');
      expect(implNode.modelId).toBe('gpt-5.3-codex');
    }
    expect(tpl.graph.edges[1]?.maxTraversals).toBe(2);
  });

  it('normalizes legacy nodes omitting kind to agent and parses subworkflow nodes & named exits', () => {
    const legacy = WorkflowNodeDefSchema.parse({
      id: 'n_legacy',
      title: 'Legacy',
      mode: 'manual',
      reentry: 'reuse',
      provider: 'codex',
      modelId: 'gpt-5.3-codex',
      sop: 'old format',
    });
    expect(isAgentWorkflowNode(legacy)).toBe(true);

    const subNode = WorkflowNodeDefSchema.parse({
      id: 'n_sub',
      kind: 'subworkflow',
      title: '研发内核',
      reentry: 'reuse',
      subTemplateId: 'wf_core',
      goalOverride: '只改 UI',
    });
    expect(isSubworkflowNode(subNode)).toBe(true);

    // Edge must specify exactly one of `to` or `targetExitId`
    expect(
      WorkflowEdgeDefSchema.safeParse({
        id: 'e_both',
        from: 'n_sub',
        to: 'n_next',
        targetExitId: 'exit_pass',
        label: 'invalid',
        maxTraversals: null,
        onLimitReached: 'pause',
      }).success,
    ).toBe(false);
    expect(
      WorkflowEdgeDefSchema.safeParse({
        id: 'e_none',
        from: 'n_sub',
        to: null,
        label: 'invalid',
        maxTraversals: null,
        onLimitReached: 'pause',
      }).success,
    ).toBe(false);
    expect(
      WorkflowEdgeDefSchema.parse({
        id: 'e_exit',
        from: 'n_impl',
        to: null,
        targetExitId: 'exit_pass',
        label: '审查通过',
        maxTraversals: null,
        onLimitReached: 'pause',
      }).targetExitId,
    ).toBe('exit_pass');

    // Enforce MAX_WORKFLOW_EXITS cap
    expect(
      WorkflowGraphSchema.safeParse({
        ...SAMPLE_GRAPH,
        exits: Array.from({ length: MAX_WORKFLOW_EXITS + 1 }, (_, i) => ({
          id: `exit_${i}`,
          label: `Exit ${i}`,
        })),
      }).success,
    ).toBe(false);
  });

  it('validates template-backed and ad-hoc draft WorkflowRunSchema states', () => {
    const adhocDraft = WorkflowRunSchema.parse({
      id: 'wfr_draft01',
      workspaceId: 'ws_01',
      templateId: null,
      seedSessionId: 'ses_seed01',
      name: '即兴工作流',
      goal: '完成截图优化',
      status: 'draft',
      currentNodeId: null,
      graph: SAMPLE_GRAPH,
      edgeTraversals: { e_1: 0, e_2: 0 },
      lastTraversedEdgeId: null,
      nodeStates: {
        n_plan: {
          status: 'done',
          round: 1,
          summary: '已定稿',
          artifactIds: ['art_01'],
          sessionIds: ['ses_seed01'],
        },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    });
    expect(adhocDraft.templateId).toBeNull();
    expect(adhocDraft.status).toBe('draft');

    const pausedLimit = WorkflowRunSchema.parse({
      ...adhocDraft,
      id: 'wfr_limit01',
      templateId: 'wf_dev01',
      status: 'paused_limit',
      currentNodeId: 'n_impl',
      limitEdgeId: 'e_2',
    });
    expect(pausedLimit.status).toBe('paused_limit');

    const noHandoff = WorkflowRunSchema.parse({
      ...pausedLimit,
      id: 'wfr_nh01',
      status: 'stopped_without_handoff',
      limitEdgeId: null,
    });
    expect(noHandoff.status).toBe('stopped_without_handoff');
  });

  it('validates workflow_run_ref turn item variant inside TurnItemSchema', () => {
    const parsed = TurnItemSchema.parse({
      id: 'wref_01',
      seq: 2,
      type: 'workflow_run_ref',
      runId: 'wfr_draft01',
    });
    expect(parsed.type).toBe('workflow_run_ref');

    expect(
      TurnItemSchema.safeParse({
        id: 'wref_bad',
        seq: 0,
        type: 'workflow_run_ref',
        runId: '',
      }).success,
    ).toBe(false);
  });

  it('parses workflow and workflow_run mention tokens cleanly', () => {
    const text = '参考 @[workflow:wf_dev01] 看看 @[workflow_run:wfr_01] 的进度';
    expect(extractMentionIds(text, 'workflow')).toEqual(['wf_dev01']);
    expect(extractMentionIds(text, 'workflow_run')).toEqual(['wfr_01']);
    expect(parseMentionSegments(text).filter((s) => s.type === 'mention')).toHaveLength(2);
  });

  it('validates HTTP workflow requests and all 4 WS workflow events', () => {
    const createReq = CreateWorkflowRunRequestSchema.parse({
      goal: '实现缓存清理',
      graph: SAMPLE_GRAPH,
      mode: 'draft',
    });
    expect(createReq.mode).toBe('draft');
    expect(createReq.attachmentIds).toEqual([]);

    const limitReq = ResolveWorkflowLimitRequestSchema.parse({
      action: 'branch',
      branchEdgeId: 'e_5',
    });
    expect(limitReq.action).toBe('branch');

    expect(PatchWorkflowRunRequestSchema.parse({ name: '  发布流程  ' }).name).toBe('发布流程');
    expect(PatchWorkflowRunRequestSchema.safeParse({ name: '   ' }).success).toBe(false);
    expect(PatchWorkflowRunRequestSchema.safeParse({ name: 'a'.repeat(101) }).success).toBe(false);

    const tpl = {
      id: 'wf_01',
      name: '标准研发流',
      description: '',
      graph: SAMPLE_GRAPH,
      createdAt: NOW,
      updatedAt: NOW,
    };
    const run = {
      id: 'wfr_01',
      workspaceId: 'ws_01',
      templateId: 'wf_01',
      seedSessionId: null,
      name: '标准研发流 #1',
      goal: 'goal',
      status: 'running',
      currentNodeId: 'n_plan',
      graph: SAMPLE_GRAPH,
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {},
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    };

    expect(
      ServerWsEventSchema.parse({ eventSeq: 1, type: 'workflow_template_upserted', template: tpl })
        .type,
    ).toBe('workflow_template_upserted');
    expect(
      ServerWsEventSchema.parse({ eventSeq: 2, type: 'workflow_template_deleted', templateId: 'wf_01' })
        .type,
    ).toBe('workflow_template_deleted');
    expect(
      ServerWsEventSchema.parse({ eventSeq: 3, type: 'workflow_run_upserted', run }).type,
    ).toBe('workflow_run_upserted');
    expect(
      ServerWsEventSchema.parse({ eventSeq: 5, type: 'workflow_runs_batch_upserted', runs: [run] })
        .type,
    ).toBe('workflow_runs_batch_upserted');
    expect(
      ServerWsEventSchema.parse({
        eventSeq: 4,
        type: 'workflow_run_deleted',
        runId: 'wfr_01',
        workspaceId: 'ws_01',
      }).type,
    ).toBe('workflow_run_deleted');
  });

  it('parses and formats workflow and workflow_run inline mention tokens alongside task mentions', () => {
    const text = `See ${serializeMentionToken('task', 'tsk_alpha')} with ${serializeMentionToken('workflow', 'wf_std01')} and ${serializeMentionToken('workflow_run', 'wfr_run01')}`;
    const segments = parseMentionSegments(text);
    const mentions = segments.filter((s) => s.type === 'mention');
    expect(mentions).toEqual([
      { type: 'mention', kind: 'task', id: 'tsk_alpha' },
      { type: 'mention', kind: 'workflow', id: 'wf_std01' },
      { type: 'mention', kind: 'workflow_run', id: 'wfr_run01' },
    ]);
    expect(extractMentionIds(text, 'workflow')).toEqual(['wf_std01']);
    expect(extractMentionIds(text, 'workflow_run')).toEqual(['wfr_run01']);
    expect(
      formatMentionsAsPlainText(text, (ref) =>
        ref.kind === 'workflow' ? '标准研发流' : ref.kind === 'workflow_run' ? '运行 #1' : undefined,
      ),
    ).toContain('标准研发流');
  });

  it('validates transition records, latest artifact fields, and summary/trail constants while staying backward compatible', () => {
    expect(MAX_WORKFLOW_NODE_SUMMARY_CHARS).toBe(6000);
    expect(MAX_RECENT_WORKFLOW_TRANSITIONS).toBe(12);

    const record = WorkflowTransitionRecordSchema.parse({
      seq: 1,
      fromNodeId: 'n_plan',
      toNodeId: 'n_impl',
      edgeId: 'e_1',
      edgeLabel: '定稿',
      fromRound: 1,
      at: NOW,
    });
    expect(record.seq).toBe(1);

    const runWithTrail = WorkflowRunSchema.parse({
      id: 'wfr_trail',
      workspaceId: 'ws_01',
      templateId: 'wf_dev01',
      seedSessionId: null,
      name: '标准研发流 #1',
      goal: 'goal',
      status: 'running',
      currentNodeId: 'n_impl',
      graph: SAMPLE_GRAPH,
      edgeTraversals: { e_1: 1, e_2: 0 },
      lastTraversedEdgeId: 'e_1',
      recentTransitions: [record],
      nodeStates: {
        n_plan: {
          status: 'done',
          round: 1,
          summary: 'done',
          artifactIds: ['art_old', 'art_latest'],
          latestArtifactIds: ['art_latest'],
          lastCompletedAt: NOW,
          lastEdgeId: 'e_1',
          sessionIds: ['ses_1'],
          seedSummarySource: 'explicit',
          seedSnapshotTurnSeq: 2,
        },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    });
    expect(runWithTrail.recentTransitions).toHaveLength(1);
    expect(runWithTrail.nodeStates.n_plan?.latestArtifactIds).toEqual(['art_latest']);
    expect(runWithTrail.nodeStates.n_plan?.seedSummarySource).toBe('explicit');
    expect(runWithTrail.nodeStates.n_plan?.seedSnapshotTurnSeq).toBe(2);

    // Over-cap transition array is rejected
    expect(
      WorkflowRunSchema.safeParse({
        ...runWithTrail,
        recentTransitions: Array.from({ length: MAX_RECENT_WORKFLOW_TRANSITIONS + 1 }, (_, i) => ({
          ...record,
          seq: i + 1,
        })),
      }).success,
    ).toBe(false);
  });
});
