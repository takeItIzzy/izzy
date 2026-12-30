import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import type { AnnotatorPageEvent } from '@izzy/shared';
import type { WebContents } from 'electron';
import {
  ANNOTATOR_BINDING_NAME,
  BrowserAnnotatorController,
  clampCaptureRect,
  shouldLazyInjectForCommand,
} from '../browserAnnotator';
import type { CdpSession, CdpSessionPool } from '../cdpSession';

function createFakeGuest(id: number) {
  const emitter = new EventEmitter();
  const commands: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const bindingListeners = new Map<string, Set<(payload: string) => void>>();
  const detachListeners = new Set<() => void>();

  const wc = Object.assign(emitter, {
    id,
    isDestroyed: () => false,
  }) as unknown as WebContents;

  const cdp = {
    ensureAttached: async () => {},
    send: async (method: string, params?: Record<string, unknown>) => {
      commands.push({ method, params });
      if (method === 'Page.getFrameTree') {
        return { frameTree: { frame: { id: 'frame_main' } } };
      }
      if (method === 'Page.createIsolatedWorld') {
        return { executionContextId: 42 };
      }
      return {};
    },
    onBindingCalled: (name: string, listener: (payload: string) => void) => {
      let set = bindingListeners.get(name);
      if (!set) {
        set = new Set();
        bindingListeners.set(name, set);
      }
      set.add(listener);
      return () => set!.delete(listener);
    },
    onDetached: (listener: () => void) => {
      detachListeners.add(listener);
      return () => detachListeners.delete(listener);
    },
  } as unknown as CdpSession;

  const cdpPool = {
    getOrCreate: () => cdp,
  } as unknown as CdpSessionPool;

  return {
    wc,
    emitter,
    commands,
    cdpPool,
    fireBinding(name: string, payload: string) {
      for (const fn of bindingListeners.get(name) ?? []) fn(payload);
    },
    fireDetached() {
      for (const fn of [...detachListeners]) fn();
    },
  };
}

describe('BrowserAnnotatorController', () => {
  it('lazily skips injection for no-op commands and injects isolated world on set_mode(true)', async () => {
    assert.equal(shouldLazyInjectForCommand({ type: 'set_mode', enabled: false }), false);
    assert.equal(shouldLazyInjectForCommand({ type: 'sync_pins', pins: [] }), false);
    assert.equal(shouldLazyInjectForCommand({ type: 'set_mode', enabled: true }), true);

    const guest = createFakeGuest(7);
    const received: Array<{ workspaceKey: string; event: AnnotatorPageEvent }> = [];
    const controller = new BrowserAnnotatorController({
      cdpPool: guest.cdpPool,
      getWebContentsById: (id) => (id === 7 ? guest.wc : undefined),
      getWorkspaceKeyByWebContentsId: () => 'ws_1',
      onPageEvent: (env) => received.push({ workspaceKey: env.workspaceKey, event: env.event }),
      runtimeScript: '/* stub */',
    });

    // Should NOT attach/inject when disabling mode on untouched guest
    await controller.sendCommand(7, { type: 'set_mode', enabled: false });
    assert.equal(guest.commands.length, 0);

    // Turning on mode installs binding, new-document script, isolated world, and dispatches command
    const ok = await controller.sendCommand(7, { type: 'set_mode', enabled: true });
    assert.equal(ok, true);
    const methods = guest.commands.map((c) => c.method);
    assert.ok(methods.includes('Runtime.addBinding'));
    assert.ok(methods.includes('Page.addScriptToEvaluateOnNewDocument'));
    assert.ok(methods.includes('Page.createIsolatedWorld'));
    assert.ok(
      guest.commands.some(
        (c) =>
          c.method === 'Runtime.evaluate' &&
          c.params?.contextId === 42 &&
          String(c.params?.expression).includes('__izzyWebAnnotatorDispatch'),
      ),
    );

    guest.fireBinding(ANNOTATOR_BINDING_NAME, JSON.stringify({ type: 'escape_pressed' }));
    assert.equal(received.length, 1);
    assert.equal(received[0]?.event.type, 'escape_pressed');

    // Navigating resets worldContextId so next command recreates isolated world without reinstalling binding
    guest.commands.length = 0;
    guest.emitter.emit('did-navigate');
    await controller.sendCommand(7, { type: 'set_mode', enabled: true });
    const afterNavMethods = guest.commands.map((c) => c.method);
    assert.equal(afterNavMethods.includes('Runtime.addBinding'), false);
    assert.equal(afterNavMethods.includes('Page.createIsolatedWorld'), true);

    // isActive reflects modeEnabled and pinCount
    assert.equal(controller.isActive(7), true);
    await controller.sendCommand(7, { type: 'set_mode', enabled: false });
    assert.equal(controller.isActive(7), false);
    await controller.sendCommand(7, {
      type: 'sync_pins',
      pins: [
        {
          elementKey: 'k1',
          selector: 'button',
          count: 1,
          pinAnchorRatio: { rx: 0.5, ry: 0.5 },
          label: '1',
        },
      ],
    });
    assert.equal(controller.isActive(7), true);

    // After CDP detaches, no-op disable/clear commands must not re-inject
    guest.fireDetached();
    guest.commands.length = 0;
    await controller.sendCommand(7, { type: 'set_mode', enabled: false });
    await controller.sendCommand(7, { type: 'sync_pins', pins: [] });
    assert.equal(controller.isActive(7), false);
    assert.equal(guest.commands.length, 0);

    // Re-enabling after detach reinstalls binding, new-document script, and isolated world
    await controller.sendCommand(7, { type: 'set_mode', enabled: true });
    const afterDetachMethods = guest.commands.map((c) => c.method);
    assert.equal(afterDetachMethods.includes('Runtime.addBinding'), true);
    assert.equal(afterDetachMethods.includes('Page.addScriptToEvaluateOnNewDocument'), true);
    assert.equal(afterDetachMethods.includes('Page.createIsolatedWorld'), true);

    controller.disposeByWebContentsId(7);
    assert.equal(controller.isActive(7), false);
    guest.fireBinding(ANNOTATOR_BINDING_NAME, JSON.stringify({ type: 'escape_pressed' }));
    assert.equal(received.length, 1);
  });

  it('clamps capture rectangles with zoom factor and rejects invalid boxes', () => {
    assert.equal(clampCaptureRect({ x: 0, y: 0, width: 0, height: 10 }, 800, 600), null);
    assert.equal(clampCaptureRect({ x: Number.NaN, y: 0, width: 20, height: 10 }, 800, 600), null);
    assert.deepEqual(clampCaptureRect({ x: -10, y: 50, width: 200, height: 100 }, 300, 200, 1.5), {
      x: 0,
      y: 75,
      width: 285,
      height: 125,
    });
  });
});
