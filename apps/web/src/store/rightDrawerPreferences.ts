import type { RightDrawerMode } from './storeTypes';
import type { MainView } from './taskStoreTypes';

export const RIGHT_DRAWER_PREFERENCES_STORAGE_KEY = 'wb-right-drawer-preferences';
export const LEGACY_RIGHT_DRAWER_BY_WORKSPACE_STORAGE_KEY = 'wb-right-drawer-by-workspace';

export type PersistedWorkspaceRightDrawerMode = 'closed' | 'artifacts' | 'browser';
export type PersistedWorkspaceRightDrawerState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'artifacts' | 'browser'; readonly mainCollapsed: boolean };
export type PersistedTasksRightDrawerState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'task'; readonly taskId: string; readonly mainCollapsed: boolean };
export type PersistedWorkflowsRightDrawerMode = 'closed' | 'workflow';
export type PersistedWorkflowsRightDrawerState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'workflow'; readonly mainCollapsed: boolean };
export type PersistedButlerRightDrawerMode = 'closed' | 'butler';
export type PersistedButlerRightDrawerState =
  | { readonly mode: 'closed' }
  | { readonly mode: 'butler'; readonly mainCollapsed: boolean };

export interface RightDrawerPreferences {
  readonly byWorkspace: Record<string, PersistedWorkspaceRightDrawerState>;
  readonly tasks: PersistedTasksRightDrawerState;
  readonly workflows: PersistedWorkflowsRightDrawerState;
  readonly butler: PersistedButlerRightDrawerState;
}

export interface RightDrawerStateContext {
  readonly mainView: MainView;
  readonly activeWorkspaceId: string | null;
  readonly rightDrawerMode: RightDrawerMode;
  readonly rightDrawerPrefs: RightDrawerPreferences;
  readonly activeTaskId: string | null;
  readonly tasksById: Readonly<Record<string, unknown>>;
  readonly workflowOrder: readonly string[];
}

export const DEFAULT_RIGHT_DRAWER_PREFERENCES: RightDrawerPreferences = {
  byWorkspace: {},
  tasks: { mode: 'closed' },
  workflows: { mode: 'closed' },
  butler: { mode: 'closed' },
};

function isPlainObject(raw: unknown): raw is Record<string, unknown> {
  return Boolean(raw && typeof raw === 'object' && !Array.isArray(raw));
}

export function isPersistedWorkspaceRightDrawerMode(
  value: unknown,
): value is PersistedWorkspaceRightDrawerMode {
  return value === 'closed' || value === 'artifacts' || value === 'browser';
}

function parseWorkspaceRightDrawerState(raw: unknown): PersistedWorkspaceRightDrawerState | null {
  if (raw === 'closed') return { mode: 'closed' };
  if (raw === 'artifacts' || raw === 'browser') return { mode: raw, mainCollapsed: false };
  if (!isPlainObject(raw)) return null;
  if (raw.mode === 'closed') return { mode: 'closed' };
  if (raw.mode === 'artifacts' || raw.mode === 'browser') {
    return { mode: raw.mode, mainCollapsed: raw.mainCollapsed === true };
  }
  return null;
}

function parseWorkspaceRightDrawerMap(
  raw: unknown,
): Record<string, PersistedWorkspaceRightDrawerState> {
  if (!isPlainObject(raw)) return {};
  const result: Record<string, PersistedWorkspaceRightDrawerState> = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsed = parseWorkspaceRightDrawerState(value);
    if (parsed !== null) {
      result[key] = parsed;
    }
  }
  return result;
}

function parseTasksRightDrawerState(raw: unknown): PersistedTasksRightDrawerState {
  if (!isPlainObject(raw)) return { mode: 'closed' };
  if (raw.mode === 'task' && typeof raw.taskId === 'string' && raw.taskId.trim().length > 0) {
    return { mode: 'task', taskId: raw.taskId.trim(), mainCollapsed: raw.mainCollapsed === true };
  }
  return { mode: 'closed' };
}

