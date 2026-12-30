import type { Turn, WorkflowGraph, WorkflowRun } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import type { TurnRepo } from '../db/repos/turnRepo';
import { extractLatestTurnSummary } from '../workflows/workflowDraftOps';
import {
  buildParentToChildKickoffMessage,
  buildSubworkflowWakeupMessage,
  buildWorkflowNodeKickoffMessage,
  buildWorkflowNodeSystemPrompt,
  type WorkflowPromptArtifact,
} from '../workflows/workflowPromptBuilder';
import { MAX_RUN_CONTEXT_CHARS } from '../workflows/workflowContextAssembler';
import { applyTurnSettledToRun } from '../workflows/workflowRunSync';

function makeGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: 'n_plan',
        kind: 'agent', title: '方案讨论',
        mode: 'manual',
        reentry: 'reuse',
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro-orch',
        thinkingLevel: 'high',
        sop: 'plan',
      },
      { id: 'n_impl',
        kind: 'agent', title: '代码实现',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        sop: 'impl',
      },
      { id: 'n_review',
        kind: 'agent', title: '独立审查',
        mode: 'auto',
        reentry: 'new',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4-6',
        thinkingLevel: 'high',
        sop: 'review',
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
      {
        id: 'e_impl_review',
        from: 'n_impl',
        to: 'n_review',
        label: '提交审查',
        maxTraversals: null,
        onLimitReached: 'pause',
      },
      {
        id: 'e_review_fix',
        from: 'n_review',
        to: 'n_impl',
        label: '打回修复',
        maxTraversals: 5,
        onLimitReached: 'pause',
      },
    ],
  };
}

