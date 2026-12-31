import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { ButlerConfigRepo } from '../butler/repos/butlerConfigRepo';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import { ButlerMemoryRepo } from '../butler/repos/butlerMemoryRepo';
import { ButlerSegmentRepo } from '../butler/repos/butlerSegmentRepo';
import { ButlerWatchRepo } from '../butler/repos/butlerWatchRepo';
import { DaemonDatabase } from '../db/database';

describe('Butler SQLite schema, repos, pagination, and crash recovery', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('persists config, segments, memories, cursor-paginated entries, and batch-hydrated confirmations', () => {
    const db = new DaemonDatabase(':memory:');
    const configRepo = new ButlerConfigRepo(db);
    const segmentRepo = new ButlerSegmentRepo(db);
    const confirmationRepo = new ButlerConfirmationRepo(db);
    const entryRepo = new ButlerEntryRepo(db, confirmationRepo);
    const memoryRepo = new ButlerMemoryRepo(db);

    const cfg = configRepo.getOrInit(
      { provider: 'antigravity', modelId: 'gemini-2.5-pro', thinkingLevel: 'high' },
      100,
    );
    expect(cfg.model.provider).toBe('antigravity');
    expect(cfg.rollingSummary).toBe('');

    const seg = segmentRepo.create({ provider: 'antigravity', handoffFromSeq: 0 }, 100);
    segmentRepo.setProviderSessionId(seg.id, 'ps_123', 101);
    segmentRepo.incrementUsage(seg.id, 1, 500, 102);
    expect(segmentRepo.findActive()?.providerSessionId).toBe('ps_123');
    expect(segmentRepo.findActive()?.estimatedChars).toBe(500);

    for (let i = 1; i <= 5; i += 1) {
      const user = entryRepo.insertUser({ text: `msg ${i}`, createdAt: i * 10 });
      const assistant = entryRepo.insertAssistant({
        segmentId: seg.id,
        provider: 'antigravity',
        modelId: 'gemini-2.5-pro',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `bub_${i}`, text: `reply ${i}` }],
        createdAt: user.createdAt + 1,
        completedAt: user.createdAt + 2,
      });
      if (i === 3) {
        confirmationRepo.insert({
          entryId: assistant.id,
          title: '确认归档',
          summary: '归档旧工作区',
          confirmLabel: '确认执行',
          cancelLabel: '先不处理',
          actions: [{ action: 'archive_workspace', payload: { workspaceId: 'ws_1' } }],
          createdAt: user.createdAt + 3,
        });
      }
    }

    const page1 = entryRepo.listCursor(undefined, 4);
    expect(page1.hasMore).toBe(true);
    expect(page1.entries.map((e) => e.seq)).toEqual([7, 8, 9, 10]);

    const page2 = entryRepo.listCursor(page1.entries[0]!.seq, 4);
    expect(page2.hasMore).toBe(true);
    expect(page2.entries.map((e) => e.seq)).toEqual([3, 4, 5, 6]);
    const entryWithConfirm = page2.entries.find((e) => e.seq === 6);
    expect(entryWithConfirm?.role).toBe('assistant');
    if (entryWithConfirm?.role === 'assistant') {
      expect(entryWithConfirm.confirmations).toHaveLength(1);
      expect(entryWithConfirm.confirmations[0]?.title).toBe('确认归档');
      // Public projection must never leak internal action payload JSON
      expect('actions' in entryWithConfirm.confirmations[0]!).toBe(false);
    }
    expect(confirmationRepo.countPending()).toBe(1);

    const mem = memoryRepo.insert('偏好简体中文', 'user', 200);
    expect(memoryRepo.count()).toBe(1);
    expect(memoryRepo.update(mem.id, '偏好简短中文汇报', 201)?.content).toBe('偏好简短中文汇报');
    expect(memoryRepo.delete(mem.id)).toBe(true);
    expect(memoryRepo.count()).toBe(0);

    db.close();
  });

  it('recovers stale running butler entries and running steps on daemon restart', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-db-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'izzy.db');

    const db1 = new DaemonDatabase(dbPath);
    const segRepo1 = new ButlerSegmentRepo(db1);
    const confirmRepo1 = new ButlerConfirmationRepo(db1);
    const entryRepo1 = new ButlerEntryRepo(db1, confirmRepo1);

    const seg = segRepo1.create({ provider: 'codex', handoffFromSeq: 0 }, 100);
    const running = entryRepo1.insertAssistant({
      segmentId: seg.id,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      liveStatus: '正在创建任务…',
      steps: [
        {
          id: 'stp_done',
          toolName: 'izzy_query',
          label: '查看全局状态',
          status: 'done',
          startedAt: 100,
          completedAt: 105,
        },
        {
          id: 'stp_run',
          toolName: 'izzy_execute',
          label: '创建任务',
          status: 'running',
          startedAt: 106,
        },
      ],
      createdAt: 100,
    });
    db1.close();

    const db2 = new DaemonDatabase(dbPath);
    const entryRepo2 = new ButlerEntryRepo(db2, new ButlerConfirmationRepo(db2));
    const recovered = entryRepo2.findById(running.id);
    expect(recovered?.role).toBe('assistant');
    if (recovered?.role === 'assistant') {
      expect(recovered.status).toBe('interrupted');
      expect(recovered.liveStatus).toBeUndefined();
      expect(recovered.errorMessage).toBe('Daemon restarted while running');
      expect(recovered.completedAt).toBeTypeOf('number');
      expect(recovered.steps[0]?.status).toBe('done');
      expect(recovered.steps[1]?.status).toBe('error');
      expect(recovered.steps[1]?.completedAt).toBeTypeOf('number');
    }
    db2.close();
  });

  it('persists and clears dispatchModel and migrates legacy butler_config without dispatch_model_json', async () => {
    const freshDb = new DaemonDatabase(':memory:');
    const configRepo = new ButlerConfigRepo(freshDb);
    const fallback = { provider: 'codex' as const, modelId: 'gpt-6.3-astra', thinkingLevel: 'high' as const };
    const dispatch = {
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'medium' as const,
    };

    const updated = configRepo.updateDispatchModel(dispatch, fallback, 100);
    expect(updated.model).toEqual(fallback);
    expect(updated.dispatchModel).toEqual(dispatch);

    const cleared = configRepo.updateDispatchModel(null, fallback, 101);
    expect(cleared.dispatchModel).toBeNull();
    freshDb.close();

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-migrate-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy.db');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE butler_config (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        rolling_summary TEXT NOT NULL DEFAULT '',
        summarized_through_seq INTEGER NOT NULL DEFAULT 0,
        latest_notifiable_seq INTEGER NOT NULL DEFAULT 0,
        last_read_entry_seq INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
      INSERT INTO butler_config VALUES ('default', 'codex', 'gpt-6.3-astra', 'high', '', 0, 0, 0, 1);
    `);
    legacy.close();

    const migrated = new DaemonDatabase(dbPath);
    try {
      const migratedRepo = new ButlerConfigRepo(migrated);
      expect(migratedRepo.find()?.dispatchModel).toBeNull();
      expect(migratedRepo.updateDispatchModel(dispatch, fallback, 200).dispatchModel).toEqual(dispatch);
    } finally {
      migrated.close();
    }
  });

  it('idempotently migrates butler_watches table and supports upsert/update/delete lifecycle', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-watch-db-'));
    tempDirs.push(dir);
    const dbPath = path.join(dir, 'legacy-no-watches.db');
    const raw = new DatabaseSync(dbPath);
    raw.exec(`
      CREATE TABLE butler_config (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        model_id TEXT NOT NULL,
        thinking_level TEXT NOT NULL,
        rolling_summary TEXT NOT NULL DEFAULT '',
        summarized_through_seq INTEGER NOT NULL DEFAULT 0,
        latest_notifiable_seq INTEGER NOT NULL DEFAULT 0,
        last_read_entry_seq INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `);
    raw.close();

    const db = new DaemonDatabase(dbPath);
    try {
      const repo = new ButlerWatchRepo(db);
      const created = repo.upsert({
        targetKind: 'session',
        targetId: 'ses_w1',
        workspaceId: 'ws_w1',
        title: 'Watch A',
        mode: 'notify',
        guidance: null,
        turnId: 'trn_1',
        now: 100,
      });
      expect(created.mode).toBe('notify');
      expect(created.createdAt).toBe(100);

      const upgraded = repo.upsert({
        targetKind: 'session',
        targetId: 'ses_w1',
        workspaceId: 'ws_w1',
        title: 'Watch A',
        mode: 'delegate',
        guidance: '常规问题直接放行',
        turnId: null,
        now: 200,
      });
      expect(upgraded.mode).toBe('delegate');
      expect(upgraded.guidance).toBe('常规问题直接放行');
      expect(upgraded.createdAt).toBe(100);
      expect(upgraded.updatedAt).toBe(200);

      repo.updateLastNotifiedKey('session', 'ses_w1', 'ses_w1:uin:req_1', 210);
      expect(repo.find('session', 'ses_w1')?.lastNotifiedKey).toBe('ses_w1:uin:req_1');
      expect(repo.deleteByWorkspace('ws_w1')).toBe(1);
      expect(repo.listAll()).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
