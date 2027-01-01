import { getMobileStackKey, type MobileStackEntry } from './mobileRouteTypes';

export function stackKeysEqual(
  a: readonly MobileStackEntry[],
  b: readonly MobileStackEntry[],
): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (getMobileStackKey(a[i]!) !== getMobileStackKey(b[i]!)) return false;
  }
  return true;
}

export function resolveAncestorStack(
  stack: readonly MobileStackEntry[],
  target: MobileStackEntry,
): MobileStackEntry[] {
  const targetKey = getMobileStackKey(target);
  const existingIdx = stack.findIndex((entry) => getMobileStackKey(entry) === targetKey);
  if (existingIdx >= 0) {
    return stack.slice(0, existingIdx + 1);
  }
  return [...stack, target];
}

export function resolveSingleWorkspaceStack(
  _stack: readonly MobileStackEntry[],
  workspaceId: string | null,
): MobileStackEntry[] {
  return [{ kind: 'workspace', workspaceId }];
}
