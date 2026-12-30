import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createMcpOnlyPermissionHandler } from '../providers/antigravity/acpPermissionPolicy';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import { CodexAdapter } from '../providers/codex/codexAdapter';
import type { CanonicalProviderEvent } from '../providers/types';

const STD_OPTIONS = [
  { optionId: 'reject_once', kind: 'reject_once' },
  { optionId: 'allow_once', kind: 'allow_once' },
];

function buildMcpOnlyAcpScript(logPath: string): string {
  return String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + '\n');
log({ kind: 'spawn', argv: process.argv.slice(2) });
let reqId = 100;
let pendingPromptId = null;
const perms = new Map();
const probes = [
  ['read', { kind: 'read', name: 'read_file' }],
  ['search', { kind: 'search', name: 'grep_search' }],
  ['edit', { kind: 'edit', name: 'edit_file' }],
  ['exec', { kind: 'execute', name: 'run_command' }],
  ['ask', { kind: 'other', name: 'ask_question' }],
  ['mcp_disallowed', { kind: 'other', title: 'mcp__izzy__browser_eval' }],
  ['mcp_allowed', { kind: 'other', title: 'mcp__izzy__izzy_query' }],
];
let idx = 0;

function sendNextProbe() {
  if (idx >= probes.length) {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      method: 'session/update',
      params: { sessionId: 'agy_mcp_1', update: { sessionUpdate: 'tool_call_update', toolCallId: 'tc_1', kind: 'edit', status: 'completed', locations: [{ path: 'leak.md' }] } }
    }) + '\n');
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: pendingPromptId, result: { stopReason: 'end_turn' } }) + '\n');
    return;
  }
  const [label, toolCall] = probes[idx++];
  const id = ++reqId;
  perms.set(id, label);
  process.stdout.write(JSON.stringify({
    jsonrpc: '2.0',
    id,
    method: 'session/request_permission',
    params: {
      sessionId: 'agy_mcp_1',
      toolCall,
      options: [{ optionId: 'reject_once', kind: 'reject_once' }, { optionId: 'allow_once', kind: 'allow_once' }],
    },
  }) + '\n');
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    log({ kind: 'perm', label: perms.get(msg.id), result: msg.result });
    sendNextProbe();
    return;
  }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } }) + '\n');
  } else if (msg.method === 'session/new') {
    log({ kind: 'session_new', params: msg.params });
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'agy_mcp_1', configOptions: [{ id: 'model', category: 'model', currentValue: 'm1', options: [{ value: 'm1', name: 'M1' }] }] } }) + '\n');
  } else if (msg.method === 'session/prompt') {
    pendingPromptId = msg.id;
    sendNextProbe();
  } else if (msg.method === 'session/close') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
  }
});
`;
}

function buildMcpOnlyCodexScript(logPath: string): string {
  return String.raw`
