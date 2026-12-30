import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { getAllowedToolsForSessionKind } from '../mcp/mcpToolCatalog';
import { createReadOnlyPermissionHandler } from '../providers/antigravity/acpPermissionPolicy';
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

describe('Task MCP tools, read-only isolation, and durable task_ref turn items', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  function createFakeContainer(): Promise<{
    container: DaemonContainer;
    releaseTurn: () => void;
    waitTurnStarted: Promise<void>;
  }> {
    let releaseFn: (() => void) | null = null;
    let startedFn: (() => void) | null = null;
    const waitTurnStarted = new Promise<void>((resolve) => {
      startedFn = resolve;
    });

    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT-6.3 Astra',
      familyLabel: 'Codex',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    };

    const adapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: false,
        nativeSystemPromptAppend: true,
        mcpInjection: true,
        nativeImageInput: false,
        nativeSteer: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => ({
        provider: 'codex',
        providerSessionId: `th_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      }),
      sendTurn(_handle, _input, signal) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        void (async () => {
          q.push({ type: 'assistant_delta', itemId: 'm_1', delta: 'Managing tasks...' });
          startedFn?.();
          await new Promise<void>((resolve) => {
            const onAbort = () => resolve();
            signal?.addEventListener('abort', onAbort, { once: true });
            releaseFn = () => {
              signal?.removeEventListener('abort', onAbort);
              resolve();
            };
          });
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    return (async () => {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-tasks-'));
      const container = createDaemonContainer(
        loadDaemonConfig({ izzyHome: tmp, token: 'tok-mcp-tasks' }),
        { adapters: { codex: adapter } },
      );
      await container.mcpBridge.start();
      cleanups.push(async () => {
        releaseFn?.();
        await container.close();
        await fs.rm(tmp, { recursive: true, force: true });
      });
      return {
        container,
        releaseTurn: () => releaseFn?.(),
        waitTurnStarted,
      };
    })();
  }

  it('exposes create_task/update_task only to primary sessions and records task_ref items', async () => {
    const { container, releaseTurn, waitTurnStarted } = await createFakeContainer();
    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
    });

    await container.orchestrator.sendTurn(session.id, {
      text: '帮我创建任务',
      attachmentIds: [],
    });
    await waitTurnStarted;

    const endpoint = container.mcpBridge.endpointUrl!;
    const primaryConn = container.mcpBridge.issueSessionConnection(
      session.id,
      workspace.id,
      'primary',
    )!;
    const sideConn = container.mcpBridge.issueSessionConnection(
      'ses_side_test',
      workspace.id,
      'side',
      session.id,
    )!;

    // Primary sees all 4 task tools; side sees only read tools
    const primaryList = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/list', {});
    const primaryNames = primaryList.json.result.tools.map((t: { name: string }) => t.name);
    expect(primaryNames).toEqual(
      expect.arrayContaining(['list_tasks', 'get_task', 'create_task', 'update_task']),
    );

    const sideList = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/list', {});
    const sideNames = sideList.json.result.tools.map((t: { name: string }) => t.name);
    expect(sideNames).toEqual(expect.arrayContaining(['list_tasks', 'get_task']));
    expect(sideNames).not.toContain('create_task');
    expect(sideNames).not.toContain('update_task');

    // Primary creates task (defaults to current workspace)
    const createRes = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'create_task',
      arguments: { title: 'MCP 新任务', priority: 'high' },
    });
    expect(createRes.json.result.isError).toBeFalsy();
    const createdTask = createRes.json.result.structuredContent.task;
    expect(createdTask.workspaceIds).toEqual([workspace.id]);

    // Side session cannot mutate via create_task or update_task
    const sideCreate = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'create_task',
      arguments: { title: 'Should fail' },
    });
    expect(sideCreate.json.result.isError).toBe(true);

    const sideUpdate = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'update_task',
      arguments: { taskId: createdTask.id, status: 'done' },
    });
    expect(sideUpdate.json.result.isError).toBe(true);

    // Primary updates task status
    const updateRes = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'update_task',
      arguments: { taskId: createdTask.id, status: 'in_progress' },
    });
    expect(updateRes.json.result.isError).toBeFalsy();
    expect(updateRes.json.result.structuredContent.task.status).toBe('in_progress');

    // Side session reads live projection via get_task
    const getRes = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'get_task',
      arguments: { taskId: createdTask.id },
    });
    expect(getRes.json.result.isError).toBeFalsy();
    expect(getRes.json.result.structuredContent.workspaces.map((w: { id: string }) => w.id)).toEqual([
      workspace.id,
    ]);
    expect(getRes.json.result.structuredContent.sessions.map((s: { id: string }) => s.id)).toContain(
      session.id,
    );

    releaseTurn();
    await container.orchestrator.waitForTurnResult(session.id);

    // Turn history persists both created and updated task_ref items
    const { turns } = container.turnRepo.listBySessionCursor(session.id, undefined, 10);
    const taskRefs = turns[0]!.items.filter((i) => i.type === 'task_ref');
    expect(taskRefs).toHaveLength(2);
    expect(taskRefs.map((r) => (r.type === 'task_ref' ? `${r.taskId}:${r.action}` : ''))).toEqual([
      `${createdTask.id}:created`,
      `${createdTask.id}:updated`,
    ]);
  });

  it('permits only read-only task MCP tools in Antigravity read-only permission policy', () => {
    const allowedSide = new Set(getAllowedToolsForSessionKind('side'));
    const handler = createReadOnlyPermissionHandler(() => allowedSide);
    const options = [
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'reject', kind: 'reject_once' },
    ];

    expect(
      handler({
        sessionId: 'acp_side',
        toolCall: { rawInput: { ServerName: 'izzy', ToolName: 'list_tasks' } },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    expect(
      handler({
        sessionId: 'acp_side',
        toolCall: { rawInput: { ServerName: 'izzy', ToolName: 'get_task' } },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    expect(
      handler({
        sessionId: 'acp_side',
        toolCall: { rawInput: { ServerName: 'izzy', ToolName: 'create_task' } },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
    expect(
      handler({
        sessionId: 'acp_side',
        toolCall: { rawInput: { ServerName: 'izzy', ToolName: 'update_task' } },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });
  });
});
