import type { Session, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { resolveActiveMainSessionId } from '../storeTypes';
import { useWorkbenchStore, type WorkbenchState } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

function makeWs(status: Workspace['status'] = 'active'): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_free',
    activeSessionId: 'ses_free',
    title: 'WS',
    kind: 'scratch',
    status,
    sourcePath: '/tmp/ws_1',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeRun(id: string, createdAt: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: `Run ${id}`,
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
    createdAt,
    updatedAt: createdAt,
    completedAt: null,
    ...overrides,
  };
}

function makeSes(id: string, openedAt: number, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'workflow_node',
    title: `Node ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt,
    createdAt: openedAt,
    updatedAt: openedAt,
    ...overrides,
  };
}

const seed = (patch: Partial<WorkbenchState>) =>
  useWorkbenchStore.setState({
    ...INITIAL_ENTITIES_STATE,
    ...INITIAL_WORKFLOW_STORE_STATE,
    workspacesById: { ws_1: makeWs() },
    workspaceOrder: ['ws_1'],
    activeWorkspaceId: 'ws_1',
    ...patch,
  });

describe('workflowUxActions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('opens and closes node peek while syncing stack depth and rememberedRunStackByRoot', () => {
    const r1 = makeRun('wf_root_1', 100);
    const child = makeRun('wf_child', 110, { parentRunId: 'wf_root_1', depth: 1 });
    const r2 = makeRun('wf_root_2', 200);
    const s2 = makeSes('ses_r2', 100, { workflowNodeRunId: 'wf_root_2:n1' });

    seed({
      sessionsById: { [s2.id]: s2 },
      workflowRunsById: { [r1.id]: r1, [child.id]: child, [r2.id]: r2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1', 'wf_root_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_root_2' },
      workflowRunStackByWorkspace: { ws_1: ['wf_root_2'] },
    });

    useWorkbenchStore.getState().openWorkflowNodePeek('ws_1', {
      rootRunId: 'wf_root_1',
      runId: 'wf_child',
      nodeId: 'n1',
      sessionId: 'ses_c1',
    });

    let s = useWorkbenchStore.getState();
    expect(s.workflowPeekByWorkspace['ws_1']).toEqual({
      rootRunId: 'wf_root_1',
      runId: 'wf_child',
      nodeId: 'n1',
      sessionId: 'ses_c1',
    });
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_root_1');
    expect(s.workflowRunStackByWorkspace['ws_1']).toEqual(['wf_root_1', 'wf_child']);
    expect(s.rememberedRunStackByRoot['wf_root_1']).toEqual(['wf_root_1', 'wf_child']);
    expect(s.tabFissionSignal?.collapse?.rootRunId).toBe('wf_root_2');

    useWorkbenchStore.getState().closeWorkflowNodePeek('ws_1');
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();
  });

  it('previews unpinned node sessions without reopening, resolves active main session, and splits', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const r2 = makeRun('wf_root_2', 200);
    const unpinned = makeSes('ses_unpinned', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    const pinnedR2 = makeSes('ses_r2', 100, { workflowNodeRunId: 'wf_root_2:n1' });

    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession');
    const turnsSpy = vi
      .spyOn(daemonClient, 'listTurns')
      .mockResolvedValue({ turns: [], hasMore: false });
    const annsSpy = vi
      .spyOn(daemonClient, 'listAnnotations')
      .mockResolvedValue({ annotations: [] });

    seed({
      sessionsById: { [unpinned.id]: unpinned, [pinnedR2.id]: pinnedR2 },
      workflowRunsById: { [r1.id]: r1, [r2.id]: r2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1', 'wf_root_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_root_2' },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wf_root_2', runId: 'wf_root_2', nodeId: 'n1', sessionId: 'ses_r2' },
      },
    });

    useWorkbenchStore.getState().openWorkflowNodeSessionPreview('ses_unpinned');
    await Promise.resolve();

    const s = useWorkbenchStore.getState();
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(turnsSpy).toHaveBeenCalledWith(
      'ses_unpinned',
      undefined,
      expect.any(Number),
      expect.objectContaining({ mode: 'summary' }),
    );
    expect(annsSpy).toHaveBeenCalledWith('ses_unpinned');
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBe(
      'ses_unpinned',
    );
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
    expect(s.workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(s.tabFissionSignal?.expand).toEqual({
      rootRunId: 'wf_root_1',
      kind: 'split',
      targetSessionId: 'ses_unpinned',
    });
    expect(s.tabFissionSignal?.collapse?.rootRunId).toBe('wf_root_2');
    expect(resolveActiveMainSessionId({ ...s, workspaceId: 'ws_1' })).toBe('ses_unpinned');
  });

  it('selects already pinned node sessions via selectSessionTab and emits expand fission signal', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const pinned = makeSes('ses_pinned', 100, { workflowNodeRunId: 'wf_root_1:n1' });
    const free = makeSes('ses_free', 50, { kind: 'primary' });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: makeWs() });

    seed({
      sessionsById: { [pinned.id]: pinned, [free.id]: free },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      workflowRunsById: { [r1.id]: r1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_free' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
    });

    useWorkbenchStore.getState().openWorkflowNodeSessionPreview('ses_pinned');
    await Promise.resolve();

    const s = useWorkbenchStore.getState();
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBeUndefined();
    expect(s.tabFissionSignal?.expand).toEqual({
      rootRunId: 'wf_root_1',
      kind: 'expand',
      targetSessionId: 'ses_pinned',
    });
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_pinned');
  });

  it('pins preview node tab on explicit pin and guards archived workspaces', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: makeWs(),
      session: { ...preview, closedAt: undefined },
    });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    seed({
      sessionsById: { [preview.id]: preview },
      workflowRunsById: { [r1.id]: r1 },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().pinWorkflowNodeTab('ws_1', 'wf_root_1', 'ses_prev');
    expect(reopenSpy).toHaveBeenCalledWith('ses_prev');
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']
        ?.previewSessionId,
    ).toBeNull();
    expect(useWorkbenchStore.getState().sessionsById['ses_prev']?.closedAt).toBeUndefined();

    reopenSpy.mockClear();
    seed({
      workspacesById: { ws_1: makeWs('archived') },
      sessionsById: { [preview.id]: preview },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });
    await useWorkbenchStore.getState().pinWorkflowNodeTab('ws_1', 'wf_root_1', 'ses_prev');
    expect(reopenSpy).not.toHaveBeenCalled();
  });

  it('auto-pins preview slot on successful sendMessage and enqueueMessage', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: makeWs(),
      session: { ...preview, closedAt: undefined },
    });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      workspace: makeWs(),
      session: { ...preview, turnCount: 2 },
      turn: {
        id: 't1',
        sessionId: 'ses_prev',
        seq: 1,
        userText: 'hi',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 100,
      },
    });
    vi.spyOn(daemonClient, 'enqueueMessage').mockResolvedValue({
      sessionId: 'ses_prev',
      batches: [],
      paused: false,
    });

    seed({
      sessionsById: { [preview.id]: preview },
      workflowRunsById: { [r1.id]: r1 },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().sendMessage('ses_prev', 'hi');
    await Promise.resolve();
    expect(reopenSpy).toHaveBeenCalledTimes(1);
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']
        ?.previewSessionId,
    ).toBeNull();

    reopenSpy.mockClear();
    seed({
      sessionsById: { [preview.id]: preview },
      workflowRunsById: { [r1.id]: r1 },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });
    await useWorkbenchStore.getState().enqueueMessage('ses_prev', 'queued hi');
    await Promise.resolve();
    expect(reopenSpy).toHaveBeenCalledTimes(1);
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']
        ?.previewSessionId,
    ).toBeNull();
  });

  it('closes unpinned preview without closeSession and returns to remembered root depth', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const child = makeRun('wf_child', 110, { parentRunId: 'wf_root_1', depth: 1 });
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_child:n1',
      closedAt: 500,
    });
    const closeSpy = vi.spyOn(daemonClient, 'closeSession');

    seed({
      sessionsById: { [preview.id]: preview },
      workflowRunsById: { [r1.id]: r1, [child.id]: child },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      activeSessionIdByWorkspace: { ws_1: 'ses_prev' },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
      rememberedRunStackByRoot: { wf_root_1: ['wf_root_1', 'wf_child'] },
    });

    await useWorkbenchStore.getState().closeWorkflowNodeGroupTab('ws_1', 'wf_root_1', 'ses_prev');
    expect(closeSpy).not.toHaveBeenCalled();
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']
        ?.previewSessionId,
    ).toBeNull();
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_root_1');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wf_root_1',
      'wf_child',
    ]);
  });

  it('closes pinned node tab via closeSession and falls back to open root or sibling in degraded temp group', async () => {
    const rootClosed = makeRun('wf_closed', 100, { tabOpen: false });
    const s1 = makeSes('ses_1', 100, { workflowNodeRunId: 'wf_closed:n1' });
    const s2 = makeSes('ses_2', 200, { workflowNodeRunId: 'wf_closed:n2' });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({ workspace: makeWs() });
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockResolvedValue({
      workspace: { ...makeWs(), activeSessionId: null },
      closedSessions: [{ ...s2, closedAt: 900 }],
    });

    seed({
      sessionsById: { [s1.id]: s1, [s2.id]: s2 },
      workflowRunsById: { [rootClosed.id]: rootClosed },
      activeSessionIdByWorkspace: { ws_1: 'ses_2' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
    });

    await useWorkbenchStore.getState().closeWorkflowNodeGroupTab('ws_1', 'wf_closed', 'ses_2');
    expect(closeSpy).toHaveBeenCalledWith('ses_2', { scope: 'single' });
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_1');
  });

  it('restores rememberedRunStackByRoot on root switch, prunes missing child, and updates on navigate', () => {
    const r1 = makeRun('wf_1', 100);
    const child = makeRun('wf_1_c', 110, { parentRunId: 'wf_1', depth: 1 });
    const r2 = makeRun('wf_2', 200);
    vi.spyOn(workflowApi, 'patchRunTab').mockResolvedValue({ run: r1 });

    seed({
      workflowRunsById: { [r1.id]: r1, [child.id]: child, [r2.id]: r2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      workflowRunStackByWorkspace: { ws_1: ['wf_1'] },
    });

    useWorkbenchStore.getState().drillIntoWorkflowRun('ws_1', 'wf_1_c');
    expect(useWorkbenchStore.getState().rememberedRunStackByRoot['wf_1']).toEqual([
      'wf_1',
      'wf_1_c',
    ]);

    useWorkbenchStore.getState().selectWorkflowRunTab('ws_1', 'wf_2');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual(['wf_2']);

    useWorkbenchStore.getState().selectWorkflowRunTab('ws_1', 'wf_1');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual([
      'wf_1',
      'wf_1_c',
    ]);

    useWorkbenchStore.getState().navigateWorkflowRunStack('ws_1', 0);
    expect(useWorkbenchStore.getState().rememberedRunStackByRoot['wf_1']).toEqual(['wf_1']);

    // Deleted child safely prunes back to root
    useWorkbenchStore.setState({
      workflowRunsById: { [r1.id]: r1, [r2.id]: r2 },
      rememberedRunStackByRoot: { wf_1: ['wf_1', 'wf_deleted_child'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_2' },
    });
    useWorkbenchStore.getState().selectWorkflowRunTab('ws_1', 'wf_1');
    expect(useWorkbenchStore.getState().workflowRunStackByWorkspace['ws_1']).toEqual(['wf_1']);
  });

  it('tracks peeked running session subscription via syncSubscribedSessions and marks turns stale on close/nav', () => {
    const r1 = makeRun('wf_root_1', 100);
    const child = makeRun('wf_child', 110, { parentRunId: 'wf_root_1', depth: 1 });
    const freeSes = makeSes('ses_free', 50, { kind: 'primary' });
    const runningNodeSes = makeSes('ses_running_peek', 120, {
      workflowNodeRunId: 'wf_child:n1',
      status: 'running',
      closedAt: 500,
    });

    seed({
      sessionsById: { [freeSes.id]: freeSes, [runningNodeSes.id]: runningNodeSes },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_free' },
      turnsBySession: { ses_running_peek: [] },
      workflowRunsById: { [r1.id]: r1, [child.id]: child },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_root_1' },
      workflowRunStackByWorkspace: { ws_1: ['wf_root_1'] },
      staleTurnsBySession: {},
    });

    useWorkbenchStore.getState().openWorkflowNodePeek('ws_1', {
      rootRunId: 'wf_root_1',
      runId: 'wf_child',
      nodeId: 'n1',
      sessionId: 'ses_running_peek',
    });
    expect(useWorkbenchStore.getState().staleTurnsBySession['ses_running_peek']).toBeUndefined();

    useWorkbenchStore.getState().closeWorkflowNodePeek('ws_1');
    expect(useWorkbenchStore.getState().staleTurnsBySession['ses_running_peek']).toBe(true);

    // Re-open peek, clear stale flag, and verify navigateWorkflowRunStack clears peek + marks stale
    useWorkbenchStore.setState({ staleTurnsBySession: {} });
    useWorkbenchStore.getState().openWorkflowNodePeek('ws_1', {
      rootRunId: 'wf_root_1',
      runId: 'wf_child',
      nodeId: 'n1',
      sessionId: 'ses_running_peek',
    });
    useWorkbenchStore.getState().navigateWorkflowRunStack('ws_1', 0);
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().staleTurnsBySession['ses_running_peek']).toBe(true);

    // Re-open peek, clear stale flag, and verify openWorkflowRunPath clears peek + marks stale
    useWorkbenchStore.setState({ staleTurnsBySession: {} });
    useWorkbenchStore.getState().openWorkflowNodePeek('ws_1', {
      rootRunId: 'wf_root_1',
      runId: 'wf_child',
      nodeId: 'n1',
      sessionId: 'ses_running_peek',
    });
    useWorkbenchStore.getState().openWorkflowRunPath('ws_1', ['wf_root_1']);
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().staleTurnsBySession['ses_running_peek']).toBe(true);
  });
});