function parseWorkflowsRightDrawerState(raw: unknown): PersistedWorkflowsRightDrawerState {
  if (raw === 'workflow') return { mode: 'workflow', mainCollapsed: false };
  if (isPlainObject(raw) && raw.mode === 'workflow') {
    return { mode: 'workflow', mainCollapsed: raw.mainCollapsed === true };
  }
  return { mode: 'closed' };
}

function parseButlerRightDrawerState(raw: unknown): PersistedButlerRightDrawerState {
  if (raw === 'butler') return { mode: 'butler', mainCollapsed: false };
  if (isPlainObject(raw) && raw.mode === 'butler') {
    return { mode: 'butler', mainCollapsed: raw.mainCollapsed === true };
  }
  return { mode: 'closed' };
}

export function getSavedRightDrawerPreferences(): RightDrawerPreferences {
  if (typeof window === 'undefined') return DEFAULT_RIGHT_DRAWER_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(RIGHT_DRAWER_PREFERENCES_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainObject(parsed)) return DEFAULT_RIGHT_DRAWER_PREFERENCES;
      return {
        byWorkspace: parseWorkspaceRightDrawerMap(parsed.byWorkspace),
        tasks: parseTasksRightDrawerState(parsed.tasks),
        workflows: parseWorkflowsRightDrawerState(parsed.workflows),
        butler: parseButlerRightDrawerState(parsed.butler),
      };
    }

    const legacyRaw = window.localStorage.getItem(LEGACY_RIGHT_DRAWER_BY_WORKSPACE_STORAGE_KEY);
    if (legacyRaw === null) return DEFAULT_RIGHT_DRAWER_PREFERENCES;
    const legacyParsed = JSON.parse(legacyRaw) as unknown;
    return {
      byWorkspace: parseWorkspaceRightDrawerMap(legacyParsed),
      tasks: { mode: 'closed' },
      workflows: { mode: 'closed' },
      butler: { mode: 'closed' },
    };
  } catch {
    return DEFAULT_RIGHT_DRAWER_PREFERENCES;
  }
}

export function saveRightDrawerPreferences(prefs: RightDrawerPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RIGHT_DRAWER_PREFERENCES_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore storage errors */
  }
}

function isSameOpenState<T extends { readonly mode: string; readonly mainCollapsed?: boolean }>(
  a: T,
  b: T,
): boolean {
  if (a.mode !== b.mode) return false;
  return a.mode === 'closed' || a.mainCollapsed === b.mainCollapsed;
}

export function updateWorkspaceRightDrawerPref(
  prefs: RightDrawerPreferences,
  workspaceId: string,
  nextState: PersistedWorkspaceRightDrawerState,
): RightDrawerPreferences {
  const cur = prefs.byWorkspace[workspaceId];
  if (cur && isSameOpenState(cur, nextState)) return prefs;
  const next: RightDrawerPreferences = {
    ...prefs,
    byWorkspace: { ...prefs.byWorkspace, [workspaceId]: nextState },
  };
  saveRightDrawerPreferences(next);
  return next;
}

export function removeWorkspaceRightDrawerPref(
  prefs: RightDrawerPreferences,
  workspaceId: string,
): RightDrawerPreferences {
  if (!(workspaceId in prefs.byWorkspace)) return prefs;
  const byWorkspace = { ...prefs.byWorkspace };
  delete byWorkspace[workspaceId];
  const next: RightDrawerPreferences = { ...prefs, byWorkspace };
  saveRightDrawerPreferences(next);
  return next;
}

export function updateTasksRightDrawerPref(
  prefs: RightDrawerPreferences,
  nextTasks: PersistedTasksRightDrawerState,
): RightDrawerPreferences {
  if (
    isSameOpenState(prefs.tasks, nextTasks) &&
    (prefs.tasks.mode === 'closed' ||
      (nextTasks.mode === 'task' && prefs.tasks.taskId === nextTasks.taskId))
  ) {
    return prefs;
  }
  const next: RightDrawerPreferences = { ...prefs, tasks: nextTasks };
  saveRightDrawerPreferences(next);
  return next;
}

