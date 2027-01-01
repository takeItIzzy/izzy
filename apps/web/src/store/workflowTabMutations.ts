import type { StoreApi } from 'zustand';
import {
  parseWorkflowNodeRunLink,
  type Session,
  type TabCloseScope,
  type WorkflowRun,
  type Workspace,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { findRootRunId } from '@/features/workflows/workflowHierarchySelectors';
import { selectGroupedWorkspaceTabs } from '@/features/workflows/workflowTabGrouping';
import { upsertSessionsIntoState, upsertWorkspaceAndSession } from './entitiesSlice';
import { clearSessionUnread } from './sessionReadReducer';
import { clearDraftTabState } from './sessionTabsSlice';
import { resolveActiveMainSessionId, type WorkbenchState } from './storeTypes';
import { markWorkflowRunTabsClosed, upsertWorkflowRunState } from './workflowEntitiesReducer';
import type { WorkflowTabGroupClientState } from './workflowStoreTypes';

type StoreSet = StoreApi<WorkbenchState>['setState'];
type StoreGet = StoreApi<WorkbenchState>['getState'];

export function resolveSessionRootRunId(
  state: Pick<WorkbenchState, 'workflowRunsById'>,
  session: Pick<Session, 'kind' | 'workflowNodeRunId'> | null | undefined,
): string | null {
  if (!session || session.kind !== 'workflow_node') return null;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link || !state.workflowRunsById[link.runId]) return null;
  return findRootRunId(state.workflowRunsById, link.runId);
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

export interface CloseWorkflowRunTabPlan {
  readonly targetRunIds: readonly string[];
  readonly patchTabRunIds: readonly string[];
  readonly targetSessionIds: readonly string[];
  readonly useBulkAllClose: boolean;
  readonly closeFreeSessionsAndDraft: boolean;
  readonly currentActiveRunId: string | null;
  readonly nextActiveRunId: string | null;
  readonly clearPeek: boolean;
}

/**
 * Computes workflow tab closing targets strictly in visual (`createdAt ASC, id ASC`) group order,
 * including degraded `hasChildren` groups, without touching pinned child tabs of kept groups.
 */
export function resolveCloseWorkflowRunTabPlan(
  state: WorkbenchState,
  workspaceId: string,
  runId: string,
  scope: TabCloseScope,
): CloseWorkflowRunTabPlan | null {
  const activeMainSessionId = resolveActiveMainSessionId({ ...state, workspaceId });
  const currentActiveRunId = state.activeWorkflowRunIdByWorkspace[workspaceId] ?? null;
  const grouped = selectGroupedWorkspaceTabs({
    workspaceId,
    sessionsById: state.sessionsById,
    primarySessionIds: state.primarySessionIdsByWorkspace[workspaceId],
    workflowRunsById: state.workflowRunsById,
    openWorkflowRunIds: state.openWorkflowRunTabsByWorkspace[workspaceId],
    workflowTabGroupByRoot: state.workflowTabGroupByWorkspace[workspaceId],
    activeWorkflowRunId: currentActiveRunId,
    activeMainSessionId,
  });

  const visibleRunIds = grouped.workflowGroups.map((g) => g.rootRun.id);
  const anchorIdx = visibleRunIds.indexOf(runId);
  if (anchorIdx === -1) return null;

  const targetRunIds =
    scope === 'single'
      ? [runId]
      : scope === 'others'
        ? visibleRunIds.filter((id) => id !== runId)
        : visibleRunIds.slice(anchorIdx + 1);
  const targetSet = new Set(targetRunIds);
  const remainingRunIds = visibleRunIds.filter((id) => !targetSet.has(id));
  const closeFreeSessionsAndDraft = scope !== 'single';

  const openMainSessions = Object.values(state.sessionsById).filter(
    (ses) =>
      ses.workspaceId === workspaceId &&
      (ses.kind === 'primary' || ses.kind === 'workflow_node') &&
      ses.closedAt === undefined,
  );
  const targetNodeSessionIds = openMainSessions
    .filter((ses) => {
      if (ses.kind !== 'workflow_node') return false;
      const rootId = resolveSessionRootRunId(state, ses);
      return rootId !== null && targetSet.has(rootId);
    })
    .map((ses) => ses.id);
  const targetFreeSessionIds = closeFreeSessionsAndDraft
    ? grouped.freeSessions.filter((ses) => ses.closedAt === undefined).map((ses) => ses.id)
    : [];
  const targetSessionIds = Array.from(new Set([...targetNodeSessionIds, ...targetFreeSessionIds]));
  const useBulkAllClose =
    closeFreeSessionsAndDraft &&
    targetSessionIds.length > 0 &&
    targetSessionIds.length === openMainSessions.length;

  const patchTabRunIds = targetRunIds.filter((id) => Boolean(state.workflowRunsById[id]?.tabOpen));
  const activeSessionRootId =
    currentActiveRunId === null && activeMainSessionId
      ? resolveSessionRootRunId(state, state.sessionsById[activeMainSessionId])
      : null;

  let nextActiveRunId: string | null;
  if (scope === 'single') {
    nextActiveRunId =
      currentActiveRunId === runId || activeSessionRootId === runId
        ? (visibleRunIds[anchorIdx + 1] ?? visibleRunIds[anchorIdx - 1] ?? null)
        : currentActiveRunId;
  } else if (scope === 'others') {
    nextActiveRunId = runId;
  } else if (currentActiveRunId !== null && remainingRunIds.includes(currentActiveRunId)) {
    nextActiveRunId = currentActiveRunId;
  } else if (
    currentActiveRunId === null &&
    activeSessionRootId !== null &&
    remainingRunIds.includes(activeSessionRootId)
  ) {
    nextActiveRunId = null;
  } else {
    nextActiveRunId = runId;
  }

  const curPeek = state.workflowPeekByWorkspace[workspaceId];
  const clearPeek = Boolean(
    curPeek && (targetSet.has(curPeek.rootRunId) || nextActiveRunId !== currentActiveRunId),
  );

  return {
    targetRunIds,
    patchTabRunIds,
    targetSessionIds,
    useBulkAllClose,
    closeFreeSessionsAndDraft,
    currentActiveRunId,
    nextActiveRunId,
    clearPeek,
  };
}

/**
 * Promotes a workflow node preview slot to a pinned tab via `daemonClient.reopenSession` without
 * stealing focus from the workflow stage/peek card or clearing the preview slot on failure.
 */
export async function executePinWorkflowNodeTab(
  set: StoreSet,
  get: StoreGet,
  workspaceId: string,
  rootRunId: string,
  sessionId: string,
  syncSubscribedSessions?: () => void,
): Promise<void> {
  const state = get();
  if (state.workspacesById[workspaceId]?.status === 'archived') return;
  const ses = state.sessionsById[sessionId];
  if (!ses) return;

  if (ses.closedAt !== undefined) {
    const prevActiveMainId = resolveActiveMainSessionId({ ...state, workspaceId });
    let res: Awaited<ReturnType<typeof daemonClient.reopenSession>>;
    try {
      res = await daemonClient.reopenSession(sessionId);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '固定标签页失败');
      return;
    }
    set((s) => {
      const next = upsertWorkspaceAndSession(s, res.workspace, res.session);
      const shouldPreserveActive = !Object.hasOwn(s.activeSessionIdByWorkspace, workspaceId);
      const shouldClearPreview =
        res.session.closedAt === undefined &&
        s.workflowTabGroupByWorkspace[workspaceId]?.[rootRunId]?.previewSessionId === sessionId;
      return {
        ...next,
        ...(shouldPreserveActive
          ? {
              activeSessionIdByWorkspace: {
                ...s.activeSessionIdByWorkspace,
                [workspaceId]: prevActiveMainId,
              },
            }
          : {}),
        ...(shouldClearPreview ? clearWorkflowTabGroupPreviews(s, workspaceId, [rootRunId]) : {}),
      };
    });
    syncSubscribedSessions?.();
    return;
  }

  set((s) => {
    if (s.workflowTabGroupByWorkspace[workspaceId]?.[rootRunId]?.previewSessionId !== sessionId) {
      return s;
    }
    return clearWorkflowTabGroupPreviews(s, workspaceId, [rootRunId]);
  });
}

