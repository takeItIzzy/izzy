import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DesktopBrowserRpcRequest, ServerWsEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { BrowserControllerService } from '../browser/browserControllerService';
import type { DesktopBrowserClient } from '../browser/desktopBrowserClient';
import { DaemonDatabase } from '../db/database';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { EventBus } from '../http/wsHub';

function captureEvents(eventBus: EventBus): ServerWsEvent[] {
  const events: ServerWsEvent[] = [];
  const orig = eventBus.publish.bind(eventBus);
  eventBus.publish = (payload) => {
    const evt = orig(payload);
    events.push(evt);
    return evt;
  };
  return events;
}

describe('BrowserControllerService', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setup(client: DesktopBrowserClient) {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browser-ctrl-'));
    const db = new DaemonDatabase(path.join(tmp, 'izzy.db'));
    const workspaceRepo = new WorkspaceRepo(db);
    const eventBus = new EventBus();
    const events = captureEvents(eventBus);

    workspaceRepo.insert({
      id: 'ws_1',
      directoryId: null,
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'WS 1',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: Date.now(),
      createdAt: Date.now(),
    });

    const controller = new BrowserControllerService(client, workspaceRepo, eventBus);
    cleanups.push(async () => {
      db.close();
      await fs.rm(tmp, { recursive: true, force: true });
    });
    return { tmp, controller, events };
  }

  it('emits browser_ensure_mounted when unmounted, waits, and always clears running state on error', async () => {
    let mounted = false;
    const calls: DesktopBrowserRpcRequest[] = [];
    const client: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        calls.push(req);
        if (req.op === 'check_mounted') {
          if (req.waitMs && req.waitMs > 0) {
            mounted = true;
          }
          return { mounted } as T;
        }
        if (req.op === 'act') {
          throw new Error('simulated failure');
        }
        return {} as T;
      },
    };

    const { controller, events } = await setup(client);
    await expect(
      controller.act('ws_1', {
        steps: [{ action: 'reload', waitUntil: 'domcontentloaded', timeoutMs: 5000 }],
        returnSnapshot: false,
        interactiveOnly: false,
        maxNodes: 400,
      }),
    ).rejects.toThrow('simulated failure');

    expect(events.map((e) => e.type)).toEqual([
      'browser_activity_updated',
      'browser_ensure_mounted',
      'browser_activity_updated',
    ]);
    expect(events[0]).toMatchObject({ running: true, activeOps: 1, pulseSeq: 1 });
    expect(events[2]).toMatchObject({ running: false, activeOps: 0, pulseSeq: 1 });
    expect(calls[1]).toMatchObject({ op: 'check_mounted', waitMs: 8_000 });
  });

  it('serializes operations per workspace and allows different workspaces to run concurrently', async () => {
    const timeline: string[] = [];
    const client: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        if (req.op === 'check_mounted') {
          return { mounted: true } as T;
        }
        if (req.op === 'evaluate') {
          timeline.push(`start:${req.workspaceId}:${req.expression}`);
          await new Promise((r) => setTimeout(r, req.expression === 'slow' ? 50 : 10));
          timeline.push(`end:${req.workspaceId}:${req.expression}`);
          return { ok: true, value: req.expression, truncated: false } as T;
        }
        return {} as T;
      },
    };

    const { controller } = await setup(client);
    await Promise.all([
      controller.evaluate('ws_1', { expression: 'slow', awaitPromise: true }),
      controller.evaluate('ws_1', { expression: 'second', awaitPromise: true }),
      controller.evaluate('ws_2', { expression: 'parallel', awaitPromise: true }),
    ]);

    expect(timeline.indexOf('end:ws_1:slow')).toBeLessThan(timeline.indexOf('start:ws_1:second'));
    expect(timeline.indexOf('start:ws_2:parallel')).toBeLessThan(timeline.indexOf('end:ws_1:slow'));
  });

  it('saves screenshots strictly inside the workspace root and rejects traversal paths', async () => {
    const fakePng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const client: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        if (req.op === 'check_mounted') return { mounted: true } as T;
        return {
          mimeType: 'image/png',
          dataBase64: fakePng.toString('base64'),
          width: 100,
          height: 50,
          url: 'http://localhost:5173',
          title: 'Demo',
        } as T;
      },
    };

    const { tmp, controller } = await setup(client);
    const saved = await controller.screenshot('ws_1', {
      format: 'png',
      quality: 85,
      maxWidth: 1440,
      savePath: 'shots/page.png',
    });
    expect(saved.savedPath).toBe(path.join(tmp, 'shots', 'page.png'));
    expect(await fs.readFile(saved.savedPath!)).toEqual(fakePng);

    await expect(
      controller.screenshot('ws_1', {
        format: 'png',
        quality: 85,
        maxWidth: 1440,
        savePath: '../escape.png',
      }),
    ).rejects.toThrow(/workspace root/);
  });

  it('clears partition best-effort on workspace cleanup', async () => {
    const cleared: string[] = [];
    const client: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        if (req.op === 'clear_partition') cleared.push(req.workspaceId);
        return { cleared: true } as T;
      },
    };
    const { controller } = await setup(client);
    await controller.clearWorkspacePartition('ws_1');
    expect(cleared).toEqual(['ws_1']);
  });

  it('keeps running state true across tool calls until every active session turn settles', async () => {
    const activeSessions = new Set<string>(['ses_1', 'ses_2']);
    const client: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        if (req.op === 'check_mounted') return { mounted: true } as T;
        if (req.op === 'inspect') return {} as T;
        if (req.op === 'act') return { ok: true, completedSteps: 1 } as T;
        return {} as T;
      },
    };
    const { controller, events } = await setup(client);
    controller.setTurnActiveChecker((sessionId) => activeSessions.has(sessionId));

    // ses_1 calls inspect: turns running=true and remains true after inspect finishes
    await controller.inspect(
      'ws_1',
      {
        include: ['state'],
        interactiveOnly: false,
        maxNodes: 400,
        consoleLimit: 50,
        consoleClear: false,
        networkFailedOnly: false,
        networkLimit: 50,
        networkClear: false,
      },
      { sessionId: 'ses_1' },
    );
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ running: true, activeOps: 1, pulseSeq: 0 });

    // ses_2 calls act: increments pulseSeq without emitting running=false
    await controller.act(
      'ws_1',
      {
        steps: [{ action: 'reload', waitUntil: 'domcontentloaded', timeoutMs: 5000 }],
        returnSnapshot: false,
        interactiveOnly: false,
        maxNodes: 400,
      },
      { sessionId: 'ses_2' },
    );
    expect(events).toHaveLength(2);
    expect(events[1]).toMatchObject({ running: true, activeOps: 1, pulseSeq: 1 });

    // ses_1 finishes first: workspace remains running because ses_2 is still active
    activeSessions.delete('ses_1');
    controller.releaseSessionTurn('ws_1', 'ses_1');
    expect(events).toHaveLength(2);

    // ses_2 finishes: finally emits running=false
    activeSessions.delete('ses_2');
    controller.releaseSessionTurn('ws_1', 'ses_2');
    expect(events).toHaveLength(3);
    expect(events[2]).toMatchObject({ running: false, activeOps: 0, pulseSeq: 1 });
  });
});
