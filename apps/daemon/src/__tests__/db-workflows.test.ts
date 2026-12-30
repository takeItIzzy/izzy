import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { WorkflowGraph, WorkflowRun } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { SessionRepo } from '../db/repos/sessionRepo';
import { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { validateHotGraphEdit, validateWorkflowGraph } from '../workflows/workflowGraphValidator';
import { appendRecentTransition, applyPauseLimit } from '../workflows/workflowStateMachine';

const NOW = 1_760_000_000_000;

function makeGraph(): WorkflowGraph {
  return {
    nodes: [
      { id: 'n_plan',
        kind: 'agent', title: '聊方案',
        mode: 'manual',
        reentry: 'reuse',
        provider: 'antigravity',
        modelId: 'gemini-3-pro',
        thinkingLevel: 'high',
        sop: '对齐方案',
      },
      { id: 'n_impl',
        kind: 'agent', title: '代码实现',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'codex',
        modelId: 'gpt-5.3-codex',
        thinkingLevel: 'high',
        sop: '实现并测试',
      },
      { id: 'n_review',
        kind: 'agent', title: 'Reviewer',
        mode: 'auto',
        reentry: 'new',
        provider: 'antigravity',
        modelId: 'claude-sonnet-4',
        thinkingLevel: 'high',
        sop: '独立评审',
      },
    ],
    edges: [
      {
        id: 'e_1',
        from: 'n_plan',
        to: 'n_impl',
        label: '定稿',
        maxTraversals: null,
        onLimitReached: 'pause',
      },
      {
        id: 'e_2',
        from: 'n_impl',
        to: 'n_review',
        label: '提交评审',
        maxTraversals: 2,
        onLimitReached: 'pause',
      },
    ],
  };
}

function seedWorkspaceAndSession(db: DaemonDatabase, wsId = 'ws_wf_1', sesId = 'ses_wf_1') {
  const wsRepo = new WorkspaceRepo(db);
  const sesRepo = new SessionRepo(db);
  wsRepo.insert({
    id: wsId,
    directoryId: null,
    primarySessionId: sesId,
    activeSessionId: sesId,
    title: 'Workflow DB Test',
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${wsId}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: NOW,
    createdAt: NOW,
  });
  sesRepo.insert({
    id: sesId,
    workspaceId: wsId,
    kind: 'primary',
    title: 'Main',
    provider: 'antigravity',
    providerLocked: false,
    modelId: 'gemini-3-pro',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 0,
    openedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });
  return { wsRepo, sesRepo };
}

describe('Workflow SQLite persistence, migration, recovery, and graph validation', () => {
  it('migrates legacy turn_items CHECK constraint to allow workflow_run_ref without losing rows', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-wf-mig-'));
    const dbPath = path.join(tmpDir, 'test.sqlite');
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        directory_id TEXT,
        primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        source_path TEXT NOT NULL,
        repo_root TEXT,
        default_ref TEXT,
        worktree_path TEXT,
        worktree_state TEXT NOT NULL,
        head_commit_sha TEXT,
        dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_locked INTEGER NOT NULL DEFAULT 0,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        provider_session_id TEXT,
        parent_session_id TEXT,
        fork_from_turn_id TEXT,
        anchor_id TEXT,
        workflow_node_run_id TEXT,
        status TEXT NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE turns (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        user_text TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        status TEXT NOT NULL,
        git_head_after TEXT,
        created_at INTEGER NOT NULL,
        completed_at INTEGER,
        UNIQUE (session_id, seq)
      );
      CREATE TABLE turn_items (
        id TEXT PRIMARY KEY,
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input', 'task_ref')),
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (turn_id, seq)
      );
      INSERT INTO workspaces (id, primary_session_id, title, kind, status, source_path, worktree_state, last_used_at, created_at)
        VALUES ('ws_1', 'ses_1', 'Legacy', 'scratch', 'active', '/tmp/legacy', 'none', 100, 100);
      INSERT INTO sessions (id, workspace_id, kind, title, provider, model_id, thinking_level, status, created_at, updated_at)
        VALUES ('ses_1', 'ws_1', 'primary', 'Main', 'codex', 'gpt-5.3-codex', 'high', 'idle', 100, 100);
      INSERT INTO turns (id, session_id, seq, user_text, provider, model_id, thinking_level, status, created_at)
        VALUES ('trn_1', 'ses_1', 1, 'hi', 'codex', 'gpt-5.3-codex', 'high', 'completed', 100);
      INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
        VALUES ('txt_1', 'trn_1', 0, 'assistant_text', '{"id":"txt_1","seq":0,"type":"assistant_text","text":"kept"}', 100, 100);
    `);
    raw.close();

    const db = new DaemonDatabase(dbPath);
    try {
      db.sqlite
        .prepare(
          `INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
           VALUES ('wref_1', 'trn_1', 1, 'workflow_run_ref', '{"id":"wref_1","seq":1,"type":"workflow_run_ref","runId":"wfr_1"}', 200, 200)`,
        )
        .run();
      const rows = db.sqlite
        .prepare('SELECT id, type FROM turn_items ORDER BY seq ASC')
        .all() as Array<{ id: string; type: string }>;
      expect(rows).toEqual([
        { id: 'txt_1', type: 'assistant_text' },
        { id: 'wref_1', type: 'workflow_run_ref' },
      ]);
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('supports CRUD, SET NULL on template delete, CASCADE on workspace delete, and findBySessionId', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const { wsRepo, sesRepo } = seedWorkspaceAndSession(db);
      const tplRepo = new WorkflowTemplateRepo(db);
      const runRepo = new WorkflowRunRepo(db);

      const tpl = tplRepo.insert({
        name: '标准研发流',
        description: '默认模板',
        graph: makeGraph(),
        now: NOW,
      });
      expect(tplRepo.count()).toBe(1);
      expect(tplRepo.findById(tpl.id)?.name).toBe('标准研发流');

      const updatedTpl = tplRepo.update(tpl.id, { name: '研发流 V2', updatedAt: NOW + 10 });
      expect(updatedTpl?.name).toBe('研发流 V2');

      const run = runRepo.insert({
        workspaceId: 'ws_wf_1',
        templateId: tpl.id,
        seedSessionId: 'ses_wf_1',
        parentRunId: null,
        parentNodeId: null,
        parentSessionId: null,
        depth: 0,
        roundInParent: null,
        completedExitId: null,
        name: '标准研发流 #1',
        goal: '实现工作流',
        status: 'running',
        currentNodeId: 'n_impl',
        graph: makeGraph(),
        edgeTraversals: { e_1: 1, e_2: 0 },
        lastTraversedEdgeId: 'e_1',
        nodeStates: {
          n_plan: { status: 'done', round: 1, summary: 'ok', artifactIds: [], sessionIds: ['ses_wf_1'] },
          n_impl: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: ['ses_node_2'] },
        },
        limitEdgeId: null,
        errorMessage: null,
        pendingQuestionPrompt: null,
        tabOpen: true,
        createdAt: NOW,
        updatedAt: NOW,
        completedAt: null,
      });

      sesRepo.insert({
        id: 'ses_node_2',
        workspaceId: 'ws_wf_1',
        kind: 'workflow_node',
        workflowNodeRunId: `${run.id}:n_impl`,
        title: '代码实现',
        provider: 'codex',
        providerLocked: true,
        modelId: 'gpt-5.3-codex',
        thinkingLevel: 'high',
        status: 'running',
        turnCount: 1,
        openedAt: NOW,
        createdAt: NOW,
        updatedAt: NOW,
      });

      const foundBySes = runRepo.findBySessionId('ses_node_2');
      expect(foundBySes?.run.id).toBe(run.id);
      expect(foundBySes?.nodeId).toBe('n_impl');
      expect(runRepo.findLatestByWorkspace('ws_wf_1')?.id).toBe(run.id);
      expect(runRepo.countByWorkspaceAndTemplate('ws_wf_1', tpl.id)).toBe(1);

      // Deleting template preserves the run with templateId = null
      expect(tplRepo.delete(tpl.id)).toBe(true);
      expect(runRepo.findById(run.id)?.templateId).toBeNull();

      // Deleting workspace cascades to workflow_runs
      wsRepo.deleteById('ws_wf_1');
      expect(runRepo.findById(run.id)).toBeNull();
    } finally {
      db.close();
    }
  });

  it('recovers running and prompt-waiting workflow runs to paused while preserving idle waiting_input on daemon restart', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-wf-rec-'));
    const dbPath = path.join(tmpDir, 'recover.sqlite');

    const db1 = new DaemonDatabase(dbPath);
    seedWorkspaceAndSession(db1, 'ws_r1', 'ses_r1');
    const runRepo1 = new WorkflowRunRepo(db1);
    const run = runRepo1.insert({
      workspaceId: 'ws_r1',
      templateId: null,
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: '重启恢复测试',
      goal: 'goal',
      status: 'running',
      currentNodeId: 'n_impl',
      graph: makeGraph(),
      edgeTraversals: { e_1: 1, e_2: 1 },
      lastTraversedEdgeId: 'e_1',
      nodeStates: {
        n_plan: { status: 'done', round: 1, summary: 'done', artifactIds: [], sessionIds: ['ses_r1'] },
        n_impl: { status: 'running', round: 2, summary: '', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: '需要确认方案？',
      tabOpen: true,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    });
    const waitingRun = runRepo1.insert({
      ...run,
      id: 'wfr_waiting',
      status: 'waiting_input',
      currentNodeId: 'n_plan',
      nodeStates: {
        n_plan: { status: 'waiting_input', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
      pendingQuestionPrompt: '等待选择',
    });
    const manualWaitingRun = runRepo1.insert({
      ...run,
      id: 'wfr_manual_waiting',
      status: 'waiting_input',
      currentNodeId: 'n_plan',
      nodeStates: {
        n_plan: { status: 'waiting_input', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
      pendingQuestionPrompt: null,
    });
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    try {
      const runRepo2 = new WorkflowRunRepo(db2);
      const recovered = runRepo2.findById(run.id)!;
      expect(recovered.status).toBe('paused');
      expect(recovered.pendingQuestionPrompt).toBeNull();
      expect(recovered.nodeStates.n_plan?.status).toBe('done');
      expect(recovered.nodeStates.n_impl?.status).toBe('waiting_input');
      expect(recovered.edgeTraversals).toEqual({ e_1: 1, e_2: 1 });

      const recoveredWaiting = runRepo2.findById(waitingRun.id)!;
      expect(recoveredWaiting.status).toBe('paused');
      expect(recoveredWaiting.pendingQuestionPrompt).toBeNull();
      expect(recoveredWaiting.nodeStates.n_plan?.status).toBe('waiting_input');

      const recoveredManualWaiting = runRepo2.findById(manualWaitingRun.id)!;
      expect(recoveredManualWaiting.status).toBe('waiting_input');
      expect(recoveredManualWaiting.pendingQuestionPrompt).toBeNull();
      expect(recoveredManualWaiting.nodeStates.n_plan?.status).toBe('waiting_input');
      expect(recoveredManualWaiting.updatedAt).toBe(NOW);
    } finally {
      db2.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('validates graph structure and enforces completed/active node immutability during hot edits', () => {
    const base = makeGraph();
    expect(validateWorkflowGraph(base).ok).toBe(true);

    expect(
      validateWorkflowGraph({
        ...base,
        nodes: [...base.nodes, base.nodes[0]!],
      }).ok,
    ).toBe(false);

    expect(
      validateWorkflowGraph({
        ...base,
        edges: [
          ...base.edges,
          { id: 'e_bad', from: 'n_impl', to: 'n_missing', label: '', maxTraversals: null, onLimitReached: 'pause' },
        ],
      }).ok,
    ).toBe(false);

    expect(
      validateWorkflowGraph({
        ...base,
        edges: [
          { id: 'e_loop', from: 'n_impl', to: 'n_impl', label: 'self', maxTraversals: null, onLimitReached: 'pause' },
        ],
      }).ok,
    ).toBe(false);

    const run: WorkflowRun = {
      id: 'wfr_hot',
      workspaceId: 'ws_1',
      templateId: null,
      seedSessionId: null,
      parentRunId: null,
      parentNodeId: null,
      parentSessionId: null,
      depth: 0,
      roundInParent: null,
      completedExitId: null,
      name: 'Hot Edit',
      goal: '',
      status: 'running',
      currentNodeId: 'n_impl',
      graph: base,
      edgeTraversals: { e_1: 1, e_2: 0 },
      lastTraversedEdgeId: 'e_1',
      nodeStates: {
        n_plan: { status: 'done', round: 1, summary: 'done', artifactIds: [], sessionIds: [] },
        n_impl: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
        n_review: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: true,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    };

    // Mutating completed node fails
    const mutatedDone = validateHotGraphEdit(run, {
      ...base,
      nodes: base.nodes.map((n) => (n.id === 'n_plan' ? { ...n, title: '改标题' } : n)),
    });
    expect(mutatedDone.ok).toBe(false);
    if (!mutatedDone.ok) expect(mutatedDone.code).toBe('WORKFLOW_NODE_IMMUTABLE');

    // Removing active node fails
    const removedActive = validateHotGraphEdit(run, {
      nodes: base.nodes.filter((n) => n.id !== 'n_impl'),
      edges: [],
    });
    expect(removedActive.ok).toBe(false);
    if (!removedActive.ok) expect(removedActive.code).toBe('WORKFLOW_NODE_IMMUTABLE');

    // Modifying pending node and adding new node/edge succeeds
    const validHotEdit = validateHotGraphEdit(run, {
      nodes: [
        ...base.nodes.map((n) => (n.id === 'n_review' ? { ...n, title: '独立评审' } : n)),
        { id: 'n_test',
          kind: 'agent', title: '回归测试',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-5.3-codex',
          thinkingLevel: 'high',
          sop: '跑全量测试',
        },
      ],
      edges: [
        ...base.edges,
        { id: 'e_3', from: 'n_review', to: 'n_test', label: '评审通过', maxTraversals: null, onLimitReached: 'pause' },
      ],
    });
    expect(validHotEdit.ok).toBe(true);
  });

  it('migrates legacy workflow_runs table to add recent_transitions_json and ring-buffers at 12 transitions', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-wf-trail-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.sqlite');
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY,
        directory_id TEXT,
        primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        source_path TEXT NOT NULL,
        repo_root TEXT,
        default_ref TEXT,
        worktree_path TEXT,
        worktree_state TEXT NOT NULL,
        head_commit_sha TEXT,
        dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0,
        last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        provider TEXT NOT NULL,
        provider_locked INTEGER NOT NULL DEFAULT 0,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        provider_session_id TEXT,
        parent_session_id TEXT,
        fork_from_turn_id TEXT,
        anchor_id TEXT,
        workflow_node_run_id TEXT,
        status TEXT NOT NULL,
        turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE workflow_templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        graph_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE workflow_runs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        template_id TEXT REFERENCES workflow_templates(id) ON DELETE SET NULL,
        seed_session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
        name TEXT NOT NULL,
        goal TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL,
        current_node_id TEXT,
        graph_json TEXT NOT NULL,
        edge_traversals_json TEXT NOT NULL DEFAULT '{}',
        last_traversed_edge_id TEXT,
        node_states_json TEXT NOT NULL DEFAULT '{}',
        limit_edge_id TEXT,
        error_message TEXT,
        pending_question_prompt TEXT,
        tab_open INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        completed_at INTEGER
      );
      INSERT INTO workspaces (id, primary_session_id, title, kind, status, source_path, worktree_state, last_used_at, created_at)
        VALUES ('ws_l1', 'ses_l1', 'Legacy WS', 'scratch', 'active', '/tmp/legacy-ws', 'none', 100, 100);
      INSERT INTO workflow_runs (id, workspace_id, name, goal, status, current_node_id, graph_json, created_at, updated_at)
        VALUES ('wfr_legacy', 'ws_l1', 'Old Run', 'goal', 'waiting_input', 'n_plan', '${JSON.stringify(makeGraph())}', 100, 100);
    `);
    raw.close();

    const db = new DaemonDatabase(dbPath);
    try {
      const repo = new WorkflowRunRepo(db);
      const migrated = repo.findById('wfr_legacy')!;
      expect(migrated.recentTransitions).toEqual([]);

      let trail = migrated.recentTransitions ?? [];
      for (let i = 1; i <= 15; i += 1) {
        trail = appendRecentTransition(trail, {
          fromNodeId: 'n_impl',
          toNodeId: 'n_review',
          edgeId: 'e_2',
          edgeLabel: `提交 #${i}`,
          fromRound: i,
          at: NOW + i,
        });
      }
      expect(trail).toHaveLength(12);
      expect(trail[0]?.seq).toBe(4);
      expect(trail.at(-1)?.seq).toBe(15);

      const paused = applyPauseLimit(
        { ...migrated, recentTransitions: trail },
        'n_impl',
        makeGraph().edges[1]!,
        'paused',
        ['art_round_15'],
        NOW + 20,
      );
      // Pause must not record a transition since the edge did not traverse
      expect(paused.recentTransitions).toHaveLength(12);
      expect(paused.nodeStates.n_impl?.latestArtifactIds).toEqual(['art_round_15']);
      repo.update(paused);

      const reloaded = repo.findById('wfr_legacy')!;
      expect(reloaded.recentTransitions).toHaveLength(12);
      expect(reloaded.recentTransitions?.[0]?.seq).toBe(4);
      expect(reloaded.recentTransitions?.at(-1)?.edgeLabel).toBe('提交 #15');
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
