import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import { translateAcpSessionUpdate, type AcpUpdateStreamState } from '../providers/antigravity/itemMapper';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';
import { buildIzzyHostPrompt } from '../sessions/hostPromptBuilder';

function buildFakeAcpScript(logPath: string): string {
  return `
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + '\\n');
let reqId = 100;
let currentModel = 'alpha-model';
let currentThought = 'high';
let pendingPromptId = null;

function buildConfigOptions() {
  return [
    {
      id: 'model',
      category: 'model',
      currentValue: currentModel,
      options: [
        { value: 'alpha-model', name: 'Alpha Dynamic' },
        { value: 'beta-model', name: 'Beta Dynamic' },
        { value: 'fixed-orch', name: 'Fixed Orchestrator' },
      ],
    },
    {
      id: 'thought_level',
      category: 'thought_level',
      currentValue: currentThought,
      options: [
        { value: 'low', name: 'Low' },
        { value: 'high', name: 'High' },
        { value: 'xhigh', name: 'Extra' },
      ],
    },
  ];
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    log({ kind: 'reply_from_daemon', id: msg.id, result: msg.result });
    if (msg.id === 100 && pendingPromptId !== null) {
      const pid = pendingPromptId;
      pendingPromptId = null;
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'agy_ses_1',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc_write',
            status: 'completed',
            rawOutput: { ok: true },
            locations: [{ path: 'reports/summary.md' }],
          },
        },
      }) + '\\n');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'agy_ses_1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Done with ' + currentModel + ':' + currentThought } },
        },
      }) + '\\n');
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: pid, result: { stopReason: 'end_turn' } }) + '\\n');
    }
    return;
  }

  log({ kind: 'request', method: msg.method, params: msg.params });

  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Fake ACP', version: '9.9.9' },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { image: true },
          sessionCapabilities: { resume: {}, load: {}, close: {} },
        },
        _meta: { antigravity: { tier: true, systemPrompt: { append: true } } },
      },
    }) + '\\n');
    return;
  }

  if (msg.method === 'session/new') {
    const sid = msg.params?._meta ? 'agy_ses_1' : 'agy_probe_' + msg.id;
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: sid,
        models: {
          availableModels: [
            { modelId: 'alpha-model-low' },
            { modelId: 'alpha-model-high' },
            { modelId: 'alpha-model-xhigh' },
            { modelId: 'beta-model-low' },
            { modelId: 'beta-model-high' },
          ],
          currentModelId: 'alpha-model-high',
        },
        configOptions: buildConfigOptions(),
      },
    }) + '\\n');
    return;
  }

  if (msg.method === 'session/set_config_option') {
    if (msg.params.configId === 'model') currentModel = msg.params.value;
    if (msg.params.configId === 'thought_level') currentThought = msg.params.value;
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: { configOptions: buildConfigOptions() },
    }) + '\\n');
    return;
  }

  if (msg.method === 'session/close') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\\n');
    return;
  }

  if (msg.method === 'session/cancel') {
    if (pendingPromptId !== null) {
      const pid = pendingPromptId;
      pendingPromptId = null;
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: pid, result: { stopReason: 'cancelled' } }) + '\\n');
    }
    return;
  }

  if (msg.method === 'session/prompt') {
    const textBlock = (msg.params?.prompt || []).find((b) => b.type === 'text')?.text || '';
    if (textBlock.includes('HANG')) {
      pendingPromptId = msg.id;
      return;
    }
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'agy_ses_1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'planning...' } } },
    }) + '\\n');
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: {
        sessionId: 'agy_ses_1',
        update: {
          sessionUpdate: 'tool_call',
          toolCallId: 'tc_write',
          kind: 'edit',
          title: 'Write summary.md',
          status: 'in_progress',
          rawInput: { path: 'reports/summary.md' },
        },
      },
    }) + '\\n');

    // Ask daemon for permission before completing tool_call
    pendingPromptId = msg.id;
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: reqId,
      method: 'session/request_permission',
      params: {
        sessionId: 'agy_ses_1',
        options: [
          { optionId: 'reject_once', kind: 'reject_once' },
          { optionId: 'allow_always', kind: 'allow_always' },
        ],
      },
    }) + '\\n');
  }
});
`;
}

