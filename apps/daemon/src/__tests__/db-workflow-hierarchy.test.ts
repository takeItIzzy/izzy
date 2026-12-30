import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isAgentWorkflowNode, type WorkflowGraph } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';

const NOW = 1_760_000_000_000;

function simpleGraph(): WorkflowGraph {
  return {
    nodes: [
      {
        id: 'n_1',
        kind: 'agent',
        title: 'Step 1',
        mode: 'auto',
        reentry: 'reuse',
        provider: 'codex',
        modelId: 'gpt-5.3-codex',
        thinkingLevel: 'high',
        sop: 'do work',
      },
    ],
    edges: [],
  };
}

function seedWorkspace(db: DaemonDatabase, wsId = 'ws_h1', sesId = 'ses_h1') {
  const wsRepo = new WorkspaceRepo(db);
  const sesRepo = new SessionRepo(db);
  wsRepo.insert({
    id: wsId,
    directoryId: null,
    primarySessionId: sesId,
    activeSessionId: sesId,
    title: 'Hierarchy DB',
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
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-5.3-codex',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 0,
    openedAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

describe('Workflow hierarchy SQLite migrations, recursive queries, and origin persistence', () => {
  it('migrates legacy workflow_runs & turns tables additively and normalizes nodes missing kind', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-wf-hier-mig-'));
    const dbPath = path.join(tmpDir, 'legacy.sqlite');
    const raw = new DatabaseSync(dbPath);
    const legacyGraphJson = JSON.stringify({
      nodes: [
        {
          id: 'n_old',
          title: 'Old Node',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-5.3-codex',
          thinkingLevel: 'high',
          sop: 'legacy',
        },
      ],
      edges: [],
    });
    raw.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, directory_id TEXT, primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, source_path TEXT NOT NULL,
        worktree_state TEXT NOT NULL, last_used_at INTEGER NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE TABLE workflow_templates (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
        graph_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE workflow_runs (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, template_id TEXT, seed_session_id TEXT,
        name TEXT NOT NULL, goal TEXT NOT NULL DEFAULT '', status TEXT NOT NULL,
        current_node_id TEXT, graph_json TEXT NOT NULL, edge_traversals_json TEXT NOT NULL DEFAULT '{}',
        last_traversed_edge_id TEXT, node_states_json TEXT NOT NULL DEFAULT '{}',
        limit_edge_id TEXT, error_message TEXT, pending_question_prompt TEXT,
        tab_open INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL, completed_at INTEGER
      );
      INSERT INTO workspaces VALUES ('ws_old', NULL, 'ses_old', 'Legacy', 'scratch', 'active', '/tmp/o', 'none', 100, 100);
      INSERT INTO workflow_templates VALUES ('wf_old', 'Legacy Tpl', '', '${legacyGraphJson}', 100, 100);
      INSERT INTO workflow_runs VALUES ('wfr_old', 'ws_old', 'wf_old', NULL, 'Legacy Run', '', 'paused', 'n_old', '${legacyGraphJson}', '{}', NULL, '{}', NULL, NULL, NULL, 1, 100, 100, NULL);
    `);
    raw.close();

    const db = new DaemonDatabase(dbPath);
    try {
      const tpl = new WorkflowTemplateRepo(db).findById('wf_old');
      const run = new WorkflowRunRepo(db).findById('wfr_old');
      expect(tpl?.graph.nodes[0] && isAgentWorkflowNode(tpl.graph.nodes[0])).toBe(true);
      expect(run?.graph.nodes[0] && isAgentWorkflowNode(run.graph.nodes[0])).toBe(true);
      expect(run?.parentRunId).toBeNull();
      expect(run?.depth).toBe(0);
      expect(run?.completedExitId).toBeNull();
    } finally {
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('queries parent children, recursive descendants up to 3 levels, and updates batches atomically', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      seedWorkspace(db);
      const repo = new WorkflowRunRepo(db);
      const root = repo.insert({
        id: 'wfr_root',
        workspaceId: 'ws_h1',
        templateId: null,
        seedSessionId: null,
        name: 'Root',
        goal: 'g',
        status: 'running',
        currentNodeId: 'n_1',
        graph: simpleGraph(),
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
      });
      const child = repo.insert({
        id: 'wfr_child',
        workspaceId: 'ws_h1',
        templateId: null,
        seedSessionId: null,
        parentRunId: root.id,
        parentNodeId: 'n_1',
        depth: 1,
        roundInParent: 1,
        name: 'Child',
        goal: 'g',
        status: 'running',
        currentNodeId: 'n_1',
        graph: simpleGraph(),
        edgeTraversals: {},
        lastTraversedEdgeId: null,
        nodeStates: {},
        limitEdgeId: null,
        errorMessage: null,
        pendingQuestionPrompt: null,
        tabOpen: false,
        createdAt: NOW + 1,
        updatedAt: NOW + 1,
        completedAt: null,
      });
      const grand = repo.insert({
        id: 'wfr_grand',
        workspaceId: 'ws_h1',
        templateId: null,
        seedSessionId: null,
        parentRunId: child.id,
        parentNodeId: 'n_1',
        depth: 2,
        roundInParent: 1,
        name: 'Grandchild',
        goal: 'g',
        status: 'running',
        currentNodeId: 'n_1',
        graph: simpleGraph(),
        edgeTraversals: {},
        lastTraversedEdgeId: null,
        nodeStates: {},
        limitEdgeId: null,
        errorMessage: null,
        pendingQuestionPrompt: null,
        tabOpen: false,
        createdAt: NOW + 2,
        updatedAt: NOW + 2,
        completedAt: null,
      });

      expect(repo.listByParentRunId(root.id).map((r) => r.id)).toEqual([child.id]);
      expect(repo.listDescendants(root.id).map((r) => r.id)).toEqual([child.id, grand.id]);
      expect(repo.findLatestByWorkspace('ws_h1')?.id).toBe(root.id);

      repo.updateBatch([
        { ...root, status: 'paused', updatedAt: NOW + 10 },
        { ...child, status: 'paused', updatedAt: NOW + 10 },
        { ...grand, status: 'paused', updatedAt: NOW + 10 },
      ]);
      expect(repo.findByIds([root.id, child.id, grand.id]).get(grand.id)?.status).toBe('paused');
    } finally {
      db.close();
    }
  });

  it('preserves waiting_subworkflow and waitingSubworkflowRunId across daemon restarts', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-wf-susp-rec-'));
    const dbPath = path.join(tmpDir, 'suspend.sqlite');
    const db1 = new DaemonDatabase(dbPath);
    seedWorkspace(db1, 'ws_s', 'ses_s');
    const repo1 = new WorkflowRunRepo(db1);
    const parent = repo1.insert({
      id: 'wfr_parent',
      workspaceId: 'ws_s',
      templateId: null,
      seedSessionId: null,
      name: 'Parent',
      goal: 'g',
      status: 'running',
      currentNodeId: 'n_1',
      graph: simpleGraph(),
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n_1: {
          status: 'waiting_subworkflow',
          round: 1,
          summary: '',
          artifactIds: [],
          sessionIds: ['ses_s'],
          dispatchedChildRunIds: ['wfr_sub'],
          waitingSubworkflowRunId: 'wfr_sub',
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
    repo1.insert({
      id: 'wfr_sub',
      workspaceId: 'ws_s',
      templateId: null,
      seedSessionId: null,
      parentRunId: parent.id,
      parentNodeId: 'n_1',
      parentSessionId: 'ses_s',
      depth: 1,
      name: 'Sub',
      goal: 'g',
      status: 'running',
      currentNodeId: 'n_1',
      graph: simpleGraph(),
      edgeTraversals: {},
      lastTraversedEdgeId: null,
      nodeStates: {
        n_1: { status: 'running', round: 1, summary: '', artifactIds: [], sessionIds: [] },
      },
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: false,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
    });
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    try {
      const recovered = new WorkflowRunRepo(db2).findById('wfr_parent')!;
      expect(recovered.status).toBe('paused');
      expect(recovered.nodeStates.n_1?.status).toBe('waiting_subworkflow');
      expect(recovered.nodeStates.n_1?.waitingSubworkflowRunId).toBe('wfr_sub');
    } finally {
      db2.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('persists structured MessageOrigin in turns.origin_json', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      seedWorkspace(db, 'ws_o', 'ses_o');
      const turnRepo = new TurnRepo(db);
      turnRepo.insertTurn({
        id: 'trn_origin',
        sessionId: 'ses_o',
        seq: 1,
        userText: 'wakeup',
        userAttachments: [],
        origin: {
          kind: 'subworkflow_wakeup',
          label: '前端三步',
          childRunId: 'wfr_child',
          childRunName: '前端三步',
          completedExitId: 'exit_pass',
          outcome: 'completed',
        },
        provider: 'codex',
        modelId: 'gpt-5.3-codex',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: NOW,
      });
      const loaded = turnRepo.findById('trn_origin');
      expect(loaded?.origin).toEqual({
        kind: 'subworkflow_wakeup',
        label: '前端三步',
        childRunId: 'wfr_child',
        childRunName: '前端三步',
        completedExitId: 'exit_pass',
        outcome: 'completed',
      });
    } finally {
      db.close();
    }
  });
});
