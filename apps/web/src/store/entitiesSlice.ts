import type {
  AuthMeResponse,
  BootstrapResponse,
  MediaCapabilities,
  ModelDescriptor,
  PairedDevice,
  PendingUserInputRequest,
  ProviderHealth,
  RecentSessionActivity,
  ServerWsEvent,
  Session,
  SessionQueueState,
  Turn,
  UserInputAnswer,
  WorkDirectory,
  Workspace,
} from '@izzy/shared';
import {
  INITIAL_ANNOTATION_STATE,
  reduceDeleteAnnotations,
  reduceUpsertAnnotations,
  type NormalizedAnnotationState,
} from './annotationStoreSlice';
import {
  INITIAL_ARTIFACT_STATE,
  pruneWorkspaceArtifactState,
  reduceArtifactContent,
  reduceArtifactTurnBoundEvent,
  reduceArtifactUpsertedEvent,
  reduceArtifactsLayoutUpdated,
  reduceBootstrapArtifacts,
  reduceOptimisticArtifactsCanvasLayout,
  reduceUpsertArtifactsBatch,
  upsertWorkspaceArtifacts,
  type NormalizedArtifactState,
} from './artifactEntitiesReducer';
import { removeTodaySessionsFromActivity } from './sessionActivityState';
import {
  buildBootstrapReadState,
  clearSessionUnread,
  clearWorkspaceSessionUnreads,
  reduceSessionReadUpdated,
} from './sessionReadReducer';
import {
  hasCompleteTurnsCache,
  markTurnsStale,
  mergeSendTurnResult,
  rebuildSessionIndexes,
  reduceHydrateTurnItems,
  reduceTurnFinishedEvent,
  reduceTurnItemDeltaEvent,
  reduceTurnItemUpsertEvent,
  reduceTurnStartedEvent,
  reduceTurnsPage,
  upsertSessionsIntoState,
  upsertWorkspaceAndSession,
} from './turnEntitiesReducer';

export {
  clearSessionUnread,
  clearWorkspaceSessionUnreads,
  hasCompleteTurnsCache,
  markTurnsStale,
  mergeSendTurnResult,
  reduceArtifactContent,
  reduceArtifactsLayoutUpdated,
  reduceHydrateTurnItems,
  reduceOptimisticArtifactsCanvasLayout,
  reduceTurnsPage,
  reduceUpsertArtifactsBatch,
  upsertSessionsIntoState,
  upsertWorkspaceAndSession,
  upsertWorkspaceArtifacts,
};

export interface NormalizedEntitiesState
  extends NormalizedAnnotationState, NormalizedArtifactState {
  directoriesById: Record<string, WorkDirectory>;
  directoryOrder: string[];
  workspacesById: Record<string, Workspace>;
  workspaceOrder: string[];
  sessionsById: Record<string, Session>;
  sessionIdsByWorkspace: Record<string, string[]>;
  primarySessionIdsByWorkspace: Record<string, string[]>;
  sideSessionIdsByParent: Record<string, string[]>;
  turnsBySession: Record<string, Turn[]>;
  hasMoreTurnsBySession: Record<string, boolean>;
  staleTurnsBySession: Record<string, true>;
  loadingTurnsBySession: Record<string, true>;
  turnLoadErrorBySession: Record<string, string>;
  turnLruOrder: string[];
  queuesBySession: Record<string, SessionQueueState>;
  pendingUserInputsBySession: Record<string, PendingUserInputRequest>;
  userInputDraftsByRequestId: Record<string, Record<string, UserInputAnswer>>;
  sessionLastCompletedSeqById: Record<string, number>;
  sessionLastReadSeqById: Record<string, number>;
  unreadCompletedSessionIds: Record<string, true>;
  providers: ProviderHealth[];
  models: ModelDescriptor[];
  activeWorktreeCount: number;
  maxWorktrees: number;
  authInfo: AuthMeResponse | null;
  pairedDevices: PairedDevice[] | null;
  recentSessionActivity: RecentSessionActivity | null;
  speechToTextAvailable: boolean;
  readonly mediaCapabilities: MediaCapabilities | null;
}