export function removeTaskFromRightDrawerPrefs(
  prefs: RightDrawerPreferences,
  taskId: string,
): RightDrawerPreferences {
  if (prefs.tasks.mode !== 'task' || prefs.tasks.taskId !== taskId) return prefs;
  return updateTasksRightDrawerPref(prefs, { mode: 'closed' });
}

export function updateWorkflowsRightDrawerPref(
  prefs: RightDrawerPreferences,
  nextWorkflows: PersistedWorkflowsRightDrawerState,
): RightDrawerPreferences {
  if (isSameOpenState(prefs.workflows, nextWorkflows)) return prefs;
  const next: RightDrawerPreferences = { ...prefs, workflows: nextWorkflows };
  saveRightDrawerPreferences(next);
  return next;
}

export function updateButlerRightDrawerPref(
  prefs: RightDrawerPreferences,
  nextButler: PersistedButlerRightDrawerState,
): RightDrawerPreferences {
  if (isSameOpenState(prefs.butler, nextButler)) return prefs;
  const next: RightDrawerPreferences = { ...prefs, butler: nextButler };
  saveRightDrawerPreferences(next);
  return next;
}

export function pruneRightDrawerPreferences(
  prefs: RightDrawerPreferences,
  valid: {
    readonly validWorkspaceIds: ReadonlySet<string>;
    readonly validTaskIds: ReadonlySet<string>;
    readonly hasWorkflowTemplates: boolean;
  },
): RightDrawerPreferences {
  let changed = false;
  const byWorkspace: Record<string, PersistedWorkspaceRightDrawerState> = {};
  for (const [wsId, state] of Object.entries(prefs.byWorkspace)) {
    if (valid.validWorkspaceIds.has(wsId)) {
      byWorkspace[wsId] = state;
    } else {
      changed = true;
    }
  }

  let tasks = prefs.tasks;
  if (tasks.mode === 'task' && !valid.validTaskIds.has(tasks.taskId)) {
    tasks = { mode: 'closed' };
    changed = true;
  }

  let workflows = prefs.workflows;
  if (workflows.mode === 'workflow' && !valid.hasWorkflowTemplates) {
    workflows = { mode: 'closed' };
    changed = true;
  }

  if (!changed) return prefs;
  const next: RightDrawerPreferences = { byWorkspace, tasks, workflows, butler: prefs.butler };
  saveRightDrawerPreferences(next);
  return next;
}

export function resolveWorkspaceRightDrawerState(
  prefs: RightDrawerPreferences,
  workspaceId: string | null | undefined,
): {
  readonly rightDrawerMode: PersistedWorkspaceRightDrawerMode;
  readonly mainPaneCollapsed: boolean;
} {
  const entry = workspaceId ? prefs.byWorkspace[workspaceId] : undefined;
  if (!entry || entry.mode === 'closed') {
    return { rightDrawerMode: 'closed', mainPaneCollapsed: false };
  }
  return { rightDrawerMode: entry.mode, mainPaneCollapsed: entry.mainCollapsed };
}

export function resolveWorkspaceRightDrawerMode(
  prefs: RightDrawerPreferences,
  workspaceId: string | null | undefined,
): PersistedWorkspaceRightDrawerMode {
  return resolveWorkspaceRightDrawerState(prefs, workspaceId).rightDrawerMode;
}

export function resolveTasksRightDrawerState(
  prefs: RightDrawerPreferences,
  tasksById: Readonly<Record<string, unknown>>,
): {
  readonly rightDrawerMode: 'closed' | 'task';
  readonly activeTaskId: string | null;
  readonly mainPaneCollapsed: boolean;
} {
  if (prefs.tasks.mode === 'task' && Boolean(tasksById[prefs.tasks.taskId])) {
    return {
      rightDrawerMode: 'task',
      activeTaskId: prefs.tasks.taskId,
      mainPaneCollapsed: prefs.tasks.mainCollapsed,
    };
  }
  return { rightDrawerMode: 'closed', activeTaskId: null, mainPaneCollapsed: false };
}

