import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import type { CanonicalProviderEvent } from '../providers/types';

function buildHandoverAcpScript(controlFile: string, version = '1.5.32'): string {
  return `
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const controlFile = ${JSON.stringify(controlFile)};
let activePromptId = null;
let sessionId = 'agy_steer_1';

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

function sendUpdate(update) {
  send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId, update } });
}

setInterval(() => {
  if (!activePromptId) return;
  try {
    const cmd = fs.readFileSync(controlFile, 'utf8').trim();
    if (!cmd) return;
    fs.writeFileSync(controlFile, '', 'utf8');
    if (cmd === 'RELEASE') {
      const pid = activePromptId;
      activePromptId = null;
      send({ jsonrpc: '2.0', id: pid, result: { stopReason: 'end_turn' } });
    } else if (cmd.startsWith('MSG:')) {
      sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: cmd.slice(4) } });
    }
  } catch {
    // control file may not exist yet
  }
}, 10).unref();

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Antigravity ACP Server', version: ${JSON.stringify(version)} },
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
      },
    });
    return;
  }
  if (msg.method === 'session/new') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId,
        configOptions: [{ id: 'model', category: 'model', currentValue: 'alpha', options: [{ value: 'alpha', name: 'Alpha' }] }],
      },
    });
    return;
  }
  if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });
    return;
  }
  if (msg.method === 'session/close') {
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
    return;
  }
  if (msg.method === 'session/cancel') {
    if (activePromptId !== null) {
      const pid = activePromptId;
      activePromptId = null;
      send({ jsonrpc: '2.0', id: pid, result: { stopReason: 'cancelled' } });
    }
    return;
  }
  if (msg.method === 'session/prompt') {
    const text = (msg.params?.prompt || []).find((p) => p.type === 'text')?.text || '';
    if (text === 'STEER_REJECT') {
      send({
        jsonrpc: '2.0',
        id: msg.id,
        error: { code: -32000, message: "Can't add this prompt: waiting for permission" },
      });
      return;
    }
    // Real agy acp 1.5.32 handover: P2 immediately resolves P1 with end_turn and takes ownership.
    if (activePromptId !== null) {
      const prevId = activePromptId;
      send({ jsonrpc: '2.0', id: prevId, result: { stopReason: 'end_turn' } });
    }
    activePromptId = msg.id;
    if (text === 'PRE_STREAM') {
      sendUpdate({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'pre-thought' } });
      sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'pre-answer' } });
      return;
    }
    if (text.startsWith('STEER_HOLD:')) {
      const tag = text.slice('STEER_HOLD:'.length);
      setTimeout(() => {
        if (activePromptId !== null) {
          sendUpdate({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'post:' + tag } });
        }
      }, 15);
      return;
    }
    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
    activePromptId = null;
  }
});
`;
}

async function waitFor(predicate: () => boolean, timeoutMs = 1500): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error('Timed out waiting for condition');
}

