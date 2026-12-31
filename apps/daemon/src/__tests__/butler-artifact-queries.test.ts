import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Session, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { queryButlerArtifacts } from '../butler/butlerArtifactQueries';
import {
  formatArtifactListCursor,
  IzzyQueryArgsSchema,
  parseArtifactListCursor,
} from '../butler/butlerMcpCatalog';
import { DaemonDatabase } from '../db/database';
import { ArtifactRepo, type StoredArtifact } from '../db/repos/artifactRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';

function makeWorkspace(id: string, title: string, now: number): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
  };
}

function makeSession(id: string, workspaceId: string, title: string, now: number): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title,
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 0,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

function makeArtifact(
  id: string,
  workspaceId: string,
  sessionId: string,
  kind: StoredArtifact['kind'],
  title: string,
  updatedAt: number,
): StoredArtifact {
  return {
    id,
    workspaceId,
    sessionId,
    kind,
    title,
    snapshotPath: `/tmp/${id}`,
    mimeType: kind === 'markdown' ? 'text/markdown' : 'text/html',
    sizeBytes: 42,
    rawUrl: `/api/artifacts/${id}/raw`,
    contentUrl: `/api/artifacts/${id}/content`,
    createdAt: updatedAt,
    updatedAt,
  };
}

describe('butler artifact list cursor & batch enrichment', () => {
  const dbs: DaemonDatabase[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const db of dbs.splice(0)) db.close();
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function setup() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-art-q-'));
    tempDirs.push(dir);
    const db = new DaemonDatabase(path.join(dir, 'test.sqlite'));
    dbs.push(db);
    return {
      db,
      workspaceRepo: new WorkspaceRepo(db),
      sessionRepo: new SessionRepo(db),
      artifactRepo: new ArtifactRepo(db),
    };
  }

  it('formats and parses artifact list cursors and rejects malformed values', () => {
    const cursor = formatArtifactListCursor({ updatedAt: 1700000000123, id: 'art_abc:1' });
    expect(cursor).toBe('1700000000123:art_abc:1');
    expect(parseArtifactListCursor(`  ${cursor}  `)).toEqual({
      updatedAt: 1700000000123,
      id: 'art_abc:1',
    });

    for (const bad of [
      123,
      null,
      undefined,
      '',
      '123',
      ':art_1',
      '123:   ',
      '-1:art_1',
      '12.5:art_1',
      'abc:art_1',
      `${Number.MAX_SAFE_INTEGER}0:art_1`,
    ]) {
      expect(parseArtifactListCursor(bad)).toBeNull();
    }
  });

  it('validates IzzyQueryArgsSchema cursor per scope without breaking positive-int scopes', () => {
    expect(
      IzzyQueryArgsSchema.safeParse({ scope: 'artifacts', cursor: '100:art_1' }).success,
    ).toBe(true);
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'artifacts', cursor: 100 }).success).toBe(false);
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'artifacts', cursor: 'bad' }).success).toBe(
      false,
    );

    expect(IzzyQueryArgsSchema.safeParse({ scope: 'butler_history', cursor: 5 }).success).toBe(
      true,
    );
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'butler_history', cursor: '5' }).success).toBe(
      true,
    );
    expect(
      IzzyQueryArgsSchema.safeParse({ scope: 'butler_history', cursor: '100:art_1' }).success,
    ).toBe(false);
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'session_turns', cursor: '12' }).success).toBe(
      true,
    );
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'session_turns', cursor: 0 }).success).toBe(
      false,
    );
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'session_turns', cursor: -3 }).success).toBe(
      false,
    );
    expect(IzzyQueryArgsSchema.safeParse({ scope: 'session_turns', cursor: 'abc' }).success).toBe(
      false,
    );
  });

  it('batch-enriches workspaceTitle and sessionTitle without N+1 queries and omits missing titles gracefully', async () => {
    const { workspaceRepo, sessionRepo, artifactRepo } = await setup();
    workspaceRepo.insert(makeWorkspace('ws_1', '数据分析', 100));
    workspaceRepo.insert(makeWorkspace('ws_2', '前端重构', 100));
    sessionRepo.insert(makeSession('ses_ws_1', 'ws_1', '生成报表', 100));
    sessionRepo.insert(makeSession('ses_ws_2', 'ws_2', '评审组件', 100));

    artifactRepo.upsert(makeArtifact('art_1', 'ws_1', 'ses_ws_1', 'markdown', '报告一', 300));
    artifactRepo.upsert(makeArtifact('art_2', 'ws_2', 'ses_ws_2', 'html', '原型二', 200));
    artifactRepo.upsert(makeArtifact('art_3', 'ws_1', 'ses_ws_1', 'html', '原型三', 100));

    const wsFindById = vi.spyOn(workspaceRepo, 'findById');
    const wsFindByIds = vi.spyOn(workspaceRepo, 'findByIds');
    const sesFindById = vi.spyOn(sessionRepo, 'findById');
    const sesFindByIds = vi.spyOn(sessionRepo, 'findByIds');

    const res = queryButlerArtifacts({ artifactRepo, workspaceRepo, sessionRepo }, {});
    expect(res.totalCount).toBe(3);
    expect(res.hasMore).toBe(false);
    expect(res.nextCursor).toBeUndefined();
    expect(res.artifacts.map((a) => ({ id: a.id, ws: a.workspaceTitle, ses: a.sessionTitle }))).toEqual([
      { id: 'art_1', ws: '数据分析', ses: '生成报表' },
      { id: 'art_2', ws: '前端重构', ses: '评审组件' },
      { id: 'art_3', ws: '数据分析', ses: '生成报表' },
    ]);
    expect(wsFindByIds).toHaveBeenCalledTimes(1);
    expect(sesFindByIds).toHaveBeenCalledTimes(1);
    expect(wsFindById).not.toHaveBeenCalled();
    expect(sesFindById).not.toHaveBeenCalled();

    // Missing metadata gracefully omits optional title fields without throwing
    wsFindByIds.mockReturnValueOnce(new Map());
    sesFindByIds.mockReturnValueOnce(new Map());
    const missingMeta = queryButlerArtifacts({ artifactRepo, workspaceRepo, sessionRepo }, {});
    expect(missingMeta.artifacts[0]?.workspaceTitle).toBeUndefined();
    expect(missingMeta.artifacts[0]?.sessionTitle).toBeUndefined();
    expect('workspaceTitle' in missingMeta.artifacts[0]!).toBe(false);
    expect('sessionTitle' in missingMeta.artifacts[0]!).toBe(false);
  });

  it('paginates deterministically across tied updatedAt values, live inserts, and combined filters', async () => {
    const { workspaceRepo, sessionRepo, artifactRepo } = await setup();
    workspaceRepo.insert(makeWorkspace('ws_1', '工作区一', 100));
    workspaceRepo.insert(makeWorkspace('ws_2', '工作区二', 100));
    sessionRepo.insert(makeSession('ses_ws_1', 'ws_1', '会话一', 100));
    sessionRepo.insert(makeSession('ses_ws_2', 'ws_2', '会话二', 100));

    // Three items share identical updatedAt = 500 to verify (updated_at, id) tie-breaking across page boundary
    artifactRepo.upsert(makeArtifact('art_a', 'ws_1', 'ses_ws_1', 'markdown', 'A', 500));
    artifactRepo.upsert(makeArtifact('art_b', 'ws_1', 'ses_ws_1', 'markdown', 'B', 500));
    artifactRepo.upsert(makeArtifact('art_c', 'ws_2', 'ses_ws_2', 'markdown', 'C', 500));
    artifactRepo.upsert(makeArtifact('art_d', 'ws_1', 'ses_ws_1', 'html', 'D', 400));
    artifactRepo.upsert(makeArtifact('art_e', 'ws_1', 'ses_ws_1', 'markdown', 'E', 300));
    artifactRepo.upsert(makeArtifact('art_f', 'ws_2', 'ses_ws_2', 'markdown', 'F', 200));

    const p1 = queryButlerArtifacts(
      { artifactRepo, workspaceRepo, sessionRepo },
      { filter: { limit: 2 } },
    );
    expect(p1.totalCount).toBe(6);
    expect(p1.hasMore).toBe(true);
    expect(p1.artifacts.map((a) => a.id)).toEqual(['art_c', 'art_b']);
    expect(p1.nextCursor).toBe('500:art_b');

    // Insert a newer artifact between page 1 and page 2: page 2 must NOT duplicate or skip older rows
    artifactRepo.upsert(makeArtifact('art_new', 'ws_1', 'ses_ws_1', 'markdown', 'NEW', 999));

    const p2 = queryButlerArtifacts(
      { artifactRepo, workspaceRepo, sessionRepo },
      { cursor: p1.nextCursor, filter: { limit: 2 } },
    );
    expect(p2.totalCount).toBe(7);
    expect(p2.hasMore).toBe(true);
    expect(p2.artifacts.map((a) => a.id)).toEqual(['art_a', 'art_d']);
    expect(p2.nextCursor).toBe('400:art_d');

    const p3 = queryButlerArtifacts(
      { artifactRepo, workspaceRepo, sessionRepo },
      { cursor: p2.nextCursor, filter: { limit: 2 } },
    );
    expect(p3.totalCount).toBe(7);
    expect(p3.hasMore).toBe(false);
    expect(p3.nextCursor).toBeUndefined();
    expect(p3.artifacts.map((a) => a.id)).toEqual(['art_e', 'art_f']);

    // Combined workspace + session + kind filter with pagination
    const fp1 = queryButlerArtifacts(
      { artifactRepo, workspaceRepo, sessionRepo },
      { workspaceId: 'ws_1', id: 'ses_ws_1', filter: { kind: 'markdown', limit: 2 } },
    );
    expect(fp1.totalCount).toBe(4);
    expect(fp1.hasMore).toBe(true);
    expect(fp1.artifacts.map((a) => a.id)).toEqual(['art_new', 'art_b']);

    const fp2 = queryButlerArtifacts(
      { artifactRepo, workspaceRepo, sessionRepo },
      {
        workspaceId: 'ws_1',
        id: 'ses_ws_1',
        cursor: fp1.nextCursor,
        filter: { kind: 'markdown', limit: 2 },
      },
    );
    expect(fp2.totalCount).toBe(4);
    expect(fp2.hasMore).toBe(false);
    expect(fp2.nextCursor).toBeUndefined();
    expect(fp2.artifacts.map((a) => a.id)).toEqual(['art_a', 'art_e']);

    // Direct invalid cursor call throws clearly
    expect(() =>
      queryButlerArtifacts({ artifactRepo, workspaceRepo, sessionRepo }, { cursor: 'bad' }),
    ).toThrow(/Invalid cursor/);
  });
});
