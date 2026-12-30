import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Session, Turn, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { DirectoryRepo } from '../db/repos/directoryRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';

function explainPlan(db: DaemonDatabase, sql: string, ...params: (string | number)[]): string {
  const rows = db.sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...params) as Array<{
    detail?: string;
  }>;
  return rows.map((r) => r.detail ?? '').join(' | ');
}

describe('DaemonDatabase & Repos', () => {
  it('uses covering indexes on hot queries (no full-table SCAN)', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const p1 = explainPlan(
        db,
        "SELECT id FROM workspaces WHERE status = 'active' AND worktree_state = 'active' ORDER BY last_used_at ASC",
      );
      expect(p1).toMatch(/USING.*INDEX.*idx_workspaces_active_wt_lru/i);

      const p2 = explainPlan(
        db,
        "SELECT id FROM workspaces WHERE directory_id = ? AND status = 'active'",
        'dir_1',
      );
      expect(p2).toMatch(/USING.*INDEX.*idx_workspaces_directory/i);

      const p3 = explainPlan(
        db,
        'SELECT id FROM turns WHERE session_id = ? ORDER BY seq DESC LIMIT 50',
        'ses_1',
      );
      expect(p3).toMatch(/USING.*INDEX.*idx_turns_session_seq/i);

      const p4 = explainPlan(
        db,
        'SELECT id FROM turn_items WHERE turn_id = ? ORDER BY seq ASC',
        'trn_1',
      );
      expect(p4).toMatch(/USING.*INDEX.*idx_turn_items_turn_seq/i);

      const p5 = explainPlan(
        db,
        'SELECT id FROM artifacts WHERE workspace_id = ? ORDER BY updated_at DESC',
        'ws_1',
      );
      expect(p5).toMatch(/USING.*INDEX.*idx_artifacts_workspace_updated/i);
    } finally {
      db.close();
    }
  });

  it('recovers stale running turns and sessions upon restart', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-db-recover-'));
    const dbPath = path.join(tmpDir, 'izzy.db');
    const now = Date.now();

    const db1 = new DaemonDatabase(dbPath);
    const dirRepo = new DirectoryRepo(db1);
    const wsRepo = new WorkspaceRepo(db1);
    const sesRepo = new SessionRepo(db1);
    const turnRepo = new TurnRepo(db1);

    dirRepo.insert({
      id: 'dir_1',
      name: 'repo',
      path: '/tmp/repo',
      kind: 'dir',
      collapsed: false,
      createdAt: now,
    });
    wsRepo.insert({
      id: 'ws_1',
      directoryId: 'dir_1',
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'Test',
      kind: 'dir',
      status: 'active',
      sourcePath: '/tmp/repo',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: now,
      createdAt: now,
    });
    sesRepo.insert({
      id: 'ses_1',
      workspaceId: 'ws_1',
      kind: 'primary',
      title: 'Test',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    turnRepo.insertTurn({
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: 'hi',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: now,
    });
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    try {
      const recoveredSes = new SessionRepo(db2).findById('ses_1');
      const recoveredTurns = new TurnRepo(db2).listBySessionCursor('ses_1').turns;
      expect(recoveredSes?.status).toBe('idle');
      expect(recoveredTurns[0]?.status).toBe('interrupted');
      expect(recoveredTurns[0]?.completedAt).toBeTypeOf('number');
    } finally {
      db2.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('paginates turns by beforeSeq in chronological order with O(N) item assembly', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const now = 1_760_000_000_000;
      const wsRepo = new WorkspaceRepo(db);
      const sesRepo = new SessionRepo(db);
      const turnRepo = new TurnRepo(db);

      const ws: Workspace = {
        id: 'ws_p',
        directoryId: null,
        primarySessionId: 'ses_p',
        activeSessionId: 'ses_p',
        title: 'Paginated',
        kind: 'scratch',
        status: 'active',
        sourcePath: '/tmp/scratch',
        worktreeState: 'none',
        dirtyFilesCount: 0,
        unreferencedCommits: 0,
        lastUsedAt: now,
        createdAt: now,
      };
      const ses: Session = {
        id: 'ses_p',
        workspaceId: 'ws_p',
        kind: 'primary',
        title: 'Paginated',
        provider: 'codex',
        providerLocked: false,
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'idle',
        turnCount: 5,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      wsRepo.insert(ws);
      sesRepo.insert(ses);

      for (let i = 1; i <= 5; i++) {
        const t: Turn = {
          id: `trn_${i}`,
          sessionId: 'ses_p',
          seq: i,
          userText: `msg ${i}`,
          userAttachments: [],
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          status: 'completed',
          createdAt: now + i * 100,
          completedAt: now + i * 100 + 10,
          items: [
            { id: `it_${i}_1`, seq: 1, type: 'assistant_text', text: `reply ${i}` },
          ],
        };
        turnRepo.insertTurn(t);
      }

      const newest = turnRepo.listBySessionCursor('ses_p', undefined, 2);
      expect(newest.hasMore).toBe(true);
      expect(newest.turns.map((t) => t.seq)).toEqual([4, 5]);
      expect(newest.turns[0]?.items[0]?.type).toBe('assistant_text');

      const middle = turnRepo.listBySessionCursor('ses_p', newest.turns[0]!.seq, 2);
      expect(middle.hasMore).toBe(true);
      expect(middle.turns.map((t) => t.seq)).toEqual([2, 3]);

      const oldest = turnRepo.listBySessionCursor('ses_p', middle.turns[0]!.seq, 2);
      expect(oldest.hasMore).toBe(false);
      expect(oldest.turns.map((t) => t.seq)).toEqual([1]);
    } finally {
      db.close();
    }
  });

  it('migrates legacy turn_items CHECK constraint and persists user_input items', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-db-user-input-'));
    const dbPath = path.join(tmpDir, 'izzy.db');
    const now = Date.now();

    const db1 = new DaemonDatabase(dbPath);
    db1.sqlite.exec('PRAGMA foreign_keys = OFF;');
    db1.sqlite.exec(`
      DROP TABLE turn_items;
      CREATE TABLE turn_items (
        id                TEXT PRIMARY KEY,
        turn_id           TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        seq               INTEGER NOT NULL,
        type              TEXT NOT NULL CHECK (type IN ('reasoning', 'tool_call', 'assistant_text', 'artifact_ref', 'error', 'user_steer')),
        payload_json      TEXT NOT NULL,
        created_at        INTEGER NOT NULL,
        updated_at        INTEGER NOT NULL,
        UNIQUE (turn_id, seq)
      );
    `);
    db1.sqlite.exec('PRAGMA foreign_keys = ON;');
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    try {
      const wsRepo = new WorkspaceRepo(db2);
      const sesRepo = new SessionRepo(db2);
      const turnRepo = new TurnRepo(db2);

      wsRepo.insert({
        id: 'ws_ui',
        directoryId: null,
        primarySessionId: 'ses_ui',
        activeSessionId: 'ses_ui',
        title: 'UserInput',
        kind: 'scratch',
        status: 'active',
        sourcePath: '/tmp/scratch',
        worktreeState: 'none',
        dirtyFilesCount: 0,
        unreferencedCommits: 0,
        lastUsedAt: now,
        createdAt: now,
      });
      sesRepo.insert({
        id: 'ses_ui',
        workspaceId: 'ws_ui',
        kind: 'primary',
        title: 'UserInput',
        provider: 'codex',
        providerLocked: false,
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'idle',
        turnCount: 1,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      });
      turnRepo.insertTurn({
        id: 'trn_ui',
        sessionId: 'ses_ui',
        seq: 1,
        userText: 'ask me',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [{ id: 'it_txt', seq: 1, type: 'assistant_text', text: 'asking...' }],
        createdAt: now,
        completedAt: now + 5,
      });

      const nextSeq = turnRepo.nextItemSeqForTurn('trn_ui');
      expect(nextSeq).toBe(2);
      turnRepo.appendTurnItem('trn_ui', {
        id: 'it_ui',
        seq: nextSeq,
        type: 'user_input',
        requestId: 'req_ui',
        origin: 'codex_request_user_input',
        questions: [
          {
            id: 'q1',
            question: '选择模式',
            kind: 'single_select',
            required: true,
            allowCustomInput: true,
            options: [{ id: 'fast', label: '快速模式' }],
          },
        ],
        answers: { q1: { selectedOptionIds: ['fast'], customText: '' } },
        status: 'answered',
        resolvedAt: now + 10,
      });

      const reloaded = turnRepo.findById('trn_ui');
      expect(reloaded?.items).toHaveLength(2);
      expect(reloaded?.items[1]?.type).toBe('user_input');
    } finally {
      db2.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('migrates legacy artifacts without latest_version_id into artifact_versions v1 and turn_artifact_versions idempotently', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-db-art-ver-'));
    const dbPath = path.join(tmpDir, 'izzy.db');
    const now = Date.now();

    const db1 = new DaemonDatabase(dbPath);
    db1.sqlite.exec('PRAGMA foreign_keys = OFF;');
    db1.sqlite.exec(`
      DROP TABLE IF EXISTS turn_artifact_versions;
      DROP TABLE IF EXISTS artifact_versions;
      DROP TABLE IF EXISTS artifacts;
      CREATE TABLE artifacts (
        id            TEXT PRIMARY KEY,
        workspace_id  TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        session_id    TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
        turn_id       TEXT REFERENCES turns(id) ON DELETE SET NULL,
        kind          TEXT NOT NULL CHECK (kind IN ('markdown', 'html', 'image', 'video')),
        title         TEXT NOT NULL,
        source_path   TEXT,
        snapshot_path TEXT NOT NULL,
        mime_type     TEXT NOT NULL,
        size_bytes    INTEGER NOT NULL,
        created_at    INTEGER NOT NULL,
        updated_at    INTEGER NOT NULL
      );
    `);
    db1.sqlite.exec('PRAGMA foreign_keys = ON;');
    new WorkspaceRepo(db1).insert({
      id: 'ws_leg',
      directoryId: null,
      primarySessionId: 'ses_leg',
      activeSessionId: 'ses_leg',
      title: 'Legacy',
      kind: 'scratch',
      status: 'active',
      sourcePath: '/tmp/leg',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: now,
      createdAt: now,
    });
    new SessionRepo(db1).insert({
      id: 'ses_leg',
      workspaceId: 'ws_leg',
      kind: 'primary',
      title: 'Legacy Session',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    new TurnRepo(db1).insertTurn({
      id: 'trn_leg',
      sessionId: 'ses_leg',
      seq: 1,
      userText: 'legacy shot',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [],
      createdAt: now,
      completedAt: now + 10,
    });
    db1.sqlite
      .prepare(
        `INSERT INTO artifacts (
           id, workspace_id, session_id, turn_id, kind, title, source_path,
           snapshot_path, mime_type, size_bytes, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'art_legacy',
        'ws_leg',
        'ses_leg',
        'trn_leg',
        'image',
        'shot.png',
        'shot.png',
        '/tmp/legacy/art_legacy.png',
        'image/png',
        1234,
        now,
        now + 20,
      );
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    let versionId = '';
    try {
      const art = db2.sqlite
        .prepare('SELECT latest_version_id, snapshot_path FROM artifacts WHERE id = ?')
        .get('art_legacy') as { latest_version_id: string | null; snapshot_path: string };
      expect(art.latest_version_id).toBeTruthy();
      expect(art.snapshot_path).toBe('/tmp/legacy/art_legacy.png');
      versionId = art.latest_version_id!;

      const ver = db2.sqlite
        .prepare('SELECT version_num, snapshot_path, size_bytes FROM artifact_versions WHERE id = ?')
        .get(versionId) as { version_num: number; snapshot_path: string; size_bytes: number };
      expect(ver).toEqual({
        version_num: 1,
        snapshot_path: '/tmp/legacy/art_legacy.png',
        size_bytes: 1234,
      });

      const binding = db2.sqlite
        .prepare(
          'SELECT version_id FROM turn_artifact_versions WHERE turn_id = ? AND artifact_id = ?',
        )
        .get('trn_leg', 'art_legacy') as { version_id: string };
      expect(binding.version_id).toBe(versionId);
    } finally {
      db2.close();
    }

    // Re-opening must remain idempotent
    const db3 = new DaemonDatabase(dbPath);
    try {
      const count = db3.sqlite
        .prepare('SELECT COUNT(*) AS cnt FROM artifact_versions WHERE artifact_id = ?')
        .get('art_legacy') as { cnt: number };
      expect(count.cnt).toBe(1);
      const art = db3.sqlite
        .prepare('SELECT latest_version_id FROM artifacts WHERE id = ?')
        .get('art_legacy') as { latest_version_id: string };
      expect(art.latest_version_id).toBe(versionId);
    } finally {
      db3.close();
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
