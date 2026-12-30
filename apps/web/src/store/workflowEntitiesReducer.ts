import type { ServerWsEvent, WorkflowRun, WorkflowTemplate } from '@izzy/shared';
import type { WorkflowStoreState } from './workflowStoreTypes';

type WorkflowEntitySlice = Pick<
  WorkflowStoreState,
  | 'workflowsById'
  | 'workflowOrder'
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowRunIdByWorkspace'
  | 'activeWorkflowTemplateId'
> & {
  readonly workflowRunStackByWorkspace?: WorkflowStoreState['workflowRunStackByWorkspace'];
  readonly workflowTemplateStack?: WorkflowStoreState['workflowTemplateStack'];
};

export function resolveDisplayedWorkflowRunId(
  state: Pick<
    WorkflowStoreState,
    'activeWorkflowRunIdByWorkspace' | 'workflowRunStackByWorkspace' | 'workflowRunsById'
  >,
  workspaceId: string | null,
): string | null {
  if (!workspaceId) return null;
  const rootId = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
  if (!rootId || !state.workflowRunsById[rootId]) return null;
  const stack = state.workflowRunStackByWorkspace[workspaceId];
  if (stack && stack.length > 0 && stack[0] === rootId) {
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const candidate = stack[i];
      if (candidate && state.workflowRunsById[candidate]) return candidate;
    }
  }
  return rootId;
}

export function pruneWorkflowRunStacks(
  stacks: Readonly<Record<string, readonly string[]>> | undefined,
  runsById: Readonly<Record<string, WorkflowRun>>,
): Record<string, string[]> {
  if (!stacks) return {};
  const next: Record<string, string[]> = {};
  for (const [wsId, stack] of Object.entries(stacks)) {
    const trimmed: string[] = [];
    for (const id of stack) {
      if (!runsById[id]) break;
      trimmed.push(id);
    }
    if (trimmed.length > 0) next[wsId] = trimmed;
  }
  return next;
}

export function pruneWorkflowTemplateStack(
  stack: readonly string[] | undefined,
  workflowsById: Readonly<Record<string, WorkflowTemplate>>,
): string[] {
  if (!stack || stack.length === 0) return [];
  return stack.filter((id) => Boolean(workflowsById[id]));
}

function sortByUpdatedDesc<T extends { readonly id: string; readonly updatedAt: number }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export function rebuildWorkflowRunIndexes(runsById: Readonly<Record<string, WorkflowRun>>): {
  workflowRunIdsByWorkspace: Record<string, string[]>;
  openWorkflowRunTabsByWorkspace: Record<string, string[]>;
} {
  const byWs = new Map<string, WorkflowRun[]>();
  for (const run of Object.values(runsById)) {
    const list = byWs.get(run.workspaceId) ?? [];
    list.push(run);
    byWs.set(run.workspaceId, list);
  }
  const workflowRunIdsByWorkspace: Record<string, string[]> = {};
  const openWorkflowRunTabsByWorkspace: Record<string, string[]> = {};
  for (const [wsId, list] of byWs) {
    const sorted = sortByUpdatedDesc(list);
    workflowRunIdsByWorkspace[wsId] = sorted.map((r) => r.id);
    const openIds = sorted.filter((r) => r.tabOpen && r.parentRunId === null).map((r) => r.id);
    if (openIds.length > 0) {
      openWorkflowRunTabsByWorkspace[wsId] = openIds;
    }
  }
  return { workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace };
}

export function hydrateWorkflowsState(
  templates: readonly WorkflowTemplate[],
  runs: readonly WorkflowRun[],
): Pick<
  WorkflowEntitySlice,
  | 'workflowsById'
  | 'workflowOrder'
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowTemplateId'
> {
  const sortedTpls = sortByUpdatedDesc(templates);
  const workflowsById: Record<string, WorkflowTemplate> = {};
  const workflowOrder: string[] = [];
  for (const tpl of sortedTpls) {
    workflowsById[tpl.id] = tpl;
    workflowOrder.push(tpl.id);
  }
  const workflowRunsById: Record<string, WorkflowRun> = {};
  for (const run of runs) {
    workflowRunsById[run.id] = run;
  }
  const { workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace } =
    rebuildWorkflowRunIndexes(workflowRunsById);
  return {
    workflowsById,
    workflowOrder,
    workflowRunsById,
    workflowRunIdsByWorkspace,
    openWorkflowRunTabsByWorkspace,
    activeWorkflowTemplateId: workflowOrder[0] ?? null,
  };
}

export function upsertWorkflowTemplateState(
  state: WorkflowEntitySlice,
  template: WorkflowTemplate,
): Pick<WorkflowEntitySlice, 'workflowsById' | 'workflowOrder' | 'activeWorkflowTemplateId'> {
  const workflowsById = { ...state.workflowsById, [template.id]: template };
  const workflowOrder = sortByUpdatedDesc(Object.values(workflowsById)).map((t) => t.id);
  return {
    workflowsById,
    workflowOrder,
    activeWorkflowTemplateId: state.activeWorkflowTemplateId ?? workflowOrder[0] ?? null,
  };
}

