import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { BootstrapResponse, ButlerStateResponse, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { MAX_BUTLER_MEMORIES } from '../butler/butlerMemoryService';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

function makeAuthHeaders(token = 'butler-http-tok') {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function makeEchoAdapter(): ProviderAdapter {
  return {
    id: 'codex',
    capabilities: {
      nativeFork: false,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    async checkHealth() {
      return { provider: 'codex', available: true, authenticated: true };
    },
    async listModels() {
      return [
        {
          id: 'gpt-6.3-astra',
          label: 'GPT 6.3 Astra',
          familyLabel: 'GPT 6.3 Astra',
          provider: 'codex',
          defaultThinking: 'high',
          thinkingOptions: [{ id: 'high', label: 'High' }],
          supportsVision: false,
        },
      ];
    },
    async openSession(input) {
      return {
        provider: 'codex',
        providerSessionId: input.resumeProviderSessionId ?? 'ps_echo_1',
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_h, input) {
      const queue = createAsyncEventQueue<CanonicalProviderEvent>();
      queue.push({ type: 'assistant_delta', itemId: 'm1', delta: `收到：${input.text}` });
      queue.push({ type: 'turn_completed' });
      queue.finish();
      return queue;
    },
    async interruptTurn() {},
    async closeSession() {},
  };
}

describe('Butler HTTP routes, bootstrap summary, and memory limits', () => {
  const containers: DaemonContainer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) await c.close();
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  async function setup() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-butler-http-'));
    tempDirs.push(dir);
    const config = loadDaemonConfig({ izzyHome: dir, port: 0, token: 'butler-http-tok' });
    const container = createDaemonContainer(config, {
      adapters: { codex: makeEchoAdapter(), antigravity: makeEchoAdapter() },
    });
    containers.push(container);
    await container.mcpBridge.start();
    return container;
  }

  it('exposes butlerSummary on /api/bootstrap and supports message/model/pagination routes', async () => {
    const container = await setup();
    const headers = makeAuthHeaders();

    const bootRes = await container.app.request('/api/bootstrap', { headers });
    expect(bootRes.status).toBe(200);
    const boot = (await bootRes.json()) as BootstrapResponse;
    expect(boot.butlerSummary?.isRunning).toBe(false);
    expect(boot.butlerSummary?.latestSeq).toBe(0);

    const modelRes = await container.app.request('/api/butler/model', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' }),
    });
    expect(modelRes.status).toBe(200);

    const sendRes = await container.app.request('/api/butler/messages', {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '你好管家' }),
    });
    expect(sendRes.status).toBe(201);
    await container.butlerOrchestrator.waitForIdle();

    const stateRes = await container.app.request('/api/butler/state?limit=1', { headers });
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as ButlerStateResponse;
    expect(state.entries).toHaveLength(1);
    expect(state.hasMore).toBe(true);

    const olderRes = await container.app.request(
      `/api/butler/entries?beforeSeq=${state.entries[0]!.seq}&limit=10`,
      { headers },
    );
    expect(olderRes.status).toBe(200);
    const older = (await olderRes.json()) as { entries: Array<{ role: string }>; hasMore: boolean };
    expect(older.entries).toHaveLength(1);
    expect(older.entries[0]?.role).toBe('user');
    expect(older.hasMore).toBe(false);
  });

  it('supports memory CRUD and enforces the 100-item limit with 409 BUTLER_MEMORY_LIMIT', async () => {
    const container = await setup();
    const headers = makeAuthHeaders();

    const createRes = await container.app.request('/api/butler/memories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: '工作流先生成草稿再问我' }),
    });
    expect(createRes.status).toBe(201);
    const { memory } = (await createRes.json()) as { memory: { id: string; content: string } };
    expect(memory.content).toBe('工作流先生成草稿再问我');

    const patchRes = await container.app.request(`/api/butler/memories/${memory.id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ content: '所有破坏性操作先确认' }),
    });
    expect(patchRes.status).toBe(200);

    for (let i = 1; i < MAX_BUTLER_MEMORIES; i += 1) {
      container.butlerMemoryService.add(`记忆 ${i}`, 'user');
    }
    const overflowRes = await container.app.request('/api/butler/memories', {
      method: 'POST',
      headers,
      body: JSON.stringify({ content: '超出上限' }),
    });
    expect(overflowRes.status).toBe(409);
    const body = (await overflowRes.json()) as { error: { code: string } };
    expect(body.error.code).toBe('BUTLER_MEMORY_LIMIT');

    const delRes = await container.app.request(`/api/butler/memories/${memory.id}`, {
      method: 'DELETE',
      headers,
    });
    expect(delRes.status).toBe(204);
  });

  it('updates and clears dispatchModel via PATCH /api/butler/dispatch-model and publishes WS events', async () => {
    const container = await setup();
    const headers = makeAuthHeaders();
    const events: ServerWsEvent[] = [];
    container.eventBus.subscribe((e) => events.push(e));

    const target = {
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'medium' as const,
    };

    const patchRes = await container.app.request('/api/butler/dispatch-model', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ dispatchModel: target }),
    });
    expect(patchRes.status).toBe(200);
    expect(await patchRes.json()).toEqual({ dispatchModel: target });

    const boot = (await (
      await container.app.request('/api/bootstrap', { headers })
    ).json()) as BootstrapResponse;
    expect(boot.butlerSummary?.dispatchModel).toEqual(target);

    const state = (await (
      await container.app.request('/api/butler/state', { headers })
    ).json()) as ButlerStateResponse;
    expect(state.state.dispatchModel).toEqual(target);

    const clearRes = await container.app.request('/api/butler/dispatch-model', {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ dispatchModel: null }),
    });
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ dispatchModel: null });

    const cfgEvents = events.filter(
      (e): e is Extract<ServerWsEvent, { type: 'butler_config_updated' }> =>
        e.type === 'butler_config_updated',
    );
    expect(cfgEvents.map((e) => e.dispatchModel)).toEqual([target, null]);
  });
});
