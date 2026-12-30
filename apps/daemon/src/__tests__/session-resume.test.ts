import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type {
  CanonicalProviderEvent,
  OpenProviderSessionInput,
  ProviderAdapter,
} from '../providers/types';
import { shouldRunAfterTurnGitRefresh } from '../sessions/turnDispatchPolicy';

const TEST_TOKEN = 'tok-resume-test';

function createFakeAdapter() {
  const openInputs: OpenProviderSessionInput[] = [];
  const sentTexts: string[] = [];
  let closedCount = 0;
  let releaseHold: (() => void) | null = null;
  let holdStartedResolve: (() => void) | null = null;

  const model: ModelDescriptor = {
    id: 'claude-sonnet-4-6',
    provider: 'antigravity',
    label: 'Claude Sonnet 4.6',
    familyLabel: 'Antigravity',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };

  const adapter: ProviderAdapter = {
    id: 'antigravity',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: false,
      mcpInjection: true,
      nativeImageInput: false,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: 'antigravity', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => {
      openInputs.push(input);
      return {
        provider: 'antigravity',
        providerSessionId: input.resumeProviderSessionId ?? `prov_${input.productSessionId}_1`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_handle, input, signal) {
      sentTexts.push(input.text);
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      void (async () => {
        if (input.text.includes('HOLD')) {
          holdStartedResolve?.();
          await new Promise<void>((resolve) => {
            const onAbort = () => resolve();
            signal?.addEventListener('abort', onAbort, { once: true });
            releaseHold = () => {
              signal?.removeEventListener('abort', onAbort);
              releaseHold = null;
              resolve();
            };
          });
        }
        q.push({ type: 'assistant_delta', itemId: `m_${sentTexts.length}`, delta: `ack:${input.text}` });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {
      closedCount += 1;
    },
  };

  return {
    adapter,
    openInputs,
    sentTexts,
    getClosedCount: () => closedCount,
    waitHoldStarted: () =>
      new Promise<void>((resolve) => {
        holdStartedResolve = resolve;
      }),
    releaseHold: () => releaseHold?.(),
  };
}

describe('System-level session resume & workflow_node parity', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-resume-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: TEST_TOKEN }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    return container;
  }

  function authPost(body?: unknown): RequestInit {
    return {
      method: 'POST',
      headers: {
        authorization: `Bearer ${TEST_TOKEN}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    };
  }

  it('evicts warm handle, reconnects via resumeProviderSessionId, and sends default or custom continuation text', async () => {
    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    await container.orchestrator.sendTurn(session.id, { text: 'Initial prompt', attachmentIds: [] });
    await container.orchestrator.waitForIdle(session.id);

    expect(fake.openInputs).toHaveLength(1);
    expect(fake.getClosedCount()).toBe(0);
    const originalProviderSessionId = `prov_${session.id}_1`;

    // Resume with empty body -> defaults to "继续"
    const res1 = await container.app.request(`/api/sessions/${session.id}/resume`, authPost());
    expect(res1.status).toBe(202);
    await container.orchestrator.waitForIdle(session.id);

    expect(fake.getClosedCount()).toBe(1);
    expect(fake.openInputs).toHaveLength(2);
    expect(fake.openInputs[1]?.resumeProviderSessionId).toBe(originalProviderSessionId);
    expect(fake.sentTexts[1]).toBe('继续');

    // Resume with custom text
    const res2 = await container.app.request(
      `/api/sessions/${session.id}/resume`,
      authPost({ text: '从刚才中断处继续检查' }),
    );
    expect(res2.status).toBe(202);
    await container.orchestrator.waitForIdle(session.id);

    expect(fake.getClosedCount()).toBe(2);
    expect(fake.openInputs).toHaveLength(3);
    expect(fake.openInputs[2]?.resumeProviderSessionId).toBe(originalProviderSessionId);
    expect(fake.sentTexts[2]).toBe('从刚才中断处继续检查');
  });

  it('rejects resume for running, archived, and missing sessions', async () => {
    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);

    const missingRes = await container.app.request('/api/sessions/ses_missing/resume', authPost());
    expect(missingRes.status).toBe(404);

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    const started = fake.waitHoldStarted();
    await container.orchestrator.sendTurn(session.id, { text: 'HOLD', attachmentIds: [] });
    await started;

    const runningRes = await container.app.request(
      `/api/sessions/${session.id}/resume`,
      authPost(),
    );
    expect(runningRes.status).toBe(409);
    expect(((await runningRes.json()) as { error: { code: string } }).error.code).toBe(
      'SESSION_ALREADY_RUNNING',
    );

    fake.releaseHold();
    await container.orchestrator.waitForIdle(session.id);

    await container.worktreeService.archiveWorkspace(workspace.id, true);
    const archivedRes = await container.app.request(
      `/api/sessions/${session.id}/resume`,
      authPost(),
    );
    expect(archivedRes.status).toBe(409);
    expect(((await archivedRes.json()) as { error: { code: string } }).error.code).toBe(
      'WORKSPACE_ARCHIVED',
    );
  });

  it('enables git refresh and tab/active-session parity for workflow_node sessions', async () => {
    expect(shouldRunAfterTurnGitRefresh({ kind: 'primary' })).toBe(true);
    expect(shouldRunAfterTurnGitRefresh({ kind: 'workflow_node' })).toBe(true);
    expect(shouldRunAfterTurnGitRefresh({ kind: 'side' })).toBe(false);

    const fake = createFakeAdapter();
    const container = await setup(fake.adapter);

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    const adopted = container.sessionRepo.adoptAsWorkflowNode(session.id, 'wfr_1:n_1', Date.now());
    expect(adopted?.kind).toBe('workflow_node');
    expect(adopted?.workflowNodeRunId).toBe('wfr_1:n_1');

    // Start a running turn on the workflow_node session, then close and reopen its tab without interrupting it
    const started = fake.waitHoldStarted();
    await container.orchestrator.sendTurn(session.id, { text: 'HOLD', attachmentIds: [] });
    await started;

    const closed = container.sessionService.closeSessions(session.id, 'single');
    expect(closed.closedSessions.map((s) => s.id)).toContain(session.id);
    expect(container.orchestrator.isSessionRunning(session.id)).toBe(true);

    const reopened = container.sessionService.reopenSession(session.id);
    expect(reopened.session.closedAt).toBeUndefined();
    expect(reopened.workspace.activeSessionId).toBe(session.id);

    const patched = await container.workspaceService.patchWorkspace(workspace.id, {
      activeSessionId: session.id,
    });
    expect(patched.workspace.activeSessionId).toBe(session.id);

    fake.releaseHold();
    await container.orchestrator.waitForIdle(session.id);
  });
});
