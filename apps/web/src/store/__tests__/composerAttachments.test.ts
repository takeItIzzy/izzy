import type {
  DirtyLruConflictDetails,
  FileAttachment,
  Session,
  WorkflowRun,
  Workspace,
} from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { draftTabComposerKey } from '../sessionTabsSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { dispatchServerWsEvent } from '../wsEventHandler';

function makeWorkspace(id: string, activeSessionId: string | null = `${id}_s1`): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `${id}_s1`,
    activeSessionId,
    title: `WS ${id}`,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(id: string, wsId: string, openedAt = 100): Session {
  return {
    id,
    workspaceId: wsId,
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt,
    createdAt: openedAt,
    updatedAt: openedAt,
  };
}

function makeRestoredAttachment(id: string, wsId = 'ws_1', name = `${id}.png`): FileAttachment {
  return {
    id,
    workspaceId: wsId,
    name,
    mimeType: 'image/png',
    kind: 'image',
    sizeBytes: 128,
    localPath: `/tmp/attachments/${id}`,
    assetUrl: `/api/attachments/${id}/raw`,
  };
}

function makeWorkflowRun(id: string, wsId: string): WorkflowRun {
  return {
    id,
    workspaceId: wsId,
    templateId: 'wf_tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `Workflow ${id}`,
    goal: 'test goal',
    status: 'running',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 200,
    updatedAt: 200,
    completedAt: null,
  };
}

function makeImageFile(name: string): File {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type: 'image/png' });
}

function makeTurn(id: string, sessionId: string, seq = 1) {
  return {
    id,
    sessionId,
    seq,
    provider: 'codex' as const,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    userText: 'hello',
    userAttachments: [],
    status: 'completed' as const,
    items: [],
    createdAt: 100,
    startedAt: 100,
    completedAt: 101,
  };
}