export function resolveWorkflowsRightDrawerState(
  prefs: RightDrawerPreferences,
  hasWorkflowTemplates: boolean,
): {
  readonly rightDrawerMode: PersistedWorkflowsRightDrawerMode;
  readonly mainPaneCollapsed: boolean;
} {
  if (hasWorkflowTemplates && prefs.workflows.mode === 'workflow') {
    return { rightDrawerMode: 'workflow', mainPaneCollapsed: prefs.workflows.mainCollapsed };
  }
  return { rightDrawerMode: 'closed', mainPaneCollapsed: false };
}

export function resolveWorkflowsRightDrawerMode(
  prefs: RightDrawerPreferences,
  hasWorkflowTemplates: boolean,
): PersistedWorkflowsRightDrawerMode {
  return resolveWorkflowsRightDrawerState(prefs, hasWorkflowTemplates).rightDrawerMode;
}

export function resolveButlerRightDrawerState(prefs: RightDrawerPreferences): {
  readonly rightDrawerMode: PersistedButlerRightDrawerMode;
  readonly mainPaneCollapsed: boolean;
} {
  if (prefs.butler.mode === 'butler') {
    return { rightDrawerMode: 'butler', mainPaneCollapsed: prefs.butler.mainCollapsed };
  }
  return { rightDrawerMode: 'closed', mainPaneCollapsed: false };
}

export function resolveButlerRightDrawerMode(
  prefs: RightDrawerPreferences,
): PersistedButlerRightDrawerMode {
  return resolveButlerRightDrawerState(prefs).rightDrawerMode;
}

export function resolveViewRightDrawerState(
  prefs: RightDrawerPreferences,
  ctx: {
    readonly mainView: MainView;
    readonly activeWorkspaceId: string | null;
    readonly tasksById: Readonly<Record<string, unknown>>;
    readonly hasWorkflowTemplates: boolean;
  },
): { rightDrawerMode: RightDrawerMode; mainPaneCollapsed: boolean; activeTaskId?: string | null } {
  if (ctx.mainView === 'tasks') return resolveTasksRightDrawerState(prefs, ctx.tasksById);
  if (ctx.mainView === 'workflows') {
    return resolveWorkflowsRightDrawerState(prefs, ctx.hasWorkflowTemplates);
  }
  if (ctx.mainView === 'butler') return resolveButlerRightDrawerState(prefs);
  return resolveWorkspaceRightDrawerState(prefs, ctx.activeWorkspaceId);
}

export function updateRightDrawerPrefsForMode(
  prefs: RightDrawerPreferences,
  ctx: {
    readonly mainView: MainView;
    readonly activeWorkspaceId: string | null;
    readonly currentRightDrawerMode: RightDrawerMode;
    readonly activeTaskId: string | null;
    readonly hasActiveTask: boolean;
    readonly hasWorkflowTemplates: boolean;
    readonly nextMode: RightDrawerMode;
    readonly mainCollapsed: boolean;
  },
): RightDrawerPreferences {
  const collapsed = ctx.nextMode !== 'closed' && ctx.mainCollapsed;
  if (ctx.mainView === 'workspace') {
    if (ctx.activeWorkspaceId === null) return prefs;
    if (ctx.nextMode === 'artifacts' || ctx.nextMode === 'browser') {
      return updateWorkspaceRightDrawerPref(prefs, ctx.activeWorkspaceId, {
        mode: ctx.nextMode,
        mainCollapsed: collapsed,
      });
    }
    if (
      ctx.nextMode === 'closed' &&
      isPersistedWorkspaceRightDrawerMode(ctx.currentRightDrawerMode)
    ) {
      return updateWorkspaceRightDrawerPref(prefs, ctx.activeWorkspaceId, { mode: 'closed' });
    }
    return prefs;
  }

  if (ctx.mainView === 'tasks') {
    if (ctx.nextMode === 'closed') return updateTasksRightDrawerPref(prefs, { mode: 'closed' });
    if (ctx.nextMode === 'task' && ctx.activeTaskId && ctx.hasActiveTask) {
      return updateTasksRightDrawerPref(prefs, {
        mode: 'task',
        taskId: ctx.activeTaskId,
        mainCollapsed: collapsed,
      });
    }
    return prefs;
  }

  if (ctx.mainView === 'butler') {
    if (ctx.nextMode === 'closed') return updateButlerRightDrawerPref(prefs, { mode: 'closed' });
    if (ctx.nextMode === 'butler') {
      return updateButlerRightDrawerPref(prefs, { mode: 'butler', mainCollapsed: collapsed });
    }
    return prefs;
  }

  if (ctx.nextMode === 'closed') return updateWorkflowsRightDrawerPref(prefs, { mode: 'closed' });
  if (ctx.nextMode === 'workflow' && ctx.hasWorkflowTemplates) {
    return updateWorkflowsRightDrawerPref(prefs, { mode: 'workflow', mainCollapsed: collapsed });
  }
  return prefs;
}

