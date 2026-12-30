import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import { CodexAdapter } from '../providers/codex/codexAdapter';
import { ProviderProcessPool } from '../providers/processPool';
import type { CanonicalProviderEvent, OpenProviderSessionInput, ProviderAdapter } from '../providers/types';

function createPoolMockAdapter() {
  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'Codex',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };
  let opens = 0;
  let closes = 0;
  const adapter: ProviderAdapter = {
    id: 'codex',
    capabilities: { nativeFork: false, nativeSystemPromptAppend: true, mcpInjection: true, nativeImageInput: false },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => {
      opens += 1;
      return {
        provider: 'codex',
        providerSessionId: `thr_${opens}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn: () => {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {
      closes += 1;
    },
  };
  return { adapter, getOpens: () => opens, getCloses: () => closes };
}

function buildFakeCodexRebindScript(logPath: string): string {
  return String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + '\n');
let turnSeq = 0;
const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (!msg.id && msg.method === 'initialized') return;
  log({ method: msg.method, params: msg.params });

  if (msg.method === 'initialize') {
    send({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'codex-rebind/0.1' } });
    return;
  }
  if (msg.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr_rebind_1' } } });
    return;
  }
  if (msg.method === 'thread/unsubscribe') {
    send({ jsonrpc: '2.0', id: msg.id, result: { status: 'unsubscribed' } });
    return;
  }
  if (msg.method === 'thread/resume') {
    send({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: msg.params.threadId } } });
    return;
  }
  if (msg.method === 'turn/start') {
    turnSeq += 1;
    const turnId = 'trn_' + turnSeq;
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: turnId } } });
    setTimeout(() => {
      send({
        method: 'turn/completed',
        params: { threadId: msg.params.threadId, turn: { id: turnId, status: 'completed', error: null } },
      });
    }, 5);
  }
});
`;
}

describe('ProviderProcessPool binding key & CodexAdapter rebind protocol', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('hits warm cache for model/thinking/resume/tool-order changes and evicts on binding changes', async () => {
    const mock = createPoolMockAdapter();
    const pool = new ProviderProcessPool();
    cleanups.push(() => pool.closeAll());

    const base: OpenProviderSessionInput = {
      productSessionId: 'ses_bind',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
      mcpEndpointUrl: 'http://127.0.0.1:41999/mcp',
      mcpBearerToken: 'tok_1',
      mcpAllowedTools: ['read_session', 'list_sessions'],
      systemPromptAppend: 'role: primary',
    };

    const h1 = await pool.acquire(base, mock.adapter);
    pool.release('ses_bind');
    expect(mock.getOpens()).toBe(1);

    // Changing modelId, thinkingLevel, resumeProviderSessionId, or tool order keeps warm handle
    const hWarm = await pool.acquire(
      {
        ...base,
        modelId: 'gpt-6.3-mini',
        thinkingLevel: 'low',
        resumeProviderSessionId: 'thr_prev',
        mcpAllowedTools: ['list_sessions', 'read_session'],
      },
      mock.adapter,
    );
    expect(hWarm.providerSessionId).toBe(h1.providerSessionId);
    expect(mock.getOpens()).toBe(1);
    expect(mock.getCloses()).toBe(0);
    pool.release('ses_bind');

    const mutations: Array<Partial<OpenProviderSessionInput>> = [
      { mcpBearerToken: 'tok_2' },
      { mcpAllowedTools: ['list_sessions', 'read_session', 'complete_workflow_node'] },
      { mcpEndpointUrl: 'http://127.0.0.1:42000/mcp' },
      { systemPromptAppend: 'role: workflow_node' },
      { resumedExtraSystemPrompt: 'Workflow Node Context' },
    ];

    let expectedOpens = 1;
    let expectedCloses = 0;
    let current = base;
    for (const patch of mutations) {
      current = { ...current, ...patch };
      await pool.acquire(current, mock.adapter);
      expectedOpens += 1;
      expectedCloses += 1;
      expect(mock.getOpens()).toBe(expectedOpens);
      expect(mock.getCloses()).toBe(expectedCloses);
      pool.release('ses_bind');
    }
  });

  it('unsubscribes Codex thread on closeSession and injects resumed workflow context once after resume', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-codex-rebind-'));
    const scriptPath = path.join(tmp, 'fake-codex-rebind.cjs');
    const logPath = path.join(tmp, 'codex-rebind.ndjson');
    await fs.writeFile(scriptPath, buildFakeCodexRebindScript(logPath), 'utf8');

    const adapter = new CodexAdapter({ binary: process.execPath, args: [scriptPath] });
    cleanups.push(async () => {
      await adapter.dispose();
      await fs.rm(tmp, { recursive: true, force: true });
    });

    const drainTurn = async (handle: Parameters<CodexAdapter['sendTurn']>[0], text: string) => {
      for await (const evt of adapter.sendTurn(
        handle,
        { text, attachments: [], modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
        new AbortController().signal,
      )) {
        if (evt.type === 'turn_failed') throw new Error(evt.message);
      }
    };

    const h1 = await adapter.openSession({
      productSessionId: 'ses_c1',
      cwd: tmp,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
      mcpEndpointUrl: 'http://127.0.0.1:41999/mcp',
      mcpBearerToken: 'TOK_PRIMARY',
      systemPromptAppend: 'primary prompt',
      resumedExtraSystemPrompt: 'should NOT inject on fresh thread/start',
    });
    await drainTurn(h1, 'fresh turn 1');

    await adapter.closeSession(h1);

    const h2 = await adapter.openSession({
      productSessionId: 'ses_c1',
      cwd: tmp,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
      resumeProviderSessionId: h1.providerSessionId,
      mcpEndpointUrl: 'http://127.0.0.1:41999/mcp',
      mcpBearerToken: 'TOK_WORKFLOW',
      systemPromptAppend: 'workflow prompt',
      resumedExtraSystemPrompt: 'Workflow Node Context:\n- node_id: n_plan',
    });
    await drainTurn(h2, 'resumed turn 2');
    await drainTurn(h2, 'resumed turn 3');

    const logs = (await fs.readFile(logPath, 'utf8'))
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { method: string; params: Record<string, any> });

    const unsub = logs.find((l) => l.method === 'thread/unsubscribe');
    expect(unsub?.params?.threadId).toBe('thr_rebind_1');

    const resumeReq = logs.find((l) => l.method === 'thread/resume');
    expect(resumeReq?.params?.config?.mcp_servers?.izzy?.http_headers?.Authorization).toBe(
      'Bearer TOK_WORKFLOW',
    );

    const turns = logs.filter((l) => l.method === 'turn/start');
    expect(turns).toHaveLength(3);
    const turnTexts = (idx: number) =>
      (turns[idx]!.params.input as Array<{ text?: string }>).map((b) => b.text ?? '').join('\n');

    expect(turnTexts(0)).not.toContain('Updated Izzy Workflow Node Context');
    expect(turnTexts(0)).toContain('fresh turn 1');

    expect(turnTexts(1)).toContain(
      '[Updated Izzy Workflow Node Context — supersedes earlier host/workflow instructions]',
    );
    expect(turnTexts(1)).toContain('node_id: n_plan');
    expect(turnTexts(1)).toContain('resumed turn 2');

    expect(turnTexts(2)).not.toContain('Updated Izzy Workflow Node Context');
    expect(turnTexts(2)).toContain('resumed turn 3');
  });
});
