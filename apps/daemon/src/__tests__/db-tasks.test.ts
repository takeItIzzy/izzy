import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TaskRepo } from '../db/repos/taskRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTmpDbPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-db-tasks-'));
  tempDirs.push(dir);
  return path.join(dir, 'izzy.db');
}

function seedWorkspace(wsRepo: WorkspaceRepo, sesRepo: SessionRepo, id: string, now: number): void {
  wsRepo.insert({
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `Workspace ${id}`,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  });
  sesRepo.insert({
    id: `ses_${id}`,
    workspaceId: id,
    kind: 'primary',
    title: '新会话',
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount: 0,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  });
}

describe('TaskRepo SQLite schema, indexes, migrations, and cascades', () => {
  it('supports CRUD, deduplicated M:N workspace links, and cascade deletes', () => {
    const db = new DaemonDatabase(':memory:');
    const wsRepo = new WorkspaceRepo(db);
    const sesRepo = new SessionRepo(db);
    const taskRepo = new TaskRepo(db);
    const now = 1700000000000;

    seedWorkspace(wsRepo, sesRepo, 'ws_1', now);
    seedWorkspace(wsRepo, sesRepo, 'ws_2', now);

    const task = taskRepo.create({
      title: '设计任务表',
      description: '单向关联工作区',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-25',
      workspaceIds: ['ws_1', 'ws_2', 'ws_1'],
      sortOrder: 1000,
      now,
    });

    expect(task.workspaceIds).toEqual(['ws_1', 'ws_2']);
    expect(taskRepo.listByWorkspace('ws_1')).toHaveLength(1);
    expect(taskRepo.listByWorkspace('ws_2')).toHaveLength(1);

    // Deleting a workspace cascades only its task_workspaces row
    db.sqlite.prepare('DELETE FROM workspaces WHERE id = ?').run('ws_1');
    const afterWsDelete = taskRepo.getById(task.id);
    expect(afterWsDelete?.workspaceIds).toEqual(['ws_2']);

    // Deleting the task cascades its remaining task_workspaces rows
    expect(taskRepo.delete(task.id)).toBe(true);
    const remainingLinks = db.sqlite
      .prepare('SELECT COUNT(*) AS count FROM task_workspaces WHERE task_id = ?')
      .get(task.id) as { count: number };
    expect(remainingLinks.count).toBe(0);
    db.close();
  });

  it('re-indexes sibling tasks when gap-1000 insertion collapses below 2', () => {
    const db = new DaemonDatabase(':memory:');
    const taskRepo = new TaskRepo(db);
    const now = 1700000000000;

    const a = taskRepo.create({
      title: 'A',
      description: '',
      status: 'todo',
      priority: 'none',
      dueDate: null,
      workspaceIds: [],
      sortOrder: 1,
      now,
    });
    const b = taskRepo.create({
      title: 'B',
      description: '',
      status: 'todo',
      priority: 'none',
      dueDate: null,
      workspaceIds: [],
      sortOrder: 2,
      now,
    });
    const c = taskRepo.create({
      title: 'C',
      description: '',
      status: 'todo',
      priority: 'none',
      dueDate: null,
      workspaceIds: [],
      sortOrder: 1000,
      now,
    });

    const moveRes = taskRepo.move(c.id, 'todo', 1, now + 10);
    expect(moveRes).not.toBeNull();
    expect(moveRes!.updatedTasks).toHaveLength(3);
    expect(moveRes!.updatedTasks.map((t) => t.id)).toEqual([a.id, c.id, b.id]);
    expect(moveRes!.updatedTasks.map((t) => t.sortOrder)).toEqual([1000, 2000, 3000]);
    db.close();
  });

  it('migrates legacy turn_items CHECK constraint to allow task_ref', () => {
    const dbPath = createTmpDbPath();
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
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
        workspace_id TEXT NOT NULL,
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
        session_id TEXT NOT NULL,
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
        type TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer', 'user_input')),
        payload_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        UNIQUE (turn_id, seq)
      );
    `);
    legacy.close();

    const migrated = new DaemonDatabase(dbPath);
    migrated.sqlite
      .prepare(
        `INSERT INTO turns (id, session_id, seq, user_text, provider, model_id, thinking_level, status, created_at)
         VALUES ('trn_1', 'ses_1', 1, 'hi', 'codex', 'm1', 'default', 'completed', 100)`,
      )
      .run();
    migrated.sqlite
      .prepare(
        `INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
         VALUES ('tref_1', 'trn_1', 1, 'task_ref', '{"taskId":"tsk_1","action":"created"}', 100, 100)`,
      )
      .run();
    const row = migrated.sqlite
      .prepare('SELECT type FROM turn_items WHERE id = ?')
      .get('tref_1') as { type: string };
    expect(row.type).toBe('task_ref');
    migrated.close();
  });

  it('uses partial and composite indexes for task hot queries', () => {
    const db = new DaemonDatabase(':memory:');
    const explain = (sql: string, ...params: string[]) =>
      (db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{ detail: string }>)
        .map((r) => r.detail)
        .join(' | ');

    expect(
      explain(
        `SELECT * FROM tasks WHERE archived_at IS NULL AND status = 'todo' ORDER BY sort_order ASC, updated_at DESC`,
      ),
    ).toContain('idx_tasks_active_status_sort');
    expect(
      explain(`SELECT * FROM tasks WHERE archived_at IS NOT NULL ORDER BY archived_at DESC`),
    ).toContain('idx_tasks_archived');
    expect(
      explain(
        `SELECT t.* FROM task_workspaces tw JOIN tasks t ON t.id = tw.task_id WHERE tw.workspace_id = ?`,
        'ws_1',
      ),
    ).toContain('idx_task_workspaces_workspace');
    db.close();
  });
});
