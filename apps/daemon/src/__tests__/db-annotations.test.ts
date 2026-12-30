import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Annotation, QuoteReference, Session, Turn, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { AnnotationRepo, toTurnAnnotationRef } from '../db/repos/annotationRepo';
import { AttachmentRepo } from '../db/repos/attachmentRepo';
import { QueueRepo } from '../db/repos/queueRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';

function seedBaseWorkspaceAndTurn(
  db: DaemonDatabase,
  now: number,
): { workspace: Workspace; session: Session; turn: Turn } {
  const wsRepo = new WorkspaceRepo(db);
  const sesRepo = new SessionRepo(db);
  const turnRepo = new TurnRepo(db);

  const workspace: Workspace = {
    id: 'ws_ann_1',
    directoryId: null,
    primarySessionId: 'ses_ann_1',
    activeSessionId: 'ses_ann_1',
    title: 'Annotation Test',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/ws_ann_1',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  };
  const session: Session = {
    id: 'ses_ann_1',
    workspaceId: workspace.id,
    kind: 'primary',
    title: 'Annotation Test',
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };
  const turn: Turn = {
    id: 'trn_ann_1',
    sessionId: session.id,
    seq: 1,
    userText: 'Explain the module layout',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    items: [
      { id: 'itm_1', seq: 1, type: 'assistant_text', text: 'Alpha paragraph. Beta paragraph.' },
      { id: 'itm_2', seq: 2, type: 'artifact_ref', artifactId: 'art_1' },
    ],
    createdAt: now,
    completedAt: now + 10,
  };

  wsRepo.insert(workspace);
  sesRepo.insert(session);
  turnRepo.insertTurn(turn);
  return { workspace, session, turn };
}

describe('Annotations, Turns Extensions & QueueRepo DB Layer', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('uses covering indexes for annotations and side-session lookups', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const p1 = (
        db.sqlite
          .prepare(
            "EXPLAIN QUERY PLAN SELECT id FROM annotations WHERE session_id = ? AND status = 'pending' ORDER BY created_at ASC",
          )
          .all('ses_1') as Array<{ detail?: string }>
      )
        .map((r) => r.detail ?? '')
        .join(' | ');
      expect(p1).toMatch(/USING.*INDEX.*idx_annotations_session_status/i);

      const p2 = (
        db.sqlite
          .prepare(
            "EXPLAIN QUERY PLAN SELECT id FROM sessions WHERE workspace_id = ? AND kind = 'side' ORDER BY updated_at DESC",
          )
          .all('ws_1') as Array<{ detail?: string }>
      )
        .map((r) => r.detail ?? '')
        .join(' | ');
      expect(p2).toMatch(/USING.*INDEX.*idx_sessions_workspace_kind_upd/i);
    } finally {
      db.close();
    }
  });

  it('idempotently migrates pre-existing turns table with annotation/quote/origin columns without data loss', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-db-migrate-'));
    tempDirs.push(tmp);
    const dbPath = path.join(tmp, 'legacy.db');

    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE workspaces (
        id TEXT PRIMARY KEY, directory_id TEXT, primary_session_id TEXT NOT NULL,
        title TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, source_path TEXT NOT NULL,
        repo_root TEXT, default_ref TEXT, worktree_path TEXT, worktree_state TEXT NOT NULL,
        head_commit_sha TEXT, dirty_files_count INTEGER NOT NULL DEFAULT 0,
        unreferenced_commits INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL, archived_at INTEGER
      );
      CREATE TABLE sessions (
        id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
        provider TEXT NOT NULL, provider_locked INTEGER NOT NULL DEFAULT 0, model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL, provider_session_id TEXT, parent_session_id TEXT,
        fork_from_turn_id TEXT, anchor_id TEXT, workflow_node_run_id TEXT,
        status TEXT NOT NULL, turn_count INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
      CREATE TABLE turns (
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL,
        user_text TEXT NOT NULL, attachments_json TEXT NOT NULL DEFAULT '[]',
        provider TEXT NOT NULL, model_id TEXT NOT NULL, thinking_level TEXT NOT NULL,
        status TEXT NOT NULL, git_head_after TEXT, created_at INTEGER NOT NULL, completed_at INTEGER
      );
      INSERT INTO workspaces (id, primary_session_id, title, kind, status, source_path, worktree_state, last_used_at, created_at)
        VALUES ('ws_old', 'ses_old', 'Old', 'scratch', 'active', '/tmp/old', 'none', 100, 100);
      INSERT INTO sessions (id, workspace_id, kind, title, provider, model_id, thinking_level, status, created_at, updated_at)
        VALUES ('ses_old', 'ws_old', 'primary', 'Old', 'codex', 'gpt-6.3-astra', 'high', 'idle', 100, 100);
      INSERT INTO turns (id, session_id, seq, user_text, attachments_json, provider, model_id, thinking_level, status, created_at)
        VALUES ('trn_old', 'ses_old', 1, 'legacy prompt', '[]', 'codex', 'gpt-6.3-astra', 'high', 'completed', 100);
    `);
    legacy.close();

    const migrated = new DaemonDatabase(dbPath);
    try {
      const cols = (migrated.sqlite.prepare('PRAGMA table_info(turns)').all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(cols).toContain('annotations_json');
      expect(cols).toContain('quotes_json');
      expect(cols).toContain('origin_session_id');

      const turnRepo = new TurnRepo(migrated);
      const found = turnRepo.findById('trn_old');
      expect(found?.userText).toBe('legacy prompt');
      expect(found?.userAnnotations).toBeUndefined();
    } finally {
      migrated.close();
    }
  });

  it('handles AnnotationRepo CRUD, pending/queued/submitted transitions, and FK cascade deletes', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const now = 1_700_000_000_000;
      const { session, turn } = seedBaseWorkspaceAndTurn(db, now);
      const annRepo = new AnnotationRepo(db);
      const turnRepo = new TurnRepo(db);

      const ann1: Annotation = {
        id: 'ann_1',
        workspaceId: session.workspaceId,
        sessionId: session.id,
        anchor: {
          turnId: turn.id,
          itemId: 'itm_1',
          quote: 'Alpha paragraph.',
          prefix: '',
          suffix: ' Beta paragraph.',
          startOffset: 0,
          endOffset: 16,
        },
        comment: 'Tighten wording',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };
      const ann2: Annotation = {
        ...ann1,
        id: 'ann_2',
        anchor: {
          ...ann1.anchor,
          quote: 'Beta paragraph.',
          prefix: 'Alpha paragraph. ',
          suffix: '',
          startOffset: 17,
          endOffset: 32,
        },
        comment: '',
        createdAt: now + 1,
        updatedAt: now + 1,
      };

      annRepo.insert(ann1);
      annRepo.insert(ann2);
      expect(annRepo.listBySession(session.id).map((a) => a.id)).toEqual(['ann_1', 'ann_2']);

      const updated = annRepo.updateComment('ann_2', 'Expand details', now + 2);
      expect(updated?.comment).toBe('Expand details');

      const queued = annRepo.markQueued(session.id, ['ann_1'], 'qmg_1', now + 3);
      expect(queued[0]?.status).toBe('queued');
      expect(queued[0]?.queuedMessageId).toBe('qmg_1');

      const restored = annRepo.restoreQueuedToPending(session.id, ['qmg_1'], now + 4);
      expect(restored[0]?.status).toBe('pending');
      expect(restored[0]?.queuedMessageId).toBeUndefined();

      const submitTurn: Turn = {
        id: 'trn_ann_2',
        sessionId: session.id,
        seq: 2,
        userText: '',
        userAttachments: [],
        userAnnotations: [toTurnAnnotationRef(ann1)],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: now + 5,
      };
      turnRepo.insertTurn(submitTurn);

      const submitted = annRepo.markSubmitted(session.id, ['ann_1'], submitTurn.id, now + 6);
      expect(submitted[0]?.status).toBe('submitted');
      expect(submitted[0]?.submittedTurnId).toBe(submitTurn.id);

      // Clear pending leaves submitted untouched
      const cleared = annRepo.deletePendingBySession(session.id);
      expect(cleared).toEqual(['ann_2']);
      expect(annRepo.listBySession(session.id).map((a) => a.id)).toEqual(['ann_1']);

      // Cascade delete when target turn is removed
      db.sqlite.prepare('DELETE FROM turns WHERE id = ?').run(turn.id);
      expect(annRepo.listBySession(session.id)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('persists turn annotations, quotes, originSessionId, and queries listBySeqs / listTurnOutlines / QueueRepo', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const now = 1_700_000_000_000;
      const { workspace, session, turn } = seedBaseWorkspaceAndTurn(db, now);
      const annRepo = new AnnotationRepo(db);
      const attRepo = new AttachmentRepo(db);
      const turnRepo = new TurnRepo(db);
      const queueRepo = new QueueRepo(db, attRepo, annRepo);

      const ann: Annotation = {
        id: 'ann_q1',
        workspaceId: workspace.id,
        sessionId: session.id,
        anchor: {
          turnId: turn.id,
          itemId: 'itm_1',
          quote: 'Alpha paragraph.',
          prefix: '',
          suffix: ' Beta paragraph.',
          startOffset: 0,
          endOffset: 16,
        },
        comment: 'Check perf',
        status: 'pending',
        createdAt: now,
        updatedAt: now,
      };
      annRepo.insert(ann);

      const quote: QuoteReference = {
        id: 'qt_1',
        sourceSessionId: session.id,
        turnId: turn.id,
        turnSeq: turn.seq,
        itemId: 'itm_1',
        quote: 'Alpha paragraph.',
      };

      const turn2: Turn = {
        id: 'trn_ann_2',
        sessionId: session.id,
        seq: 2,
        userText: 'Followup',
        userAttachments: [],
        userAnnotations: [toTurnAnnotationRef(ann)],
        userQuotes: [quote],
        originSessionId: 'ses_side_1',
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [{ id: 'itm_3', seq: 1, type: 'assistant_text', text: 'Second reply' }],
        createdAt: now + 10,
      };
      turnRepo.insertTurn(turn2);

      const loaded = turnRepo.findById(turn2.id);
      expect(loaded?.originSessionId).toBe('ses_side_1');
      expect(loaded?.userAnnotations).toEqual([toTurnAnnotationRef(ann)]);
      expect(loaded?.userQuotes).toEqual([quote]);

      const targeted = turnRepo.listBySeqs(session.id, [2]);
      expect(targeted.map((t) => t.id)).toEqual(['trn_ann_2']);

      const outlinesPage = turnRepo.listTurnOutlines(session.id, undefined, 1);
      expect(outlinesPage.hasMore).toBe(true);
      expect(outlinesPage.outlines).toHaveLength(1);
      expect(outlinesPage.outlines[0]?.seq).toBe(2);

      const olderOutlines = turnRepo.listTurnOutlines(session.id, 2, 10);
      expect(olderOutlines.hasMore).toBe(false);
      expect(olderOutlines.outlines[0]).toMatchObject({
        turnId: turn.id,
        seq: 1,
        artifactCount: 1,
        assistantText: 'Alpha paragraph. Beta paragraph.',
      });

      annRepo.markQueued(session.id, [ann.id], 'qmg_custom', now + 20);
      const qState = queueRepo.enqueueMessage(
        session.id,
        workspace.id,
        {
          id: 'qmg_custom',
          text: '',
          attachmentIds: [],
          annotationIds: [ann.id],
          originSessionId: 'ses_side_1',
        },
        now + 20,
      );
      expect(qState.batches[0]?.messages[0]?.originSessionId).toBe('ses_side_1');
      expect(qState.batches[0]?.messages[0]?.annotations).toEqual([toTurnAnnotationRef(ann)]);

      const popped = queueRepo.popHeadBatch(session.id, workspace.id, now + 30);
      expect(popped?.batch.messages[0]?.annotations).toEqual([toTurnAnnotationRef(ann)]);
      expect(popped?.batch.messages[0]?.originSessionId).toBe('ses_side_1');
    } finally {
      db.close();
    }
  });
});
