import { parseWorkflowNodeRunLink, type Session, type WorkflowRun } from '@izzy/shared';
import type { TabFissionSignal, WorkflowTabGroupClientState } from '@/store/workflowStoreTypes';
import { findRootRunId, resolveDeepAttention } from './workflowHierarchySelectors';

export type { TabFissionSignal, WorkflowTabGroupClientState };

export type WorkflowGroupAttention = 'waiting' | 'running' | 'unread' | null;

export interface ResolvedWorkflowTabGroup {
  readonly rootRun: WorkflowRun;
  readonly pinnedSessions: readonly Session[];
  readonly previewSession: Session | null;
  readonly orderedChildSessions: readonly Session[];
  readonly isGroupActive: boolean;
  readonly isRootTabActive: boolean;
  readonly isExpanded: boolean;
  readonly aggregateAttention: WorkflowGroupAttention;
}

export interface GroupedWorkspaceTabs {
  readonly workflowGroups: readonly ResolvedWorkflowTabGroup[];
  readonly freeSessions: readonly Session[];
  readonly activeRootRunId: string | null;
  readonly activeMainSessionId: string | null;
  readonly activeWorkflowRunId: string | null;
  readonly totalVisibleTopLevelCount: number;
}

export interface NodeTabLabel {
  readonly prefix: string | null;
  readonly title: string;
}

export interface SelectGroupedWorkspaceTabsInput {
  readonly workspaceId: string | null;
  readonly sessionsById: Readonly<Record<string, Session>>;
  readonly primarySessionIds?: readonly string[];
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly openWorkflowRunIds?: readonly string[];
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly activeWorkflowRunId: string | null;
  readonly activeMainSessionId: string | null;
  readonly pendingUserInputsBySession?: Readonly<Record<string, unknown>>;
  readonly unreadCompletedSessionIds?: Readonly<Record<string, true>>;
  readonly includeClosed?: boolean;
}

const EMPTY_RESULT: GroupedWorkspaceTabs = {
  workflowGroups: [],
  freeSessions: [],
  activeRootRunId: null,
  activeMainSessionId: null,
  activeWorkflowRunId: null,
  totalVisibleTopLevelCount: 0,
};

const WAITING_RUN_STATUSES = new Set<WorkflowRun['status']>([
  'waiting_input',
  'paused_limit',
  'stopped_without_handoff',
  'error',
]);

