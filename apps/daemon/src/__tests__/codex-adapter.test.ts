import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodexAdapter } from '../providers/codex/codexAdapter';
import type { CanonicalProviderEvent } from '../providers/types';
import { buildIzzyHostPrompt } from '../sessions/hostPromptBuilder';

const FAKE_CODEX_SCRIPT = String.raw`
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin });

let turnSeq = 0;
let reqSeq = 0;
let activeTimer = null;
let lastDeveloperInstructions = '';
let lastSandbox = '';
let lastInitCaps = null;
const pendingServerReqs = new Map();

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (!msg.id && msg.method === 'initialized') return;

  if (msg.id !== undefined && !msg.method && pendingServerReqs.has(msg.id)) {
    const cb = pendingServerReqs.get(msg.id);
    pendingServerReqs.delete(msg.id);
    cb(msg);
    return;
  }

  if (msg.method === 'initialize') {
    lastInitCaps = msg.params?.capabilities ?? null;
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { userAgent: 'codex-fake/' + (msg.params?.clientInfo?.name || 'unknown') },
    });
    return;
  }

  if (msg.method === 'model/list') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        data: [
          {
            id: 'gpt-6.3-astra',
            model: 'gpt-6.3-astra',
            displayName: 'GPT-6.3-Astra',
            description: 'Flagship coding model',
            hidden: false,
            defaultReasoningEffort: 'high',
            supportedReasoningEfforts: [
              { reasoningEffort: 'low', description: 'fast' },
              { reasoningEffort: 'high', description: 'deep' },
              { reasoningEffort: 'xhigh', description: 'extra deep' },
              { reasoningEffort: 'ultra', description: 'max deep' },
            ],
            inputModalities: ['text', 'image'],
          },
        ],
        nextCursor: null,
      },
    });
    return;
  }

  if (msg.method === 'thread/start') {
    lastDeveloperInstructions = msg.params.developerInstructions || '';
    lastSandbox = msg.params.sandbox || '';
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        thread: { id: 'thr_fake_1' },
        approvalPolicy: msg.params.approvalPolicy,
        sandbox: msg.params.sandbox,
      },
    });
    return;
  }

  if (msg.method === 'thread/resume') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { thread: { id: msg.params.threadId } },
    });
    return;
  }

  if (msg.method === 'turn/start') {
    turnSeq++;
    const threadId = msg.params.threadId;
    const turnId = 'turn_fake_' + turnSeq;
    const textInput = (msg.params.input || []).find((i) => i.type === 'text')?.text || '';
    send({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: turnId } } });

    if (textInput.includes('CRASH_CLI')) {
      setTimeout(() => process.exit(2), 20);
      return;
    }

    if (textInput.includes('ASK_SYNC') || textInput.includes('ASK_LEGACY')) {
      const serverReqId = ++reqSeq;
      const mcpReqId = ++reqSeq;
      pendingServerReqs.set(mcpReqId, (mcpRes) => {
        const askMethod = textInput.includes('ASK_LEGACY') ? 'tool/requestUserInput' : 'item/tool/requestUserInput';
        pendingServerReqs.set(serverReqId, (resMsg) => {
          send({
            method: 'item/agentMessage/delta',
            params: {
              threadId,
              turnId,
              itemId: 'msg_ask',
              delta:
                'exp=' +
                Boolean(lastInitCaps && lastInitCaps.experimentalApi) +
                ',mcpAction=' +
                (mcpRes.result && mcpRes.result.action) +
                ',answers=' +
                JSON.stringify((resMsg.result && resMsg.result.answers) || resMsg.error || {}),
            },
          });
          send({
            method: 'turn/completed',
            params: { threadId, turn: { id: turnId, status: 'completed', error: null } },
          });
        });
        send({
          jsonrpc: '2.0',
          id: serverReqId,
          method: askMethod,
          params: {
            threadId,
            turnId,
            itemId: 'ask_1',
            questions: [
              {
                id: 'db',
                header: 'DB',
                question: '选择数据库？',
                isOther: false,
                options: [
                  { label: 'PostgreSQL', description: '关系型' },
                  { label: 'SQLite', description: '轻量' },
                ],
              },
            ],
          },
        });
      });
      send({
        jsonrpc: '2.0',
        id: mcpReqId,
        method: 'mcpServer/elicitation/request',
        params: { serverName: 'demo', mode: 'form', message: 'auth', requestedSchema: { type: 'object' } },
      });
      return;
    }

    if (textInput.includes('HANG_FOR_ABORT')) {
      send({
        method: 'item/agentMessage/delta',
        params: { threadId, turnId, itemId: 'msg_hang', delta: 'partial ' },
      });
      activeTimer = setTimeout(() => {
        send({
          method: 'turn/completed',
          params: { threadId, turn: { id: turnId, status: 'completed', error: null } },
        });
      }, 5000);
      return;
    }

    setTimeout(() => {
      send({
        method: 'item/reasoning/summaryTextDelta',
        params: { threadId, turnId, itemId: 'rsn_1', delta: 'thinking...', summaryIndex: 0 },
      });
      send({
        method: 'item/completed',
        params: {
          threadId,
          turnId,
          item: { id: 'rsn_1', type: 'reasoning', startedAtMs: 100, completedAtMs: 250, summary: [], content: [] },
        },
      });
      send({
        method: 'item/started',
        params: {
          threadId,
          turnId,
          item: { id: 'cmd_1', type: 'commandExecution', command: 'echo ok', cwd: msg.params.cwd, status: 'inProgress', commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null, source: 'agent', pluginId: null, scriptPath: null, processId: null },
        },
      });
      send({
        method: 'item/commandExecution/outputDelta',
        params: { threadId, turnId, itemId: 'cmd_1', delta: 'ok\n' },
      });
      send({
        method: 'item/completed',
        params: {
          threadId,
          turnId,
          item: { id: 'cmd_1', type: 'commandExecution', command: 'echo ok', cwd: msg.params.cwd, status: 'completed', commandActions: [], aggregatedOutput: 'ok\n', exitCode: 0, durationMs: 12, source: 'agent', pluginId: null, scriptPath: null, processId: null },
        },
      });
      send({
        method: 'item/completed',
        params: {
          threadId,
          turnId,
          item: {
            id: 'fc_1',
            type: 'fileChange',
            status: 'completed',
            changes: [
              { path: 'README.md', kind: 'update', diff: '' },
              { path: 'reports/removed.md', kind: 'delete', diff: '' },
              { path: 'docs/plan.md', kind: 'add', diff: '' },
            ],
          },
        },
      });
      send({
        method: 'item/agentMessage/delta',
        params: {
          threadId,
          turnId,
          itemId: 'msg_1',
          delta:
            'model=' +
            msg.params.model +
            ',effort=' +
            msg.params.effort +
            ',inputs=' +
            msg.params.input.length +
            ',hasArtDir=' +
            lastDeveloperInstructions.includes('artifact_dir:') +
            ',hasRegArt=' +
            lastDeveloperInstructions.includes('register_artifact') +
            ',sandbox=' +
            lastSandbox +
            ',sandboxPolicy=' +
            (msg.params.sandboxPolicy && msg.params.sandboxPolicy.type),
        },
      });
      send({
        method: 'turn/completed',
        params: { threadId, turn: { id: turnId, status: 'completed', error: null } },
      });
    }, 10);
    return;
  }

  if (msg.method === 'turn/interrupt') {
    if (activeTimer) clearTimeout(activeTimer);
    send({ jsonrpc: '2.0', id: msg.id, result: {} });
    send({
      method: 'turn/completed',
      params: {
        threadId: msg.params.threadId,
        turn: { id: msg.params.turnId, status: 'interrupted', error: null },
      },
    });
  }
});
`;

