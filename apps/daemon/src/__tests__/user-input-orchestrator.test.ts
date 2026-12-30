import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor, ServerWsEvent, UserInputQuestion } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  ProviderAdapter,
  ProviderSessionHandle,
  ProviderTurnInput,
  ProviderUserInputResolution,
} from '../providers/types';

function createInteractiveCodexProvider() {
  const models: ModelDescriptor[] = [
    {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'ChatGPT / Codex',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: true,
    },
  ];
  const waiters = new Map<string, (res: ProviderUserInputResolution) => void>();
  const steeredTexts: string[] = [];

  const adapter: ProviderAdapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSteer: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => models,
    openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle: ProviderSessionHandle, _input: ProviderTurnInput, signal: AbortSignal) {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const questions: UserInputQuestion[] = [
        {
          id: 'db',
          question: '选择数据库？',
          kind: 'single_select',
          required: true,
          allowCustomInput: true,
          options: [
            { id: 'pg', label: 'PostgreSQL' },
            { id: 'sqlite', label: 'SQLite' },
          ],
        },
      ];

      let closed = false;
      const finishInterrupted = () => {
        if (closed) return;
        closed = true;
        waiters.delete(requestId);
        q.push({ type: 'turn_interrupted' });
        q.finish();
      };
      signal.addEventListener('abort', finishInterrupted, { once: true });

      setTimeout(() => {
        if (closed) return;
        q.push({ type: 'assistant_delta', itemId: 'msg_1', delta: '请确认方案' });
        q.push({
          type: 'user_input_requested',
          requestId,
          origin: 'codex_request_user_input',
          questions,
        });
        waiters.set(requestId, (resolution) => {
          if (closed) return;
          const answerSummary =
            resolution.action === 'skip'
              ? 'SKIPPED'
              : (resolution.answers.db?.selectedOptionIds.join(',') || resolution.answers.db?.customText || '');
          setTimeout(() => {
            if (closed) return;
            q.push({
              type: 'assistant_delta',
              itemId: 'msg_after',
              delta: `已继续:${answerSummary}`,
            });
            closed = true;
            q.push({ type: 'turn_completed' });
            q.finish();
          }, 10);
        });
      }, 10);

      return q;
    },
    async resolveUserInput(_handle, requestId, resolution) {
      const fn = waiters.get(requestId);
      if (fn) {
        waiters.delete(requestId);
        fn(resolution);
      }
    },
    async steerTurn(_handle, input) {
      steeredTexts.push(input.text);
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return { adapter, steeredTexts };
}

