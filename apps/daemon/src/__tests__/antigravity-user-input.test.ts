import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  compareAcpQuestionKeys,
  formatAcpElicitationResponse,
  formatAcpInteractionPermissionOutcome,
  isAcpInteractionPermission,
  mapAcpElicitationParams,
  mapAcpInteractionPermissionParams,
  supportsAgyNativeSteer,
} from '../providers/antigravity/acpElicitation';
import { AntigravityAdapter } from '../providers/antigravity/agyAdapter';
import type { CanonicalProviderEvent } from '../providers/types';

function buildElicitationAcpScript(version: string): string {
  return `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let reqSeq = 500;
let lastInitCaps = null;
let activePromptId = null;
let activePromptTimer = null;
const pending = new Map();

function clearActiveTimer() {
  if (activePromptTimer !== null) {
    clearTimeout(activePromptTimer);
    activePromptTimer = null;
  }
}

function send(obj) {
  process.stdout.write(JSON.stringify(obj) + '\\n');
}

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && !msg.method && pending.has(msg.id)) {
    const cb = pending.get(msg.id);
    pending.delete(msg.id);
    cb(msg);
    return;
  }

  if (msg.method === 'initialize') {
    lastInitCaps = msg.params?.clientCapabilities ?? null;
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
        sessionId: 'agy_ui_1',
        configOptions: [
          {
            id: 'model',
            category: 'model',
            currentValue: 'alpha-model',
            options: [{ value: 'alpha-model', name: 'Alpha' }],
          },
        ],
      },
    });
    return;
  }

  if (msg.method === 'session/set_config_option') {
    send({ jsonrpc: '2.0', id: msg.id, result: { configOptions: [] } });
    return;
  }

  if (msg.method === 'session/cancel') {
    if (activePromptId !== null) {
      const pid = activePromptId;
      activePromptId = null;
      clearActiveTimer();
      send({ jsonrpc: '2.0', id: pid, result: { stopReason: 'cancelled' } });
    }
    return;
  }

  if (msg.method === 'session/prompt') {
    const text = (msg.params?.prompt || []).find((p) => p.type === 'text')?.text || '';
    if (text.startsWith('STEER:')) {
      if (activePromptId !== null) {
        const oldId = activePromptId;
        clearActiveTimer();
        send({ jsonrpc: '2.0', id: oldId, result: { stopReason: 'end_turn' } });
      }
      activePromptId = msg.id;
      send({
        jsonrpc: '2.0',
        method: 'session/update',
        params: {
          sessionId: 'agy_ui_1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: '[steered:' + text + ']' } },
        },
      });
      activePromptTimer = setTimeout(() => {
        if (activePromptId === msg.id) {
          activePromptId = null;
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }, 40);
      return;
    }

    if (text === 'ASK_ELICIT') {
      const rpcId = ++reqSeq;
      pending.set(rpcId, (resMsg) => {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy_ui_1',
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: {
                type: 'text',
                text: 'caps=' + Boolean(lastInitCaps?.elicitation?.form) + ',res=' + JSON.stringify(resMsg.result),
              },
            },
          },
        });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      });
      send({
        jsonrpc: '2.0',
        id: rpcId,
        method: 'elicitation/create',
        params: {
          sessionId: 'agy_ui_1',
          mode: 'form',
          message: '确认环境配置',
          requestedSchema: {
            type: 'object',
            required: ['q1', 'q10'],
            properties: {
              q10: { type: 'string', title: '第十题' },
              q2: {
                type: 'array',
                title: '第二题（可多选）',
                items: {
                  anyOf: [
                    { const: 'lint', title: 'Lint' },
                    { const: 'test', title: 'Test' },
                  ],
                },
              },
              q1_other: { type: 'string', description: '其他方案...' },
              q1: {
                type: 'string',
                title: '第一题',
                oneOf: [
                  { const: '1', title: '选项A' },
                  { const: 'other', title: 'Other' },
                ],
              },
            },
          },
        },
      });
      return;
    }

    if (text === 'ASK_INTERACT') {
      const rpcId = ++reqSeq;
      pending.set(rpcId, (resMsg) => {
        send({
          jsonrpc: '2.0',
          method: 'session/update',
          params: {
            sessionId: 'agy_ui_1',
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'perm=' + JSON.stringify(resMsg.result?.outcome) },
            },
          },
        });
        send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
      });
      send({
        jsonrpc: '2.0',
        id: rpcId,
        method: 'session/request_permission',
        params: {
          sessionId: 'agy_ui_1',
          toolCall: { toolCallId: 'interaction_42', title: '选择部署环境' },
          options: [
            { optionId: 'staging', name: 'Staging 环境' },
            { optionId: 'prod', name: 'Production 环境' },
          ],
        },
      });
      return;
    }

    if (text === 'WAIT_FOR_STEER') {
      activePromptId = msg.id;
      activePromptTimer = setTimeout(() => {
        if (activePromptId === msg.id) {
          activePromptId = null;
          send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
        }
      }, 150);
      return;
    }

    send({ jsonrpc: '2.0', id: msg.id, result: { stopReason: 'end_turn' } });
  }
});
`;
}