describe('CodexAdapter stdio protocol', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function createHarness() {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-fake-codex-'));
    const scriptPath = path.join(tmpDir, 'fake-codex.cjs');
    await fs.writeFile(scriptPath, FAKE_CODEX_SCRIPT, 'utf8');
    const adapter = new CodexAdapter({ binary: process.execPath, args: [scriptPath] });
    cleanups.push(async () => {
      await adapter.dispose();
      await fs.rm(tmpDir, { recursive: true, force: true });
    });
    return adapter;
  }

  it('discovers models, runs streaming turns with image + text, and resumes sessions', async () => {
    const adapter = await createHarness();
    const health = await adapter.checkHealth();
    expect(health.available).toBe(true);
    expect(health.cliVersion).toContain('izzy');

    const models = await adapter.listModels();
    expect(models).toHaveLength(1);
    expect(models[0]?.thinkingOptions.map((o) => o.id)).toEqual(['low', 'high', 'xhigh', 'ultra']);

    const handle = await adapter.openSession({
      productSessionId: 'ses_test01',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
      systemPromptAppend: buildIzzyHostPrompt({
        productSessionId: 'ses_test01',
        role: 'primary',
        cwd: '/tmp',
        mcpEnabled: false,
      }),
    });
    expect(handle.providerSessionId).toBe('thr_fake_1');

    const events: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      {
        text: 'hello codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'xhigh',
        attachments: [
          {
            id: 'att_1',
            workspaceId: 'ws_1',
            kind: 'image',
            name: 'shot.png',
            mimeType: 'image/png',
            sizeBytes: 120,
            localPath: '/tmp/shot.png',
            assetUrl: '/api/attachments/att_1/raw',
          },
          {
            id: 'att_2',
            workspaceId: 'ws_1',
            kind: 'file',
            name: 'notes.txt',
            mimeType: 'text/plain',
            sizeBytes: 60,
            localPath: '/tmp/notes.txt',
            assetUrl: '/api/attachments/att_2/raw',
          },
        ],
      },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events.some((e) => e.type === 'reasoning_done' && e.durationMs === 150)).toBe(true);
    expect(events.some((e) => e.type === 'tool_start' && e.tool.name === 'exec_command')).toBe(true);
    expect(events.some((e) => e.type === 'artifact_candidate' && e.filePath === 'docs/plan.md')).toBe(true);
    expect(events.some((e) => e.type === 'artifact_candidate' && e.filePath === 'README.md')).toBe(false);
    expect(events.some((e) => e.type === 'artifact_candidate' && e.filePath === 'reports/removed.md')).toBe(false);
    const assistant = events.find((e) => e.type === 'assistant_delta');
    expect(assistant?.type === 'assistant_delta' && assistant.delta).toContain(
      'effort=xhigh,inputs=2,hasArtDir=false,hasRegArt=false',
    );
    expect(events[events.length - 1]?.type).toBe('turn_completed');

    const resumed = await adapter.openSession({
      productSessionId: 'ses_test01',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
      resumeProviderSessionId: handle.providerSessionId,
    });
    expect(resumed.providerSessionId).toBe('thr_fake_1');
  });

  it('interrupts active turn via AbortSignal and recovers after CLI crash', async () => {
    const adapter = await createHarness();
    const handle = await adapter.openSession({
      productSessionId: 'ses_test02',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
    });

    const abortController = new AbortController();
    const abortEvents: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      {
        text: 'HANG_FOR_ABORT',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        attachments: [],
      },
      abortController.signal,
    )) {
      abortEvents.push(evt);
      if (evt.type === 'assistant_delta') {
        abortController.abort();
      }
    }
    expect(abortEvents[abortEvents.length - 1]?.type).toBe('turn_interrupted');

    const crashEvents: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      {
        text: 'CRASH_CLI',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        attachments: [],
      },
      new AbortController().signal,
    )) {
      crashEvents.push(evt);
    }
    expect(crashEvents.some((e) => e.type === 'turn_failed')).toBe(true);

    // Subsequent call respawns clean app-server process transparently
    const recoveredModels = await adapter.listModels();
    expect(recoveredModels).toHaveLength(1);
  });

  it('enforces read-only sandbox and sandboxPolicy while suppressing artifact candidates', async () => {
    const adapter = await createHarness();
    const roHandle = await adapter.openSession({
      productSessionId: 'ses_ro_1',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'read-only',
    });

    const events: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      roHandle,
      { text: 'inspect', attachments: [], modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    const assistant = events.find((e) => e.type === 'assistant_delta');
    expect(assistant?.type === 'assistant_delta' && assistant.delta).toContain('sandbox=read-only');
    expect(assistant?.type === 'assistant_delta' && assistant.delta).toContain(
      'sandboxPolicy=readOnly',
    );
    expect(events.some((e) => e.type === 'artifact_candidate')).toBe(false);
  });

  it('enables experimentalApi, routes item/tool/requestUserInput + legacy method, cancels MCP elicitation, and supports abort', async () => {
    const adapter = await createHarness();
    const handle = await adapter.openSession({
      productSessionId: 'ses_ask',
      cwd: '/tmp',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      accessMode: 'full',
    });

    for (const marker of ['ASK_SYNC', 'ASK_LEGACY']) {
      const events: CanonicalProviderEvent[] = [];
      const turnInput = { text: marker, attachments: [], modelId: 'gpt-6.3-astra', thinkingLevel: 'high' };
      for await (const evt of adapter.sendTurn(handle, turnInput, new AbortController().signal)) {
        events.push(evt);
        if (evt.type === 'user_input_requested') {
          expect(evt.questions[0]?.allowCustomInput).toBe(true);
          await adapter.resolveUserInput(handle, evt.requestId, {
            action: marker === 'ASK_SYNC' ? 'submit' : 'skip',
            questions: evt.questions,
            answers: marker === 'ASK_SYNC' ? { db: { selectedOptionIds: [], customText: 'DuckDB' } } : {},
          });
        }
      }
      const deltaText = events.find((e) => e.type === 'assistant_delta');
      const text = deltaText?.type === 'assistant_delta' ? deltaText.delta : '';
      expect(text).toContain('exp=true');
      expect(text).toContain('mcpAction=cancel');
      expect(text).toContain(marker === 'ASK_SYNC' ? 'DuckDB' : 'answers={}');
    }

    const abortController = new AbortController();
    const abortedEvents: CanonicalProviderEvent[] = [];
    const abortInput = { text: 'ASK_SYNC', attachments: [], modelId: 'gpt-6.3-astra', thinkingLevel: 'high' };
    for await (const evt of adapter.sendTurn(handle, abortInput, abortController.signal)) {
      abortedEvents.push(evt);
      if (evt.type === 'user_input_requested') abortController.abort();
    }
    expect(abortedEvents[abortedEvents.length - 1]?.type).toBe('turn_interrupted');
  });
});