export const INITIAL_ENTITIES_STATE: NormalizedEntitiesState = {
  directoriesById: {},
  directoryOrder: [],
  workspacesById: {},
  workspaceOrder: [],
  sessionsById: {},
  sessionIdsByWorkspace: {},
  primarySessionIdsByWorkspace: {},
  sideSessionIdsByParent: {},
  turnsBySession: {},
  hasMoreTurnsBySession: {},
  staleTurnsBySession: {},
  loadingTurnsBySession: {},
  turnLoadErrorBySession: {},
  turnLruOrder: [],
  queuesBySession: {},
  pendingUserInputsBySession: {},
  userInputDraftsByRequestId: {},
  sessionLastCompletedSeqById: {},
  sessionLastReadSeqById: {},
  unreadCompletedSessionIds: {},
  ...INITIAL_ARTIFACT_STATE,
  ...INITIAL_ANNOTATION_STATE,
  providers: [],
  models: [],
  activeWorktreeCount: 0,
  maxWorktrees: 15,
  authInfo: null,
  pairedDevices: null,
  recentSessionActivity: null,
  speechToTextAvailable: false,
  mediaCapabilities: null,
};

export function reduceBootstrap(
  prev: NormalizedEntitiesState,
  payload: BootstrapResponse,
): NormalizedEntitiesState {
  const directoriesById: Record<string, WorkDirectory> = {};
  const directoryOrder: string[] = [];
  for (const d of payload.directories) {
    directoriesById[d.id] = d;
    directoryOrder.push(d.id);
  }

  const workspacesById: Record<string, Workspace> = {};
  const workspaceOrder: string[] = [];
  for (const w of payload.workspaces) {
    workspacesById[w.id] = w;
    workspaceOrder.push(w.id);
  }

  const sessionsById: Record<string, Session> = {};
  for (const s of payload.sessions) {
    sessionsById[s.id] = s;
  }
  const { sessionIdsByWorkspace, primarySessionIdsByWorkspace, sideSessionIdsByParent } =
    rebuildSessionIndexes(sessionsById);

  const { sessionLastCompletedSeqById, sessionLastReadSeqById, unreadCompletedSessionIds } =
    buildBootstrapReadState(prev, sessionsById, workspacesById);

  const nextPendingInputs = payload.pendingUserInputsBySession ?? {};
  const activeRequestIds = new Set(Object.values(nextPendingInputs).map((req) => req.requestId));
  const nextDrafts: Record<string, Record<string, UserInputAnswer>> = {};
  for (const [reqId, draft] of Object.entries(prev.userInputDraftsByRequestId)) {
    if (activeRequestIds.has(reqId)) {
      nextDrafts[reqId] = draft;
    }
  }

  const artifactState =
    payload.artifacts !== undefined
      ? reduceBootstrapArtifacts(prev, workspaceOrder, payload.artifacts)
      : {};

  return {
    ...prev,
    ...artifactState,
    directoriesById,
    directoryOrder,
    workspacesById,
    workspaceOrder,
    sessionsById,
    sessionIdsByWorkspace,
    primarySessionIdsByWorkspace,
    sideSessionIdsByParent,
    queuesBySession: payload.queuesBySession ?? {},
    pendingUserInputsBySession: nextPendingInputs,
    userInputDraftsByRequestId: nextDrafts,
    sessionLastCompletedSeqById,
    sessionLastReadSeqById,
    unreadCompletedSessionIds,
    providers: payload.providers,
    models: payload.models,
    activeWorktreeCount: payload.activeWorktreeCount,
    maxWorktrees: payload.maxWorktrees,
    authInfo: payload.auth ?? null,
    pairedDevices: payload.pairedDevices ?? null,
    recentSessionActivity: payload.recentSessionActivity ?? prev.recentSessionActivity,
    speechToTextAvailable: Boolean(payload.speechToText?.available),
    mediaCapabilities: payload.mediaCapabilities ?? null,
  };
}

export function upsertDirectoryState(
  state: NormalizedEntitiesState,
  dir: WorkDirectory,
): NormalizedEntitiesState {
  const exists = Boolean(state.directoriesById[dir.id]);
  return {
    ...state,
    directoriesById: { ...state.directoriesById, [dir.id]: dir },
    directoryOrder: exists ? state.directoryOrder : [...state.directoryOrder, dir.id],
  };
}

export function removeDirectoryState(
  state: NormalizedEntitiesState,
  directoryId: string,
): NormalizedEntitiesState {
  const hasDirectory = Boolean(state.directoriesById[directoryId]);
  let nextWorkspaces = state.workspacesById;
  let clearedAnyWorkspace = false;
  for (const [wsId, ws] of Object.entries(state.workspacesById)) {
    if (ws.directoryId === directoryId) {
      if (!clearedAnyWorkspace) {
        nextWorkspaces = { ...state.workspacesById };
        clearedAnyWorkspace = true;
      }
      nextWorkspaces[wsId] = { ...ws, directoryId: null };
    }
  }
  if (!hasDirectory && !clearedAnyWorkspace) {
    return state;
  }

  let nextDirectoriesById = state.directoriesById;
  let nextDirectoryOrder = state.directoryOrder;
  if (hasDirectory) {
    nextDirectoriesById = { ...state.directoriesById };
    delete nextDirectoriesById[directoryId];
    nextDirectoryOrder = state.directoryOrder.filter((id) => id !== directoryId);
  }
  return {
    ...state,
    directoriesById: nextDirectoriesById,
    directoryOrder: nextDirectoryOrder,
    workspacesById: nextWorkspaces,
  };
}

