import { parseWorkflowNodeRunLink, type Session, type WorkflowRun } from '@izzy/shared';
import type { StoreApi } from 'zustand';
import { reportSessionRead } from '@/api/wsSessionBridge';
import {
  findRootRunId,
  selectRunAncestryPath,
} from '@/features/workflows/workflowHierarchySelectors';
import { resolveNodeTabLabel } from '@/features/workflows/workflowTabGrouping';
import {
  resolveWorkspaceRightDrawerState,
  updateRightDrawerPrefsForMainCollapsed,
} from './rightDrawerPreferences';
import { markSessionReadOptimistic } from './sessionReadReducer';
import { resolveActiveMainSessionId, type WorkbenchState } from './storeTypes';
import type {
  TabFissionSignal,
  WorkflowStoreActions,
  WorkflowTabGroupClientState,
} from './workflowStoreTypes';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

let tabFissionNonce = 0;

export function nextTabFissionNonce(): number {
  tabFissionNonce += 1;
  return tabFissionNonce;
}

export function resolveSessionRootRunId(
  state: Pick<WorkbenchState, 'workflowRunsById'>,
  session: Pick<Session, 'kind' | 'workflowNodeRunId'> | null | undefined,
): string | null {
  if (!session || session.kind !== 'workflow_node') return null;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link || !state.workflowRunsById[link.runId]) return null;
  return findRootRunId(state.workflowRunsById, link.runId);
}

export function resolveWorkspaceActiveRootRunId(
  state: Pick<
    WorkbenchState,
    | 'workspacesById'
    | 'sessionsById'
    | 'primarySessionIdsByWorkspace'
    | 'activeSessionIdByWorkspace'
    | 'activeWorkflowRunIdByWorkspace'
    | 'workflowRunsById'
    | 'workflowTabGroupByWorkspace'
  >,
  workspaceId: string,
): string | null {
  const activeRunId = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
  if (activeRunId && state.workflowRunsById[activeRunId]) {
    return findRootRunId(state.workflowRunsById, activeRunId);
  }
  const activeMainId = resolveActiveMainSessionId({ ...state, workspaceId });
  if (!activeMainId) return null;
  return resolveSessionRootRunId(state, state.sessionsById[activeMainId]);
}