export function removeWorkflowTemplateState(
  state: WorkflowEntitySlice,
  templateId: string,
): Pick<
  WorkflowEntitySlice,
  'workflowsById' | 'workflowOrder' | 'activeWorkflowTemplateId' | 'workflowTemplateStack'
> {
  const workflowsById = { ...state.workflowsById };
  delete workflowsById[templateId];
  const workflowOrder = state.workflowOrder.filter((id) => id !== templateId);
  const prunedStack = pruneWorkflowTemplateStack(state.workflowTemplateStack, workflowsById);
  const nextActive =
    state.activeWorkflowTemplateId === templateId
      ? (prunedStack[prunedStack.length - 1] ?? workflowOrder[0] ?? null)
      : state.activeWorkflowTemplateId;
  return {
    workflowsById,
    workflowOrder,
    activeWorkflowTemplateId: nextActive,
    workflowTemplateStack: prunedStack.length > 0 ? prunedStack : nextActive ? [nextActive] : [],
  };
}

export function markWorkflowRunTabsClosed(
  state: Pick<WorkflowEntitySlice, 'workflowRunsById' | 'openWorkflowRunTabsByWorkspace'>,
  workspaceId: string,
  closeRunIds: readonly string[],
): Pick<WorkflowEntitySlice, 'workflowRunsById' | 'openWorkflowRunTabsByWorkspace'> {
  const closeSet = new Set(closeRunIds);
  const workflowRunsById = { ...state.workflowRunsById };
  for (const id of closeRunIds) {
    const existing = workflowRunsById[id];
    if (existing) workflowRunsById[id] = { ...existing, tabOpen: false };
  }
  const remaining = (state.openWorkflowRunTabsByWorkspace[workspaceId] ?? []).filter(
    (id) => !closeSet.has(id) && Boolean(workflowRunsById[id]),
  );
  const openWorkflowRunTabsByWorkspace = { ...state.openWorkflowRunTabsByWorkspace };
  if (remaining.length > 0) {
    openWorkflowRunTabsByWorkspace[workspaceId] = remaining;
  } else {
    delete openWorkflowRunTabsByWorkspace[workspaceId];
  }
  return { workflowRunsById, openWorkflowRunTabsByWorkspace };
}

export function upsertWorkflowRunsBatchState(
  state: WorkflowEntitySlice,
  runs: readonly WorkflowRun[],
  opts?: { readonly force?: boolean },
): Pick<
  WorkflowEntitySlice,
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowRunIdByWorkspace'
  | 'workflowRunStackByWorkspace'
> {
  if (runs.length === 0) {
    return {
      workflowRunsById: state.workflowRunsById,
      workflowRunIdsByWorkspace: state.workflowRunIdsByWorkspace,
      openWorkflowRunTabsByWorkspace: state.openWorkflowRunTabsByWorkspace,
      activeWorkflowRunIdByWorkspace: state.activeWorkflowRunIdByWorkspace,
      ...(state.workflowRunStackByWorkspace
        ? { workflowRunStackByWorkspace: state.workflowRunStackByWorkspace }
        : {}),
    };
  }
  const workflowRunsById = { ...state.workflowRunsById };
  let changed = false;
  const touchedWsIds = new Set<string>();
  for (const run of runs) {
    const existing = workflowRunsById[run.id];
    if (!opts?.force && existing && existing.updatedAt > run.updatedAt) {
      continue;
    }
    workflowRunsById[run.id] = run;
    touchedWsIds.add(run.workspaceId);
    changed = true;
  }
  if (!changed) {
    return {
      workflowRunsById: state.workflowRunsById,
      workflowRunIdsByWorkspace: state.workflowRunIdsByWorkspace,
      openWorkflowRunTabsByWorkspace: state.openWorkflowRunTabsByWorkspace,
      activeWorkflowRunIdByWorkspace: state.activeWorkflowRunIdByWorkspace,
      ...(state.workflowRunStackByWorkspace
        ? { workflowRunStackByWorkspace: state.workflowRunStackByWorkspace }
        : {}),
    };
  }
  const { workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace } =
    rebuildWorkflowRunIndexes(workflowRunsById);
  const activeWorkflowRunIdByWorkspace = { ...state.activeWorkflowRunIdByWorkspace };
  const workflowRunStackByWorkspace = pruneWorkflowRunStacks(
    state.workflowRunStackByWorkspace,
    workflowRunsById,
  );
  for (const wsId of touchedWsIds) {
    const currentActive = activeWorkflowRunIdByWorkspace[wsId] ?? null;
    const activeRun = currentActive ? workflowRunsById[currentActive] : undefined;
    if (currentActive && (!activeRun || !activeRun.tabOpen || activeRun.parentRunId !== null)) {
      const wsOpen = openWorkflowRunTabsByWorkspace[wsId] ?? [];
      const nextActive = wsOpen[wsOpen.length - 1] ?? null;
      activeWorkflowRunIdByWorkspace[wsId] = nextActive;
      if (nextActive) {
        workflowRunStackByWorkspace[wsId] = [nextActive];
      } else {
        delete workflowRunStackByWorkspace[wsId];
      }
    }
  }
  return {
    workflowRunsById,
    workflowRunIdsByWorkspace,
    openWorkflowRunTabsByWorkspace,
    activeWorkflowRunIdByWorkspace,
    ...(state.workflowRunStackByWorkspace ? { workflowRunStackByWorkspace } : {}),
  };
}