function makeRun(overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  const now = 1_760_000_000_000;
  return {
    id: 'wfr_ctx_1',
    workspaceId: 'ws_1',
    templateId: 'wf_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Test Flow #1',
    goal: 'Ship workflow improvements',
    status: 'running',
    currentNodeId: 'n_review',
    graph: makeGraph(),
    edgeTraversals: { e_plan_impl: 1, e_impl_review: 2, e_review_fix: 1 },
    lastTraversedEdgeId: 'e_impl_review',
    nodeStates: {
      n_plan: {
        status: 'done',
        round: 1,
        summary: '已锁定决策：1) 不新增 DB 表 2) 产物带路径',
        artifactIds: ['art_plan'],
        sessionIds: ['ses_plan_1'],
      },
      n_impl: {
        status: 'done',
        round: 2,
        summary: '已修复 R1 两个 P1 并更新 PR',
        artifactIds: ['art_diff'],
        sessionIds: ['ses_impl_1'],
      },
      n_review: {
        status: 'running',
        round: 2,
        summary: 'R1 发现 2 个 P1：路径缺失、截断过短',
        artifactIds: ['art_r1'],
        sessionIds: ['ses_rev_1', 'ses_rev_2'],
      },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    ...overrides,
  };
}

const ART_PLAN: WorkflowPromptArtifact = {
  id: 'art_plan',
  title: 'spec.md',
  kind: 'markdown',
  sourcePath: '/tmp/brain/spec.md',
  snapshotPath: '/izzy/artifacts/art_plan.md',
};

const ART_DIFF: WorkflowPromptArtifact = {
  id: 'art_diff',
  title: 'patch-notes.md',
  kind: 'markdown',
  snapshotPath: '/izzy/artifacts/art_diff.md',
};

const ART_R1: WorkflowPromptArtifact = {
  id: 'art_r1',
  title: 'review-r1.md',
  kind: 'markdown',
  sourcePath: '/tmp/brain/review-r1.md',
};

describe('workflowPromptBuilder & summary retention', () => {
  it('formats artifact lines with sourcePath and falls back to snapshotPath', () => {
    const graph: WorkflowGraph = {
      nodes: makeGraph().nodes.slice(0, 2),
      edges: [makeGraph().edges[0]!],
    };
    const run = makeRun({
      graph,
      currentNodeId: 'n_impl',
      nodeStates: {
        n_plan: {
          status: 'done',
          round: 1,
          summary: 'Plan finalized',
          artifactIds: ['art_plan', 'art_diff'],
          sessionIds: ['ses_plan_1'],
        },
        n_impl: {
          status: 'running',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_impl_1'],
        },
      },
    });

    const text = buildWorkflowNodeKickoffMessage({
      run,
      node: graph.nodes[1]!,
      fromNode: graph.nodes[0]!,
      edge: graph.edges[0]!,
      handoffSummary: 'Plan finalized',
      handoffArtifacts: [ART_PLAN, ART_DIFF],
      workspaceArtifacts: [ART_PLAN, ART_DIFF],
    });

    expect(text).toContain('session: ses_plan_1');
    expect(text).toContain('- spec.md (art_plan, markdown) — /tmp/brain/spec.md');
    expect(text).toContain('- patch-notes.md (art_diff, markdown) — /izzy/artifacts/art_diff.md');
    // 2-node handoff must not duplicate fromNode inside [Workflow Run Context]
    expect(text).not.toContain('[Workflow Run Context]');
  });

  it('includes prior completed nodes and prior round record for reentry=new nodes, but omits self prior turns for reentry=reuse', () => {
    const run = makeRun();
    const reviewMsg = buildWorkflowNodeKickoffMessage({
      run,
      node: run.graph.nodes[2]!,
      fromNode: run.graph.nodes[1]!,
      fromSessionId: 'ses_impl_1',
      edge: run.graph.edges[1]!,
      handoffSummary: '已修复 R1 两个 P1 并更新 PR',
      handoffArtifacts: [ART_DIFF],
      workspaceArtifacts: [ART_PLAN, ART_DIFF, ART_R1],
    });

    expect(reviewMsg).toContain('[Workflow Run Context]');
    expect(reviewMsg).toContain('方案讨论 (id=n_plan, round=1, session=ses_plan_1)');
    expect(reviewMsg).toContain('已锁定决策：1) 不新增 DB 表 2) 产物带路径');
    expect(reviewMsg).toContain('- spec.md (art_plan, markdown) — /tmp/brain/spec.md');
    expect(reviewMsg).toContain('本节点上一轮记录 (id=n_review, session=ses_rev_1)');
    expect(reviewMsg).toContain('R1 发现 2 个 P1：路径缺失、截断过短');
    expect(reviewMsg).toContain('- review-r1.md (art_r1, markdown) — /tmp/brain/review-r1.md');

    const implMsg = buildWorkflowNodeKickoffMessage({
      run: { ...run, currentNodeId: 'n_impl' },
      node: run.graph.nodes[1]!,
      fromNode: run.graph.nodes[2]!,
      fromSessionId: 'ses_rev_2',
      edge: run.graph.edges[2]!,
      handoffSummary: '还有 1 个边界问题',
      workspaceArtifacts: [ART_PLAN, ART_DIFF, ART_R1],
    });

    expect(implMsg).toContain('方案讨论 (id=n_plan, round=1, session=ses_plan_1)');
    expect(implMsg).not.toContain('本节点上一轮记录');
  });

  it('bounds long upstream summaries and hints read_session', () => {
    const longPlan = '决策详情'.repeat(300);
    const run = makeRun({
      nodeStates: {
        ...makeRun().nodeStates,
        n_plan: {
          status: 'done',
          round: 1,
          summary: longPlan,
          artifactIds: [],
          sessionIds: ['ses_plan_long'],
        },
      },
    });

    const msg = buildWorkflowNodeKickoffMessage({
      run,
      node: run.graph.nodes[2]!,
      fromNode: run.graph.nodes[1]!,
      edge: run.graph.edges[1]!,
      handoffSummary: 'ok',
    });

    expect(msg).toContain('read_session("ses_plan_long")');
    expect(msg.length).toBeLessThan(longPlan.length + 600);
  });

  it('retains up to 6000 chars in extractLatestTurnSummary (last non-empty bubble) and applyTurnSettledToRun', () => {
    const longText = 'A'.repeat(6500);
    const mockTurn: Turn = {
      id: 'trn_1',
      sessionId: 'ses_plan_1',
      seq: 1,
      userText: 'plan',
      userAttachments: [],
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro-orch',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        { id: 'it_0', seq: 1, type: 'assistant_text', text: 'Interim progress update' },
        { id: 'it_1', seq: 2, type: 'assistant_text', text: longText },
      ],
      createdAt: 100,
    };
    const fakeTurnRepo = {
      listBySessionCursor: () => ({ turns: [mockTurn], hasMore: false }),
    } as unknown as TurnRepo;
    const extracted = extractLatestTurnSummary(fakeTurnRepo, 'ses_plan_1');
    expect(extracted).toHaveLength(6000);
    expect(extracted.startsWith('AAA')).toBe(true);

    const run = makeRun({
      currentNodeId: 'n_plan',
      status: 'running',
      nodeStates: {
        ...makeRun().nodeStates,
        n_plan: {
          status: 'running',
          round: 1,
          summary: '旧一轮摘要',
          artifactIds: [],
          sessionIds: ['ses_plan_1'],
        },
      },
    });
    const updated = applyTurnSettledToRun({
      run,
      nodeId: 'n_plan',
      finalStatus: 'completed',
      replySummary: 'B'.repeat(6500),
      artifactIds: [],
      hasPendingUserInput: false,
      now: 1_760_000_001_000,
    })!;
    expect(updated.nodeStates.n_plan?.summary).toHaveLength(6000);
    expect(updated.nodeStates.n_plan?.summary.startsWith('BBB')).toBe(true);

    const failedEmpty = applyTurnSettledToRun({
      run: updated,
      nodeId: 'n_plan',
      finalStatus: 'failed',
      replySummary: '',
      artifactIds: [],
      errorMessage: 'boom',
      hasPendingUserInput: false,
      now: 1_760_000_002_000,
    })!;
    expect(failedEmpty.nodeStates.n_plan?.summary).toHaveLength(6000);
  });

  it('guides auto and human nodes with reentry, summary cap, artifactPaths, and paused_limit rules', () => {
    const run = makeRun();
    const humanPrompt = buildWorkflowNodeSystemPrompt(run, run.graph.nodes[0]!);
    const autoPrompt = buildWorkflowNodeSystemPrompt(run, run.graph.nodes[1]!);

    expect(humanPrompt).toContain('- reentry: reuse');
    expect(humanPrompt).toContain('6000 chars');
    expect(humanPrompt).toContain('artifactPaths');
    expect(humanPrompt).toContain('Do NOT call "complete_workflow_node"');
    expect(humanPrompt).toContain('paused_limit');
    expect(autoPrompt).toContain('- reentry: reuse');
    expect(autoPrompt).toContain('6000 chars');
    expect(autoPrompt).toContain('artifactPaths');
    expect(autoPrompt).toContain('/tmp');
    expect(autoPrompt).toContain('optional artifactIds');
    expect(autoPrompt).toContain('send_to_session');
  });

  it('prevents an anchor node with 28 legacy artifacts from starving prior review, UAT, or verify context', () => {
    const base = 1_760_000_000_000;
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n_design', kind: 'agent', title: '方案设计', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_dev', kind: 'agent', title: '开发实现', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_review', kind: 'agent', title: '独立审查', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_verify', kind: 'agent', title: 'Dev回归', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_uat', kind: 'agent', title: 'UAT验收', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
      ],
      edges: [
        { id: 'e_d_dev', from: 'n_design', to: 'n_dev', label: '定稿', maxTraversals: null, onLimitReached: 'pause' },
        { id: 'e_dev_rev', from: 'n_dev', to: 'n_review', label: '提交审查', maxTraversals: null, onLimitReached: 'pause' },
        { id: 'e_uat_dev', from: 'n_uat', to: 'n_dev', label: '回退开发', maxTraversals: null, onLimitReached: 'pause' },
      ],
    };

    const legacyImages: WorkflowPromptArtifact[] = Array.from({ length: 25 }, (_, i) => ({
      id: `art_img_${i}`,
      title: `v5_debug_${i}.png`,
      kind: 'image',
      sourcePath: `/tmp/brain/v5_debug_${i}.png`,
      updatedAt: base + i * 10,
      createdAt: base + i * 10,
    }));
    const designDocs: WorkflowPromptArtifact[] = [
      { id: 'art_doc_1', title: 'studio-design-spec.md', kind: 'markdown', sourcePath: '/tmp/design.md', updatedAt: base + 1, createdAt: base + 1 },
      { id: 'art_doc_2', title: 'journey-map.html', kind: 'html', sourcePath: '/tmp/journey.html', updatedAt: base + 2, createdAt: base + 2 },
      { id: 'art_doc_3', title: 'exceptions.html', kind: 'html', sourcePath: '/tmp/exceptions.html', updatedAt: base + 3, createdAt: base + 3 },
    ];
    const uatSpec: WorkflowPromptArtifact = {
      id: 'art_uat_spec',
      title: 'uat-r6-spec.md',
      kind: 'markdown',
      sourcePath: '/tmp/uat-r6-spec.md',
      updatedAt: base + 5000,
    };
    const prevReviewDoc: WorkflowPromptArtifact = {
      id: 'art_rev_15',
      title: 'review-round-15.md',
      kind: 'markdown',
      sourcePath: '/tmp/review-round-15.md',
      updatedAt: base + 4000,
    };

    const run = makeRun({
      graph,
      currentNodeId: 'n_review',
      recentTransitions: [
        { seq: 1, fromNodeId: 'n_uat', toNodeId: 'n_dev', edgeId: 'e_uat_dev', edgeLabel: '回退开发', fromRound: 6, at: base + 5000 },
        { seq: 2, fromNodeId: 'n_dev', toNodeId: 'n_review', edgeId: 'e_dev_rev', edgeLabel: '提交审查', fromRound: 16, at: base + 6000 },
      ],
      nodeStates: {
        n_design: {
          status: 'done',
          round: 1,
          summary: '设计已定稿。'.repeat(200),
          artifactIds: [...legacyImages.map((a) => a.id), ...designDocs.map((a) => a.id)],
          lastCompletedAt: base + 100,
          sessionIds: ['ses_design'],
        },
        n_dev: {
          status: 'done',
          round: 16,
          summary: 'Dev R16 updated',
          artifactIds: [],
          lastCompletedAt: base + 6000,
          sessionIds: ['ses_dev'],
        },
        n_review: {
          status: 'running',
          round: 16,
          summary: 'R15 P1: check analytics',
          artifactIds: ['art_rev_15'],
          latestArtifactIds: ['art_rev_15'],
          lastCompletedAt: base + 4000,
          sessionIds: ['ses_rev_15', 'ses_rev_16'],
        },
        n_verify: {
          status: 'done',
          round: 6,
          summary: 'Dev verify R6 passed 45/45',
          artifactIds: [],
          lastCompletedAt: base + 3000,
          sessionIds: ['ses_verify'],
        },
        n_uat: {
          status: 'done',
          round: 6,
          summary: 'UAT R6 locked analytics design',
          artifactIds: ['art_uat_spec'],
          latestArtifactIds: ['art_uat_spec'],
          lastCompletedAt: base + 5000,
          sessionIds: ['ses_uat'],
        },
      },
    });

    const msg = buildWorkflowNodeKickoffMessage({
      run,
      node: graph.nodes[2]!,
      fromNode: graph.nodes[1]!,
      fromSessionId: 'ses_dev',
      edge: graph.edges[1]!,
      handoffSummary: 'R16 PR updated',
      workspaceArtifacts: [...legacyImages, ...designDocs, uatSpec, prevReviewDoc],
    });

    const ctxSection = msg.slice(msg.indexOf('[Workflow Run Context]'), msg.indexOf('请基于以上交接内容'));
    expect(ctxSection.length).toBeLessThanOrEqual(MAX_RUN_CONTEXT_CHARS + 40);
    expect(ctxSection).toContain('最近流转: n_uat(R6) --[回退开发]--> n_dev(R16) --[提交审查]--> n_review(R16)');

    // Priority #1: own prior review record comes BEFORE n_design and n_uat
    const idxSelf = ctxSection.indexOf('本节点上一轮记录 (id=n_review, session=ses_rev_15)');
    const idxUat = ctxSection.indexOf('UAT验收 (id=n_uat, round=6');
    const idxDesign = ctxSection.indexOf('方案设计 (id=n_design, round=1');
    expect(idxSelf).toBeGreaterThan(-1);
    expect(idxUat).toBeGreaterThan(idxSelf);
    expect(idxDesign).toBeGreaterThan(idxSelf);
    expect(ctxSection).toContain('uat-r6-spec.md');
    expect(ctxSection).toContain('studio-design-spec.md');
    expect(ctxSection).toContain('Dev回归 (id=n_verify, round=6');
    expect(ctxSection).toContain('more artifacts');
    // Legacy doc prioritization keeps all 3 docs ahead of 25 bulk debug images
    expect(ctxSection).not.toContain('v5_debug_0.png');
  });

  it('folds unchanged nodes for reentry=reuse Round >= 2 and keeps updated nodes in full', () => {
    const base = 1_760_000_000_000;
    const graph: WorkflowGraph = {
      nodes: [
        { id: 'n_design', kind: 'agent', title: '方案设计', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_dev', kind: 'agent', title: '开发实现', mode: 'auto', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_review', kind: 'agent', title: '审查', mode: 'auto', reentry: 'new', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
        { id: 'n_uat', kind: 'agent', title: 'UAT', mode: 'manual', reentry: 'reuse', provider: 'antigravity', modelId: 'm', thinkingLevel: 'high', sop: 's' },
      ],
      edges: [
        { id: 'e_rev_dev', from: 'n_review', to: 'n_dev', label: '修复', maxTraversals: null, onLimitReached: 'pause' },
      ],
    };

    const run = makeRun({
      graph,
      currentNodeId: 'n_dev',
      nodeStates: {
        n_design: { status: 'done', round: 1, summary: 'OLD_DESIGN_BODY', artifactIds: ['art_plan'], lastCompletedAt: base + 100, sessionIds: ['ses_d'] },
        n_dev: { status: 'running', round: 3, summary: 'dev r2', artifactIds: [], lastCompletedAt: base + 500, sessionIds: ['ses_dev'] },
        n_review: { status: 'done', round: 2, summary: 'rev r2', artifactIds: [], lastCompletedAt: base + 900, sessionIds: ['ses_r2'] },
        n_uat: { status: 'done', round: 1, summary: 'NEW_UAT_BODY', artifactIds: [], lastCompletedAt: base + 800, sessionIds: ['ses_u'] },
      },
    });

    const msg = buildWorkflowNodeKickoffMessage({
      run,
      node: graph.nodes[1]!,
      fromNode: graph.nodes[2]!,
      edge: graph.edges[0]!,
      handoffSummary: 'Fix P1',
      workspaceArtifacts: [ART_PLAN],
    });

    expect(msg).not.toContain('OLD_DESIGN_BODY');
    expect(msg).toContain('方案设计 (id=n_design, round=1, session=ses_d), artifacts=1 [无新增更新');
    expect(msg).toContain('NEW_UAT_BODY');
  });

  it('degrades tail nodes to 1-line compact indexes instead of dropping them when exceeding global budget', () => {
    const nodes: WorkflowGraph['nodes'] = Array.from({ length: 12 }, (_, i) => ({
      id: `n_${i}`,
      kind: 'agent' as const,
      title: `Node ${i}`,
      mode: 'auto' as const,
      reentry: 'new' as const,
      provider: 'antigravity' as const,
      modelId: 'm',
      thinkingLevel: 'high' as const,
      sop: 's',
    }));
    const nodeStates: WorkflowRun['nodeStates'] = {};
    const workspaceArtifacts: WorkflowPromptArtifact[] = [];
    for (let i = 0; i < 12; i += 1) {
      const artId = `art_node_${i}`;
      workspaceArtifacts.push({
        id: artId,
        title: `report-round-${i}.md`,
        kind: 'markdown',
        sourcePath: `/tmp/long-directory-path-for-node-artifacts/report-round-${i}.md`,
        updatedAt: 1_000 + i * 100,
      });
      nodeStates[`n_${i}`] = {
        status: i < 11 ? 'done' : 'running',
        round: 1,
        summary: `S${i}: ` + '详'.repeat(600),
        artifactIds: [artId],
        latestArtifactIds: [artId],
        lastCompletedAt: 1_000 + i * 100,
        sessionIds: [`ses_${i}`],
      };
    }
    const run = makeRun({
      graph: { nodes, edges: [{ id: 'e_last', from: 'n_10', to: 'n_11', label: 'go', maxTraversals: null, onLimitReached: 'pause' }] },
      currentNodeId: 'n_11',
      nodeStates,
    });
    const msg = buildWorkflowNodeKickoffMessage({
      run,
      node: nodes[11]!,
      fromNode: nodes[10]!,
      edge: run.graph.edges[0]!,
      handoffSummary: 'go',
      workspaceArtifacts,
    });
    const ctxSection = msg.slice(msg.indexOf('[Workflow Run Context]'), msg.indexOf('请基于以上交接内容'));
    expect(ctxSection.length).toBeLessThanOrEqual(MAX_RUN_CONTEXT_CHARS + 40);
    for (let i = 0; i <= 9; i += 1) {
      expect(ctxSection).toContain(`id=n_${i}`);
    }
    expect(ctxSection).toContain('已折叠，可用 workflow_inspect / read_session 按需查看');
  });

  it('preserves Form B summaries > 600 chars and includes artifact ID/kind/path in Form A wakeup messages', () => {
    const run = makeRun();
    const longSummary = '子工作流交接明细-'.repeat(120); // > 1000 chars
    const childMsg = buildParentToChildKickoffMessage({
      childRun: { ...run, id: 'wfr_child', depth: 1, goal: 'Sub goal' },
      entryNode: run.graph.nodes[0]!,
      parentRun: run,
      fromNode: run.graph.nodes[1]!,
      handoffSummary: longSummary,
      handoffArtifacts: [ART_PLAN],
    });
    expect(childMsg).toContain(longSummary);
    expect(childMsg).toContain('/tmp/brain/spec.md');

    const wakeup = buildSubworkflowWakeupMessage({
      childRun: { ...run, id: 'wfr_child', name: '子流程' },
      outcome: 'completed',
      summary: '已完成子流程验证',
      artifacts: [ART_PLAN, ART_DIFF],
    });
    expect(wakeup).toContain('- spec.md (art_plan, markdown) — /tmp/brain/spec.md');
    expect(wakeup).toContain('- patch-notes.md (art_diff, markdown) — /izzy/artifacts/art_diff.md');
  });
});
