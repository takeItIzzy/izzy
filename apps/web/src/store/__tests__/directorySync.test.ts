import type { WorkDirectory, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_ENTITIES_STATE, reduceServerWsEvent } from '../entitiesSlice';
import { DEFAULT_DRAFT_COMPOSER } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { dispatchServerWsEvent } from '../wsEventHandler';

function makeDirectory(id: string, overrides: Partial<WorkDirectory> = {}): WorkDirectory {
  return {
    id,
    name: `dir-${id}`,
    path: `/tmp/${id}`,
    kind: 'git',
    repoRoot: `/tmp/${id}`,
    defaultRef: 'main',
    collapsed: false,
    createdAt: 100,
    ...overrides,
  };
}

function makeWorkspace(
  id: string,
  directoryId: string | null,
  overrides: Partial<Workspace> = {},
): Workspace {
  return {
    id,
    directoryId,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `WS ${id}`,
    kind: directoryId ? 'git' : 'scratch',
    status: 'active',
    sourcePath: directoryId ? `/tmp/${directoryId}` : `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
    ...overrides,
  };
}

describe('Directory WS sync & self-healing', () => {
  const originalInitialize = useWorkbenchStore.getState().initialize;
  const initializeMock = vi.fn(async () => {});

  const deps = {
    set: useWorkbenchStore.setState,
    get: useWorkbenchStore.getState,
    getPinnedSessionIdsForState: () => [],
    syncSubscribedSessions: () => {},
  };

  beforeEach(() => {
    initializeMock.mockClear();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      draftComposer: DEFAULT_DRAFT_COMPOSER,
      taskDirectoryFilter: 'all',
      initialize: initializeMock,
    });
  });

  afterEach(() => {
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      draftComposer: DEFAULT_DRAFT_COMPOSER,
      taskDirectoryFilter: 'all',
      initialize: originalInitialize,
    });
  });

  it('adds directory and workspace from remote WS events without triggering initialize', () => {
    const dir = makeDirectory('dir_remote');
    const ws = makeWorkspace('ws_remote', dir.id);

    dispatchServerWsEvent({ eventSeq: 1, type: 'directory_upserted', directory: dir }, deps);
    dispatchServerWsEvent({ eventSeq: 2, type: 'workspace_updated', workspace: ws }, deps);

    const state = useWorkbenchStore.getState();
    expect(state.directoryOrder).toEqual([dir.id]);
    expect(state.directoriesById[dir.id]).toEqual(dir);
    expect(state.workspacesById[ws.id]).toEqual(ws);
    expect(initializeMock).not.toHaveBeenCalled();
  });

  it('keeps directory_upserted idempotent and preserves local collapsed state', () => {
    const localDir = makeDirectory('dir_1', { collapsed: true, name: 'old-name' });
    const otherDir = makeDirectory('dir_2');
    const baseState = {
      ...INITIAL_ENTITIES_STATE,
      directoriesById: { [localDir.id]: localDir, [otherDir.id]: otherDir },
      directoryOrder: [localDir.id, otherDir.id],
    };

    const next = reduceServerWsEvent(
      baseState,
      {
        eventSeq: 3,
        type: 'directory_upserted',
        directory: { ...localDir, collapsed: false, name: 'new-name' },
      },
      [],
    );

    expect(next.directoryOrder).toEqual([localDir.id, otherDir.id]);
    expect(next.directoriesById[localDir.id]?.collapsed).toBe(true);
    expect(next.directoriesById[localDir.id]?.name).toBe('new-name');
  });

  it('clears directory state, archived workspace links, and UI refs on directory_deleted', () => {
    const dir = makeDirectory('dir_gone');
    const archivedWs = makeWorkspace('ws_arch', dir.id, { status: 'archived' });
    const otherDir = makeDirectory('dir_keep');
    const activeOtherWs = makeWorkspace('ws_keep', otherDir.id);

    useWorkbenchStore.setState({
      directoriesById: { [dir.id]: dir, [otherDir.id]: otherDir },
      directoryOrder: [dir.id, otherDir.id],
      workspacesById: { [archivedWs.id]: archivedWs, [activeOtherWs.id]: activeOtherWs },
      workspaceOrder: [archivedWs.id, activeOtherWs.id],
      draftComposer: { ...DEFAULT_DRAFT_COMPOSER, directoryId: dir.id },
      taskDirectoryFilter: dir.id,
    });

    dispatchServerWsEvent({ eventSeq: 4, type: 'directory_deleted', directoryId: dir.id }, deps);

    const state = useWorkbenchStore.getState();
    expect(state.directoryOrder).toEqual([otherDir.id]);
    expect(state.directoriesById[dir.id]).toBeUndefined();
    expect(state.workspacesById[archivedWs.id]?.directoryId).toBeNull();
    expect(state.workspacesById[activeOtherWs.id]?.directoryId).toBe(otherDir.id);
    expect(state.draftComposer.directoryId).toBeNull();
    expect(state.taskDirectoryFilter).toBe('all');
  });

  it('clears matching UI refs and remaining workspace links on workspace_deleted with removedDirectoryId', () => {
    const dir = makeDirectory('dir_rm');
    const deletedWs = makeWorkspace('ws_del', dir.id);
    const archivedWs = makeWorkspace('ws_arch_same_dir', dir.id, { status: 'archived' });

    useWorkbenchStore.setState({
      directoriesById: { [dir.id]: dir },
      directoryOrder: [dir.id],
      workspacesById: { [deletedWs.id]: deletedWs, [archivedWs.id]: archivedWs },
      workspaceOrder: [deletedWs.id, archivedWs.id],
      activeWorkspaceId: deletedWs.id,
      draftComposer: { ...DEFAULT_DRAFT_COMPOSER, directoryId: dir.id },
      taskDirectoryFilter: dir.id,
    });

    dispatchServerWsEvent(
      {
        eventSeq: 5,
        type: 'workspace_deleted',
        workspaceId: deletedWs.id,
        removedDirectoryId: dir.id,
      },
      deps,
    );

    const state = useWorkbenchStore.getState();
    expect(state.directoriesById[dir.id]).toBeUndefined();
    expect(state.directoryOrder).toEqual([]);
    expect(state.workspacesById[archivedWs.id]?.directoryId).toBeNull();
    expect(state.draftComposer.directoryId).toBeNull();
    expect(state.taskDirectoryFilter).toBe('all');
  });

  it('triggers initialize only when workspace_updated references an unknown non-null directoryId', () => {
    const knownDir = makeDirectory('dir_known');
    useWorkbenchStore.setState({
      directoriesById: { [knownDir.id]: knownDir },
      directoryOrder: [knownDir.id],
    });

    dispatchServerWsEvent(
      { eventSeq: 6, type: 'workspace_updated', workspace: makeWorkspace('ws_scratch', null) },
      deps,
    );
    dispatchServerWsEvent(
      {
        eventSeq: 7,
        type: 'workspace_updated',
        workspace: makeWorkspace('ws_known', knownDir.id),
      },
      deps,
    );
    expect(initializeMock).not.toHaveBeenCalled();

    dispatchServerWsEvent(
      {
        eventSeq: 8,
        type: 'workspace_updated',
        workspace: makeWorkspace('ws_missing_dir', 'dir_unknown'),
      },
      deps,
    );
    expect(initializeMock).toHaveBeenCalledTimes(1);
  });
});