function compareSessionsByOpenOrder(a: Session, b: Session): number {
  return a.openedAt - b.openedAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

function compareRunsByCreatedOrder(a: WorkflowRun, b: WorkflowRun): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

export function getCollapsedBadgeClass(attention: WorkflowGroupAttention): string {
  switch (attention) {
    case 'waiting':
      return 'bg-warning-soft text-warning-text';
    case 'running':
      return 'bg-primary-soft text-primary-text';
    case 'unread':
      return 'bg-success-soft text-success';
    default:
      return 'bg-workflow-soft text-workflow-text';
  }
}

export interface WorkspaceDraftTabState {
  readonly showDraftTab: boolean;
  readonly isDraftTabActive: boolean;
  readonly canCloseDraftTab: boolean;
  readonly showDivider: boolean;
}

export const TAB_GROUP_TRAY_BASE_CLASS =
  'relative flex shrink-0 items-center rounded-full transition-[background-color,box-shadow,padding] duration-200';

export const TAB_PILL_RADIUS_CLASS = 'rounded-full';

export function resolveWorkspaceDraftTabState(opts: {
  readonly workspaceId: string | null;
  readonly isArchived: boolean;
  readonly isProvisioning?: boolean;
  readonly draftTabOpen: boolean;
  readonly grouped: GroupedWorkspaceTabs;
}): WorkspaceDraftTabState {
  const { workspaceId, isArchived, isProvisioning = false, draftTabOpen, grouped } = opts;
  const { workflowGroups, freeSessions, activeMainSessionId, activeWorkflowRunId } = grouped;
  const isDraftTabActive = activeMainSessionId === null && activeWorkflowRunId === null;
  const showDraftTab = Boolean(
    !isProvisioning &&
    workspaceId &&
    !isArchived &&
    (draftTabOpen ||
      (freeSessions.length === 0 && workflowGroups.length === 0) ||
      isDraftTabActive),
  );
  const canCloseDraftTab = Boolean(
    workspaceId &&
    !isArchived &&
    !isProvisioning &&
    (freeSessions.length > 0 || workflowGroups.length > 0),
  );
  const showDivider = workflowGroups.length > 0 && (freeSessions.length > 0 || showDraftTab);
  return { showDraftTab, isDraftTabActive, canCloseDraftTab, showDivider };
}

export function escapeAttrValue(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/"/g, '\\"');
}

export function partitionWorkspacePrimarySessions(
  orderedIds: readonly string[],
  sessionsById: Readonly<Record<string, Session>>,
): { readonly openTabs: Session[]; readonly closedTabs: Session[] } {
  const openTabs: Session[] = [];
  const closedTabs: Session[] = [];
  for (const id of orderedIds) {
    const ses = sessionsById[id];
    if (!ses || ses.kind !== 'primary') continue;
    if (ses.closedAt === undefined) openTabs.push(ses);
    else closedTabs.push(ses);
  }
  closedTabs.sort((a, b) => (b.closedAt ?? b.updatedAt) - (a.closedAt ?? a.updatedAt));
  return { openTabs, closedTabs };
}

export function buildTabFlipDependencyKey(
  grouped: GroupedWorkspaceTabs,
  showDraftTab = false,
): string {
  return [
    grouped.activeRootRunId ?? '',
    grouped.activeWorkflowRunId ?? '',
    grouped.activeMainSessionId ?? '',
    showDraftTab ? 'd' : '',
    grouped.workflowGroups
      .map((g) => `${g.rootRun.id}:${g.orderedChildSessions.length}:${g.isExpanded ? 1 : 0}`)
      .join(','),
    grouped.freeSessions.map((s) => s.id).join(','),
  ].join('|');
}

export function buildGroupedTabsFromLegacyProps(opts: {
  readonly workspaceId: string | null;
  readonly openTabs: readonly Session[];
  readonly workflowRuns: readonly WorkflowRun[];
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowTabGroupByRoot?: Readonly<Record<string, WorkflowTabGroupClientState>>;
  readonly activeWorkflowRunId: string | null;
  readonly activeMainSessionId: string | null;
  readonly pendingUserInputsBySession?: Readonly<Record<string, unknown>>;
  readonly unreadCompletedSessionIds?: Readonly<Record<string, true>>;
}): GroupedWorkspaceTabs {
  const sessionsById: Record<string, Session> = {};
  const primarySessionIds: string[] = [];
  for (const ses of opts.openTabs) {
    sessionsById[ses.id] = ses;
    if (ses.kind === 'primary') primarySessionIds.push(ses.id);
  }
  return selectGroupedWorkspaceTabs({
    workspaceId: opts.workspaceId,
    sessionsById,
    primarySessionIds,
    workflowRunsById: opts.workflowRunsById,
    openWorkflowRunIds: opts.workflowRuns.map((r) => r.id),
    workflowTabGroupByRoot: opts.workflowTabGroupByRoot,
    activeWorkflowRunId: opts.activeWorkflowRunId,
    activeMainSessionId: opts.activeMainSessionId,
    pendingUserInputsBySession: opts.pendingUserInputsBySession,
    unreadCompletedSessionIds: opts.unreadCompletedSessionIds,
  });
}

export function resolveNodeTabLabel(
  session: Pick<Session, 'id' | 'title' | 'workflowNodeRunId'>,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
): NodeTabLabel {
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  const run = link ? workflowRunsById[link.runId] : undefined;
  const node = link && run ? run.graph.nodes.find((n) => n.id === link.nodeId) : undefined;
  const title = session.title || node?.title || session.id;
  if (!run || run.depth === 0) {
    return { prefix: null, title };
  }
  const cleaned = run.name.replace(/与验证$|子流$/, '').trim() || run.name;
  return { prefix: cleaned.slice(0, 6), title };
}

function resolveGroupAttention(
  rootRun: WorkflowRun,
  orderedChildren: readonly Session[],
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
  pendingUserInputsBySession?: Readonly<Record<string, unknown>>,
  unreadCompletedSessionIds?: Readonly<Record<string, true>>,
): WorkflowGroupAttention {
  if (
    WAITING_RUN_STATUSES.has(rootRun.status) ||
    resolveDeepAttention(rootRun, workflowRunsById) !== null ||
    orderedChildren.some((s) => Boolean(pendingUserInputsBySession?.[s.id]))
  ) {
    return 'waiting';
  }
  if (rootRun.status === 'running' || orderedChildren.some((s) => s.status === 'running')) {
    return 'running';
  }
  if (orderedChildren.some((s) => Boolean(unreadCompletedSessionIds?.[s.id]))) {
    return 'unread';
  }
  return null;
}

/**
 * Single source of truth for workspace tab ordering and workflow grouping across desktop
 * `SessionTabBar`, mobile `MobileSessionTabBar`, and `MobileTabSheet`.
 */
export function selectGroupedWorkspaceTabs(
  input: SelectGroupedWorkspaceTabsInput,
): GroupedWorkspaceTabs {
  const {
    workspaceId,
    sessionsById,
    primarySessionIds,
    workflowRunsById,
    openWorkflowRunIds,
    workflowTabGroupByRoot,
    activeWorkflowRunId,
    activeMainSessionId,
    pendingUserInputsBySession,
    unreadCompletedSessionIds,
    includeClosed = false,
  } = input;

  if (!workspaceId) return EMPTY_RESULT;

  const freeSessions: Session[] = [];
  if (primarySessionIds !== undefined) {
    const seen = new Set<string>();
    for (const id of primarySessionIds) {
      if (seen.has(id)) continue;
      seen.add(id);
      const ses = sessionsById[id];
      if (!ses || ses.workspaceId !== workspaceId || ses.kind !== 'primary') continue;
      if (includeClosed || ses.closedAt === undefined) {
        freeSessions.push(ses);
      }
    }
  } else {
    for (const ses of Object.values(sessionsById)) {
      if (ses.workspaceId !== workspaceId || ses.kind !== 'primary') continue;
      if (includeClosed || ses.closedAt === undefined) {
        freeSessions.push(ses);
      }
    }
    freeSessions.sort(compareSessionsByOpenOrder);
  }

  const pinnedByRoot = new Map<string, Session[]>();
  const orphanNodeSessions: Session[] = [];

  for (const ses of Object.values(sessionsById)) {
    if (ses.workspaceId !== workspaceId || ses.kind !== 'workflow_node') continue;
    if (!includeClosed && ses.closedAt !== undefined) continue;
    const link = parseWorkflowNodeRunLink(ses.workflowNodeRunId);
    if (!link || !workflowRunsById[link.runId]) {
      orphanNodeSessions.push(ses);
      continue;
    }
    const rootId = findRootRunId(workflowRunsById, link.runId);
    const rootRun = workflowRunsById[rootId];
    if (!rootRun || rootRun.workspaceId !== workspaceId || rootRun.parentRunId !== null) {
      orphanNodeSessions.push(ses);
      continue;
    }
    const bucket = pinnedByRoot.get(rootId) ?? [];
    bucket.push(ses);
    pinnedByRoot.set(rootId, bucket);
  }

  for (const bucket of pinnedByRoot.values()) {
    bucket.sort(compareSessionsByOpenOrder);
  }
  if (orphanNodeSessions.length > 0) {
    orphanNodeSessions.sort(compareSessionsByOpenOrder);
    freeSessions.push(...orphanNodeSessions);
  }

  const previewByRoot = new Map<string, Session>();
  if (workflowTabGroupByRoot) {
    for (const [rootId, clientGroup] of Object.entries(workflowTabGroupByRoot)) {
      const previewId = clientGroup?.previewSessionId;
      if (!previewId) continue;
      const ses = sessionsById[previewId];
      if (!ses || ses.workspaceId !== workspaceId || ses.kind !== 'workflow_node') continue;
      const link = parseWorkflowNodeRunLink(ses.workflowNodeRunId);
      if (!link || !workflowRunsById[link.runId]) continue;
      if (findRootRunId(workflowRunsById, link.runId) !== rootId) continue;
      const pinned = pinnedByRoot.get(rootId) ?? [];
      if (pinned.some((p) => p.id === ses.id)) continue;
      previewByRoot.set(rootId, ses);
    }
  }

  const openRunIdSet = new Set(openWorkflowRunIds ?? []);
  const visibleRoots: WorkflowRun[] = [];
  for (const run of Object.values(workflowRunsById)) {
    if (run.workspaceId !== workspaceId || run.parentRunId !== null) continue;
    const hasChildren = (pinnedByRoot.get(run.id)?.length ?? 0) > 0 || previewByRoot.has(run.id);
    if (run.tabOpen || openRunIdSet.has(run.id) || hasChildren) {
      visibleRoots.push(run);
    }
  }
  visibleRoots.sort(compareRunsByCreatedOrder);

  const visibleRootIdSet = new Set(visibleRoots.map((r) => r.id));
  const rawActiveWorkflowRootId =
    activeWorkflowRunId && workflowRunsById[activeWorkflowRunId]
      ? findRootRunId(workflowRunsById, activeWorkflowRunId)
      : null;
  const activeWorkflowRunRootId =
    rawActiveWorkflowRootId && visibleRootIdSet.has(rawActiveWorkflowRootId)
      ? rawActiveWorkflowRootId
      : null;

  let activeRootRunId: string | null = activeWorkflowRunRootId;
  let effectiveActiveMainSessionId: string | null = activeWorkflowRunRootId
    ? null
    : activeMainSessionId;

  if (!activeWorkflowRunRootId && activeMainSessionId) {
    for (const rootRun of visibleRoots) {
      const pinned = pinnedByRoot.get(rootRun.id) ?? [];
      const preview = previewByRoot.get(rootRun.id) ?? null;
      if (pinned.some((s) => s.id === activeMainSessionId) || preview?.id === activeMainSessionId) {
        activeRootRunId = rootRun.id;
        break;
      }
    }
  }

  const workflowGroups: ResolvedWorkflowTabGroup[] = visibleRoots.map((rootRun) => {
    const pinnedSessions = pinnedByRoot.get(rootRun.id) ?? [];
    const previewSession = previewByRoot.get(rootRun.id) ?? null;
    const orderedChildSessions = previewSession
      ? [...pinnedSessions, previewSession]
      : pinnedSessions;
    const isGroupActive = activeRootRunId === rootRun.id;
    const isRootTabActive = activeWorkflowRunRootId === rootRun.id;
    const isExpanded = isGroupActive && orderedChildSessions.length > 0;
    const aggregateAttention = resolveGroupAttention(
      rootRun,
      orderedChildSessions,
      workflowRunsById,
      pendingUserInputsBySession,
      unreadCompletedSessionIds,
    );
    return {
      rootRun,
      pinnedSessions,
      previewSession,
      orderedChildSessions,
      isGroupActive,
      isRootTabActive,
      isExpanded,
      aggregateAttention,
    };
  });

  return {
    workflowGroups,
    freeSessions,
    activeRootRunId,
    activeMainSessionId: effectiveActiveMainSessionId,
    activeWorkflowRunId: activeWorkflowRunRootId ? activeWorkflowRunId : null,
    totalVisibleTopLevelCount: workflowGroups.length + freeSessions.length,
  };
}
