import type {
  ArchiveWorkspaceResponse,
  DirtyArchiveConflictDetails,
  Session,
  Workspace,
} from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';

function makeWorkspace(id: string, sessionId: string): Workspace {
  return {
    id,
    directoryId: 'dir_1',
    primarySessionId: sessionId,
    activeSessionId: sessionId,
    title: 'Test Workspace',
    kind: 'git',
    status: 'active',
    sourcePath: '/tmp/repo',
    worktreeState: 'active',
    worktreePath: `/tmp/worktrees/${id}`,
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(id: string, workspaceId: string): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: 'Test Workspace',
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function seedStore(ws: Workspace, ses: Session): void {
  useWorkbenchStore.setState({
    ...INITIAL_ENTITIES_STATE,
    workspacesById: { [ws.id]: ws },
    workspaceOrder: [ws.id],
    sessionsById: { [ses.id]: ses },
    activeWorkspaceId: ws.id,
    dirtyArchiveConflict: null,
    archivingWorkspaceIds: {},
  });
}

describe('requestArchiveWorkspace archiving-in-flight state', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('tracks archivingWorkspaceIds while pending, deduplicates concurrent calls, and clears on success', async () => {
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses = makeSession('ses_1', ws.id);
    seedStore(ws, ses);

    const deferred = Promise.withResolvers<ArchiveWorkspaceResponse>();
    const archiveSpy = vi.spyOn(daemonClient, 'archiveWorkspace').mockReturnValue(deferred.promise);

    const first = useWorkbenchStore.getState().requestArchiveWorkspace(ws.id);
    const second = useWorkbenchStore.getState().requestArchiveWorkspace(ws.id);

    expect(archiveSpy).toHaveBeenCalledTimes(1);
    expect(useWorkbenchStore.getState().archivingWorkspaceIds[ws.id]).toBe(true);

    deferred.resolve({
      workspace: {
        ...ws,
        status: 'archived',
        worktreeState: 'cleaned',
        worktreePath: undefined,
        archivedAt: 200,
      },
    });
    await Promise.all([first, second]);

    const state = useWorkbenchStore.getState();
    expect(state.archivingWorkspaceIds[ws.id]).toBeUndefined();
    expect(state.workspacesById[ws.id]?.status).toBe('archived');
    expect(state.dirtyArchiveConflict).toBeNull();
  });

  it('clears archivingWorkspaceIds and opens dirty conflict dialog details on 409', async () => {
    const ws = makeWorkspace('ws_dirty', 'ses_dirty');
    const ses = makeSession('ses_dirty', ws.id);
    seedStore(ws, ses);

    const details: DirtyArchiveConflictDetails = {
      workspaceId: ws.id,
      dirtyFiles: [{ path: 'src/app.ts', status: 'modified' }],
      unreferencedCommits: 0,
    };
    vi.spyOn(daemonClient, 'archiveWorkspace').mockRejectedValue(
      new DaemonApiError(409, 'WORKTREE_ARCHIVE_DIRTY', 'Worktree has unsaved changes', details),
    );

    await useWorkbenchStore.getState().requestArchiveWorkspace(ws.id);

    const state = useWorkbenchStore.getState();
    expect(state.archivingWorkspaceIds[ws.id]).toBeUndefined();
    expect(state.dirtyArchiveConflict).toEqual(details);
    expect(state.workspacesById[ws.id]?.status).toBe('active');
  });

  it('clears archivingWorkspaceIds on generic archive failure', async () => {
    const ws = makeWorkspace('ws_err', 'ses_err');
    const ses = makeSession('ses_err', ws.id);
    seedStore(ws, ses);

    vi.spyOn(daemonClient, 'archiveWorkspace').mockRejectedValue(new Error('network error'));

    await useWorkbenchStore.getState().requestArchiveWorkspace(ws.id);

    const state = useWorkbenchStore.getState();
    expect(state.archivingWorkspaceIds[ws.id]).toBeUndefined();
    expect(state.workspacesById[ws.id]?.status).toBe('active');
  });
});