export function upsertWorkflowRunState(
  state: WorkflowEntitySlice,
  run: WorkflowRun,
  opts?: { readonly force?: boolean },
): Pick<
  WorkflowEntitySlice,
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowRunIdByWorkspace'
  | 'workflowRunStackByWorkspace'
> {
  return upsertWorkflowRunsBatchState(state, [run], opts);
}

export function removeWorkflowRunState(
  state: WorkflowEntitySlice,
  runId: string,
  workspaceId: string,
): Pick<
  WorkflowEntitySlice,
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowRunIdByWorkspace'
  | 'workflowRunStackByWorkspace'
> {
  const workflowRunsById = { ...state.workflowRunsById };
  delete workflowRunsById[runId];
  const { workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace } =
    rebuildWorkflowRunIndexes(workflowRunsById);
  const currentActive = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
  const wsOpen = openWorkflowRunTabsByWorkspace[workspaceId] ?? [];
  const nextActive = currentActive === runId ? (wsOpen[wsOpen.length - 1] ?? null) : currentActive;
  const workflowRunStackByWorkspace = pruneWorkflowRunStacks(
    state.workflowRunStackByWorkspace,
    workflowRunsById,
  );
  if (currentActive === runId) {
    if (nextActive) {
      workflowRunStackByWorkspace[workspaceId] = [nextActive];
    } else {
      delete workflowRunStackByWorkspace[workspaceId];
    }
  }
  return {
    workflowRunsById,
    workflowRunIdsByWorkspace,
    openWorkflowRunTabsByWorkspace,
    activeWorkflowRunIdByWorkspace: {
      ...state.activeWorkflowRunIdByWorkspace,
      [workspaceId]: nextActive,
    },
    ...(state.workflowRunStackByWorkspace ? { workflowRunStackByWorkspace } : {}),
  };
}

export function pruneDeletedWorkspaceWorkflowRuns(
  state: WorkflowEntitySlice,
  workspaceId: string,
): Pick<
  WorkflowEntitySlice,
  | 'workflowRunsById'
  | 'workflowRunIdsByWorkspace'
  | 'openWorkflowRunTabsByWorkspace'
  | 'activeWorkflowRunIdByWorkspace'
  | 'workflowRunStackByWorkspace'
> {
  const workflowRunsById = { ...state.workflowRunsById };
  for (const [id, run] of Object.entries(workflowRunsById)) {
    if (run.workspaceId === workspaceId) {
      delete workflowRunsById[id];
    }
  }
  const { workflowRunIdsByWorkspace, openWorkflowRunTabsByWorkspace } =
    rebuildWorkflowRunIndexes(workflowRunsById);
  const activeWorkflowRunIdByWorkspace = { ...state.activeWorkflowRunIdByWorkspace };
  delete activeWorkflowRunIdByWorkspace[workspaceId];
  const workflowRunStackByWorkspace = pruneWorkflowRunStacks(
    state.workflowRunStackByWorkspace,
    workflowRunsById,
  );
  delete workflowRunStackByWorkspace[workspaceId];
  return {
    workflowRunsById,
    workflowRunIdsByWorkspace,
    openWorkflowRunTabsByWorkspace,
    activeWorkflowRunIdByWorkspace,
    ...(state.workflowRunStackByWorkspace ? { workflowRunStackByWorkspace } : {}),
  };
}

export function applyWorkflowWsEvent(
  state: WorkflowEntitySlice,
  event: ServerWsEvent,
): Partial<WorkflowEntitySlice> {
  switch (event.type) {
    case 'workflow_template_upserted':
      return upsertWorkflowTemplateState(state, event.template);
    case 'workflow_template_deleted':
      return removeWorkflowTemplateState(state, event.templateId);
    case 'workflow_run_upserted':
      return upsertWorkflowRunState(state, event.run);
    case 'workflow_runs_batch_upserted':
      return upsertWorkflowRunsBatchState(state, event.runs);
    case 'workflow_run_deleted':
      return removeWorkflowRunState(state, event.runId, event.workspaceId);
    case 'workspace_deleted':
      return pruneDeletedWorkspaceWorkflowRuns(state, event.workspaceId);
    default:
      return {};
  }
}
