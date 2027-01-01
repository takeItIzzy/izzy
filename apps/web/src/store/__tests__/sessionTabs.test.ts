import type { DirtyLruConflictDetails, Session, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DaemonApiError, daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE, reduceBootstrap, reduceServerWsEvent } from '../entitiesSlice';
import { draftTabComposerKey } from '../sessionTabsSlice';
import { resolveActiveMainSessionId } from '../storeTypes';
import { useWorkbenchStore } from '../useWorkbenchStore';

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

function makePrimarySession(
  id: string,
  wsId: string,
  openedAt: number,
  closedAt?: number,
): Session {
  return {
    id,
    workspaceId: wsId,
    kind: 'primary',
    title: `Tab ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt,
    ...(closedAt !== undefined ? { closedAt } : {}),
    createdAt: openedAt,
    updatedAt: openedAt,
  };
}

describe('Multi-session store tabs, secondary indexes, and lazy tab creation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maintains ordered primarySessionIdsByWorkspace and sideSessionIdsByParent indexes incrementally', () => {
    const bootState = reduceBootstrap(INITIAL_ENTITIES_STATE, {
      directories: [],
      workspaces: [makeWorkspace('ws_1', 'ses_2')],
      sessions: [
        makePrimarySession('ses_2', 'ws_1', 200),
        makePrimarySession('ses_1', 'ws_1', 100),
        {
          ...makePrimarySession('ses_side_old', 'ws_1', 150),
          kind: 'side',
          parentSessionId: 'ses_2',
          updatedAt: 150,
        },
        {
          ...makePrimarySession('ses_side_new', 'ws_1', 300),
          kind: 'side',
          parentSessionId: 'ses_2',
          updatedAt: 400,
        },
      ],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    });

    expect(bootState.primarySessionIdsByWorkspace['ws_1']).toEqual(['ses_1', 'ses_2']);
    expect(bootState.sideSessionIdsByParent['ses_2']).toEqual(['ses_side_new', 'ses_side_old']);

    // Batch update re-sorts openedAt order cleanly
    const updated = reduceServerWsEvent(
      bootState,
      {
        eventSeq: 5,
        type: 'sessions_batch_updated',
        sessions: [makePrimarySession('ses_1', 'ws_1', 500)],
      },
      'ses_2',
    );
    expect(updated.primarySessionIdsByWorkspace['ws_1']).toEqual(['ses_2', 'ses_1']);
  });

  it('preserves ephemeral draft tab text & unlocked model across tab switches and materializes lazily on send', async () => {
    const ws = makeWorkspace('ws_1', 'ses_1');
    const ses1 = makePrimarySession('ses_1', 'ws_1', 100);
    const ses2 = makePrimarySession('ses_2', 'ws_1', 500);

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: { ...ws, activeSessionId: 'ses_1' },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: {},
      draftTabByWorkspace: {},
      composerTextBySessionKey: {},
    });

    // Open draft tab, type unsent text, and pick unlocked model
    useWorkbenchStore.getState().openDraftTab('ws_1');
    useWorkbenchStore.getState().setComposerText(draftTabComposerKey('ws_1'), 'draft prompt');
    useWorkbenchStore
      .getState()
      .setDraftTabModel('ws_1', 'antigravity', 'gemini-2.5-flash', 'medium');

    // Switch back to Tab 1 -> draft tab remains open with preserved text & model
    await useWorkbenchStore.getState().selectSessionTab('ws_1', 'ses_1');
    let s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']?.open).toBe(true);
    expect(s.draftTabByWorkspace['ws_1']?.modelId).toBe('gemini-2.5-flash');
    expect(s.composerTextBySessionKey[draftTabComposerKey('ws_1')]).toBe('draft prompt');

    // Re-focus draft tab and send -> handles 409 dirty LRU retry and materializes Tab 2
    useWorkbenchStore.getState().openDraftTab('ws_1');
    const lruDetails: DirtyLruConflictDetails = {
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
    const createSpy = vi
      .spyOn(daemonClient, 'createPrimarySession')
      .mockRejectedValueOnce(
        new DaemonApiError(409, 'WORKTREE_LRU_DIRTY_BLOCKED', 'Dirty LRU', lruDetails),
      )
      .mockResolvedValueOnce({
        workspace: { ...ws, activeSessionId: ses2.id },
        session: ses2,
        turn: {
          id: 'trn_2',
          sessionId: ses2.id,
          seq: 1,
          userText: 'draft prompt',
          userAttachments: [],
          provider: 'antigravity',
          modelId: 'gemini-2.5-flash',
          thinkingLevel: 'medium',
          status: 'running',
          items: [],
          createdAt: 500,
        },
      });

    const firstTry = await useWorkbenchStore.getState().sendNewTabMessage('ws_1', 'draft prompt');
    expect(firstTry).toBe(false);
    expect(useWorkbenchStore.getState().pendingDirtyLru?.action.kind).toBe('create-primary');

    await useWorkbenchStore.getState().resolveDirtyLruByEvicting('ws_old');
    expect(createSpy).toHaveBeenCalledTimes(2);
    expect(createSpy).toHaveBeenLastCalledWith(
      'ws_1',
      expect.objectContaining({
        provider: 'antigravity',
        modelId: 'gemini-2.5-flash',
        text: 'draft prompt',
        forceEvictWorkspaceId: 'ws_old',
      }),
    );

    s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe(ses2.id);
    expect(s.pendingDirtyLru).toBeNull();
  });

  it('tracks unread green dots per session so visiting Tab 1 preserves Tab 2 unread state until Tab 2 is selected', async () => {
    const ws1 = makeWorkspace('ws_1', 'ses_1');
    const ws2 = makeWorkspace('ws_2', 'ses_3');
    const ses1 = makePrimarySession('ses_1', 'ws_1', 100);
    const ses2 = makePrimarySession('ses_2', 'ws_1', 200);
    const ses3 = makePrimarySession('ses_3', 'ws_2', 100);

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws1 });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: { ...ws1, activeSessionId: 'ses_2' },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: { ses_1: ses1, ses_2: ses2, ses_3: ses3 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1', 'ses_2'], ws_2: ['ses_3'] },
      activeWorkspaceId: 'ws_2',
      activeSessionIdByWorkspace: { ws_1: 'ses_1', ws_2: 'ses_3' },
      unreadCompletedSessionIds: { ses_2: true },
    });

    // Switching into ws_1 on Tab 1 must NOT clear Tab 2 unread badge
    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    expect(useWorkbenchStore.getState().unreadCompletedSessionIds['ses_2']).toBe(true);

    // Selecting Tab 2 clears only Tab 2's unread badge
    await useWorkbenchStore.getState().selectSessionTab('ws_1', 'ses_2');
    expect(useWorkbenchStore.getState().unreadCompletedSessionIds['ses_2']).toBeUndefined();
    expect(
      resolveActiveMainSessionId({
        workspaceId: 'ws_1',
        workspacesById: useWorkbenchStore.getState().workspacesById,
        sessionsById: useWorkbenchStore.getState().sessionsById,
        primarySessionIdsByWorkspace: useWorkbenchStore.getState().primarySessionIdsByWorkspace,
        activeSessionIdByWorkspace: useWorkbenchStore.getState().activeSessionIdByWorkspace,
      }),
    ).toBe('ses_2');
  });
});

function makeWorkflowRun(id: string, wsId: string, updatedAt: number): WorkflowRun {
  return {
    id,
    workspaceId: wsId,
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `Workflow ${id}`,
    goal: '',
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
    createdAt: updatedAt,
    updatedAt,
    completedAt: null,
  };
}

describe('closeDraftTab fallback with workflow tabs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('closes active draft tab, clears draft state, and falls back to rightmost open workflow_node session', async () => {
    const ws = makeWorkspace('ws_1', null);
    const nodeOld: Session = {
      ...makePrimarySession('ses_node_old', 'ws_1', 100),
      kind: 'workflow_node',
    };
    const nodeNew: Session = {
      ...makePrimarySession('ses_node_new', 'ws_1', 300),
      kind: 'workflow_node',
    };
    const composerKey = draftTabComposerKey('ws_1');

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: { ...ws, activeSessionId: nodeNew.id },
    });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { [nodeNew.id]: nodeNew, [nodeOld.id]: nodeOld },
      primarySessionIdsByWorkspace: {},
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: null },
      workflowRunsById: {},
      openWorkflowRunTabsByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: {
        ws_1: { open: true, provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      },
      composerTextBySessionKey: { [composerKey]: 'unsent draft' },
      draftWorkflowIdByComposerKey: { [composerKey]: 'tpl_1' },
    });

    useWorkbenchStore.getState().closeDraftTab('ws_1');
    await Promise.resolve();

    const s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.composerTextBySessionKey[composerKey]).toBeUndefined();
    expect(s.draftWorkflowIdByComposerKey[composerKey]).toBeUndefined();
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe(nodeNew.id);
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
  });

  it('closes active draft tab and falls back to rightmost open workflow run tab when no sessions are open', () => {
    const ws = makeWorkspace('ws_1', null);
    const run1 = makeWorkflowRun('wf_1', 'ws_1', 100);
    const run2 = makeWorkflowRun('wf_2', 'ws_1', 200);
    const composerKey = draftTabComposerKey('ws_1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: null },
      workflowRunsById: { wf_1: run1, wf_2: run2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: {
        ws_1: { open: true, provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      },
      composerTextBySessionKey: { [composerKey]: 'unsent' },
      draftWorkflowIdByComposerKey: { [composerKey]: 'tpl_1' },
    });

    useWorkbenchStore.getState().closeDraftTab('ws_1');

    const s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.composerTextBySessionKey[composerKey]).toBeUndefined();
    expect(s.draftWorkflowIdByComposerKey[composerKey]).toBeUndefined();
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_2');
    expect(s.activeSessionIdByWorkspace['ws_1']).toBeNull();
  });

  it('closes inactive draft tab while a workflow run tab is active without switching focus', () => {
    const ws = makeWorkspace('ws_1', null);
    const run1 = makeWorkflowRun('wf_1', 'ws_1', 100);
    const ses1 = makePrimarySession('ses_1', 'ws_1', 200);
    const composerKey = draftTabComposerKey('ws_1');
    const listTurnsSpy = vi.spyOn(daemonClient, 'listTurns');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_1: ses1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: null },
      workflowRunsById: { wf_1: run1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      draftTabByWorkspace: {
        ws_1: { open: true, provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      },
      composerTextBySessionKey: { [composerKey]: 'unsent' },
      draftWorkflowIdByComposerKey: { [composerKey]: 'tpl_1' },
    });

    useWorkbenchStore.getState().closeDraftTab('ws_1');

    const s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.composerTextBySessionKey[composerKey]).toBeUndefined();
    expect(s.draftWorkflowIdByComposerKey[composerKey]).toBeUndefined();
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
    expect(s.activeSessionIdByWorkspace['ws_1']).toBeNull();
    expect(listTurnsSpy).not.toHaveBeenCalled();
  });

  it('keeps draft tab open when there are no open primary, workflow_node, or workflow run tabs', () => {
    const ws = makeWorkspace('ws_1', null);
    const closedPrimary = makePrimarySession('ses_closed', 'ws_1', 100, 200);
    const composerKey = draftTabComposerKey('ws_1');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { [closedPrimary.id]: closedPrimary },
      primarySessionIdsByWorkspace: { ws_1: [closedPrimary.id] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: null },
      workflowRunsById: {},
      openWorkflowRunTabsByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: {
        ws_1: { open: true, provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
      },
      composerTextBySessionKey: { [composerKey]: 'keep me' },
      draftWorkflowIdByComposerKey: { [composerKey]: 'tpl_1' },
    });

    useWorkbenchStore.getState().closeDraftTab('ws_1');

    const s = useWorkbenchStore.getState();
    expect(s.draftTabByWorkspace['ws_1']?.open).toBe(true);
    expect(s.composerTextBySessionKey[composerKey]).toBe('keep me');
    expect(s.draftWorkflowIdByComposerKey[composerKey]).toBe('tpl_1');
  });

  it('emits collapse fission signal and clears workflow peek when switching to free or draft tab', async () => {
    const ws = makeWorkspace('ws_1', null);
    const run1 = makeWorkflowRun('wf_1', 'ws_1', 100);
    const nodeSes: Session = {
      ...makePrimarySession('ses_node', 'ws_1', 100),
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:n1',
    };
    const freeSes = makePrimarySession('ses_free', 'ws_1', 200);
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: ws });

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { [nodeSes.id]: nodeSes, [freeSes.id]: freeSes },
      primarySessionIdsByWorkspace: { ws_1: [freeSes.id] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: nodeSes.id },
      workflowRunsById: { [run1.id]: run1 },
      openWorkflowRunTabsByWorkspace: { ws_1: [run1.id] },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wf_1', runId: 'wf_1', nodeId: 'n1', sessionId: nodeSes.id },
      },
      tabFissionSignal: null,
    });

    await useWorkbenchStore.getState().selectSessionTab('ws_1', freeSes.id);
    let s = useWorkbenchStore.getState();
    expect(s.workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(s.tabFissionSignal?.collapse).toEqual({
      rootRunId: 'wf_1',
      label: nodeSes.title,
    });
    const firstNonce = s.tabFissionSignal?.nonce ?? 0;

    useWorkbenchStore.setState({
      activeSessionIdByWorkspace: { ws_1: nodeSes.id },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wf_1', runId: 'wf_1', nodeId: 'n1', sessionId: nodeSes.id },
      },
    });
    useWorkbenchStore.getState().openDraftTab('ws_1');
    s = useWorkbenchStore.getState();
    expect(s.workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(s.tabFissionSignal?.collapse?.rootRunId).toBe('wf_1');
    expect(s.tabFissionSignal?.nonce).toBeGreaterThan(firstNonce);
  });
});