describe('AntigravityAdapter ACP prompt handover semantics', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupAdapter() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-agy-steer-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const controlFile = path.join(tmp, 'control.txt');
    const scriptPath = path.join(tmp, 'handover-agy.cjs');
    await fs.writeFile(controlFile, '', 'utf8');
    await fs.writeFile(scriptPath, buildHandoverAcpScript(controlFile), 'utf8');

    const adapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptPath],
      probeCwd: tmp,
    });
    cleanups.push(() => adapter.dispose());

    const handle = await adapter.openSession({
      productSessionId: 'ses_steer',
      cwd: tmp,
      modelId: 'alpha',
      thinkingLevel: 'default',
      accessMode: 'full',
    });

    const release = () => fs.writeFile(controlFile, 'RELEASE', 'utf8');
    const emitMsg = (text: string) => fs.writeFile(controlFile, `MSG:${text}`, 'utf8');
    return { adapter, handle, release, emitMsg };
  }

  it('hands over prompt ownership on single steer, closes open segments, and assigns new itemId', async () => {
    const { adapter, handle, release } = await setupAdapter();
    const events: CanonicalProviderEvent[] = [];
    let ended = false;

    const consume = (async () => {
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'PRE_STREAM', attachments: [], modelId: 'alpha', thinkingLevel: 'default' },
        new AbortController().signal,
      )) {
        events.push(evt);
      }
      ended = true;
    })();

    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'pre-answer'),
    );
    const preMsg = events.find(
      (e): e is Extract<CanonicalProviderEvent, { type: 'assistant_delta' }> =>
        e.type === 'assistant_delta' && e.delta === 'pre-answer',
    )!;

    const start = Date.now();
    await adapter.steerTurn(handle, {
      text: 'STEER_HOLD:first',
      attachments: [],
      modelId: 'alpha',
      thinkingLevel: 'default',
    });
    expect(Date.now() - start).toBeLessThan(500);
    expect(ended).toBe(false);

    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'post:first'),
    );
    const postMsg = events.find(
      (e): e is Extract<CanonicalProviderEvent, { type: 'assistant_delta' }> =>
        e.type === 'assistant_delta' && e.delta === 'post:first',
    )!;

    expect(postMsg.itemId).not.toBe(preMsg.itemId);
    expect(events.some((e) => e.type === 'reasoning_done')).toBe(true);
    expect(ended).toBe(false);

    await release();
    await consume;
    expect(events.at(-1)?.type).toBe('turn_completed');
  });

  it('supports chained steers P1 -> P2 -> P3 in one continuous sendTurn stream', async () => {
    const { adapter, handle, release } = await setupAdapter();
    const events: CanonicalProviderEvent[] = [];
    let ended = false;

    const consume = (async () => {
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'PRE_STREAM', attachments: [], modelId: 'alpha', thinkingLevel: 'default' },
        new AbortController().signal,
      )) {
        events.push(evt);
      }
      ended = true;
    })();

    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'pre-answer'),
    );

    await adapter.steerTurn(handle, {
      text: 'STEER_HOLD:s1',
      attachments: [],
      modelId: 'alpha',
      thinkingLevel: 'default',
    });
    await waitFor(() => events.some((e) => e.type === 'assistant_delta' && e.delta === 'post:s1'));
    expect(ended).toBe(false);

    await adapter.steerTurn(handle, {
      text: 'STEER_HOLD:s2',
      attachments: [],
      modelId: 'alpha',
      thinkingLevel: 'default',
    });
    await waitFor(() => events.some((e) => e.type === 'assistant_delta' && e.delta === 'post:s2'));
    expect(ended).toBe(false);

    const deltaItemIds = events
      .filter(
        (e): e is Extract<CanonicalProviderEvent, { type: 'assistant_delta' }> =>
          e.type === 'assistant_delta',
      )
      .map((e) => e.itemId);
    expect(new Set(deltaItemIds).size).toBe(3);

    await release();
    await consume;
    expect(events.at(-1)?.type).toBe('turn_completed');
  });

  it('rolls back active prompt ownership when steer is rejected by ACP server', async () => {
    const { adapter, handle, release, emitMsg } = await setupAdapter();
    const events: CanonicalProviderEvent[] = [];

    const consume = (async () => {
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'PRE_STREAM', attachments: [], modelId: 'alpha', thinkingLevel: 'default' },
        new AbortController().signal,
      )) {
        events.push(evt);
      }
    })();

    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'pre-answer'),
    );

    await expect(
      adapter.steerTurn(handle, {
        text: 'STEER_REJECT',
        attachments: [],
        modelId: 'alpha',
        thinkingLevel: 'default',
      }),
    ).rejects.toThrow(/waiting for permission/i);

    await emitMsg('still-p1');
    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'still-p1'),
    );

    await release();
    await consume;
    expect(events.at(-1)?.type).toBe('turn_completed');
  });

  it('cancels the latest active prompt after a steer handover', async () => {
    const { adapter, handle } = await setupAdapter();
    const events: CanonicalProviderEvent[] = [];
    const abortController = new AbortController();

    const consume = (async () => {
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'PRE_STREAM', attachments: [], modelId: 'alpha', thinkingLevel: 'default' },
        abortController.signal,
      )) {
        events.push(evt);
      }
    })();

    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'pre-answer'),
    );

    await adapter.steerTurn(handle, {
      text: 'STEER_HOLD:after-cancel',
      attachments: [],
      modelId: 'alpha',
      thinkingLevel: 'default',
    });
    await waitFor(() =>
      events.some((e) => e.type === 'assistant_delta' && e.delta === 'post:after-cancel'),
    );

    abortController.abort();
    await consume;
    expect(events.at(-1)?.type).toBe('turn_interrupted');
  });
});