function compareSessionsByOpenOrder(a: Session, b: Session): number {
  return a.openedAt - b.openedAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

export function getWorkflowGroupChildSessions(
  state: Pick<WorkbenchState, 'sessionsById' | 'workflowRunsById' | 'workflowTabGroupByWorkspace'>,
  workspaceId: string,
  rootRunId: string,
): Session[] {
  const pinned: Session[] = [];
  for (const ses of Object.values(state.sessionsById)) {
    if (ses.workspaceId !== workspaceId || ses.kind !== 'workflow_node') continue;
    if (ses.closedAt !== undefined) continue;
    if (resolveSessionRootRunId(state, ses) === rootRunId) {
      pinned.push(ses);
    }
  }
  pinned.sort(compareSessionsByOpenOrder);

  const previewId = state.workflowTabGroupByWorkspace[workspaceId]?.[rootRunId]?.previewSessionId;
  if (previewId && !pinned.some((s) => s.id === previewId)) {
    const previewSes = state.sessionsById[previewId];
    if (
      previewSes &&
      previewSes.workspaceId === workspaceId &&
      resolveSessionRootRunId(state, previewSes) === rootRunId
    ) {
      pinned.push(previewSes);
    }
  }
  return pinned;
}

export function buildCollapsePayload(
  state: Pick<WorkbenchState, 'sessionsById' | 'workflowRunsById' | 'workflowTabGroupByWorkspace'>,
  workspaceId: string,
  rootRunId: string,
): TabFissionSignal['collapse'] {
  const children = getWorkflowGroupChildSessions(state, workspaceId, rootRunId);
  if (children.length === 0) return undefined;
  const lbl = resolveNodeTabLabel(children[0]!, state.workflowRunsById);
  return {
    rootRunId,
    label: lbl.prefix ? `${lbl.prefix} · ${lbl.title}` : lbl.title,
  };
}

export function buildTabFissionSignal(
  workspaceId: string,
  payload: Omit<TabFissionSignal, 'workspaceId' | 'nonce'>,
): TabFissionSignal | null {
  if (!payload.expand && !payload.collapse) return null;
  return {
    workspaceId,
    nonce: nextTabFissionNonce(),
    ...(payload.expand ? { expand: payload.expand } : {}),
    ...(payload.collapse ? { collapse: payload.collapse } : {}),
  };
}

export function computeSessionSelectFissionSignal(
  state: WorkbenchState,
  workspaceId: string,
  ses: Pick<Session, 'id' | 'kind' | 'workflowNodeRunId'>,
): TabFissionSignal | null {
  const prevActiveRootId = resolveWorkspaceActiveRootRunId(state, workspaceId);
  const nextRootId = resolveSessionRootRunId(state, ses);
  if (prevActiveRootId === nextRootId) return null;
  const collapse = prevActiveRootId
    ? buildCollapsePayload(state, workspaceId, prevActiveRootId)
    : undefined;
  const expand = nextRootId
    ? { rootRunId: nextRootId, kind: 'expand' as const, targetSessionId: ses.id }
    : undefined;
  return buildTabFissionSignal(workspaceId, { collapse, expand });
}

export function computeLeaveWorkflowGroupFissionSignal(
  state: WorkbenchState,
  workspaceId: string,
): TabFissionSignal | null {
  const prevActiveRootId = resolveWorkspaceActiveRootRunId(state, workspaceId);
  if (!prevActiveRootId) return null;
  return buildTabFissionSignal(workspaceId, {
    collapse: buildCollapsePayload(state, workspaceId, prevActiveRootId),
  });
}

export function resolveRememberedRunPath(
  runsById: Readonly<Record<string, WorkflowRun>>,
  rememberedRunStackByRoot: Readonly<Record<string, readonly string[]>>,
  rootRunId: string,
): string[] {
  const saved = rememberedRunStackByRoot[rootRunId];
  if (!saved || saved.length === 0 || saved[0] !== rootRunId || !runsById[rootRunId]) {
    return [rootRunId];
  }
  const valid: string[] = [];
  for (let i = 0; i < saved.length; i += 1) {
    const id = saved[i]!;
    const run = runsById[id];
    if (!run) break;
    if (i > 0 && run.parentRunId !== saved[i - 1]) break;
    valid.push(id);
  }
  return valid.length > 0 ? valid : [rootRunId];
}

export function clearWorkspacePeekPatch(
  state: Pick<WorkbenchState, 'workflowPeekByWorkspace'>,
  workspaceId: string,
): Partial<Pick<WorkbenchState, 'workflowPeekByWorkspace'>> {
  if (!state.workflowPeekByWorkspace[workspaceId]) return {};
  return {
    workflowPeekByWorkspace: {
      ...state.workflowPeekByWorkspace,
      [workspaceId]: null,
    },
  };
}

export function clearWorkflowTabGroupPreviews(
  state: Pick<WorkbenchState, 'workflowTabGroupByWorkspace'>,
  workspaceId: string,
  rootRunIds: readonly string[],
): Partial<Pick<WorkbenchState, 'workflowTabGroupByWorkspace'>> {
  const wsGroups = state.workflowTabGroupByWorkspace[workspaceId];
  if (!wsGroups || rootRunIds.length === 0) return {};
  let nextWsGroups: Record<string, WorkflowTabGroupClientState> | null = null;
  for (const rootId of rootRunIds) {
    if (wsGroups[rootId]?.previewSessionId) {
      nextWsGroups ??= { ...wsGroups };
      nextWsGroups[rootId] = { previewSessionId: null };
    }
  }
  if (!nextWsGroups) return {};
  return {
    workflowTabGroupByWorkspace: {
      ...state.workflowTabGroupByWorkspace,
      [workspaceId]: nextWsGroups,
    },
  };
}

export function clearMatchingPreviewSession(
  state: Pick<WorkbenchState, 'workflowTabGroupByWorkspace'>,
  workspaceId: string,
  sessionId: string,
): Partial<Pick<WorkbenchState, 'workflowTabGroupByWorkspace'>> {
  const wsGroups = state.workflowTabGroupByWorkspace[workspaceId];
  if (!wsGroups) return {};
  let nextWsGroups: Record<string, WorkflowTabGroupClientState> | null = null;
  for (const [rootId, group] of Object.entries(wsGroups)) {
    if (group?.previewSessionId === sessionId) {
      nextWsGroups ??= { ...wsGroups };
      nextWsGroups[rootId] = { previewSessionId: null };
    }
  }
  if (!nextWsGroups) return {};
  return {
    workflowTabGroupByWorkspace: {
      ...state.workflowTabGroupByWorkspace,
      [workspaceId]: nextWsGroups,
    },
  };
}

export function findPreviewRootRunId(
  state: Pick<WorkbenchState, 'workflowTabGroupByWorkspace'>,
  workspaceId: string,
  sessionId: string,
): string | null {
  const wsGroups = state.workflowTabGroupByWorkspace[workspaceId];
  if (!wsGroups) return null;
  for (const [rootId, group] of Object.entries(wsGroups)) {
    if (group?.previewSessionId === sessionId) return rootId;
  }
  return null;
}

export function createWorkflowUxActions(
  set: StoreSet,
  get: StoreGet,
  syncSubscribedSessions?: () => void,
): Pick<
  WorkflowStoreActions,
  | 'openWorkflowNodePeek'
  | 'closeWorkflowNodePeek'
  | 'openWorkflowNodeSessionPreview'
  | 'pinWorkflowNodeTab'
  | 'closeWorkflowNodeGroupTab'
> {
  return {
    openWorkflowNodePeek: (workspaceId, target) => {
      const state = get();
      const targetRun = state.workflowRunsById[target.runId];
      const path = targetRun ? selectRunAncestryPath(state.workflowRunsById, target.runId) : [];
      const rootRunId = path[0] ?? target.rootRunId;
      const prevActiveRootId = resolveWorkspaceActiveRootRunId(state, workspaceId);
      const curStack = state.workflowRunStackByWorkspace[workspaceId] ?? [];
      const curDisplayedRunId = curStack[curStack.length - 1] ?? null;
      const needsRunSwitch =
        Boolean(targetRun) &&
        (state.activeWorkflowRunIdByWorkspace[workspaceId] !== rootRunId ||
          curDisplayedRunId !== target.runId);
      const fissionSignal =
        needsRunSwitch && prevActiveRootId !== rootRunId
          ? buildTabFissionSignal(workspaceId, {
              collapse: prevActiveRootId
                ? buildCollapsePayload(state, workspaceId, prevActiveRootId)
                : undefined,
              expand:
                getWorkflowGroupChildSessions(state, workspaceId, rootRunId).length > 0
                  ? { rootRunId, kind: 'expand' }
                  : undefined,
            })
          : null;

      set((s) => ({
        workflowPeekByWorkspace: {
          ...s.workflowPeekByWorkspace,
          [workspaceId]: target,
        },
        ...(needsRunSwitch && targetRun
          ? {
              activeWorkflowRunIdByWorkspace: {
                ...s.activeWorkflowRunIdByWorkspace,
                [workspaceId]: rootRunId,
              },
              workflowRunStackByWorkspace: {
                ...s.workflowRunStackByWorkspace,
                [workspaceId]: path,
              },
              rememberedRunStackByRoot: {
                ...s.rememberedRunStackByRoot,
                [rootRunId]: path,
              },
            }
          : {}),
        ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
      }));
      syncSubscribedSessions?.();
    },

    closeWorkflowNodePeek: (workspaceId) => {
      let changed = false;
      set((s) => {
        const patch = clearWorkspacePeekPatch(s, workspaceId);
        if (!patch.workflowPeekByWorkspace) return s;
        changed = true;
        return patch;
      });
      if (changed) syncSubscribedSessions?.();
    },

    openWorkflowNodeSessionPreview: (sessionId) => {
      const state = get();
      const ses = state.sessionsById[sessionId];
      if (!ses) return;
      const wsId = ses.workspaceId;
      const rootRunId = resolveSessionRootRunId(state, ses);
      if (!rootRunId) {
        state.openWorkflowNodeSession(sessionId);
        return;
      }

      if (ses.closedAt !== undefined) {
        const prevActiveRootId = resolveWorkspaceActiveRootRunId(state, wsId);
        const wasGroupActive = prevActiveRootId === rootRunId;
        const wasAlreadyVisible = getWorkflowGroupChildSessions(state, wsId, rootRunId).some(
          (c) => c.id === sessionId,
        );
        const collapse =
          prevActiveRootId && prevActiveRootId !== rootRunId
            ? buildCollapsePayload(state, wsId, prevActiveRootId)
            : undefined;
        const expand =
          !wasAlreadyVisible || !wasGroupActive
            ? { rootRunId, kind: 'split' as const, targetSessionId: sessionId }
            : undefined;
        const fissionSignal = buildTabFissionSignal(wsId, { collapse, expand });

        let seqToReport: number | null = null;
        set((s) => {
          const { nextState, seqToReport: nextSeq } = markSessionReadOptimistic(s, sessionId);
          seqToReport = nextSeq;
          const nextMode =
            s.mainView === 'butler'
              ? resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, wsId).rightDrawerMode
              : s.rightDrawerMode === 'workflow'
                ? 'closed'
                : s.rightDrawerMode;
          const nextPrefs =
            nextMode !== 'closed' && s.mainView === 'workspace' && s.activeWorkspaceId === wsId
              ? updateRightDrawerPrefsForMainCollapsed(s, false)
              : s.rightDrawerPrefs;
          return {
            ...nextState,
            mainView: 'workspace',
            butlerPreviewArtifactId: null,
            activeWorkspaceId: wsId,
            workflowTabGroupByWorkspace: {
              ...s.workflowTabGroupByWorkspace,
              [wsId]: {
                ...s.workflowTabGroupByWorkspace[wsId],
                [rootRunId]: { previewSessionId: sessionId },
              },
            },
            activeSessionIdByWorkspace: {
              ...s.activeSessionIdByWorkspace,
              [wsId]: sessionId,
            },
            activeWorkflowRunIdByWorkspace: {
              ...s.activeWorkflowRunIdByWorkspace,
              [wsId]: null,
            },
            ...clearWorkspacePeekPatch(s, wsId),
            rightDrawerMode: nextMode,
            mainPaneCollapsed: false,
            ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
            activeAnnotationPopover: null,
            ...(fissionSignal ? { tabFissionSignal: fissionSignal } : {}),
          };
        });
        if (seqToReport !== null) {
          reportSessionRead(sessionId, seqToReport);
        }
        syncSubscribedSessions?.();
        void get().ensureSessionHydrated(sessionId);
        return;
      }

      set((s) => {
        const nextMode =
          s.mainView === 'butler'
            ? resolveWorkspaceRightDrawerState(s.rightDrawerPrefs, wsId).rightDrawerMode
            : s.rightDrawerMode === 'workflow'
              ? 'closed'
              : s.rightDrawerMode;
        const nextPrefs =
          nextMode !== 'closed' && s.mainView === 'workspace' && s.activeWorkspaceId === wsId
            ? updateRightDrawerPrefsForMainCollapsed(s, false)
            : s.rightDrawerPrefs;
        return {
          mainView: 'workspace',
          butlerPreviewArtifactId: null,
          activeWorkspaceId: wsId,
          ...clearWorkspacePeekPatch(s, wsId),
          ...clearMatchingPreviewSession(s, wsId, sessionId),
          rightDrawerMode: nextMode,
          mainPaneCollapsed: false,
          ...(nextPrefs !== s.rightDrawerPrefs ? { rightDrawerPrefs: nextPrefs } : {}),
        };
      });
      void get().selectSessionTab(wsId, sessionId);
    },

    pinWorkflowNodeTab: async (workspaceId, rootRunId, sessionId) => {
      const state = get();
      if (state.workspacesById[workspaceId]?.status === 'archived') return;
      const ses = state.sessionsById[sessionId];
      if (!ses) return;
      if (ses.closedAt !== undefined) {
        await get().reopenSessionTab(sessionId);
      }
      set((s) => {
        if (
          s.workflowTabGroupByWorkspace[workspaceId]?.[rootRunId]?.previewSessionId !== sessionId
        ) {
          return s;
        }
        return clearWorkflowTabGroupPreviews(s, workspaceId, [rootRunId]);
      });
    },

    closeWorkflowNodeGroupTab: async (workspaceId, rootRunId, sessionId) => {
      const state = get();
      if (state.workspacesById[workspaceId]?.status === 'archived') return;
      const ses = state.sessionsById[sessionId];
      const isUnpinnedPreview =
        state.workflowTabGroupByWorkspace[workspaceId]?.[rootRunId]?.previewSessionId ===
          sessionId &&
        (!ses || ses.closedAt !== undefined);
      const wasActive =
        (state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null) === null &&
        resolveActiveMainSessionId({ ...state, workspaceId }) === sessionId;

      if (isUnpinnedPreview) {
        set((s) => ({
          ...clearWorkflowTabGroupPreviews(s, workspaceId, [rootRunId]),
          ...clearWorkspacePeekPatch(s, workspaceId),
        }));
        if (wasActive && get().workflowRunsById[rootRunId]) {
          get().selectWorkflowRunTab(workspaceId, rootRunId);
        }
        return;
      }

      set((s) => clearMatchingPreviewSession(s, workspaceId, sessionId));
      await get().closeSessionTab(sessionId, 'single');

      const latest = get();
      if (!wasActive || latest.sessionsById[sessionId]?.closedAt === undefined) return;
      if (latest.workflowRunsById[rootRunId]?.tabOpen) {
        get().selectWorkflowRunTab(workspaceId, rootRunId);
        return;
      }
      const remaining = getWorkflowGroupChildSessions(latest, workspaceId, rootRunId);
      if (remaining.length > 0) {
        void get().selectSessionTab(workspaceId, remaining[remaining.length - 1]!.id);
      }
    },
  };
}
