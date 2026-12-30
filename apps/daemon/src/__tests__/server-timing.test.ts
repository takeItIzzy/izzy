import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createBootstrapRoutes } from '../http/routes/bootstrap';

describe('Server-Timing observability headers', () => {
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

  it('emits db and compress metrics on GET /api/sessions/:id/turns and db metric on GET /api/turns/:turnId/items', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-timing-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-timing' });
    const container = createDaemonContainer(config);
    containers.push(container);

    container.workspaceRepo.insert({
      id: 'ws_t',
      directoryId: null,
      primarySessionId: 'ses_t',
      activeSessionId: 'ses_t',
      title: 'Timing WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    container.sessionRepo.insert({
      id: 'ses_t',
      workspaceId: 'ws_t',
      kind: 'primary',
      title: 'Timing Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 10,
    });
    container.turnRepo.insertTurn({
      id: 'trn_t1',
      sessionId: 'ses_t',
      seq: 1,
      userText: 'measure',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'ti_1',
          seq: 1,
          type: 'assistant_text',
          text: 'payload-chunk-'.repeat(200),
        },
      ],
      createdAt: 1,
      completedAt: 10,
    });

    const turnsRes = await container.app.request(
      'http://127.0.0.1/api/sessions/ses_t/turns?limit=20&mode=summary',
      {
        headers: {
          authorization: 'Bearer tok-timing',
          'accept-encoding': 'br',
        },
      },
    );
    expect(turnsRes.status).toBe(200);
    const turnsTiming = turnsRes.headers.get('server-timing') ?? '';
    expect(turnsTiming).toMatch(/\bdb;dur=\d+\.\d/);
    expect(turnsTiming).toMatch(/\bcompress;dur=\d+\.\d/);

    const itemsRes = await container.app.request('http://127.0.0.1/api/turns/trn_t1/items', {
      headers: { authorization: 'Bearer tok-timing' },
    });
    expect(itemsRes.status).toBe(200);
    expect(itemsRes.headers.get('server-timing') ?? '').toMatch(/\bdb;dur=\d+\.\d/);

    const bootApp = new Hono();
    bootApp.route(
      '/api',
      createBootstrapRoutes({
        config,
        directoryRepo: container.directoryRepo,
        workspaceRepo: container.workspaceRepo,
        sessionRepo: container.sessionRepo,
        taskRepo: container.taskRepo,
        workflowTemplateRepo: container.workflowTemplateRepo,
        workflowRunRepo: container.workflowRunRepo,
        queueRepo: container.queueRepo,
        modelCatalogService: {
          ensureWarmCatalog: async () => ({ providers: [], models: [] }),
        } as unknown as DaemonContainer['modelCatalogService'],
      }),
    );
    const bootRes = await bootApp.request('http://127.0.0.1/api/bootstrap');
    expect(bootRes.status).toBe(200);
    const bootTiming = bootRes.headers.get('server-timing') ?? '';
    expect(bootTiming).toMatch(/\bcatalog;dur=\d+\.\d/);
    expect(bootTiming).toMatch(/\bdb;dur=\d+\.\d/);
  });
});
