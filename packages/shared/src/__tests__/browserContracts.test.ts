import { describe, expect, it } from 'vitest';
import {
  BROWSER_PARTITION_PREFIX,
  BrowserActionStepSchema,
  DRAFT_BROWSER_PARTITION,
  DesktopBrowserRpcRequestSchema,
  DesktopBrowserRpcResponseSchema,
  SHARED_BROWSER_PARTITION,
  ServerWsEventSchema,
  getWorkspaceBrowserPartition,
  isBrowserPartition,
} from '../index';

describe('browser shared contracts', () => {
  it('derives isolated and sanitized per-workspace browser partitions', () => {
    expect(getWorkspaceBrowserPartition('ws_abc123')).toBe(`${BROWSER_PARTITION_PREFIX}ws_abc123`);
    expect(getWorkspaceBrowserPartition('__draft__')).toBe(DRAFT_BROWSER_PARTITION);
    expect(getWorkspaceBrowserPartition('ws/../bad:id')).toBe(`${BROWSER_PARTITION_PREFIX}ws____bad_id`);
    expect(getWorkspaceBrowserPartition('   ')).toBe(DRAFT_BROWSER_PARTITION);
    expect(SHARED_BROWSER_PARTITION).toBe('persist:izzy-browser');
    expect(isBrowserPartition(SHARED_BROWSER_PARTITION)).toBe(true);
    expect(isBrowserPartition(getWorkspaceBrowserPartition('ws_1'))).toBe(true);
    expect(isBrowserPartition('')).toBe(false);
    expect(isBrowserPartition('persist:other')).toBe(false);
    expect(isBrowserPartition('default')).toBe(false);
  });

  it('validates all BrowserActionStep variants and applies defaults', () => {
    const steps = [
      BrowserActionStepSchema.parse({ action: 'goto', url: 'http://localhost:5173' }),
      BrowserActionStepSchema.parse({ action: 'reload' }),
      BrowserActionStepSchema.parse({ action: 'back' }),
      BrowserActionStepSchema.parse({ action: 'forward' }),
      BrowserActionStepSchema.parse({ action: 'click', ref: 'e1' }),
      BrowserActionStepSchema.parse({ action: 'fill', selector: '#email', value: 'a@b.com' }),
      BrowserActionStepSchema.parse({ action: 'press', key: 'Enter' }),
      BrowserActionStepSchema.parse({ action: 'scroll' }),
      BrowserActionStepSchema.parse({ action: 'wait', text: 'Ready' }),
    ];

    expect(steps[0]).toMatchObject({ waitUntil: 'domcontentloaded', timeoutMs: 15_000 });
    expect(steps[4]).toMatchObject({ button: 'left', clickCount: 1 });
    expect(steps[5]).toMatchObject({ mode: 'fill', clearFirst: true, submit: false });
    expect(steps[7]).toMatchObject({ deltaX: 0, deltaY: 480 });
    expect(steps[8]).toMatchObject({ timeoutMs: 8_000 });
  });

  it('validates DesktopBrowserRpcRequest and rejects empty or oversized act batches', () => {
    const inspect = DesktopBrowserRpcRequestSchema.parse({
      op: 'inspect',
      workspaceId: 'ws_1',
    });
    expect(inspect.op).toBe('inspect');
    if (inspect.op === 'inspect') {
      expect(inspect.include).toEqual(['state', 'snapshot']);
      expect(inspect.maxNodes).toBe(400);
      expect(inspect.consoleLimit).toBe(50);
    }

    expect(() =>
      DesktopBrowserRpcRequestSchema.parse({
        op: 'act',
        workspaceId: 'ws_1',
        steps: [],
      }),
    ).toThrow();

    expect(() =>
      DesktopBrowserRpcRequestSchema.parse({
        op: 'act',
        workspaceId: 'ws_1',
        steps: Array.from({ length: 21 }, () => ({ action: 'reload' })),
      }),
    ).toThrow();

    expect(() =>
      DesktopBrowserRpcRequestSchema.parse({
        op: 'screenshot',
        workspaceId: 'ws_1',
        quality: 10,
      }),
    ).toThrow();

    expect(
      DesktopBrowserRpcResponseSchema.parse({
        ok: false,
        code: 'NOT_MOUNTED',
        message: 'Workspace browser is not mounted',
      }),
    ).toEqual({
      ok: false,
      code: 'NOT_MOUNTED',
      message: 'Workspace browser is not mounted',
    });
  });

  it('parses browser_ensure_mounted and browser_activity_updated WS events', () => {
    const ensure = ServerWsEventSchema.parse({
      eventSeq: 12,
      type: 'browser_ensure_mounted',
      workspaceId: 'ws_42',
    });
    expect(ensure.type).toBe('browser_ensure_mounted');

    const activity = ServerWsEventSchema.parse({
      eventSeq: 13,
      type: 'browser_activity_updated',
      workspaceId: 'ws_42',
      running: true,
      activeOps: 1,
      lastAction: 'browser_act',
      pulseSeq: 3,
    });
    expect(activity).toMatchObject({ running: true, activeOps: 1, pulseSeq: 3 });
  });
});
