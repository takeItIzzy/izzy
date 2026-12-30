import { describe, expect, it } from 'vitest';
import {
  replaceTopWorkspaceSession,
  resolveAncestorStack,
  resolveRunPathStack,
} from '../mobileRouteStack';
import type { MobileStackEntry } from '../mobileRouteTypes';

const ws = (workspaceId: string): MobileStackEntry => ({ kind: 'workspace', workspaceId });
const wf = (workspaceId: string, runId: string): MobileStackEntry => ({
  kind: 'workflow_run',
  workspaceId,
  runId,
});

describe('mobileRouteStack', () => {
  it('resolves ancestor jumps by truncating instead of duplicating layers', () => {
    const stack = [ws('ws_1'), wf('ws_1', 'r0'), wf('ws_1', 'r1'), wf('ws_1', 'r2')];

    expect(resolveAncestorStack(stack, wf('ws_1', 'r1'))).toEqual([
      ws('ws_1'),
      wf('ws_1', 'r0'),
      wf('ws_1', 'r1'),
    ]);
    expect(resolveAncestorStack(stack, wf('ws_1', 'r0'))).toEqual([ws('ws_1'), wf('ws_1', 'r0')]);
    expect(resolveAncestorStack(stack, wf('ws_1', 'r2'))).toEqual(stack);
    expect(resolveAncestorStack(stack, { kind: 'butler' })).toEqual([...stack, { kind: 'butler' }]);
  });

  it('supports 3->2->1->0 drill-down and 3->1 / 3->2 breadcrumb truncation', () => {
    const s0 = [ws('ws_1')];
    const s1 = resolveRunPathStack(s0, 'ws_1', ['r0']);
    expect(s1).toEqual([ws('ws_1'), wf('ws_1', 'r0')]);

    const s2 = resolveRunPathStack(s1, 'ws_1', ['r0', 'r1']);
    expect(s2).toEqual([ws('ws_1'), wf('ws_1', 'r0'), wf('ws_1', 'r1')]);

    const s3 = resolveRunPathStack(s2, 'ws_1', ['r0', 'r1', 'r2']);
    expect(s3).toEqual([ws('ws_1'), wf('ws_1', 'r0'), wf('ws_1', 'r1'), wf('ws_1', 'r2')]);

    expect(resolveRunPathStack(s3, 'ws_1', ['r0'])).toEqual([ws('ws_1'), wf('ws_1', 'r0')]);
    expect(resolveRunPathStack(s3, 'ws_1', ['r0', 'r1'])).toEqual([
      ws('ws_1'),
      wf('ws_1', 'r0'),
      wf('ws_1', 'r1'),
    ]);
    expect(resolveRunPathStack(s3, 'ws_1', ['r0']).slice(0, -1)).toEqual([ws('ws_1')]);
  });

  it('builds full ancestor path on direct deep jump from workspace', () => {
    expect(resolveRunPathStack([ws('ws_1')], 'ws_1', ['r0', 'r1', 'r2'])).toEqual([
      ws('ws_1'),
      wf('ws_1', 'r0'),
      wf('ws_1', 'r1'),
      wf('ws_1', 'r2'),
    ]);
  });

  it('converges without looping when entering node chat then jumping to child run', () => {
    const stackAfterEnteringNodeChat = [ws('ws_1'), wf('ws_1', 'r0'), ws('ws_1')];
    expect(resolveRunPathStack(stackAfterEnteringNodeChat, 'ws_1', ['r0', 'r1'])).toEqual([
      ws('ws_1'),
      wf('ws_1', 'r0'),
      wf('ws_1', 'r1'),
    ]);
  });

  it('replaces top workspace in place and pushes when top is not a workspace', () => {
    expect(replaceTopWorkspaceSession([ws('ws_1')], 'ws_1')).toEqual([ws('ws_1')]);
    expect(replaceTopWorkspaceSession([ws('ws_1')], 'ws_2')).toEqual([ws('ws_2')]);
    expect(replaceTopWorkspaceSession([ws('ws_1'), wf('ws_1', 'r0')], 'ws_1')).toEqual([
      ws('ws_1'),
      wf('ws_1', 'r0'),
      ws('ws_1'),
    ]);
    expect(replaceTopWorkspaceSession([], 'ws_1')).toEqual([ws('ws_1')]);
  });

  it('replaces null draft workspace entry with the launched workspaceId on workflow run push', () => {
    expect(resolveRunPathStack([ws(null as unknown as string)], 'ws_new', ['wfr_1'])).toEqual([
      ws('ws_new'),
      wf('ws_new', 'wfr_1'),
    ]);
  });
});
