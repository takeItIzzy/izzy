import { describe, expect, it, vi } from 'vitest';
import {
  createMobileRouterController,
  type HistoryRoutePayload,
  type MobileHistoryAdapter,
} from '../useMobileRouter';

function createFakeHistory() {
  const entries: Array<{ state: HistoryRoutePayload; url: string }> = [];
  let index = -1;
  const pendingPops: Array<() => void> = [];

  const adapter: MobileHistoryAdapter = {
    getState: () => entries[index]?.state,
    getHref: () => entries[index]?.url ?? 'http://localhost/',
    replaceState: (state, url) => {
      if (index < 0) {
        entries.push({ state, url });
        index = 0;
      } else {
        entries[index] = { state, url };
      }
    },
    pushState: (state, url) => {
      entries.splice(index + 1);
      entries.push({ state, url });
      index = entries.length - 1;
    },
    back: () => {
      pendingPops.push(() => {
        if (index > 0) index -= 1;
      });
    },
    go: (delta) => {
      pendingPops.push(() => {
        index = Math.max(0, Math.min(entries.length - 1, index + delta));
      });
    },
  };

  return {
    adapter,
    entries,
    getIndex: () => index,
    getCurrentState: () => entries[index]?.state,
    flushNextPop: (onPopState: (raw: unknown) => void) => {
      const fn = pendingPops.shift();
      if (!fn) throw new Error('No pending pop');
      fn();
      onPopState(entries[index]?.state);
    },
  };
}

describe('createMobileRouterController', () => {
  it('skips redundant onChange on matching programmatic popstate', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'workflow_run', workspaceId: 'ws_1', runId: 'r1' });
    onChange.mockClear();

    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      { tab: 'workspaces', stack: [{ kind: 'workspace', workspaceId: 'ws_1' }] },
      true,
    );

    onChange.mockClear();
    fake.flushNextPop(ctrl.handlePopState);
    expect(onChange).not.toHaveBeenCalled();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
  });

  it('does not deadlock subsequent back gestures when an unexpected seq arrives', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'workflow_run', workspaceId: 'ws_1', runId: 'r1' });
    ctrl.pop();
    onChange.mockClear();

    // Unexpected mismatched popstate clears in-flight ignored seq instead of swallowing future backs
    ctrl.handlePopState({
      __izzyMobileRoute: true,
      seq: 999,
      route: { tab: 'workspaces', stack: [{ kind: 'workspace', workspaceId: 'ws_other' }] },
    });
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_other' }]);
    expect(onChange).toHaveBeenCalledTimes(1);

    // Subsequent system back gesture continues to work normally
    ctrl.handlePopState({
      __izzyMobileRoute: true,
      seq: 0,
      route: { tab: 'workspaces', stack: [] },
    });
    expect(ctrl.getRoute().stack).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('stays at [ws] without bouncing back on rapid double pop() before async popstate arrives', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'workflow_run', workspaceId: 'ws_1', runId: 'r1' });
    ctrl.push({ kind: 'workflow_run', workspaceId: 'ws_1', runId: 'r2' });
    onChange.mockClear();

    // First pop updates UI to [ws, r1] and queues async history.back()
    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([
      { kind: 'workspace', workspaceId: 'ws_1' },
      { kind: 'workflow_run', workspaceId: 'ws_1', runId: 'r1' },
    ]);

    // Second pop before first popstate arrives moves UI to [ws] via replaceState with fresh seq
    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    onChange.mockClear();

    // Delayed first popstate(seq(r1)) arrives -> ignored and browser history reconciled to [ws]
    fake.flushNextPop(ctrl.handlePopState);
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    expect(fake.getCurrentState()?.route.stack).toEqual([
      { kind: 'workspace', workspaceId: 'ws_1' },
    ]);
    expect(onChange).not.toHaveBeenCalled();
  });
});