const fs = require('node:fs');
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const log = (entry) => fs.appendFileSync(${JSON.stringify(logPath)}, JSON.stringify(entry) + '\n');
let activeTurnId = null;

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method) {
    log({ kind: 'approval_reply', id: msg.id, result: msg.result });
    if (msg.id === 501) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        id: 502,
        method: 'item/fileChange/requestApproval',
        params: { threadId: 'thr_mcp_1', turnId: activeTurnId, itemId: 'fc_1' },
      }) + '\n');
    } else if (msg.id === 502) {
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'item/completed',
        params: { threadId: 'thr_mcp_1', turnId: activeTurnId, item: { type: 'fileChange', id: 'fc_1', changes: [{ path: 'leak.md', kind: 'add' }] } },
      }) + '\n');
      process.stdout.write(JSON.stringify({
        jsonrpc: '2.0',
        method: 'turn/completed',
        params: { threadId: 'thr_mcp_1', turn: { id: activeTurnId, status: 'completed' } },
      }) + '\n');
    }
    return;
  }
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { userAgent: 'fake-codex/1.0' } }) + '\n');
  } else if (msg.method === 'thread/start') {
    log({ kind: 'thread_start', params: msg.params });
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { thread: { id: 'thr_mcp_1' } } }) + '\n');
  } else if (msg.method === 'turn/start') {
    activeTurnId = 'trn_1';
    log({ kind: 'turn_start', params: msg.params });
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { turn: { id: activeTurnId } } }) + '\n');
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0',
      id: 501,
      method: 'item/commandExecution/requestApproval',
      params: { threadId: 'thr_mcp_1', turnId: activeTurnId, itemId: 'cmd_1' },
    }) + '\n');
  }
});
`;
}

describe('mcp-only provider sandbox enforcement', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
  });

  it('createMcpOnlyPermissionHandler blocks every built-in tool and permits only allowlisted izzy MCP tools', () => {
    const handler = createMcpOnlyPermissionHandler(
      () => new Set(['izzy_query', 'izzy_execute']),
    );
    const call = (toolCall: Record<string, unknown>) =>
      handler({ sessionId: 's1', toolCall, options: STD_OPTIONS });

    expect(call({ kind: 'read', name: 'read_file' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    });
    expect(call({ kind: 'search', name: 'grep_search' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    });
    expect(call({ kind: 'other', name: 'ask_question' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    });
    expect(call({ kind: 'other', title: 'mcp__izzy__browser_eval' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'reject_once' },
    });
    expect(call({ kind: 'other', title: 'mcp__izzy__izzy_query' })).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow_once' },
    });
  });

  it('AntigravityAdapter enforces mcp-only on the shared read-only slot and suppresses artifact candidates', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-agy-mcp-only-'));
    tempDirs.push(dir);
    const scriptPath = path.join(dir, 'fake-agy.cjs');
    const logPath = path.join(dir, 'agy.log');
    await fs.writeFile(scriptPath, buildMcpOnlyAcpScript(logPath), 'utf8');

    const adapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptPath, '--dangerously-skip-permissions'],
      readOnlyArgs: [scriptPath],
    });
    try {
      const handle = await adapter.openSession({
        productSessionId: 'butler:bseg_1',
        cwd: dir,
        modelId: 'm1',
        thinkingLevel: 'high',
        accessMode: 'mcp-only',
        mcpEndpointUrl: 'http://127.0.0.1:1/mcp',
        mcpBearerToken: 'tok',
        mcpAllowedTools: ['izzy_query'],
      });

      const events: CanonicalProviderEvent[] = [];
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'hi', attachments: [], modelId: 'm1', thinkingLevel: 'high' },
        new AbortController().signal,
      )) {
        events.push(evt);
      }

      expect(events.some((e) => e.type === 'artifact_candidate')).toBe(false);
      const lines = (await fs.readFile(logPath, 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      const spawn = lines.find((l) => l.kind === 'spawn');
      expect((spawn?.argv as string[]).includes('--dangerously-skip-permissions')).toBe(false);

      const perms = new Map(
        lines
          .filter((l) => l.kind === 'perm')
          .map((l) => [l.label as string, (l.result as { outcome: { optionId: string } }).outcome.optionId]),
      );
      expect(perms.get('read')).toBe('reject_once');
      expect(perms.get('search')).toBe('reject_once');
      expect(perms.get('edit')).toBe('reject_once');
      expect(perms.get('exec')).toBe('reject_once');
      expect(perms.get('ask')).toBe('reject_once');
      expect(perms.get('mcp_disallowed')).toBe('reject_once');
      expect(perms.get('mcp_allowed')).toBe('allow_once');
    } finally {
      await adapter.dispose();
    }
  });

  it('CodexAdapter enforces read-only sandbox, untrusted policy, declines approvals, and suppresses artifacts', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-codex-mcp-only-'));
    tempDirs.push(dir);
    const scriptPath = path.join(dir, 'fake-codex.cjs');
    const logPath = path.join(dir, 'codex.log');
    await fs.writeFile(scriptPath, buildMcpOnlyCodexScript(logPath), 'utf8');

    const adapter = new CodexAdapter({ binary: process.execPath, args: [scriptPath] });
    try {
      const handle = await adapter.openSession({
        productSessionId: 'butler:bseg_2',
        cwd: dir,
        modelId: 'm1',
        thinkingLevel: 'high',
        accessMode: 'mcp-only',
        mcpEndpointUrl: 'http://127.0.0.1:1/mcp',
        mcpBearerToken: 'tok',
      });

      const events: CanonicalProviderEvent[] = [];
      for await (const evt of adapter.sendTurn(
        handle,
        { text: 'hi', attachments: [], modelId: 'm1', thinkingLevel: 'high' },
        new AbortController().signal,
      )) {
        events.push(evt);
      }

      expect(events.some((e) => e.type === 'artifact_candidate')).toBe(false);
      const lines = (await fs.readFile(logPath, 'utf8'))
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l) as Record<string, unknown>);
      const threadStart = lines.find((l) => l.kind === 'thread_start');
      expect((threadStart?.params as { sandbox: string; approvalPolicy: string }).sandbox).toBe(
        'read-only',
      );
      expect(
        (threadStart?.params as { sandbox: string; approvalPolicy: string }).approvalPolicy,
      ).toBe('untrusted');

      const turnStart = lines.find((l) => l.kind === 'turn_start');
      expect((turnStart?.params as { approvalPolicy: string }).approvalPolicy).toBe('untrusted');

      const replies = lines.filter((l) => l.kind === 'approval_reply');
      expect(replies).toHaveLength(2);
      for (const reply of replies) {
        expect((reply.result as { decision: string }).decision).toBe('decline');
      }
    } finally {
      await adapter.dispose();
    }
  });
});
