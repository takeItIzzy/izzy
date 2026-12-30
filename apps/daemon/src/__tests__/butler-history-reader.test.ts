import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUTLER_HISTORY_SEARCH_MAX_SCAN_ROWS,
  listButlerHistory,
  readButlerHistoryDetail,
} from '../butler/butlerHistoryReader';
import { ButlerConfirmationRepo } from '../butler/repos/butlerConfirmationRepo';
import { ButlerEntryRepo } from '../butler/repos/butlerEntryRepo';
import { ButlerSegmentRepo } from '../butler/repos/butlerSegmentRepo';
import { DaemonDatabase } from '../db/database';

describe('butlerHistoryReader', () => {
  const tempDirs: string[] = [];
  const dbs: DaemonDatabase[] = [];

  afterEach(async () => {
    for (const db of dbs.splice(0)) db.close();
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setup() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-hist-'));
    tempDirs.push(dir);
    const db = new DaemonDatabase(path.join(dir, 'test.db'));
    dbs.push(db);
    const segmentRepo = new ButlerSegmentRepo(db);
    const confirmationRepo = new ButlerConfirmationRepo(db);
    const entryRepo = new ButlerEntryRepo(db, confirmationRepo);
    const seg = segmentRepo.create({ provider: 'antigravity', handoffFromSeq: 0 }, 1);
    return { db, segmentRepo, confirmationRepo, entryRepo, seg };
  }

  it('browses paginated history chronologically, filters by role, and excludes running self entry', async () => {
    const { entryRepo, seg } = await setup();
    for (let i = 1; i <= 5; i += 1) {
      entryRepo.insertUser({ text: `用户消息 ${i}`, createdAt: i * 10 });
      entryRepo.insertAssistant({
        segmentId: seg.id,
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `b_${i}`, text: `管家回复 ${i}` }],
        createdAt: i * 10 + 5,
      });
    }
    const active = entryRepo.insertAssistant({
      id: 'bmsg_active',
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'running',
      bubbles: [{ id: 'b_run', text: '正在输出' }],
      createdAt: 999,
    });

    const p1 = listButlerHistory(
      { entryRepo },
      { filter: { limit: 4 } },
      { excludeEntryId: active.id },
    );
    expect(p1.entries.map((e) => e.seq)).toEqual([7, 8, 9, 10]);
    expect(p1.hasMore).toBe(true);
    expect(p1.nextCursor).toBe(7);

    const p2 = listButlerHistory(
      { entryRepo },
      { cursor: p1.nextCursor, filter: { limit: 4, role: 'user' } },
      { excludeEntryId: active.id },
    );
    expect(p2.entries.map((e) => e.seq)).toEqual([1, 3, 5]);
    expect(p2.hasMore).toBe(false);
  });

  it('performs multi-term AND search over extracted text and entityRefs without false-matching JSON keys or bubble IDs', async () => {
    const { entryRepo, seg } = await setup();
    entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [
        { id: 'agy_msg_secret_id_123', text: '普通的问候消息。' },
      ],
      createdAt: 1,
    });
    entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [
        {
          id: 'b_cg',
          text: `${'背景铺垫'.repeat(40)}第六条核心交互模块 API 与事件流需找产品负责人核对${'补充说明'.repeat(40)}`,
        },
      ],
      entityRefs: [
        { kind: 'task', id: 'tsk_1', title: '核心引擎 V2 任务', subtitle: '任务 · 待办' },
      ],
      createdAt: 2,
    });

    // Bubble ID and JSON keys must NOT match.
    const noJsonMatch = listButlerHistory({ entryRepo }, { filter: { query: 'agy_msg_secret_id_123' } });
    expect(noJsonMatch.entries).toHaveLength(0);
    const noKeyMatch = listButlerHistory({ entryRepo }, { filter: { query: 'text' } });
    expect(noKeyMatch.entries).toHaveLength(0);

    // 2-char Chinese/English multi-term AND search succeeds with centered matchSnippet.
    const hit = listButlerHistory({ entryRepo }, { filter: { query: 'API 事件' } });
    expect(hit.entries).toHaveLength(1);
    expect(hit.entries[0]?.seq).toBe(2);
    expect(hit.entries[0]?.matchSnippet).toContain('API');
    expect(hit.entries[0]?.matchSnippet).toContain('事件');
    expect(hit.entries[0]?.matchSnippet?.startsWith('…')).toBe(true);
    expect(hit.entries[0]?.matchSnippet?.endsWith('…')).toBe(true);

    // Matches entityRefs.title as well.
    const refHit = listButlerHistory({ entryRepo }, { filter: { query: '引擎 事件' } });
    expect(refHit.entries.map((e) => e.seq)).toEqual([2]);
  });

  it('caps keyword search scan at 1000 rows and continues cleanly via nextCursor', async () => {
    const { db, entryRepo } = await setup();
    const totalRows = 1_060;
    const insertStmt = db.sqlite.prepare(
      `INSERT INTO butler_entries (
         id, seq, role, user_text, bubbles_json, steps_json, entity_refs_json, created_at
       ) VALUES (?, ?, 'user', ?, '[]', '[]', '[]', ?)`,
    );
    db.runInTransaction(() => {
      for (let seq = 1; seq <= totalRows; seq += 1) {
        const text = seq === 20 ? '远古关键锚点：核心交互API已拍板' : `常规记录第 ${seq} 条`;
        insertStmt.run(`bmsg_${seq}`, seq, text, seq);
      }
    });

    const first = listButlerHistory({ entryRepo }, { filter: { query: '核心交互API' } });
    expect(first.entries).toHaveLength(0);
    expect(first.scannedCount).toBe(BUTLER_HISTORY_SEARCH_MAX_SCAN_ROWS);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toBe(61);

    const second = listButlerHistory(
      { entryRepo },
      { cursor: first.nextCursor, filter: { query: '核心交互API' } },
    );
    expect(second.entries.map((e) => e.seq)).toEqual([20]);
    expect(second.hasMore).toBe(false);
    expect(second.scannedCount).toBe(60);
  });

  it('reads verbatim history detail by seqs and tailEntries with charOffset pagination, confirmations, and strict filter errors', async () => {
    const { entryRepo, confirmationRepo, seg } = await setup();
    const longBody = 'A'.repeat(600) + 'TAIL_MARKER';
    const entry1 = entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [
        { id: 'b1', text: '第一段' },
        { id: 'b2', text: longBody },
      ],
      entityRefs: [{ kind: 'workspace', id: 'ws_1', title: '核对工作区', subtitle: '工作区' }],
      createdAt: 1,
    });
    confirmationRepo.insert({
      entryId: entry1.id,
      title: '归档旧工作区',
      summary: '确认归档',
      confirmLabel: '确认',
      cancelLabel: '取消',
      actions: [{ action: 'archive_workspace', payload: { workspaceId: 'ws_1' } }],
    });
    entryRepo.insertUser({ text: '后续确认', createdAt: 2 });

    const page1 = readButlerHistoryDetail(
      { entryRepo },
      { filter: { seqs: [1], maxCharsPerEntry: 500, charOffset: 0 } },
    );
    expect(page1.entries).toHaveLength(1);
    const e1 = page1.entries[0]!;
    expect(e1.truncated).toBe(true);
    expect(e1.nextCharOffset).toBe(500);
    expect(e1.charOffset).toBeUndefined();
    expect(e1.confirmations?.[0]?.title).toBe('归档旧工作区');
    expect(e1.entityRefs[0]?.title).toBe('核对工作区');

    const page2 = readButlerHistoryDetail(
      { entryRepo },
      { filter: { seqs: [1], maxCharsPerEntry: 500, charOffset: e1.nextCharOffset } },
    );
    expect(page2.entries[0]?.truncated).toBe(false);
    expect(page2.entries[0]?.charOffset).toBe(500);
    expect(page2.entries[0]?.text.endsWith('TAIL_MARKER')).toBe(true);

    const tail = readButlerHistoryDetail({ entryRepo }, { filter: { tailEntries: 1 } });
    expect(tail.entries.map((e) => e.seq)).toEqual([2]);
    expect(tail.entries[0]?.text).toBe('后续确认');

    expect(() =>
      listButlerHistory({ entryRepo }, { filter: { unknownKey: 1 } }),
    ).toThrow(/Allowed filter keys: limit, query, role/);
    expect(() =>
      readButlerHistoryDetail({ entryRepo }, { filter: { badKey: true } }),
    ).toThrow(/Allowed filter keys: seqs, tailEntries, maxCharsPerEntry, charOffset/);
  });

  it('accepts numeric string cursors and rejects invalid cursor values', async () => {
    const { entryRepo, seg } = await setup();
    for (let i = 1; i <= 8; i += 1) {
      entryRepo.insertAssistant({
        segmentId: seg.id,
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `b_${i}`, text: `记录 ${i}` }],
        createdAt: i * 10,
      });
    }

    const fromStr = listButlerHistory({ entryRepo }, { cursor: '7', filter: { limit: 3 } });
    expect(fromStr.entries.map((e) => e.seq)).toEqual([4, 5, 6]);

    const fromPadded = listButlerHistory({ entryRepo }, { cursor: ' 7 ', filter: { limit: 3 } });
    expect(fromPadded.entries.map((e) => e.seq)).toEqual([4, 5, 6]);

    for (const bad of ['abc', '', '   ', '0', '-3', '7.5', '1e3', '9007199254740992']) {
      expect(() =>
        listButlerHistory({ entryRepo }, { cursor: bad, filter: { limit: 3 } }),
      ).toThrow(/Invalid cursor for izzy_query\(scope="butler_history"\): cursor:/);
    }
  });

  it('recalls Chinese phrases with relaxed in-order proximity while guarding against noise', async () => {
    const { entryRepo, seg } = await setup();
    const pad = '常规同步内容。'.repeat(35);
    const add = (text: string, entityRefs: Array<{ kind: 'task'; id: string; title: string; subtitle: string }> = []) =>
      entryRepo.insertAssistant({
        segmentId: seg.id,
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `b_${Math.random()}`, text }],
        entityRefs,
        createdAt: 1,
      });

    add(`Alex 资料待补充，${pad}确认需要发布演示视频素材`);
    add('Alex 这次讨论的是核心交互 API 的衔接节奏');
    add('Alex 的项目说明', [
      { kind: 'task', id: 'tsk_rel', title: '制作发布演示视频任务', subtitle: '任务 · 待办' },
    ]);
    // Noise cases that must NOT match.
    add(`Alex 提到双方的合作发布${'填充字符'.repeat(4)}，预计下周再审宣传视频`);
    add('Alex 提到合作发布。宣传视频另外排期');
    add('Alex 提到合作发布\n宣传视频另外排期');
    add('Alex 说这跟视频没发布');
    add('声音太大且频率偏高，热门讨论集中在工作区');

    const phraseHit = listButlerHistory({ entryRepo }, { filter: { query: 'Alex 发布视频' } });
    expect(phraseHit.entries.map((e) => e.seq)).toEqual([1, 3]);
    expect(phraseHit.entries[0]?.matchSnippet).toContain('发布演示视频');

    const cgHit = listButlerHistory({ entryRepo }, { filter: { query: '核心交互API' } });
    expect(cgHit.entries.map((e) => e.seq)).toEqual([2]);

    const oovNoNoise = listButlerHistory({ entryRepo }, { filter: { query: '音频热区' } });
    expect(oovNoNoise.entries).toHaveLength(0);
  });

  it('prioritizes exact matches over relaxed matches and paginates relaxed results without skips or duplicates', async () => {
    const { entryRepo, seg } = await setup();
    const insertText = (text: string) =>
      entryRepo.insertAssistant({
        segmentId: seg.id,
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `b_${Math.random()}`, text }],
        createdAt: 1,
      });

    insertText('Alex 发布视频原片已就绪'); // seq 1 (exact)
    insertText('Alex 的发布演示视频一版'); // seq 2 (relaxed)
    insertText('Alex 的发布演示视频二版'); // seq 3 (relaxed)

    const limitOne = listButlerHistory(
      { entryRepo },
      { filter: { query: 'Alex 发布视频', limit: 1 } },
    );
    expect(limitOne.entries.map((e) => e.seq)).toEqual([1]);

    const all = listButlerHistory(
      { entryRepo },
      { filter: { query: 'Alex 发布视频', limit: 5 } },
    );
    expect(all.entries.map((e) => e.seq)).toEqual([1, 2, 3]);

    // Build pure relaxed dataset with no exact hit for pagination verification.
    const { entryRepo: rRepo, seg: rSeg } = await setup();
    for (let i = 1; i <= 4; i += 1) {
      rRepo.insertAssistant({
        segmentId: rSeg.id,
        provider: 'antigravity',
        modelId: 'm1',
        thinkingLevel: 'high',
        status: 'completed',
        bubbles: [{ id: `rb_${i}`, text: `Alex 的发布演示视频第${i}稿` }],
        createdAt: i,
      });
    }
    const rp1 = listButlerHistory(
      { entryRepo: rRepo },
      { filter: { query: 'Alex 发布视频', limit: 2 } },
    );
    expect(rp1.entries.map((e) => e.seq)).toEqual([3, 4]);
    expect(rp1.hasMore).toBe(true);
    expect(rp1.nextCursor).toBe(3);

    const rp2 = listButlerHistory(
      { entryRepo: rRepo },
      { cursor: rp1.nextCursor, filter: { query: 'Alex 发布视频', limit: 2 } },
    );
    expect(rp2.entries.map((e) => e.seq)).toEqual([1, 2]);
    expect(rp2.hasMore).toBe(false);
  });

  it('uses assistant completedAt as createdAt while preserving user createdAt and legacy fallback', async () => {
    const { entryRepo, seg } = await setup();
    const startTs = 1_700_000_000_000;
    const completedTs = 1_700_000_008_500;

    entryRepo.insertUser({ text: 'Alex 视频进度', createdAt: startTs });
    entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [{ id: 'b_done', text: 'Alex 发布演示视频已完成' }],
      createdAt: startTs,
      completedAt: completedTs,
    });
    entryRepo.insertAssistant({
      segmentId: seg.id,
      provider: 'antigravity',
      modelId: 'm1',
      thinkingLevel: 'high',
      status: 'completed',
      bubbles: [{ id: 'b_legacy', text: 'Alex 旧版记录' }],
      createdAt: startTs + 100,
    });

    const browse = listButlerHistory({ entryRepo }, { filter: { limit: 10 } });
    expect(browse.entries.map((e) => e.createdAt)).toEqual([startTs, completedTs, startTs + 100]);

    const search = listButlerHistory({ entryRepo }, { filter: { query: 'Alex' } });
    expect(search.entries.map((e) => e.createdAt)).toEqual([startTs, completedTs, startTs + 100]);

    const detail = readButlerHistoryDetail({ entryRepo }, { filter: { seqs: [1, 2, 3] } });
    expect(detail.entries.map((e) => e.createdAt)).toEqual([startTs, completedTs, startTs + 100]);
  });
});
