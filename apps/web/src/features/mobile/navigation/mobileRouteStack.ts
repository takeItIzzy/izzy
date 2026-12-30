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

export function resolveRunPathStack(
  stack: readonly MobileStackEntry[],
  workspaceId: string,
  runPath: readonly string[],
): MobileStackEntry[] {
  if (runPath.length === 0) return [...stack];

  const targetRunId = runPath[runPath.length - 1]!;
  const targetKey = getMobileStackKey({ kind: 'workflow_run', workspaceId, runId: targetRunId });
  const existingTargetIdx = stack.findIndex((entry) => getMobileStackKey(entry) === targetKey);
  if (existingTargetIdx >= 0) {
    return stack.slice(0, existingTargetIdx + 1);
  }

  let deepestPathIdx = -1;
  let deepestStackIdx = -1;
  for (let pathIdx = runPath.length - 2; pathIdx >= 0; pathIdx--) {
    const ancestorKey = getMobileStackKey({
      kind: 'workflow_run',
      workspaceId,
      runId: runPath[pathIdx]!,
    });
    const stackIdx = stack.findIndex((entry) => getMobileStackKey(entry) === ancestorKey);
    if (stackIdx >= 0) {
      deepestPathIdx = pathIdx;
      deepestStackIdx = stackIdx;
      break;
    }
  }

  const base = deepestStackIdx >= 0 ? stack.slice(0, deepestStackIdx + 1) : [...stack];
  const lastBase = base[base.length - 1];
  if (lastBase?.kind === 'workspace' && lastBase.workspaceId === null) {
    base[base.length - 1] = { kind: 'workspace', workspaceId };
  }
  const suffix = runPath.slice(deepestPathIdx + 1).map((runId): MobileStackEntry => ({
    kind: 'workflow_run',
    workspaceId,
    runId,
  }));
  return [...base, ...suffix];
}

export function replaceTopWorkspaceSession(
  stack: readonly MobileStackEntry[],
  workspaceId: string,
): MobileStackEntry[] {
  const top = stack[stack.length - 1];
  if (top?.kind === 'workspace') {
    if (top.workspaceId === workspaceId) return [...stack];
    return [...stack.slice(0, -1), { kind: 'workspace', workspaceId }];
  }
  return [...stack, { kind: 'workspace', workspaceId }];
}