describe('UserInputCoordinator HTTP/WS/Steer/Interrupt flows', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupSession() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-user-input-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const { adapter, steeredTexts } = createInteractiveCodexProvider();
    const stubAgy: ProviderAdapter = {
      ...adapter,
      id: 'antigravity',
      checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
      listModels: async () => [],
    };
    const container = createDaemonContainer(loadDaemonConfig({ izzyHome: tmp, token: 'tok-ui' }), {
      adapters: { codex: adapter, antigravity: stubAgy },
    });
    cleanups.push(() => container.close());

    const wsDir = path.join(tmp, 'ws');
    await fs.mkdir(wsDir, { recursive: true });
    const dir = container.directoryRepo.insert({
      id: 'dir_ui',
      name: 'ws',
      path: wsDir,
      kind: 'dir',
      collapsed: false,
      createdAt: Date.now(),
    });
    const ws = container.workspaceRepo.insert({
      id: 'ws_ui',
      directoryId: dir.id,
      primarySessionId: 'ses_ui',
      activeSessionId: 'ses_ui',
      title: 'UI Test',
      kind: 'dir',
      status: 'active',
      sourcePath: wsDir,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: Date.now(),
      createdAt: Date.now(),
    });
    const session = container.sessionRepo.insert({
      id: 'ses_ui',
      workspaceId: ws.id,
      kind: 'primary',
      title: 'UI Test',
      provider: 'codex',
      providerLocked: false,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 0,
      openedAt: Date.now(),
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const events: ServerWsEvent[] = [];
    const origPublish = container.eventBus.publish.bind(container.eventBus);
    container.eventBus.publish = (payload) => {
      const ev = origPublish(payload);
      events.push(ev);
      return ev;
    };

    const headers = {
      Authorization: 'Bearer tok-ui',
      'Content-Type': 'application/json',
    };

    return { container, session, events, headers, steeredTexts };
  }

  async function waitForPending(
    events: ServerWsEvent[],
    sessionId: string,
  ): Promise<string> {
    for (let i = 0; i < 60; i += 1) {
      const evt = events.findLast(
        (e) => e.type === 'user_input_updated' && e.sessionId === sessionId,
      );
      if (evt?.type === 'user_input_updated' && evt.pending) {
        return evt.pending.requestId;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    throw new Error('Timed out waiting for user_input_updated');
  }

  it('exposes pending request in bootstrap, rejects invalid/stale submissions, and persists user_input item on submit', async () => {
    const { container, session, events, headers } = await setupSession();
    const res = await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'start', attachmentIds: [] }),
    });
    expect(res.status).toBe(202);

    const requestId = await waitForPending(events, session.id);

    const bootRes = await container.app.request('/api/bootstrap', { headers });
    const bootJson = (await bootRes.json()) as { pendingUserInputsBySession?: Record<string, { requestId: string }> };
    expect(bootJson.pendingUserInputsBySession?.[session.id]?.requestId).toBe(requestId);

    const invalidRes = await container.app.request(`/api/sessions/${session.id}/user-input`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestId, action: 'submit', answers: {} }),
    });
    expect(invalidRes.status).toBe(400);
    expect(((await invalidRes.json()) as { error: { code: string } }).error.code).toBe(
      'USER_INPUT_INVALID',
    );
    expect(container.orchestrator.listPendingUserInputs()[session.id]?.requestId).toBe(requestId);

    const okRes = await container.app.request(`/api/sessions/${session.id}/user-input`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId,
        action: 'submit',
        answers: { db: { selectedOptionIds: ['pg'], customText: '' } },
      }),
    });
    expect(okRes.status).toBe(200);
    const okJson = (await okRes.json()) as { ok: true; status: string };
    expect(okJson.status).toBe('answered');

    const staleRes = await container.app.request(`/api/sessions/${session.id}/user-input`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ requestId, action: 'skip' }),
    });
    expect(staleRes.status).toBe(409);
    expect(((await staleRes.json()) as { error: { code: string } }).error.code).toBe(
      'USER_INPUT_NOT_PENDING',
    );

    await container.orchestrator.waitForIdle(session.id);
    const turns = container.turnRepo.listBySessionCursor(session.id, undefined, 10).turns;
    expect(turns).toHaveLength(1);
    const uiIdx = turns[0]!.items.findIndex((i) => i.type === 'user_input');
    const afterIdx = turns[0]!.items.findIndex(
      (i) => i.type === 'assistant_text' && i.text.includes('已继续:pg'),
    );
    expect(uiIdx).toBeGreaterThan(-1);
    expect(afterIdx).toBeGreaterThan(uiIdx);
  });

  it('skips pending user_input BEFORE native steer and marks interrupted on interrupt', async () => {
    const { container, session, events, headers, steeredTexts } = await setupSession();
    await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'turn 1', attachmentIds: [] }),
    });
    await waitForPending(events, session.id);

    const steerRes = await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: '改用 SQLite 吧', attachmentIds: [] }),
    });
    expect(steerRes.status).toBe(202);
    expect(steeredTexts).toEqual(['改用 SQLite 吧']);
    await container.orchestrator.waitForIdle(session.id);

    const t1 = container.turnRepo.listBySessionCursor(session.id, undefined, 10).turns[0]!;
    const skippedIdx = t1.items.findIndex((i) => i.type === 'user_input' && i.status === 'skipped');
    const steerIdx = t1.items.findIndex((i) => i.type === 'user_steer');
    expect(skippedIdx).toBeGreaterThan(-1);
    expect(steerIdx).toBeGreaterThan(skippedIdx);

    events.length = 0;
    await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ text: 'turn 2', attachmentIds: [] }),
    });
    await waitForPending(events, session.id);

    const intRes = await container.app.request(`/api/sessions/${session.id}/interrupt`, {
      method: 'POST',
      headers,
    });
    expect(intRes.status).toBe(200);
    await container.orchestrator.waitForIdle(session.id);

    const t2 = container.turnRepo.listBySessionCursor(session.id, undefined, 10).turns[1]!;
    expect(t2.status).toBe('interrupted');
    const interruptedUiIdx = t2.items.findIndex(
      (i) => i.type === 'user_input' && i.status === 'interrupted',
    );
    const interruptedErrIdx = t2.items.findIndex(
      (i) => i.type === 'error' && i.code === 'INTERRUPTED',
    );
    expect(interruptedUiIdx).toBeGreaterThan(-1);
    expect(interruptedErrIdx).toBeGreaterThan(interruptedUiIdx);
    expect(container.orchestrator.listPendingUserInputs()).toEqual({});
  });
});