describe('Antigravity ACP elicitation, interaction permissions, and nativeSteer', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('sorts question keys naturally, pairs _other fields cleanly, and handles version gating', () => {
    expect(['q10', 'q2', 'q1'].sort(compareAcpQuestionKeys)).toEqual(['q1', 'q2', 'q10']);
    expect(supportsAgyNativeSteer('1.5.32')).toBe(true);
    expect(supportsAgyNativeSteer('1.5.0')).toBe(true);
    expect(supportsAgyNativeSteer('1.4.9')).toBe(false);
    expect(supportsAgyNativeSteer(undefined)).toBe(true);

    const mapped = mapAcpElicitationParams({
      sessionId: 's1',
      mode: 'form',
      requestedSchema: {
        required: ['q1'],
        properties: {
          q10: { type: 'string', title: 'Strict', enum: ['y', 'n'] },
          q1_other: { type: 'string', description: '自定义...' },
          q1: {
            type: 'string',
            title: 'Choice',
            oneOf: [
              { const: 'a', title: 'Alpha' },
              { const: 'other', title: 'Other' },
            ],
          },
        },
      },
    });
    expect(mapped?.questions.map((q) => q.id)).toEqual(['q1', 'q10']);
    expect(mapped?.questions[0]?.options.map((o) => o.id)).toEqual(['a']);
    expect(mapped?.questions[0]?.allowCustomInput).toBe(true);
    expect(mapped?.questions[1]?.allowCustomInput).toBe(false);
    expect(mapped?.questions[1]?.required).toBe(false);

    expect(
      formatAcpElicitationResponse(mapped!, {
        action: 'submit',
        questions: mapped!.questions,
        answers: { q1: { selectedOptionIds: [], customText: 'Beta' } },
      }),
    ).toEqual({
      action: 'accept',
      content: { q1: 'other', q1_other: 'Beta' },
    });

    expect(mapAcpElicitationParams({ mode: 'url', requestedSchema: { properties: { x: { type: 'string' } } } })).toBeNull();
    expect(isAcpInteractionPermission({ toolCall: { toolCallId: 'interaction_1' } })).toBe(true);
    expect(isAcpInteractionPermission({ toolCall: { toolCallId: 'tc_1' } })).toBe(false);
    const perm = mapAcpInteractionPermissionParams({
      toolCall: { toolCallId: 'interaction_1', title: 'Pick' },
      options: [{ optionId: 'o1', name: 'One' }],
    });
    expect(
      formatAcpInteractionPermissionOutcome({
        action: 'submit',
        questions: perm!.questions,
        answers: { decision: { selectedOptionIds: ['o1'], customText: '' } },
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'o1' } });
  });

  it('negotiates elicitation capability, handles elicitation + interaction_* over stdio, and gates nativeSteer by CLI version', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-agy-ui-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const scriptModern = path.join(tmp, 'agy-modern.cjs');
    await fs.writeFile(scriptModern, buildElicitationAcpScript('1.5.32'), 'utf8');
    const adapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptModern],
      probeCwd: tmp,
    });
    cleanups.push(() => adapter.dispose());
    expect(adapter.capabilities.nativeSteer).toBe(true);

    const handle = await adapter.openSession({
      productSessionId: 'ses_m',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'default',
      accessMode: 'full',
    });

    const elicitEvents: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      { text: 'ASK_ELICIT', attachments: [], modelId: 'alpha-model', thinkingLevel: 'default' },
      new AbortController().signal,
    )) {
      elicitEvents.push(evt);
      if (evt.type === 'user_input_requested') {
        expect(evt.questions.map((q) => q.id)).toEqual(['q1', 'q2', 'q10']);
        await adapter.resolveUserInput(handle, evt.requestId, {
          action: 'submit',
          questions: evt.questions,
          answers: {
            q1: { selectedOptionIds: [], customText: 'Custom' },
            q2: { selectedOptionIds: ['lint', 'test'], customText: '' },
            q10: { selectedOptionIds: [], customText: 'ok' },
          },
        });
      }
    }
    const elicitText = elicitEvents.find((e) => e.type === 'assistant_delta');
    expect(elicitText?.type === 'assistant_delta' && elicitText.delta).toContain('caps=true');
    expect(elicitText?.type === 'assistant_delta' && elicitText.delta).toContain('"q1":"other"');
    expect(elicitText?.type === 'assistant_delta' && elicitText.delta).toContain('"q1_other":"Custom"');
    expect(elicitText?.type === 'assistant_delta' && elicitText.delta).toContain('"q2":["lint","test"]');

    const permEvents: CanonicalProviderEvent[] = [];
    for await (const evt of adapter.sendTurn(
      handle,
      { text: 'ASK_INTERACT', attachments: [], modelId: 'alpha-model', thinkingLevel: 'default' },
      new AbortController().signal,
    )) {
      permEvents.push(evt);
      if (evt.type === 'user_input_requested') {
        await adapter.resolveUserInput(handle, evt.requestId, {
          action: 'submit',
          questions: evt.questions,
          answers: { decision: { selectedOptionIds: ['prod'], customText: '' } },
        });
      }
    }
    const permText = permEvents.find((e) => e.type === 'assistant_delta');
    expect(permText?.type === 'assistant_delta' && permText.delta).toContain('"optionId":"prod"');

    const steerEvents: CanonicalProviderEvent[] = [];
    const iter = adapter
      .sendTurn(
        handle,
        { text: 'WAIT_FOR_STEER', attachments: [], modelId: 'alpha-model', thinkingLevel: 'default' },
        new AbortController().signal,
      )
      [Symbol.asyncIterator]();
    await new Promise((r) => setTimeout(r, 20));
    await adapter.steerTurn(handle, {
      text: 'STEER:focus',
      attachments: [],
      modelId: 'alpha-model',
      thinkingLevel: 'default',
    });
    while (true) {
      const next = await iter.next();
      if (next.done) break;
      steerEvents.push(next.value);
    }
    expect(steerEvents.some((e) => e.type === 'assistant_delta' && e.delta.includes('[steered:STEER:focus]'))).toBe(true);

    const scriptLegacy = path.join(tmp, 'agy-legacy.cjs');
    await fs.writeFile(scriptLegacy, buildElicitationAcpScript('1.4.9'), 'utf8');
    const legacyAdapter = new AntigravityAdapter({
      binary: process.execPath,
      args: [scriptLegacy],
      probeCwd: tmp,
    });
    cleanups.push(() => legacyAdapter.dispose());
    const legacyHandle = await legacyAdapter.openSession({
      productSessionId: 'ses_legacy',
      cwd: tmp,
      modelId: 'alpha-model',
      thinkingLevel: 'default',
      accessMode: 'full',
    });
    const legacyIter = legacyAdapter
      .sendTurn(
        legacyHandle,
        { text: 'WAIT_FOR_STEER', attachments: [], modelId: 'alpha-model', thinkingLevel: 'default' },
        new AbortController().signal,
      )
      [Symbol.asyncIterator]();
    await new Promise((r) => setTimeout(r, 20));
    await expect(
      legacyAdapter.steerTurn(legacyHandle, {
        text: 'STEER:old',
        attachments: [],
        modelId: 'alpha-model',
        thinkingLevel: 'default',
      }),
    ).rejects.toThrow(/1\.5|does not support native steer/i);
    while (true) {
      const next = await legacyIter.next();
      if (next.done) break;
    }
  });
});
