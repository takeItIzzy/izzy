import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

async function callMcpRpc(
  endpointUrl: string,
  token: string,
  method: string,
  params: unknown,
  id = 1,
): Promise<{ status: number; json: any }> {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

describe('Enhanced izzy MCP bridge for side chat', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  function createAntigravityNoSteerFake() {
    let releaseSlowTurn: (() => void) | null = null;
    let slowTurnStarted: (() => void) | null = null;
    const waitUntilSlowStarted = () =>
      new Promise<void>((resolve) => {
        slowTurnStarted = resolve;
      });
    let interruptedCount = 0;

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
      openSession: async (input) => ({
        provider: 'antigravity',
        providerSessionId: `acp_${input.accessMode}_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn(_handle, input, signal) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          if (input.text.includes('SLOW_NO_INTERRUPT')) {
            q.push({ type: 'assistant_delta', itemId: 'm_slow', delta: 'Running slow turn...' });
            slowTurnStarted?.();
            await new Promise<void>((resolve) => {
              const onAbort = () => {
                interruptedCount += 1;
                resolve();
              };
              signal?.addEventListener('abort', onAbort, { once: true });
              releaseSlowTurn = () => {
                signal?.removeEventListener('abort', onAbort);
                releaseSlowTurn = null;
                resolve();
              };
            });
            q.push({ type: 'assistant_delta', itemId: 'm_slow', delta: ' Done.' });
          } else if (input.text.includes('LONG_REPLY')) {
            q.push({ type: 'assistant_delta', itemId: 'm_long', delta: 'X'.repeat(1200) });
          } else {
            q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Echo:${input.text}` });
          }
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {
        interruptedCount += 1;
      },
      closeSession: async () => {},
    };

    return {
      adapter,
      waitUntilSlowStarted,
      releaseSlowTurn: () => releaseSlowTurn?.(),
      getInterruptedCount: () => interruptedCount,
    };
  }

  async function setupContainer(fake: ProviderAdapter): Promise<DaemonContainer> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-side-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok-mcp-side' }),
      { adapters: { antigravity: fake } },
    );
    cleanups.push(() => container.close());
    await container.mcpBridge.start();
    return container;
  }

  it('exposes initialize instructions, filters tools for side sessions, and provides paginated turn outlines & bounded read_session', async () => {
    const fake = createAntigravityNoSteerFake();
    const container = await setupContainer(fake.adapter);

    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    await container.orchestrator.sendTurn(primary.id, { text: 'First prompt', attachmentIds: [] });
    await container.orchestrator.waitForIdle(primary.id);
    await container.orchestrator.sendTurn(primary.id, { text: 'LONG_REPLY', attachmentIds: [] });
    await container.orchestrator.waitForIdle(primary.id);
    await container.orchestrator.sendTurn(primary.id, { text: 'Third prompt', attachmentIds: [] });
    await container.orchestrator.waitForIdle(primary.id);

    const sideRes = await container.orchestrator.createAndSendSideSession(workspace.id, {
      parentSessionId: primary.id,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
      text: 'Side initial question',
      quotes: [],
    });
    const side = sideRes.session;
    await container.orchestrator.waitForIdle(side.id);

    const sideConn = container.mcpBridge.issueSessionConnection(
      side.id,
      workspace.id,
      side.kind,
      side.parentSessionId,
    )!;
    expect(sideConn.allowedTools).toEqual([
      'list_sessions',
      'list_session_turns',
      'read_session',
      'send_to_session',
      'list_tasks',
      'get_task',
      'browser_inspect',
      'browser_screenshot',
      'workflow_inspect',
      'share_preview',
      'list_annotations',
    ]);

    // initialize returns namespace disambiguation instructions
    const initRpc = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'initialize', {});
    expect(initRpc.json.result.instructions).toContain('ses_');

    // tools/list hides register_artifact from side sessions
    const listTools = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/list', {});
    const toolNames = (listTools.json.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toEqual([
      'list_sessions',
      'list_session_turns',
      'read_session',
      'send_to_session',
      'list_tasks',
      'get_task',
      'browser_inspect',
      'browser_screenshot',
      'workflow_inspect',
      'share_preview',
      'list_annotations',
    ]);

    // Removed register_artifact fails explicitly as unknown tool
    const regDenied = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'register_artifact',
      arguments: { path: 'notes.md' },
    });
    expect(regDenied.json.result.isError).toBe(true);
    expect(regDenied.json.result.content[0].text).toContain('Unknown MCP tool');

    // list_session_turns supports bounded previews & beforeSeq cursor pagination without leaking providerSessionId
    const outlinesPage1 = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'list_session_turns',
      arguments: { sessionId: primary.id, limit: 2 },
    });
    const p1 = outlinesPage1.json.result.structuredContent;
    expect(p1.hasMore).toBe(true);
    expect(p1.session.providerSessionId).toBeUndefined();
    expect(p1.turns.map((t: { seq: number }) => t.seq)).toEqual([2, 3]);
    expect(p1.turns[0].assistantPreview.length).toBeLessThanOrEqual(200);

    const outlinesPage2 = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'list_session_turns',
      arguments: { sessionId: primary.id, beforeSeq: 2, limit: 2 },
    });
    const p2 = outlinesPage2.json.result.structuredContent;
    expect(p2.hasMore).toBe(false);
    expect(p2.turns.map((t: { seq: number }) => t.seq)).toEqual([1]);

    // read_session with turnSeqs + maxCharsPerTurn truncation
    const readTargeted = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'read_session',
      arguments: { sessionId: primary.id, turnSeqs: [2], maxCharsPerTurn: 500 },
    });
    const readContent = readTargeted.json.result.structuredContent;
    expect(readContent.session.providerSessionId).toBeUndefined();
    expect(readContent.turns).toHaveLength(1);
    expect(readContent.turns[0].seq).toBe(2);
    expect(readContent.turns[0].totalChars).toBe(1200);
    expect(readContent.turns[0].truncated).toBe(true);
    expect(readContent.turns[0].nextCharOffset).toBe(500);
    expect(readContent.turns[0].assistantText).toHaveLength(500);

    const readChunk2 = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'read_session',
      arguments: { sessionId: primary.id, turnSeqs: [2], maxCharsPerTurn: 500, charOffset: 500 },
    });
    const chunk2 = readChunk2.json.result.structuredContent.turns[0];
    expect(chunk2.charOffset).toBe(500);
    expect(chunk2.nextCharOffset).toBe(1000);
    expect(chunk2.truncated).toBe(true);
    expect(chunk2.assistantText).toHaveLength(500);

    const readChunk3 = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'read_session',
      arguments: { sessionId: primary.id, turnSeqs: [2], maxCharsPerTurn: 500, charOffset: 1000 },
    });
    const chunk3 = readChunk3.json.result.structuredContent.turns[0];
    expect(chunk3.charOffset).toBe(1000);
    expect(chunk3.nextCharOffset).toBeUndefined();
    expect(chunk3.truncated).toBe(false);
    expect(chunk3.assistantText).toHaveLength(200);
    expect(readContent.turns[0].assistantText + chunk2.assistantText + chunk3.assistantText).toHaveLength(
      1200,
    );

    // Invalid sessionId returns self-healing error mentioning ses_* and primary session hint
    const invalidRead = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'read_session',
      arguments: { sessionId: 'acp_thread_wrong_namespace' },
    });
    expect(invalidRead.json.result.isError).toBe(true);
    expect(invalidRead.json.result.content[0].text).toContain('ses_');
    expect(invalidRead.json.result.content[0].text).toContain(primary.id);
  });

  it('enqueues send_to_session with originSessionId when target is running without interrupting, and executes immediately when idle', async () => {
    const fake = createAntigravityNoSteerFake();
    const container = await setupContainer(fake.adapter);

    const { workspace, session: primary } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
    });

    const sideRes = await container.orchestrator.createAndSendSideSession(workspace.id, {
      parentSessionId: primary.id,
      provider: 'antigravity',
      modelId: 'claude-sonnet-4-6',
      thinkingLevel: 'high',
      text: 'Init side session',
      quotes: [],
    });
    const side = sideRes.session;
    await container.orchestrator.waitForIdle(side.id);

    const sideConn = container.mcpBridge.issueSessionConnection(
      side.id,
      workspace.id,
      side.kind,
      side.parentSessionId,
    )!;

    // 1. Start a slow running turn on primary (Antigravity / nativeSteer=false)
    const slowStartedPromise = fake.waitUntilSlowStarted();
    await container.orchestrator.sendTurn(primary.id, {
      text: 'SLOW_NO_INTERRUPT',
      attachmentIds: [],
    });
    await slowStartedPromise;
    expect(container.orchestrator.isSessionRunning(primary.id)).toBe(true);

    // 2. Call send_to_session while primary is busy -> must enqueue without interrupting
    const queuedRpc = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: {
        targetSessionId: primary.id,
        message: 'Advice from side chat while busy',
        mode: 'wait',
      },
    });
    const queuedRes = queuedRpc.json.result.structuredContent;
    expect(queuedRes.delivery).toBe('queued');
    expect(queuedRes.accepted).toBe(true);
    expect(queuedRes.queuePosition).toBe(1);
    expect(queuedRes.queuedMessageId).toBeTruthy();
    expect(fake.getInterruptedCount()).toBe(0);

    const queueSnapshot = container.queueRepo.getQueue(primary.id);
    expect(queueSnapshot.batches).toHaveLength(1);
    expect(queueSnapshot.batches[0]!.messages[0]!.originSessionId).toBe(side.id);

    // 3. Release slow turn -> slow turn completes uninterrupted, queued message auto-drains with originSessionId
    fake.releaseSlowTurn();
    await container.orchestrator.waitForIdle(primary.id);
    // Allow microtask auto-drain turn to start & finish
    for (let i = 0; i < 10; i++) {
      const turnsCheck = container.turnRepo.listBySessionCursor(primary.id).turns;
      if (turnsCheck.length >= 2 && turnsCheck[1]!.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 25));
      await container.orchestrator.waitForIdle(primary.id);
    }

    const { turns } = container.turnRepo.listBySessionCursor(primary.id);
    expect(turns).toHaveLength(2);
    expect(turns[0]!.status).toBe('completed');
    expect(turns[1]!.originSessionId).toBe(side.id);
    expect(turns[1]!.userText).toBe('Advice from side chat while busy');
    expect(fake.getInterruptedCount()).toBe(0);

    // 4. Call send_to_session when primary is idle -> executes immediately with originSessionId
    const immediateRpc = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: {
        targetSessionId: primary.id,
        message: 'Immediate follow-up while idle',
        mode: 'wait',
      },
    });
    expect(immediateRpc.json.result.structuredContent.delivery).toBe('completed');
    const afterImmediate = container.turnRepo.listBySessionCursor(primary.id).turns;
    expect(afterImmediate).toHaveLength(3);
    expect(afterImmediate[2]!.originSessionId).toBe(side.id);
    expect(afterImmediate[2]!.userText).toBe('Immediate follow-up while idle');
  });
});