export function updateRightDrawerPrefsForMainCollapsed(
  state: RightDrawerStateContext,
  mainCollapsed: boolean,
): RightDrawerPreferences {
  if (state.rightDrawerMode === 'closed') return state.rightDrawerPrefs;
  return updateRightDrawerPrefsForMode(state.rightDrawerPrefs, {
    mainView: state.mainView,
    activeWorkspaceId: state.activeWorkspaceId,
    currentRightDrawerMode: state.rightDrawerMode,
    activeTaskId: state.activeTaskId,
    hasActiveTask: Boolean(state.activeTaskId && state.tasksById[state.activeTaskId]),
    hasWorkflowTemplates: state.workflowOrder.length > 0,
    nextMode: state.rightDrawerMode,
    mainCollapsed,
  });
}

export function reconcileRightDrawerOnBootstrap(
  state: {
    readonly mainView: MainView;
    readonly rightDrawerMode: RightDrawerMode;
    readonly activeTaskId: string | null;
    readonly rightDrawerPrefs: RightDrawerPreferences;
  },
  ctx: {
    readonly wasReady: boolean;
    readonly validActive: string | null;
    readonly currentActive: string | null;
    readonly validWorkspaceIds: ReadonlySet<string>;
    readonly tasksById: Readonly<Record<string, unknown>>;
    readonly hasWorkflowTemplates: boolean;
  },
): {
  rightDrawerPrefs: RightDrawerPreferences;
  rightDrawerMode?: RightDrawerMode;
  mainPaneCollapsed?: boolean;
  activeTaskId?: string | null;
  stackedArtifactId?: null;
  workflowTemplateInspectorTarget?: null;
  workflowStackedArtifactId?: null;
} {
  const pruned = pruneRightDrawerPreferences(state.rightDrawerPrefs, {
    validWorkspaceIds: ctx.validWorkspaceIds,
    validTaskIds: new Set(Object.keys(ctx.tasksById)),
    hasWorkflowTemplates: ctx.hasWorkflowTemplates,
  });

  if (!ctx.wasReady || (state.mainView === 'workspace' && ctx.validActive !== ctx.currentActive)) {
    return {
      rightDrawerPrefs: pruned,
      ...resolveViewRightDrawerState(pruned, {
        mainView: state.mainView,
        activeWorkspaceId: ctx.validActive,
        tasksById: ctx.tasksById,
        hasWorkflowTemplates: ctx.hasWorkflowTemplates,
      }),
    };
  }

  if (
    state.rightDrawerMode === 'task' &&
    (!state.activeTaskId || !ctx.tasksById[state.activeTaskId])
  ) {
    return {
      rightDrawerPrefs: pruned,
      rightDrawerMode: 'closed',
      mainPaneCollapsed: false,
      activeTaskId: null,
      stackedArtifactId: null,
    };
  }

  if (
    state.mainView === 'workflows' &&
    state.rightDrawerMode === 'workflow' &&
    !ctx.hasWorkflowTemplates
  ) {
    return {
      rightDrawerPrefs: pruned,
      rightDrawerMode: 'closed',
      mainPaneCollapsed: false,
      workflowTemplateInspectorTarget: null,
      workflowStackedArtifactId: null,
    };
  }

  return { rightDrawerPrefs: pruned };
}