function createFakeCodex(): ProviderAdapter {
  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'ChatGPT / Codex',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };
  return {
    id: 'codex',
    capabilities: { nativeFork: true, nativeSystemPromptAppend: true, mcpInjection: true, nativeImageInput: false },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [model],
      openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn() {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('AntigravityAdapter (ACP) and provider lock', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('discovers dynamic models, injects systemPrompt/mcpServers, approves permissions, switches models, and cancels on abort', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-agy-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const scriptPath = path.join(tmp, 'fake-agy.cjs');
    const logPath = path.join(tmp, 'acp-log.ndjson');
    await fs.writeFile(scriptPath, buildFakeAcpScript(logPath), 'utf8');

    const adapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptPath],
      probeCwd: tmp,
    });
    cleanups.push(() => adapter.dispose());

    const health = await adapter.checkHealth();
    expect(health).toEqual({
      provider: 'antigravity',
      available: true,
      cliVersion: 'agy/9.9.9',
      authenticated: true,
    });

    const models = await adapter.listModels({ forceRefresh: true });
    expect(models.map((m) => m.id)).toEqual(['alpha-model', 'beta-model', 'fixed-orch']);
    expect(models[0]?.thinkingOptions.map((t) => t.id)).toEqual(['low', 'high', 'xhigh']);
    expect(models[1]?.thinkingOptions.map((t) => t.id)).toEqual(['low', 'high']);
    expect(models[2]?.thinkingOptions).toEqual([]);
    expect(models[2]?.defaultThinking).toBe('default');

    const handle = await adapter.openSession({
      productSessionId: 'ses_p1',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'low',
      accessMode: 'full',
      mcpEndpointUrl: 'http://127.0.0.1:41999/mcp',
      mcpBearerToken: 'mcp-secret',
      systemPromptAppend: buildIzzyHostPrompt({
        productSessionId: 'ses_p1',
        role: 'primary',
        cwd: tmp,
        mcpEnabled: true,
      }),
    });
    expect(handle.providerSessionId).toBe('agy_ses_1');

    const events: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      { text: 'Build report', attachments: [], modelId: 'beta-model', thinkingLevel: 'low' },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events.some((e) => e.type === 'reasoning_delta')).toBe(true);
    expect(events.some((e) => e.type === 'reasoning_done')).toBe(true);
    expect(events.some((e) => e.type === 'artifact_candidate' && e.filePath === 'reports/summary.md')).toBe(true);
    expect(events.some((e) => e.type === 'assistant_delta' && e.delta.includes('beta-model:low'))).toBe(true);
    expect(events.at(-1)?.type).toBe('turn_completed');

    // Cancellation propagates session/cancel
    const abortController = new AbortController();
    const cancelEvents: CanonicalProviderEvent[] = [];
    const iter = adapter.sendTurn(
      handle,
      { text: 'HANG', attachments: [], modelId: 'beta-model', thinkingLevel: 'low' },
      abortController.signal,
    );
    setTimeout(() => abortController.abort(), 25);
    for await (const evt of iter) {
      cancelEvents.push(evt);
    }
    expect(cancelEvents.at(-1)?.type).toBe('turn_interrupted');

    const logs = (await fs.readFile(logPath, 'utf8'))
      .trim()
      .split('\n')
      .map(
        (l) =>
          JSON.parse(l) as {
            kind: string;
            id?: number;
            method?: string;
            params?: any;
            result?: any;
          },
      );

    const newReq = logs.find((l) => l.method === 'session/new' && l.params?._meta);
    expect(newReq?.params?._meta?.antigravity?.systemPrompt?.append).toContain('ses_p1');
    expect(newReq?.params?._meta?.antigravity?.systemPrompt?.append).not.toContain('artifact_dir:');
    expect(newReq?.params?._meta?.antigravity?.systemPrompt?.append).not.toContain('register_artifact');
    expect(newReq?.params?.mcpServers?.[0]?.url).toBe('http://127.0.0.1:41999/mcp');
    const permReply = logs.find((l) => l.kind === 'reply_from_daemon' && l.id === 100);
    expect(permReply?.result?.outcome?.optionId).toBe('allow_always');
  });

  it('allows pre-turn cross-provider switching and enforces 409 PROVIDER_LOCKED after first turn', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-lock-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const scriptPath = path.join(tmp, 'fake-agy.cjs');
    const logPath = path.join(tmp, 'acp-log.ndjson');
    await fs.writeFile(scriptPath, buildFakeAcpScript(logPath), 'utf8');

    const agyAdapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptPath],
      probeCwd: tmp,
    });
    const token = 'tok-lock';
    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
      { adapters: { codex: createFakeCodex(), antigravity: agyAdapter } },
    );
    cleanups.push(() => container.close());

    const { session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });

    // Before first turn: switching codex -> antigravity succeeds
    const switchPre = await container.app.request(`/api/sessions/${session.id}/model`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'antigravity', modelId: 'alpha-model', thinkingLevel: 'high' }),
    });
    expect(switchPre.status).toBe(200);

    // Send first turn -> locks provider to antigravity
    const turnRes = await container.app.request(`/api/sessions/${session.id}/turns`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Run on antigravity' }),
    });
    expect(turnRes.status).toBe(202);
    await container.orchestrator.waitForIdle(session.id);

    // Post-first-turn: switching antigravity -> codex fails with 409 PROVIDER_LOCKED
    const switchCross = await container.app.request(`/api/sessions/${session.id}/model`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' }),
    });
    expect(switchCross.status).toBe(409);
    expect(((await switchCross.json()) as { error: { code: string } }).error.code).toBe('PROVIDER_LOCKED');

    // Post-first-turn: switching within antigravity models succeeds
    const switchSame = await container.app.request(`/api/sessions/${session.id}/model`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ provider: 'antigravity', modelId: 'beta-model', thinkingLevel: 'low' }),
    });
    expect(switchSame.status).toBe(200);
  });

  it('ignores read tool files for artifacts while capturing edit artifacts and splitting interleaved reasoning', () => {
    const state: AcpUpdateStreamState = {
      turnKey: '1',
      reasoningSeq: 0,
      reasoningOpen: false,
      reasoningStartedAt: null,
      messageSeq: 0,
      messageOpen: false,
      toolMeta: new Map(),
      editArtifactPaths: new Map(),
    };

    const ev1 = translateAcpSessionUpdate(
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'first thought' } },
      state,
    );
    expect(ev1[0]).toEqual({ type: 'reasoning_delta', itemId: 'agy_reason_1_0', delta: 'first thought' });

    const ev2 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_read_readme',
        kind: 'read',
        title: 'File README.md',
        status: 'in_progress',
        rawInput: { Path: '/repo/README.md' },
      },
      state,
    );
    expect(ev2.some((e) => e.type === 'reasoning_done' && e.itemId === 'agy_reason_1_0' && typeof e.durationMs === 'number')).toBe(true);
    expect(ev2.some((e) => e.type === 'tool_start')).toBe(true);

    const ev3 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_read_readme',
        status: 'completed',
        locations: [{ path: '/repo/README.md' }],
      },
      state,
    );
    expect(ev3.some((e) => e.type === 'tool_end')).toBe(true);
    expect(ev3.some((e) => e.type === 'artifact_candidate')).toBe(false);

    const ev4 = translateAcpSessionUpdate(
      { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'second thought' } },
      state,
    );
    expect(ev4[0]).toEqual({ type: 'reasoning_delta', itemId: 'agy_reason_1_1', delta: 'second thought' });

    const ev5 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call',
        toolCallId: 'tc_edit_doc',
        kind: 'edit',
        title: 'Edit reports/summary.md',
        status: 'in_progress',
        rawInput: { Path: 'reports/summary.md' },
      },
      state,
    );
    expect(ev5.some((e) => e.type === 'reasoning_done' && e.itemId === 'agy_reason_1_1')).toBe(true);

    const ev6 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_edit_doc',
        status: 'completed',
      },
      state,
    );
    expect(ev6.some((e) => e.type === 'artifact_candidate' && e.filePath === 'reports/summary.md')).toBe(true);

    // Editing ordinary repo docs should not emit auto artifact candidates, while HTML deliverables do
    const ev7 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_edit_repo_docs',
        kind: 'edit',
        title: 'Update README & foundation docs',
        status: 'completed',
        rawInput: { Path: 'README.md' },
        locations: [{ path: 'docs/foundation.md' }],
      },
      state,
    );
    expect(ev7.some((e) => e.type === 'artifact_candidate')).toBe(false);

    const ev8 = translateAcpSessionUpdate(
      {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'tc_edit_html',
        kind: 'edit',
        title: 'Create card preview',
        status: 'completed',
        rawInput: { Path: 'preview/card.html' },
      },
      state,
    );
    expect(ev8.some((e) => e.type === 'artifact_candidate' && e.filePath === 'preview/card.html')).toBe(true);
  });
});
