import type { Session, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import * as notifyToastModule from '@/components/patterns/notifyToast';
import { selectGroupedWorkspaceTabs } from '@/features/workflows/workflowTabGrouping';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { draftTabComposerKey } from '../sessionTabsSlice';
import { resolveActiveMainSessionId } from '../storeTypes';
import { useWorkbenchStore, type WorkbenchState } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

const DRAFT_TAB = {
  open: true,
  provider: 'codex' as const,
  modelId: 'gpt-6.3-astra',
  thinkingLevel: 'high',
};

function makeWs(
  activeSessionId: string | null = 'ses_free',
  status: Workspace['status'] = 'active',
): Workspace {
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_free',
    activeSessionId,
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

function makeRun(
  id: string,
  createdAt: number,
  updatedAt = createdAt,
  overrides: Partial<WorkflowRun> = {},
): WorkflowRun {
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
    updatedAt,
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

describe('workflowTabMutations (P1-1 and P1-2 regressions)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('auto-pins preview slot on sendMessage and enqueueMessage without leaving workflow stage or peek', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: makeWs('ses_prev'),
      session: { ...preview, closedAt: undefined },
    });
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      workspace: makeWs('ses_free'),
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

    const peek = {
      rootRunId: 'wf_root_1',
      runId: 'wf_root_1',
      nodeId: 'n1',
      sessionId: 'ses_prev',
    };
    seed({
      sessionsById: { ses_prev: preview },
      workflowRunsById: { wf_root_1: r1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_root_1' },
      activeSessionIdByWorkspace: { ws_1: 'ses_free' },
      workflowPeekByWorkspace: { ws_1: peek },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().sendMessage('ses_prev', 'hi');
    await Promise.resolve();
    let s = useWorkbenchStore.getState();
    expect(reopenSpy).toHaveBeenCalledTimes(1);
    expect(s.sessionsById['ses_prev']?.closedAt).toBeUndefined();
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBeNull();
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_root_1');
    expect(s.workflowPeekByWorkspace['ws_1']).toEqual(peek);
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_free');

    reopenSpy.mockClear();
    seed({
      sessionsById: { ses_prev: preview },
      workflowRunsById: { wf_root_1: r1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_root_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_root_1' },
      activeSessionIdByWorkspace: { ws_1: 'ses_free' },
      workflowPeekByWorkspace: { ws_1: peek },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().enqueueMessage('ses_prev', 'queued');
    await Promise.resolve();
    s = useWorkbenchStore.getState();
    expect(reopenSpy).toHaveBeenCalledTimes(1);
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBeNull();
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_root_1');
    expect(s.workflowPeekByWorkspace['ws_1']).toEqual(peek);
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_free');
  });

  it('preserves active free session when pinning an inactive preview tab and activeSessionIdByWorkspace is unset', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const free = makeSes('ses_free', 50, { kind: 'primary' });
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: makeWs('ses_prev'),
      session: { ...preview, closedAt: undefined },
    });

    seed({
      workspacesById: { ws_1: makeWs('ses_free') },
      sessionsById: { ses_free: free, ses_prev: preview },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      activeSessionIdByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      workflowRunsById: { wf_root_1: r1 },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().pinWorkflowNodeTab('ws_1', 'wf_root_1', 'ses_prev');
    const s = useWorkbenchStore.getState();
    expect(s.sessionsById['ses_prev']?.closedAt).toBeUndefined();
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBeNull();
    expect(resolveActiveMainSessionId({ ...s, workspaceId: 'ws_1' })).toBe('ses_free');
  });

  it('keeps preview slot intact and shows error toast when reopenSession fails', async () => {
    const r1 = makeRun('wf_root_1', 100);
    const preview = makeSes('ses_prev', 100, {
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 500,
    });
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => '');
    vi.spyOn(daemonClient, 'reopenSession').mockRejectedValue(new Error('Reopen failed'));

    seed({
      sessionsById: { ses_prev: preview },
      workflowRunsById: { wf_root_1: r1 },
      workflowTabGroupByWorkspace: { ws_1: { wf_root_1: { previewSessionId: 'ses_prev' } } },
    });

    await useWorkbenchStore.getState().pinWorkflowNodeTab('ws_1', 'wf_root_1', 'ses_prev');
    const s = useWorkbenchStore.getState();
    expect(toastSpy).toHaveBeenCalledWith('error', 'Reopen failed');
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_root_1']?.previewSessionId).toBe('ses_prev');
    expect(s.sessionsById['ses_prev']?.closedAt).toBe(500);
  });

  it('closes pinned child sessions on single group close and closes degraded hasChildren zombie groups', async () => {
    const wf1 = makeRun('wf_1', 100);
    const wfDegraded = makeRun('wf_deg', 200, 200, { tabOpen: false });
    const n1 = makeSes('ses_n1', 100, { workflowNodeRunId: 'wf_1:n1' });
    const nDeg = makeSes('ses_ndeg', 200, { workflowNodeRunId: 'wf_deg:n1' });

    const patchTabSpy = vi.spyOn(workflowApi, 'patchRunTab').mockImplementation(async (id) => ({
      run: { ...wf1, id, tabOpen: false, updatedAt: 900 },
    }));
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockImplementation(async (sid) => ({
      workspace: makeWs(null),
      closedSessions: [{ ...(sid === 'ses_n1' ? n1 : nDeg), closedAt: 900 }],
    }));

    seed({
      sessionsById: { ses_n1: n1, ses_ndeg: nDeg },
      workflowRunsById: { wf_1: wf1, wf_deg: wfDegraded },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
    });

    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'single');
    expect(patchTabSpy).toHaveBeenCalledWith('wf_1', { open: false });
    expect(closeSpy).toHaveBeenCalledWith('ses_n1', { scope: 'single' });

    let s = useWorkbenchStore.getState();
    let grouped = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: s.sessionsById,
      primarySessionIds: s.primarySessionIdsByWorkspace['ws_1'],
      workflowRunsById: s.workflowRunsById,
      openWorkflowRunIds: s.openWorkflowRunTabsByWorkspace['ws_1'],
      workflowTabGroupByRoot: s.workflowTabGroupByWorkspace['ws_1'],
      activeWorkflowRunId: s.activeWorkflowRunIdByWorkspace['ws_1'] ?? null,
      activeMainSessionId: resolveActiveMainSessionId({ ...s, workspaceId: 'ws_1' }),
    });
    expect(grouped.workflowGroups.map((g) => g.rootRun.id)).toEqual(['wf_deg']);

    patchTabSpy.mockClear();
    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_deg', 'single');
    expect(patchTabSpy).not.toHaveBeenCalled();
    expect(closeSpy).toHaveBeenCalledWith('ses_ndeg', { scope: 'single' });

    s = useWorkbenchStore.getState();
    grouped = selectGroupedWorkspaceTabs({
      workspaceId: 'ws_1',
      sessionsById: s.sessionsById,
      primarySessionIds: s.primarySessionIdsByWorkspace['ws_1'],
      workflowRunsById: s.workflowRunsById,
      openWorkflowRunIds: s.openWorkflowRunTabsByWorkspace['ws_1'],
      workflowTabGroupByRoot: s.workflowTabGroupByWorkspace['ws_1'],
      activeWorkflowRunId: s.activeWorkflowRunIdByWorkspace['ws_1'] ?? null,
      activeMainSessionId: resolveActiveMainSessionId({ ...s, workspaceId: 'ws_1' }),
    });
    expect(grouped.workflowGroups).toEqual([]);
  });

  it('closes right and others strictly in visual createdAt order while preserving kept group child tabs', async () => {
    // Visual order (createdAt ASC): wf_a, wf_b, wf_c
    // updatedAt DESC order (openWorkflowRunTabsByWorkspace): wf_b, wf_c, wf_a
    const wfA = makeRun('wf_a', 100, 100);
    const wfB = makeRun('wf_b', 200, 300);
    const wfC = makeRun('wf_c', 300, 200);
    const sesFree = makeSes('ses_free', 50, { kind: 'primary' });
    const sesA = makeSes('ses_a', 110, { workflowNodeRunId: 'wf_a:n1' });
    const sesB = makeSes('ses_b', 210, { workflowNodeRunId: 'wf_b:n1' });
    const sesC = makeSes('ses_c', 310, { workflowNodeRunId: 'wf_c:n1' });
    const allById = { ses_free: sesFree, ses_a: sesA, ses_b: sesB, ses_c: sesC };

    vi.spyOn(workflowApi, 'patchRunTab').mockImplementation(async (id) => ({
      run: {
        ...(id === 'wf_a' ? wfA : id === 'wf_b' ? wfB : wfC),
        tabOpen: false,
        updatedAt: 900,
      },
    }));
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockImplementation(async (sid) => ({
      workspace: makeWs(null),
      closedSessions: [{ ...allById[sid as keyof typeof allById], closedAt: 900 }],
    }));

    seed({
      sessionsById: allById,
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      workflowRunsById: { wf_a: wfA, wf_b: wfB, wf_c: wfC },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_b', 'wf_c', 'wf_a'] },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      activeSessionIdByWorkspace: { ws_1: 'ses_a' },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
      composerTextBySessionKey: { [draftTabComposerKey('ws_1')]: 'draft' },
    });

    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_b', 'right');
    expect(closeSpy.mock.calls).toEqual([
      ['ses_c', { scope: 'single' }],
      ['ses_free', { scope: 'single' }],
    ]);
    let s = useWorkbenchStore.getState();
    expect(s.sessionsById['ses_a']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_b']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_c']?.closedAt).toBe(900);
    expect(s.sessionsById['ses_free']?.closedAt).toBe(900);
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_a');

    closeSpy.mockClear();
    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_b', 'others');
    expect(closeSpy.mock.calls).toEqual([['ses_a', { scope: 'single' }]]);
    s = useWorkbenchStore.getState();
    expect(s.sessionsById['ses_b']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_a']?.closedAt).toBe(900);
    expect(s.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_b');
  });

  it('closes only visually-right free sessions on closeSessionTab(right) without touching newer pinned workflow nodes', async () => {
    const wfLeft = makeRun('wf_left', 100);
    const nodeNewer = makeSes('ses_node_newer', 500, { workflowNodeRunId: 'wf_left:n1' });
    const freeLeft = makeSes('ses_free_1', 100, { kind: 'primary' });
    const freeMid = makeSes('ses_free_2', 200, { kind: 'primary' });
    const freeRight = makeSes('ses_free_3', 300, { kind: 'primary' });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockImplementation(async (sid) => ({
      workspace: makeWs('ses_free_2'),
      closedSessions: [{ ...freeRight, id: sid, closedAt: 900 }],
    }));

    seed({
      sessionsById: {
        ses_node_newer: nodeNewer,
        ses_free_1: freeLeft,
        ses_free_2: freeMid,
        ses_free_3: freeRight,
      },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free_1', 'ses_free_2', 'ses_free_3'] },
      workflowRunsById: { wf_left: wfLeft },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_left'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_free_3' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
    });

    await useWorkbenchStore.getState().closeSessionTab('ses_free_2', 'right');
    expect(closeSpy.mock.calls).toEqual([['ses_free_3', { scope: 'single' }]]);
    const s = useWorkbenchStore.getState();
    expect(s.sessionsById['ses_node_newer']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_free_1']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_free_2']?.closedAt).toBeUndefined();
    expect(s.sessionsById['ses_free_3']?.closedAt).toBe(900);
    expect(s.draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_free_2');

    // When no free sessions lie to the right, closeSession is not called at all
    closeSpy.mockClear();
    seed({
      sessionsById: { ses_node_newer: nodeNewer, ses_free_1: freeLeft },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free_1'] },
      workflowRunsById: { wf_left: wfLeft },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_left'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_free_1' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
    });
    await useWorkbenchStore.getState().closeSessionTab('ses_free_1', 'right');
    expect(closeSpy).not.toHaveBeenCalled();
    expect(useWorkbenchStore.getState().sessionsById['ses_node_newer']?.closedAt).toBeUndefined();
    expect(useWorkbenchStore.getState().draftTabByWorkspace['ws_1']).toBeUndefined();
  });

  it('clears previewSlot on degraded tabOpen:false groups during closeSessionTab(others)', async () => {
    const wfOpen = makeRun('wf_open', 100);
    const wfDegraded = makeRun('wf_deg', 200, 200, { tabOpen: false });
    const free = makeSes('ses_free', 50, { kind: 'primary' });
    const degPrev = makeSes('ses_deg_prev', 250, {
      workflowNodeRunId: 'wf_deg:n1',
      closedAt: 400,
    });
    const patchTabSpy = vi.spyOn(workflowApi, 'patchRunTab').mockResolvedValue({
      run: { ...wfOpen, tabOpen: false, updatedAt: 900 },
    });
    vi.spyOn(daemonClient, 'closeSession').mockResolvedValue({
      workspace: makeWs('ses_free'),
      closedSessions: [],
    });

    seed({
      sessionsById: { ses_free: free, ses_deg_prev: degPrev },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      workflowRunsById: { wf_open: wfOpen, wf_deg: wfDegraded },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_open'] },
      workflowTabGroupByWorkspace: { ws_1: { wf_deg: { previewSessionId: 'ses_deg_prev' } } },
      activeSessionIdByWorkspace: { ws_1: 'ses_deg_prev' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
    });

    await useWorkbenchStore.getState().closeSessionTab('ses_free', 'others');
    expect(patchTabSpy).toHaveBeenCalledWith('wf_open', { open: false });
    expect(patchTabSpy).not.toHaveBeenCalledWith('wf_deg', { open: false });
    const s = useWorkbenchStore.getState();
    expect(s.workflowTabGroupByWorkspace['ws_1']?.['wf_deg']?.previewSessionId).toBeNull();
    expect(s.openWorkflowRunTabsByWorkspace['ws_1']).toBeUndefined();
    expect(s.activeSessionIdByWorkspace['ws_1']).toBe('ses_free');
  });
});
