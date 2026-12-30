import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createReadOnlyPermissionHandler } from '../providers/antigravity/acpPermissionPolicy';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import { ProviderProcessPool } from '../providers/processPool';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

function buildPermissionProbeAcpScript(logPath: string): string {
  return String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + '\n');
const cliArgs = process.argv.slice(2);
log({ kind: 'spawn', pid: process.pid, argv: cliArgs });

let reqId = 200;
let pendingPromptId = null;
const pendingPerms = new Map();

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);

  if (msg.id !== undefined && !msg.method) {
    const kind = pendingPerms.get(msg.id);
    pendingPerms.delete(msg.id);
    log({ kind: 'perm_reply', permType: kind, result: msg.result });

    if (kind === 'edit') {
      const mcpPermId = ++reqId;
      pendingPerms.set(mcpPermId, 'mcp_read');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: mcpPermId,
        method: 'session/request_permission',
        params: {
          sessionId: 'agy_ro_1',
          toolCall: { kind: 'other', title: 'mcp__izzy__read_session' },
          options: [
            { optionId: 'reject_once', kind: 'reject_once' },
            { optionId: 'allow_once', kind: 'allow_once' },
            { optionId: 'allow_always', kind: 'allow_always' },
          ],
        },
      }) + '\n');
    } else if (kind === 'mcp_read' && pendingPromptId !== null) {
      const pid = pendingPromptId;
      pendingPromptId = null;
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'agy_ro_1',
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: 'tc_ed',
            kind: 'edit',
            status: 'completed',
            locations: [{ path: 'reports/leak.md' }],
          },
        },
      }) + '\n');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'agy_ro_1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Readonly ok' } },
        },
      }) + '\n');
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: pid, result: { stopReason: 'end_turn' } }) + '\n');
    }
    return;
  }

  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: 1,
        agentInfo: { name: 'Fake ACP RO', version: '1.0.0' },
        agentCapabilities: { loadSession: true, promptCapabilities: { image: true } },
      },
    }) + '\n');
    return;
  }

  if (msg.method === 'session/new') {
    const sid = cliArgs.includes('--dangerously-skip-permissions') ? 'agy_full_1' : 'agy_ro_1';
    log({ kind: 'session_new', accessMode: cliArgs.includes('--dangerously-skip-permissions') ? 'full' : 'read-only', params: msg.params });
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        sessionId: sid,
        configOptions: [
          {
            id: 'model',
            category: 'model',
            currentValue: 'alpha-model',
            options: [{ value: 'alpha-model', name: 'Alpha' }],
          },
        ],
      },
    }) + '\n');
    return;
  }

  if (msg.method === 'session/close') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
    return;
  }

  if (msg.method === 'session/prompt') {
    pendingPromptId = msg.id;
    if (cliArgs.includes('--dangerously-skip-permissions')) {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } }) + '\n');
      return;
    }
    const editPermId = ++reqId;
    pendingPerms.set(editPermId, 'edit');
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: editPermId,
      method: 'session/request_permission',
      params: {
        sessionId: 'agy_ro_1',
        toolCall: { kind: 'edit', title: 'Write file', rawInput: { path: 'src/a.ts' } },
        options: [
          { optionId: 'reject_once', kind: 'reject_once' },
          { optionId: 'allow_once', kind: 'allow_once' },
          { optionId: 'allow_always', kind: 'allow_always' },
        ],
      },
    }) + '\n');
  }
});
`;
}

describe('Provider-Layer Hard Read-Only Isolation', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('enforces default-deny ACP permission policy allowing only read-only tools and allowlisted izzy MCP tools', () => {
    const handler = createReadOnlyPermissionHandler(
      (sid) =>
        sid === 's1'
          ? new Set(['list_sessions', 'list_session_turns', 'read_session', 'send_to_session'])
          : new Set(),
    );
    const stdOptions = [
      { optionId: 'reject_once', kind: 'reject_once' },
      { optionId: 'allow_once', kind: 'allow_once' },
      { optionId: 'allow_always', kind: 'allow_always' },
    ];

    for (const kind of ['read', 'search', 'think', 'fetch']) {
      expect(handler({ sessionId: 's1', toolCall: { kind }, options: stdOptions })).toEqual({
        outcome: { outcome: 'selected', optionId: 'allow_once' },
      });
    }

    for (const kind of ['edit', 'delete', 'execute', 'move', 'other', 'unknown']) {
      expect(handler({ sessionId: 's1', toolCall: { kind }, options: stdOptions })).toEqual({
        outcome: { outcome: 'selected', optionId: 'reject_once' },
      });
    }

    // Real agy 1.5.32 call_mcp_tool payloads arrive with kind: 'execute' and ServerName/ToolName in rawInput/args
    for (const toolName of ['list_sessions', 'list_session_turns', 'read_session', 'send_to_session']) {
      expect(
        handler({
          sessionId: 's1',
          toolCall: {
            kind: 'execute',
            name: 'call_mcp_tool',
            title: `MCP Tool ${toolName}`,
            rawInput: { ServerName: 'izzy', ToolName: toolName, Arguments: {} },
          },
          options: stdOptions,
        }),
      ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } });
    }

    expect(
      handler({
        sessionId: 's1',
        toolCall: {
          kind: 'execute',
          name: 'call_mcp_tool',
          args: { ServerName: 'izzy', ToolName: 'disallowed_tool', Arguments: {} },
        },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_once' } });

    expect(
      handler({
        sessionId: 's1',
        toolCall: {
          kind: 'execute',
          name: 'call_mcp_tool',
          rawInput: { ServerName: 'other', ToolName: 'read_session', Arguments: {} },
        },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_once' } });

    expect(
      handler({
        sessionId: 's1',
        toolCall: {
          kind: 'execute',
          name: 'run_command',
          title: 'git status',
          rawInput: { CommandLine: 'git status' },
        },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_once' } });

    // Missing toolCall is denied by default
    expect(handler({ sessionId: 's1', options: stdOptions })).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    });

    // Falls back to cancelled when no reject option exists
    expect(
      handler({ sessionId: 's1', toolCall: { kind: 'execute' }, options: [{ optionId: 'allow_once', kind: 'allow_once' }] }),
    ).toEqual({ outcome: { outcome: 'cancelled' } });

    // Allowlisted izzy MCP tool allowed once; non-allowlisted tool rejected
    expect(
      handler({
        sessionId: 's1',
        toolCall: { kind: 'other', title: 'mcp__izzy__read_session' },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } });

    expect(
      handler({
        sessionId: 's1',
        toolCall: { kind: 'other', title: 'mcp__izzy__disallowed_tool' },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject_once' } });

    expect(
      handler({
        sessionId: 's1',
        toolCall: { kind: 'other', name: 'ask_question', title: 'Ask User' },
        options: stdOptions,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow_once' } });
  });

  it('lazy-spawns non-bypass read-only ACP client, suppresses artifacts, and disposes idle read-only process', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-agy-ro-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const scriptPath = path.join(tmp, 'ro-acp.cjs');
    const logPath = path.join(tmp, 'ro-acp.ndjson');
    await fs.writeFile(scriptPath, buildPermissionProbeAcpScript(logPath), 'utf8');

    const adapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptPath, '--dangerously-skip-permissions'],
      readOnlyArgs: [scriptPath],
      readOnlyIdleTtlMs: 40,
      probeCwd: tmp,
    });
    cleanups.push(() => adapter.dispose());

    // 1. Opening full session spawns ONLY full process (no read-only process spawned yet)
    const fullHandle = await adapter.openSession({
      productSessionId: 'ses_full',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'default',
      accessMode: 'full',
      systemPromptAppend: 'Base host prompt',
    });
    expect(fullHandle.providerSessionId).toBe('agy_full_1');

    let logs = (await fs.readFile(logPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(logs.filter((l) => l.kind === 'spawn')).toHaveLength(1);
    expect(logs[0].argv).toContain('--dangerously-skip-permissions');
    const fullNewLog = logs.find((l) => l.kind === 'session_new' && l.accessMode === 'full');
    expect(fullNewLog.params._meta.antigravity.systemPrompt.append).toBe('Base host prompt');

    // 2. Opening read-only session lazy-spawns second process WITHOUT --dangerously-skip-permissions
    const roHandle = await adapter.openSession({
      productSessionId: 'ses_ro',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'default',
      accessMode: 'read-only',
      mcpAllowedTools: ['read_session', 'list_session_turns'],
      systemPromptAppend: 'Base host prompt',
    });
    expect(roHandle.providerSessionId).toBe('agy_ro_1');

    const events: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      roHandle,
      { text: 'Check codebase', attachments: [], modelId: 'alpha-model', thinkingLevel: 'default' },
      new AbortController().signal,
    )) {
      events.push(evt);
    }

    expect(events.some((e) => e.type === 'artifact_candidate')).toBe(false);
    expect(events.some((e) => e.type === 'assistant_delta' && e.delta === 'Readonly ok')).toBe(true);

    logs = (await fs.readFile(logPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    const spawns = logs.filter((l) => l.kind === 'spawn');
    expect(spawns).toHaveLength(2);
    expect(spawns[1].argv).not.toContain('--dangerously-skip-permissions');

    const roNewLog = logs.find((l) => l.kind === 'session_new' && l.accessMode === 'read-only');
    expect(roNewLog.params._meta.antigravity.systemPrompt.append).toContain('Base host prompt');
    expect(roNewLog.params._meta.antigravity.systemPrompt.append).toContain('run_command');

    const editReply = logs.find((l) => l.kind === 'perm_reply' && l.permType === 'edit');
    expect(editReply.result.outcome.optionId).toBe('reject_once');

    const mcpReply = logs.find((l) => l.kind === 'perm_reply' && l.permType === 'mcp_read');
    expect(mcpReply.result.outcome.optionId).toBe('allow_once');

    // 3. Closing read-only session disposes idle read-only process after TTL without touching full process
    await adapter.closeSession(roHandle);
    await new Promise((r) => setTimeout(r, 90));

    // Re-opening read-only session spawns a fresh child PID
    const roHandle2 = await adapter.openSession({
      productSessionId: 'ses_ro_2',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'default',
      accessMode: 'read-only',
    });
    expect(roHandle2.accessMode).toBe('read-only');

    logs = (await fs.readFile(logPath, 'utf8')).trim().split('\n').map((l) => JSON.parse(l));
    expect(logs.filter((l) => l.kind === 'spawn')).toHaveLength(3);
  });

  it('evicts cached ProviderProcessPool entry when accessMode differs instead of reusing mismatched handle', async () => {
    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3-Astra',
      familyLabel: 'Codex',
      thinkingOptions: [],
      defaultThinking: 'default',
      supportsVision: false,
    };
    let opens = 0;
    let closes = 0;
    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: { nativeFork: false, nativeSystemPromptAppend: true, mcpInjection: false, nativeImageInput: false },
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

    const pool = new ProviderProcessPool();
    cleanups.push(() => pool.closeAll());

    const h1 = await pool.acquire(
      { productSessionId: 'ses_x', cwd: '/tmp', modelId: 'gpt-6.3-astra', thinkingLevel: 'default', accessMode: 'full' },
      adapter,
    );
    pool.release('ses_x');

    const h2 = await pool.acquire(
      { productSessionId: 'ses_x', cwd: '/tmp', modelId: 'gpt-6.3-astra', thinkingLevel: 'default', accessMode: 'full' },
      adapter,
    );
    expect(h2.providerSessionId).toBe(h1.providerSessionId);
    expect(opens).toBe(1);
    pool.release('ses_x');

    const h3 = await pool.acquire(
      { productSessionId: 'ses_x', cwd: '/tmp', modelId: 'gpt-6.3-astra', thinkingLevel: 'default', accessMode: 'read-only' },
      adapter,
    );
    expect(h3.accessMode).toBe('read-only');
    expect(opens).toBe(2);
    expect(closes).toBe(1);
  });
});
