import { describe, expect, it } from 'vitest';
import { resolveAncestorStack, resolveSingleWorkspaceStack } from '../mobileRouteStack';
import type { MobileStackEntry } from '../mobileRouteTypes';

const ws = (workspaceId: string | null): MobileStackEntry => ({ kind: 'workspace', workspaceId });
const artifacts = (workspaceId: string): MobileStackEntry => ({ kind: 'artifacts', workspaceId });
const preview = (workspaceId: string, artifactId: string): MobileStackEntry => ({
  kind: 'artifact_preview',
  workspaceId,
  artifactId,
});

describe('mobileRouteStack', () => {
  it('resolves ancestor jumps by truncating instead of duplicating layers', () => {
    const stack: MobileStackEntry[] = [ws('ws_1'), artifacts('ws_1'), preview('ws_1', 'art_1')];

    expect(resolveAncestorStack(stack, artifacts('ws_1'))).toEqual([ws('ws_1'), artifacts('ws_1')]);
    expect(resolveAncestorStack(stack, ws('ws_1'))).toEqual([ws('ws_1')]);
    expect(resolveAncestorStack(stack, preview('ws_1', 'art_1'))).toEqual(stack);
    expect(resolveAncestorStack(stack, { kind: 'butler' })).toEqual([...stack, { kind: 'butler' }]);
  });

  it('always keeps workspace navigation strictly single-layer regardless of prior stack', () => {
    expect(resolveSingleWorkspaceStack([], 'ws_1')).toEqual([ws('ws_1')]);
    expect(resolveSingleWorkspaceStack([ws('ws_1')], 'ws_1')).toEqual([ws('ws_1')]);
    expect(resolveSingleWorkspaceStack([ws('ws_1')], 'ws_2')).toEqual([ws('ws_2')]);
    expect(resolveSingleWorkspaceStack([ws(null)], 'ws_new')).toEqual([ws('ws_new')]);
    expect(
      resolveSingleWorkspaceStack([ws('ws_1'), artifacts('ws_1'), preview('ws_1', 'a1')], 'ws_1'),
    ).toEqual([ws('ws_1')]);
    expect(resolveSingleWorkspaceStack([{ kind: 'butler' }], 'ws_1')).toEqual([ws('ws_1')]);
    expect(resolveSingleWorkspaceStack([ws('ws_1'), { kind: 'butler' }], 'ws_2')).toEqual([
      ws('ws_2'),
    ]);
  });
});