export async function executeCloseWorkflowRunTab(
  set: StoreSet,
  get: StoreGet,
  workspaceId: string,
  runId: string,
  scope: TabCloseScope,
  syncSubscribedSessions?: () => void,
): Promise<void> {
  const state = get();
  if (state.workspacesById[workspaceId]?.status === 'archived') return;
  const plan = resolveCloseWorkflowRunTabPlan(state, workspaceId, runId, scope);
  if (!plan) return;

  set((s) => ({
    ...(plan.closeFreeSessionsAndDraft ? clearDraftTabState(s, workspaceId) : {}),
    ...markWorkflowRunTabsClosed(s, workspaceId, plan.targetRunIds),
    ...clearWorkflowTabGroupPreviews(s, workspaceId, plan.targetRunIds),
    ...(plan.clearPeek ? clearWorkspacePeekPatch(s, workspaceId) : {}),
    activeWorkflowRunIdByWorkspace: {
      ...s.activeWorkflowRunIdByWorkspace,
      [workspaceId]: plan.nextActiveRunId,
    },
    ...(plan.nextActiveRunId !== plan.currentActiveRunId
      ? {
          workflowRunStackByWorkspace: {
            ...s.workflowRunStackByWorkspace,
            [workspaceId]: plan.nextActiveRunId
              ? resolveRememberedRunPath(
                  s.workflowRunsById,
                  s.rememberedRunStackByRoot,
                  plan.nextActiveRunId,
                )
              : [],
          },
          workflowInspectorTarget: null,
          workflowStackedArtifactId: null,
          ...(s.rightDrawerMode === 'workflow'
            ? { rightDrawerMode: 'closed' as const, mainPaneCollapsed: false }
            : {}),
        }
      : {}),
  }));
  syncSubscribedSessions?.();

  const closeSessionsTask = async (): Promise<void> => {
    if (plan.targetSessionIds.length === 0) return;
    const closedSessions: Session[] = [];
    let lastWorkspace: Workspace | null = null;

    if (plan.useBulkAllClose) {
      try {
        const res = await daemonClient.closeSession(plan.targetSessionIds[0]!, { scope: 'all' });
        closedSessions.push(...res.closedSessions);
        lastWorkspace = res.workspace;
      } catch (err) {
        notifyToast('error', err instanceof Error ? err.message : '关闭标签页失败');
      }
    } else {
      for (const sid of plan.targetSessionIds) {
        try {
          const res = await daemonClient.closeSession(sid, { scope: 'single' });
          closedSessions.push(...res.closedSessions);
          lastWorkspace = res.workspace;
        } catch (err) {
          notifyToast('error', err instanceof Error ? err.message : '关闭标签页失败');
        }
      }
    }

    if (closedSessions.length === 0 && !lastWorkspace) return;
    const closedIdSet = new Set(closedSessions.map((c) => c.id));
    set((s) => {
      let next = closedSessions.length > 0 ? upsertSessionsIntoState(s, closedSessions) : s;
      for (const cid of closedIdSet) next = clearSessionUnread(next, cid);
      if (lastWorkspace) next = upsertWorkspaceAndSession(next, lastWorkspace);
      const curSelected = s.activeSessionIdByWorkspace[workspaceId];
      const shouldUpdateSelected =
        !Object.hasOwn(s.activeSessionIdByWorkspace, workspaceId) ||
        plan.useBulkAllClose ||
        (curSelected != null && closedIdSet.has(curSelected));
      return {
        ...next,
        ...(shouldUpdateSelected
          ? {
              activeSessionIdByWorkspace: {
                ...s.activeSessionIdByWorkspace,
                [workspaceId]: plan.useBulkAllClose
                  ? null
                  : (lastWorkspace?.activeSessionId ?? null),
              },
            }
          : {}),
      };
    });
    syncSubscribedSessions?.();
  };

  await Promise.all([
    ...plan.patchTabRunIds.map((id) =>
      workflowApi
        .patchRunTab(id, { open: false })
        .then((res) => set((cur) => upsertWorkflowRunState(cur, res.run)))
        .catch((err) =>
          notifyToast('error', err instanceof Error ? err.message : '关闭工作流标签页失败'),
        ),
    ),
    closeSessionsTask(),
  ]);

  const fallbackSesId =
    plan.nextActiveRunId === null && !plan.closeFreeSessionsAndDraft
      ? resolveActiveMainSessionId({ ...get(), workspaceId })
      : null;
  if (fallbackSesId) void get().ensureSessionHydrated(fallbackSesId);
}