describe('composerAttachmentsSlice & lifecycle cleanup', () => {
  const dirtyLruDetails: DirtyLruConflictDetails = {
    maxWorktrees: 15,
    dirtyCandidates: [
      {
        workspaceId: 'ws_old',
        title: 'Old',
        lastUsedAt: 50,
        dirtyFiles: [],
        unreferencedCommits: 1,
      },
    ],
  };

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      activeWorkspaceId: null,
      activeSessionIdByWorkspace: {},
      draftTabByWorkspace: {},
      composerTextBySessionKey: {},
      composerPendingAttachmentsByKey: {},
      composerRestoredAttachmentsByKey: {},
      draftWorkflowIdByComposerKey: {},
      pendingDirtyLru: null,
      workspaceCreationJob: null,
    });
  });

  function mockObjectUrls() {
    let counter = 0;
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      counter += 1;
      return `blob:mock-${counter}`;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    return { createSpy, revokeSpy };
  }

  it('adds, removes, deduplicates, clears, and revokes Object URLs per composerKey', () => {
    const { createSpy, revokeSpy } = mockObjectUrls();
    const store = useWorkbenchStore.getState();

    store.addComposerAttachments('ses_a', [makeImageFile('a1.png'), makeImageFile('a2.png')]);
    store.addComposerAttachments('ses_b', [makeImageFile('b1.png')]);
    expect(createSpy).toHaveBeenCalledTimes(3);

    const aItems = useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_a']!;
    expect(aItems).toHaveLength(2);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_b']).toHaveLength(1);

    // Removing one keeps the key with the remaining item and revokes only the removed URL
    store.removeComposerAttachment('ses_a', aItems[0]!.id);
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith(aItems[0]!.previewUrl);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_a']).toHaveLength(1);

    // Removing the last item deletes the key
    store.removeComposerAttachment('ses_a', aItems[1]!.id);
    expect(revokeSpy).toHaveBeenCalledTimes(2);
    expect('ses_a' in useWorkbenchStore.getState().composerPendingAttachmentsByKey).toBe(false);

    // Restored attachments deduplicate by id and delete key when empty
    const r1 = makeRestoredAttachment('r_1');
    const r2 = makeRestoredAttachment('r_2');
    store.addRestoredComposerAttachments('ses_a', [r1, r2]);
    store.addRestoredComposerAttachments('ses_a', [r1]);
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey['ses_a']).toEqual([
      r1,
      r2,
    ]);
    store.removeRestoredComposerAttachment('ses_a', 'r_1');
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey['ses_a']).toEqual([r2]);
    store.removeRestoredComposerAttachment('ses_a', 'r_2');
    expect('ses_a' in useWorkbenchStore.getState().composerRestoredAttachmentsByKey).toBe(false);

    // Clearing ses_b revokes its URL and leaves nothing behind
    store.clearComposerAttachments('ses_b');
    expect(revokeSpy).toHaveBeenCalledTimes(3);
    expect('ses_b' in useWorkbenchStore.getState().composerPendingAttachmentsByKey).toBe(false);
  });

  it('preserves pending and restored attachments across session and draft tab switches without revoking', async () => {
    const { revokeSpy } = mockObjectUrls();
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses1 = makeSession('ses_1', 'ws_1', 100);
    const ses2 = makeSession('ses_2', 'ws_1', 200);
    const draftKey = draftTabComposerKey('ws_1');

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockImplementation(async (_id, body) => ({
      workspace: { ...ws, activeSessionId: body.activeSessionId ?? ws.activeSessionId },
    }));

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses1, ses_2: ses2 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1', 'ses_2'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
    });

    const store = useWorkbenchStore.getState();
    store.addComposerAttachments('ses_1', [makeImageFile('ses1.png')]);
    store.addRestoredComposerAttachments('ses_1', [makeRestoredAttachment('r_ses1')]);
    await store.selectSessionTab('ws_1', 'ses_2');
    store.addComposerAttachments('ses_2', [makeImageFile('ses2.png')]);
    store.openDraftTab('ws_1');
    store.addComposerAttachments(draftKey, [makeImageFile('draft.png')]);
    await store.selectSessionTab('ws_1', 'ses_1');

    expect(revokeSpy).not.toHaveBeenCalled();
    const next = useWorkbenchStore.getState();
    expect(next.composerPendingAttachmentsByKey['ses_1']?.[0]?.name).toBe('ses1.png');
    expect(next.composerRestoredAttachmentsByKey['ses_1']?.[0]?.id).toBe('r_ses1');
    expect(next.composerPendingAttachmentsByKey['ses_2']?.[0]?.name).toBe('ses2.png');
    expect(next.composerPendingAttachmentsByKey[draftKey]?.[0]?.name).toBe('draft.png');
  });

  it('clears draft attachments on closeDraftTab, closeSessionTab others/right, and keeps unrelated keys', async () => {
    const { revokeSpy } = mockObjectUrls();
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses1 = makeSession('ses_1', 'ws_1', 100);
    const ses2 = makeSession('ses_2', 'ws_1', 200);
    const draftKey = draftTabComposerKey('ws_1');

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: ws });
    vi.spyOn(daemonClient, 'closeSession').mockResolvedValue({
      workspace: ws,
      closedSessions: [ses2],
    });

    const resetFixture = () => {
      useWorkbenchStore.setState({
        ...INITIAL_ENTITIES_STATE,
        workspacesById: { ws_1: ws },
        workspaceOrder: ['ws_1'],
        sessionsById: { ses_1: ses1, ses_2: ses2 },
        primarySessionIdsByWorkspace: { ws_1: ['ses_1', 'ses_2'] },
        activeWorkspaceId: 'ws_1',
        activeSessionIdByWorkspace: { ws_1: null },
        draftTabByWorkspace: {
          ws_1: {
            open: true,
            provider: 'codex',
            modelId: 'gpt-6.3-astra',
            thinkingLevel: 'high',
          },
        },
        composerPendingAttachmentsByKey: {},
        composerRestoredAttachmentsByKey: {},
      });
      const store = useWorkbenchStore.getState();
      store.addComposerAttachments(draftKey, [makeImageFile('draft.png')]);
      store.addRestoredComposerAttachments(draftKey, [makeRestoredAttachment('r_draft')]);
      store.addComposerAttachments('ses_1', [makeImageFile('keep.png')]);
    };

    // closeDraftTab
    resetFixture();
    useWorkbenchStore.getState().closeDraftTab('ws_1');
    expect('ws_1' in useWorkbenchStore.getState().draftTabByWorkspace).toBe(false);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_1']).toHaveLength(1);
    expect(revokeSpy).toHaveBeenCalledTimes(1);

    // closeSessionTab('others')
    resetFixture();
    await useWorkbenchStore.getState().closeSessionTab('ses_1', 'others');
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_1']).toHaveLength(1);
    expect(revokeSpy).toHaveBeenCalledTimes(2);

    // closeSessionTab('right')
    resetFixture();
    await useWorkbenchStore.getState().closeSessionTab('ses_1', 'right');
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_1']).toHaveLength(1);
    expect(revokeSpy).toHaveBeenCalledTimes(3);
  });

  it('clears draft attachments on sendNewTabMessage (direct and after dirty LRU retry)', async () => {
    const { revokeSpy } = mockObjectUrls();
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses1 = makeSession('ses_1', 'ws_1', 100);
    const sesNew = makeSession('ses_new', 'ws_1', 200);
    const draftKey = draftTabComposerKey('ws_1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: {
        ws_1: {
          open: true,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
        },
      },
    });

    const createSpy = vi
      .spyOn(daemonClient, 'createPrimarySession')
      .mockRejectedValueOnce(
        new DaemonApiError(409, 'WORKTREE_LRU_DIRTY_BLOCKED', 'Dirty LRU', dirtyLruDetails),
      )
      .mockResolvedValueOnce({
        workspace: { ...ws, activeSessionId: sesNew.id },
        session: sesNew,
        turn: makeTurn('trn_new', sesNew.id),
      })
      .mockResolvedValueOnce({
        workspace: { ...ws, activeSessionId: sesNew.id },
        session: sesNew,
        turn: makeTurn('trn_new_2', sesNew.id, 2),
      });

    useWorkbenchStore.getState().addComposerAttachments(draftKey, [makeImageFile('d1.png')]);
    useWorkbenchStore
      .getState()
      .addRestoredComposerAttachments(draftKey, [makeRestoredAttachment('rd1')]);

    // First attempt hits 409 dirty LRU -> draft attachments must remain cached
    const firstOk = await useWorkbenchStore.getState().sendNewTabMessage('ws_1', 'hi', ['rd1']);
    expect(firstOk).toBe(false);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toHaveLength(1);
    expect(revokeSpy).not.toHaveBeenCalled();

    // Retry via resolveDirtyLruByEvicting clears and revokes draft attachments
    await useWorkbenchStore.getState().resolveDirtyLruByEvicting('ws_old');
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(useWorkbenchStore.getState().composerRestoredAttachmentsByKey[draftKey]).toBeUndefined();
    expect(revokeSpy).toHaveBeenCalledTimes(1);

    // Direct send also clears draft attachments
    useWorkbenchStore.getState().addComposerAttachments(draftKey, [makeImageFile('d2.png')]);
    const directOk = await useWorkbenchStore.getState().sendNewTabMessage('ws_1', 'hi2', []);
    expect(directOk).toBe(true);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(revokeSpy).toHaveBeenCalledTimes(2);
  });

  it('clears attachments on launchWorkflowFromDraft and dirty LRU send retry', async () => {
    const { revokeSpy } = mockObjectUrls();
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses1 = makeSession('ses_1', 'ws_1', 100);
    const draftKey = draftTabComposerKey('ws_1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
      composerTextBySessionKey: { ses_1: 'retry text', [draftKey]: 'wf goal' },
    });

    useWorkbenchStore.getState().addComposerAttachments(draftKey, [makeImageFile('wf.png')]);
    vi.spyOn(workflowApi, 'createRun').mockResolvedValue({
      workspace: ws,
      run: makeWorkflowRun('wfr_1', 'ws_1'),
    });
    await useWorkbenchStore.getState().launchWorkflowFromDraft({
      workspaceId: 'ws_1',
      directoryId: null,
      templateId: 'wf_tpl_1',
      goal: 'wf goal',
      composerKey: draftKey,
      attachmentIds: ['att_wf'],
    });
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey[draftKey]).toBeUndefined();
    expect(revokeSpy).toHaveBeenCalledTimes(1);

    // Dirty LRU send retry clears both text and cached attachments
    useWorkbenchStore.getState().addComposerAttachments('ses_1', [makeImageFile('send.png')]);
    useWorkbenchStore
      .getState()
      .addRestoredComposerAttachments('ses_1', [makeRestoredAttachment('r_s1')]);
    useWorkbenchStore.getState().addComposerAttachments('ses_other', [makeImageFile('other.png')]);

    vi.spyOn(daemonClient, 'sendTurn')
      .mockRejectedValueOnce(
        new DaemonApiError(409, 'WORKTREE_LRU_DIRTY_BLOCKED', 'Dirty LRU', dirtyLruDetails),
      )
      .mockResolvedValueOnce({
        workspace: ws,
        session: ses1,
        turn: makeTurn('trn_1', 'ses_1'),
      });

    const sent = await useWorkbenchStore.getState().sendMessage('ses_1', 'retry text', ['r_s1']);
    expect(sent).toBe(false);
    expect(useWorkbenchStore.getState().composerPendingAttachmentsByKey['ses_1']).toHaveLength(1);
    expect(revokeSpy).toHaveBeenCalledTimes(1);

    await useWorkbenchStore.getState().resolveDirtyLruByEvicting('ws_old');
    const after = useWorkbenchStore.getState();
    expect(after.composerTextBySessionKey['ses_1']).toBeUndefined();
    expect(after.composerPendingAttachmentsByKey['ses_1']).toBeUndefined();
    expect(after.composerRestoredAttachmentsByKey['ses_1']).toBeUndefined();
    expect(after.composerPendingAttachmentsByKey['ses_other']).toHaveLength(1);
    expect(revokeSpy).toHaveBeenCalledTimes(2);
  });

  it('clears and revokes workspace session and draft attachments on workspace_deleted WS event', () => {
    const { revokeSpy } = mockObjectUrls();
    const ws1 = makeWorkspace('ws_1', 'ses_1');
    const ws2 = makeWorkspace('ws_2', 'ses_2');
    const ses1 = makeSession('ses_1', 'ws_1', 100);
    const ses1b = makeSession('ses_1b', 'ws_1', 150);
    const ses2 = makeSession('ses_2', 'ws_2', 200);
    const ws1DraftKey = draftTabComposerKey('ws_1');
    const ws2DraftKey = draftTabComposerKey('ws_2');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: { ses_1: ses1, ses_1b: ses1b, ses_2: ses2 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1', 'ses_1b'], ws_2: ['ses_2'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: 'ses_1', ws_2: 'ses_2' },
    });

    const store = useWorkbenchStore.getState();
    store.addComposerAttachments('ses_1', [makeImageFile('s1.png')]);
    store.addComposerAttachments('ses_1b', [makeImageFile('s1b.png')]);
    store.addComposerAttachments(ws1DraftKey, [makeImageFile('d1.png')]);
    store.addRestoredComposerAttachments('ses_1', [makeRestoredAttachment('r1', 'ws_1')]);
    store.addComposerAttachments('ses_2', [makeImageFile('s2.png')]);
    store.addComposerAttachments(ws2DraftKey, [makeImageFile('d2.png')]);

    dispatchServerWsEvent(
      { eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_1' },
      {
        set: useWorkbenchStore.setState,
        get: useWorkbenchStore.getState,
        getPinnedSessionIdsForState: () => [],
        syncSubscribedSessions: () => {},
      },
    );

    const after = useWorkbenchStore.getState();
    expect(revokeSpy).toHaveBeenCalledTimes(3);
    expect(after.composerPendingAttachmentsByKey['ses_1']).toBeUndefined();
    expect(after.composerPendingAttachmentsByKey['ses_1b']).toBeUndefined();
    expect(after.composerPendingAttachmentsByKey[ws1DraftKey]).toBeUndefined();
    expect(after.composerRestoredAttachmentsByKey['ses_1']).toBeUndefined();
    expect(after.composerPendingAttachmentsByKey['ses_2']).toHaveLength(1);
    expect(after.composerPendingAttachmentsByKey[ws2DraftKey]).toHaveLength(1);
  });
});
