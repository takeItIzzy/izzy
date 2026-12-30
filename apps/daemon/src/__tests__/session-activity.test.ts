import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BootstrapResponse } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

function localDayStart(base: Date, daysAgo: number, hour = 10, minute = 0): number {
  return new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() - daysAgo,
    hour,
    minute,
    0,
    0,
  ).getTime();
}

function localKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

describe('recent daily session activity aggregation', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  async function createTestContainer() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-activity-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-activity' });
    const container = createDaemonContainer(config);
    containers.push(container);
    return { container, tmp };
  }

  function seedWorkspaceSession(
    container: DaemonContainer,
    tmp: string,
    wsId: string,
    sesId: string,
    status: 'active' | 'archived' = 'active',
  ) {
    container.workspaceRepo.insert({
      id: wsId,
      directoryId: null,
      primarySessionId: sesId,
      activeSessionId: sesId,
      title: wsId,
      kind: 'scratch',
      status,
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 100,
      createdAt: 100,
      ...(status === 'archived' ? { archivedAt: 200 } : {}),
    });
    container.sessionRepo.insert({
      id: sesId,
      workspaceId: wsId,
      kind: 'primary',
      title: sesId,
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: 100,
      createdAt: 100,
      updatedAt: 100,
    });
  }

  function seedTurn(container: DaemonContainer, id: string, sessionId: string, seq: number, createdAt: number) {
    container.turnRepo.insertTurn({
      id,
      sessionId,
      seq,
      userText: `turn ${id}`,
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [],
      createdAt,
      completedAt: createdAt + 1000,
    });
  }

  it('returns 7 zero-filled days and empty todaySessionIds when DB has no turns', async () => {
    const { container } = await createTestContainer();
    const fixedNow = new Date(2026, 11, 23, 14, 30, 0, 0);
    const activity = container.turnRepo.getRecentDailySessionActivity(7, fixedNow.getTime());

    expect(activity.days).toHaveLength(7);
    expect(activity.days.map((d) => d.sessionCount)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    expect(activity.days[0]?.date).toBe('2026-12-17');
    expect(activity.days[6]?.date).toBe('2026-12-23');
    expect(activity.todaySessionIds).toEqual([]);
  });

  it('deduplicates same-day turns, preserves cross-day history, includes archived workspaces, and excludes older turns', async () => {
    const { container, tmp } = await createTestContainer();
    const fixedNow = new Date(2026, 11, 23, 14, 30, 0, 0);

    seedWorkspaceSession(container, tmp, 'ws_1', 'ses_1', 'active');
    seedWorkspaceSession(container, tmp, 'ws_2', 'ses_2', 'active');
    seedWorkspaceSession(container, tmp, 'ws_arch', 'ses_arch', 'archived');

    // Outside 7-day window (8 days ago) -> ignored
    seedTurn(container, 'trn_old', 'ses_1', 1, localDayStart(fixedNow, 8, 23, 59));

    // Day -6 (window start boundary)
    seedTurn(container, 'trn_d6', 'ses_arch', 1, localDayStart(fixedNow, 6, 0, 1));

    // Day -3: ses_1 active twice -> counted once on day -3
    seedTurn(container, 'trn_d3_a', 'ses_1', 2, localDayStart(fixedNow, 3, 9, 0));
    seedTurn(container, 'trn_d3_b', 'ses_1', 3, localDayStart(fixedNow, 3, 21, 0));

    // Day -1: archived session active
    seedTurn(container, 'trn_d1', 'ses_arch', 2, localDayStart(fixedNow, 1, 15, 0));

    // Today: ses_1 continued (must NOT remove day -3!), ses_1 twice, plus ses_2
    seedTurn(container, 'trn_d0_a', 'ses_1', 4, localDayStart(fixedNow, 0, 8, 0));
    seedTurn(container, 'trn_d0_b', 'ses_1', 5, localDayStart(fixedNow, 0, 11, 0));
    seedTurn(container, 'trn_d0_c', 'ses_2', 1, localDayStart(fixedNow, 0, 12, 0));

    const activity = container.turnRepo.getRecentDailySessionActivity(7, fixedNow.getTime());
    expect(activity.days.map((d) => d.sessionCount)).toEqual([1, 0, 0, 1, 0, 1, 2]);
    expect(new Set(activity.todaySessionIds)).toEqual(new Set(['ses_1', 'ses_2']));
  });

  it('exposes recentSessionActivity via GET /api/bootstrap', async () => {
    const { container, tmp } = await createTestContainer();
    const now = new Date();
    seedWorkspaceSession(container, tmp, 'ws_live', 'ses_live', 'active');
    seedTurn(container, 'trn_live_1', 'ses_live', 1, now.getTime() - 60_000);
    seedTurn(container, 'trn_live_2', 'ses_live', 2, now.getTime() - 10_000);

    const res = await container.app.request('http://127.0.0.1/api/bootstrap', {
      headers: { authorization: 'Bearer tok-activity' },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as BootstrapResponse;
    expect(body.recentSessionActivity?.days).toHaveLength(7);
    const lastDay = body.recentSessionActivity?.days[6];
    expect(lastDay?.date).toBe(localKey(now.getTime()));
    expect(lastDay?.sessionCount).toBe(1);
    expect(body.recentSessionActivity?.todaySessionIds).toEqual(['ses_live']);
  });
});