export function removeWorkspaceEntities<T extends NormalizedEntitiesState>(
  state: T,
  workspaceId: string,
  removedDirectoryId?: string,
): T {
  const nextWorkspaces = { ...state.workspacesById };
  delete nextWorkspaces[workspaceId];

  const removedSessionIds = new Set<string>();
  const nextSessionsById = { ...state.sessionsById };
  for (const [sid, ses] of Object.entries(state.sessionsById)) {
    if (ses.workspaceId === workspaceId) {
      removedSessionIds.add(sid);
      delete nextSessionsById[sid];
    }
  }

  const { sessionIdsByWorkspace, primarySessionIdsByWorkspace, sideSessionIdsByParent } =
    rebuildSessionIndexes(nextSessionsById);

  const nextTurns = { ...state.turnsBySession };
  const nextHasMore = { ...state.hasMoreTurnsBySession };
  const nextStaleTurns = { ...state.staleTurnsBySession };
  const nextLoadingTurns = { ...state.loadingTurnsBySession };
  const nextTurnLoadErrors = { ...state.turnLoadErrorBySession };
  const nextQueues = { ...state.queuesBySession };
  const nextPendingInputs = { ...state.pendingUserInputsBySession };
  const nextLastCompleted = { ...state.sessionLastCompletedSeqById };
  const nextLastRead = { ...state.sessionLastReadSeqById };
  const nextUnread = { ...state.unreadCompletedSessionIds };
  const removedTurnIds = new Set<string>();
  for (const sid of removedSessionIds) {
    for (const t of state.turnsBySession[sid] ?? []) {
      removedTurnIds.add(t.id);
    }
    delete nextTurns[sid];
    delete nextHasMore[sid];
    delete nextStaleTurns[sid];
    delete nextLoadingTurns[sid];
    delete nextTurnLoadErrors[sid];
    delete nextQueues[sid];
    delete nextPendingInputs[sid];
    delete nextLastCompleted[sid];
    delete nextLastRead[sid];
    delete nextUnread[sid];
  }

  const prunedArtifacts = pruneWorkspaceArtifactState(state, workspaceId, removedTurnIds);

  let nextDirectoriesById = state.directoriesById;
  let nextDirectoryOrder = state.directoryOrder;
  if (removedDirectoryId) {
    if (state.directoriesById[removedDirectoryId]) {
      nextDirectoriesById = { ...state.directoriesById };
      delete nextDirectoriesById[removedDirectoryId];
      nextDirectoryOrder = state.directoryOrder.filter((id) => id !== removedDirectoryId);
    }
    for (const [wsId, ws] of Object.entries(nextWorkspaces)) {
      if (ws.directoryId === removedDirectoryId) {
        nextWorkspaces[wsId] = { ...ws, directoryId: null };
      }
    }
  }

  return {
    ...state,
    directoriesById: nextDirectoriesById,
    directoryOrder: nextDirectoryOrder,
    workspacesById: nextWorkspaces,
    workspaceOrder: state.workspaceOrder.filter((id) => id !== workspaceId),
    sessionsById: nextSessionsById,
    sessionIdsByWorkspace,
    primarySessionIdsByWorkspace,
    sideSessionIdsByParent,
    turnsBySession: nextTurns,
    hasMoreTurnsBySession: nextHasMore,
    staleTurnsBySession: nextStaleTurns,
    loadingTurnsBySession: nextLoadingTurns,
    turnLoadErrorBySession: nextTurnLoadErrors,
    turnLruOrder: state.turnLruOrder.filter((sid) => !removedSessionIds.has(sid)),
    queuesBySession: nextQueues,
    pendingUserInputsBySession: nextPendingInputs,
    sessionLastCompletedSeqById: nextLastCompleted,
    sessionLastReadSeqById: nextLastRead,
    unreadCompletedSessionIds: nextUnread,
    recentSessionActivity: removeTodaySessionsFromActivity(
      state.recentSessionActivity,
      removedSessionIds,
    ),
    ...prunedArtifacts,
  };
}

