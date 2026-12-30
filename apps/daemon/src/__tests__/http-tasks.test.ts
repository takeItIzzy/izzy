import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ArchiveCompletedTasksResponseSchema,
  BootstrapResponseSchema,
  ListTasksResponseSchema,
  MoveTaskResponseSchema,
  type ServerWsEvent,
  TaskResponseSchema,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';

const TOKEN = 'test-token-tasks';
const containers: DaemonContainer[] = [];
const tempDirs: string[] = [];

function createFakeAdapter(id: 'codex' | 'antigravity'): ProviderAdapter {
  return {
    id,
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: id, available: true, authenticated: true }),
    listModels: async () => [],
    openSession: async (input) => ({
      provider: id,
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn: () => {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      q.push({ type: 'turn_completed' });
      q.finish();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

afterEach(async () => {
  while (containers.length > 0) {
    await containers.pop()!.close();
  }
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function createTestContainer(): DaemonContainer {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-http-tasks-'));
  tempDirs.push(dir);
  const container = createDaemonContainer(loadDaemonConfig({ izzyHome: dir, token: TOKEN }), {
    adapters: {
      codex: createFakeAdapter('codex'),
      antigravity: createFakeAdapter('antigravity'),
    },
  });
  containers.push(container);
  return container;
}

function authHeaders(json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}

describe('Daemon Task REST API, Bootstrap hydration, and WS sync', () => {
  it('runs full CRUD, move, workspace linking, archive-completed, and WS broadcast lifecycle', async () => {
    const c = createTestContainer();
    const published: ServerWsEvent[] = [];
    const origPublish = c.eventBus.publish.bind(c.eventBus);
    c.eventBus.publish = (payload) => {
      const event = origPublish(payload);
      published.push(event);
      return event;
    };

    // Create a scratch workspace for linking
    const wsRes = await c.app.request('/api/workspaces', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ directoryId: null }),
    });
    expect(wsRes.status).toBe(201);
    const { workspace } = (await wsRes.json()) as { workspace: { id: string } };

    // Create with invalid workspace returns 404
    const badCreate = await c.app.request('/api/tasks', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ title: 'Bad', workspaceIds: ['ws_missing'] }),
    });
    expect(badCreate.status).toBe(404);

    // Create two tasks
    const create1 = await c.app.request('/api/tasks', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({
        title: '任务一',
        status: 'todo',
        priority: 'high',
        dueDate: '2026-12-30',
        workspaceIds: [workspace.id],
      }),
    });
    expect(create1.status).toBe(201);
    const { task: task1 } = TaskResponseSchema.parse(await create1.json());
    expect(task1.workspaceIds).toEqual([workspace.id]);
    expect(task1.sortOrder).toBe(1000);

    const create2 = await c.app.request('/api/tasks', {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({}),
    });
    expect(create2.status).toBe(201);
    const { task: task2 } = TaskResponseSchema.parse(await create2.json());
    expect(task2.title).toBe('新任务');
    expect(task2.sortOrder).toBe(2000);

    // Bootstrap includes both tasks
    const bootRes = await c.app.request('/api/bootstrap', { headers: authHeaders(false) });
    expect(bootRes.status).toBe(200);
    const boot = BootstrapResponseSchema.parse(await bootRes.json());
    expect(boot.tasks).toHaveLength(2);

    // Patch task2 fields
    const patchRes = await c.app.request(`/api/tasks/${task2.id}`, {
      method: 'PATCH',
      headers: authHeaders(),
      body: JSON.stringify({ title: '任务二', priority: 'low', description: 'Markdown body' }),
    });
    expect(patchRes.status).toBe(200);
    const { task: patched } = TaskResponseSchema.parse(await patchRes.json());
    expect(patched.title).toBe('任务二');
    expect(patched.priority).toBe('low');

    // Move task1 to done
    const moveRes = await c.app.request(`/api/tasks/${task1.id}/move`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ status: 'done', targetIndex: 0 }),
    });
    expect(moveRes.status).toBe(200);
    const moved = MoveTaskResponseSchema.parse(await moveRes.json());
    expect(moved.task.status).toBe('done');

    // Link & unlink workspace on task2
    const linkRes = await c.app.request(`/api/tasks/${task2.id}/workspaces`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify({ workspaceId: workspace.id }),
    });
    expect(linkRes.status).toBe(200);
    expect(TaskResponseSchema.parse(await linkRes.json()).task.workspaceIds).toEqual([workspace.id]);

    const unlinkRes = await c.app.request(`/api/tasks/${task2.id}/workspaces/${workspace.id}`, {
      method: 'DELETE',
      headers: authHeaders(false),
    });
    expect(unlinkRes.status).toBe(200);
    expect(TaskResponseSchema.parse(await unlinkRes.json()).task.workspaceIds).toEqual([]);

    // Archive completed archives only task1
    const archCompRes = await c.app.request('/api/tasks/archive-completed', {
      method: 'POST',
      headers: authHeaders(false),
    });
    expect(archCompRes.status).toBe(200);
    const archComp = ArchiveCompletedTasksResponseSchema.parse(await archCompRes.json());
    expect(archComp.tasks.map((t) => t.id)).toEqual([task1.id]);

    // Filter active vs archived
    const activeList = ListTasksResponseSchema.parse(
      await (await c.app.request('/api/tasks?archived=active', { headers: authHeaders(false) })).json(),
    );
    expect(activeList.tasks.map((t) => t.id)).toEqual([task2.id]);

    const archivedList = ListTasksResponseSchema.parse(
      await (
        await c.app.request('/api/tasks?archived=archived', { headers: authHeaders(false) })
      ).json(),
    );
    expect(archivedList.tasks.map((t) => t.id)).toEqual([task1.id]);

    // Unarchive task1 & delete task2
    const unarchRes = await c.app.request(`/api/tasks/${task1.id}/unarchive`, {
      method: 'POST',
      headers: authHeaders(false),
    });
    expect(TaskResponseSchema.parse(await unarchRes.json()).task.archivedAt).toBeNull();

    const delRes = await c.app.request(`/api/tasks/${task2.id}`, {
      method: 'DELETE',
      headers: authHeaders(false),
    });
    expect(delRes.status).toBe(204);

    // Check WS event types emitted
    const eventTypes = published.map((e) => e.type);
    expect(eventTypes).toContain('task_upserted');
    expect(eventTypes).toContain('tasks_batch_updated');
    expect(eventTypes).toContain('task_deleted');
  });
});