function reduceUserInputUpdatedEvent(
  state: NormalizedEntitiesState,
  event: Extract<ServerWsEvent, { type: 'user_input_updated' }>,
): NormalizedEntitiesState {
  const prevPending = state.pendingUserInputsBySession[event.sessionId];
  const nextPendingMap = { ...state.pendingUserInputsBySession };
  if (event.pending) {
    nextPendingMap[event.sessionId] = event.pending;
  } else {
    delete nextPendingMap[event.sessionId];
  }

  let nextDrafts = state.userInputDraftsByRequestId;
  if (prevPending && prevPending.requestId !== event.pending?.requestId) {
    if (prevPending.requestId in state.userInputDraftsByRequestId) {
      nextDrafts = { ...state.userInputDraftsByRequestId };
      delete nextDrafts[prevPending.requestId];
    }
  }

  return {
    ...state,
    pendingUserInputsBySession: nextPendingMap,
    userInputDraftsByRequestId: nextDrafts,
  };
}

export function reduceServerWsEvent(
  state: NormalizedEntitiesState,
  event: ServerWsEvent,
  activeSessionIds: string | readonly string[] | null,
  opts?: { readonly activelyViewedSessionId?: string | null },
): NormalizedEntitiesState {
  switch (event.type) {
    case 'workspace_updated': {
      const next = upsertWorkspaceAndSession(state, event.workspace);
      return event.workspace.status === 'archived'
        ? clearWorkspaceSessionUnreads(next, event.workspace.id)
        : next;
    }

    case 'directory_upserted': {
      const existing = state.directoriesById[event.directory.id];
      return upsertDirectoryState(
        state,
        existing ? { ...event.directory, collapsed: existing.collapsed } : event.directory,
      );
    }

    case 'directory_deleted':
      return removeDirectoryState(state, event.directoryId);

    case 'session_updated': {
      const next = upsertSessionsIntoState(state, [event.session]);
      const isPinned =
        typeof activeSessionIds === 'string'
          ? activeSessionIds === event.session.id
          : Array.isArray(activeSessionIds) && activeSessionIds.includes(event.session.id);
      if (
        event.session.status === 'running' &&
        !isPinned &&
        next.turnsBySession[event.session.id] !== undefined
      ) {
        return markTurnsStale(next, [event.session.id]);
      }
      return next;
    }

    case 'sessions_batch_updated':
      return upsertSessionsIntoState(state, event.sessions);

    case 'turn_started':
      return reduceTurnStartedEvent(state, event, activeSessionIds);
    case 'turn_item_delta':
      return reduceTurnItemDeltaEvent(state, event);
    case 'turn_item_upsert':
      return reduceTurnItemUpsertEvent(state, event);
    case 'turn_finished':
      return reduceTurnFinishedEvent(state, event, activeSessionIds, opts);

    case 'session_read_updated':
      return reduceSessionReadUpdated(state, event.sessionId, event.lastReadTurnSeq);

    case 'artifact_upserted':
      return reduceArtifactUpsertedEvent(state, event);
    case 'artifact_turn_bound':
      return reduceArtifactTurnBoundEvent(state, event);
    case 'artifacts_layout_updated':
      return reduceArtifactsLayoutUpdated(state, event.artifacts);

    case 'queue_updated':
      return {
        ...state,
        queuesBySession: {
          ...state.queuesBySession,
          [event.sessionId]: { batches: event.batches, paused: event.paused },
        },
      };

    case 'annotation_upserted':
      return reduceUpsertAnnotations(state, [event.annotation]);
    case 'annotations_batch_updated':
      return reduceUpsertAnnotations(state, event.annotations);
    case 'annotations_deleted':
      return reduceDeleteAnnotations(state, event.sessionId, event.annotationIds);
    case 'user_input_updated':
      return reduceUserInputUpdatedEvent(state, event);

    case 'pong':
    case 'resync_required':
    case 'mobile_devices_updated':
    case 'toast':
    case 'workspace_setup_progress':
    case 'task_upserted':
    case 'tasks_batch_updated':
    case 'task_deleted':
    case 'browser_ensure_mounted':
    case 'browser_activity_updated':
    case 'workflow_template_upserted':
    case 'workflow_template_deleted':
    case 'workflow_run_upserted':
    case 'workflow_runs_batch_upserted':
    case 'workflow_run_deleted':
    case 'share_upserted':
    case 'share_deleted':
    case 'share_comment_upserted':
    case 'share_comments_deleted':
    case 'butler_config_updated':
    case 'butler_entry_created':
    case 'butler_bubble_delta':
    case 'butler_entry_patched':
    case 'butler_confirmation_upserted':
    case 'butler_memory_upserted':
    case 'butler_memory_deleted':
    case 'butler_read_updated':
      return state;
    case 'workspace_deleted':
      return removeWorkspaceEntities(state, event.workspaceId, event.removedDirectoryId);
  }
}
