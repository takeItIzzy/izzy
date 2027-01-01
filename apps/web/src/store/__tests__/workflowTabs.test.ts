import type { Session, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import * as notifyToastModule from '@/components/patterns/notifyToast';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import { draftTabComposerKey } from '../sessionTabsSlice';
import { resolveActiveMainSessionId } from '../storeTypes';
import { useWorkbenchStore, type WorkbenchState } from '../useWorkbenchStore';

const DRAFT_TAB = {
  open: true,
  provider: 'codex' as const,
  modelId: 'gpt-6.3-astra',
  thinkingLevel: 'high',
};
const ws = (
  activeSessionId: string | null = null,
  status: Workspace['status'] = 'active',
): Workspace => ({
  id: 'ws_1',
  directoryId: null,
  primarySessionId: 'ws_1_s1',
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
});
const ses = (id: string, openedAt = 100): Session => ({
  id,
  workspaceId: 'ws_1',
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
});
const run = (id: string, updatedAt: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun => ({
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
  ...overrides,
});
const seed = (patch: Partial<WorkbenchState>) =>
  useWorkbenchStore.setState({
    ...INITIAL_ENTITIES_STATE,
    workspacesById: { ws_1: ws('ses_1') },
    workspaceOrder: ['ws_1'],
    activeWorkspaceId: 'ws_1',
    ...patch,
  });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  return { promise: new Promise<T>((r) => (resolve = r)), resolve };
};

describe('Workflow run rename and cross-type tab closing', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renames workflow run, ignores blank names, and toasts errors', async () => {
    const wf1 = run('wf_1', 100, { name: 'Old Name' });
    const toastSpy = vi.spyOn(notifyToastModule, 'notifyToast').mockImplementation(() => '');
    const patchSpy = vi
      .spyOn(workflowApi, 'patchRun')
      .mockResolvedValueOnce({ run: { ...wf1, name: 'New Name', updatedAt: 200 } })
      .mockRejectedValueOnce(new Error('Network down'));
    seed({
      workflowRunsById: { wf_1: wf1 },
      workflowRunIdsByWorkspace: { ws_1: ['wf_1'] },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
    });

    await useWorkbenchStore.getState().renameWorkflowRun('wf_1', '   ');
    expect(patchSpy).not.toHaveBeenCalled();

    await useWorkbenchStore.getState().renameWorkflowRun('wf_1', '  New Name  ');
    expect(patchSpy).toHaveBeenCalledWith('wf_1', { name: 'New Name' });
    expect(useWorkbenchStore.getState().workflowRunsById['wf_1']?.name).toBe('New Name');

    await useWorkbenchStore.getState().renameWorkflowRun('wf_1', 'Fail Name');
    expect(toastSpy).toHaveBeenCalledWith('error', 'Network down');
  });

  it('handles single close fallback, inactive close, and archived guard on workflow tabs', async () => {
    const wf1 = run('wf_1', 300);
    const wf2 = run('wf_2', 200);
    const patchTabSpy = vi
      .spyOn(workflowApi, 'patchRunTab')
      .mockImplementation(async (id, { open }) => ({
        run: { ...(id === 'wf_1' ? wf1 : wf2), tabOpen: open, updatedAt: 400 },
      }));
    seed({
      workflowRunsById: { wf_1: wf1, wf_2: wf2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      rightDrawerMode: 'workflow',
      workflowInspectorTarget: { type: 'node', id: 'n1' },
    });

    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_2', 'single');
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual(['wf_1']);

    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'single');
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().workflowInspectorTarget).toBeNull();

    patchTabSpy.mockClear();
    seed({
      workspacesById: { ws_1: ws(null, 'archived') },
      workflowRunsById: { wf_1: wf1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
    });
    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'single');
    expect(patchTabSpy).not.toHaveBeenCalled();
  });

  it('closes others across workflow, session, and draft tabs without parallel patchRunTab flicker', async () => {
    const wf1 = run('wf_1', 300);
    const wf2 = run('wf_2', 200);
    const wf3 = run('wf_3', 100);
    const s1 = ses('ses_1');
    const key = draftTabComposerKey('ws_1');
    const d2 = deferred<{ run: WorkflowRun }>();
    const d3 = deferred<{ run: WorkflowRun }>();
    vi.spyOn(workflowApi, 'patchRunTab').mockImplementation((id) =>
      id === 'wf_2' ? d2.promise : d3.promise,
    );
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockResolvedValue({
      workspace: ws(null),
      closedSessions: [{ ...s1, closedAt: 500 }],
    });
    seed({
      sessionsById: { ses_1: s1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      workflowRunsById: { wf_1: wf1, wf_2: wf2, wf_3: wf3 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2', 'wf_3'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
      composerTextBySessionKey: { [key]: 'draft' },
      draftWorkflowIdByComposerKey: { [key]: 'tpl_1' },
    });

    const pending = useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'others');
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual(['wf_1']);
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
    expect(useWorkbenchStore.getState().draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(useWorkbenchStore.getState().composerTextBySessionKey[key]).toBeUndefined();
    expect(closeSpy).toHaveBeenCalledWith('ses_1', { scope: 'all' });

    d3.resolve({ run: { ...wf3, tabOpen: false, updatedAt: 600 } });
    await Promise.resolve();
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual(['wf_1']);

    d2.resolve({ run: { ...wf2, tabOpen: false, updatedAt: 650 } });
    await pending;
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual(['wf_1']);
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBeNull();
  });

  it('closes right tabs across workflow, session, and draft tabs while preserving focus rules', async () => {
    const wf1 = run('wf_1', 300, { createdAt: 100 });
    const wf2 = run('wf_2', 200, { createdAt: 200 });
    const wf3 = run('wf_3', 100, { createdAt: 300 });
    const s1 = ses('ses_1');
    vi.spyOn(workflowApi, 'patchRunTab').mockImplementation(async (id) => ({
      run: { ...(id === 'wf_3' ? wf3 : wf2), tabOpen: false, updatedAt: 500 },
    }));
    const closeSpy = vi.spyOn(daemonClient, 'closeSession').mockResolvedValue({
      workspace: ws(null),
      closedSessions: [{ ...s1, closedAt: 500 }],
    });
    seed({
      sessionsById: { ses_1: s1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      workflowRunsById: { wf_1: wf1, wf_2: wf2, wf_3: wf3 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2', 'wf_3'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
    });

    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_2', 'right');
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual([
      'wf_1',
      'wf_2',
    ]);
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
    expect(useWorkbenchStore.getState().draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(closeSpy).toHaveBeenCalledWith('ses_1', { scope: 'all' });

    seed({
      sessionsById: { ses_1: s1 },
      workflowRunsById: { wf_1: wf1, wf_2: wf2 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1', 'wf_2'] },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
    });
    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'right');
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
  });

  it('unifies cross-type closeSessionTab for others, right (draft), and single fallback', async () => {
    const wf1 = run('wf_1', 300);
    const s1 = ses('ses_1');
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(workflowApi, 'patchRunTab').mockResolvedValue({
      run: { ...wf1, tabOpen: false, updatedAt: 500 },
    });
    const closeSpy = vi
      .spyOn(daemonClient, 'closeSession')
      .mockResolvedValueOnce({ workspace: ws('ses_1'), closedSessions: [] })
      .mockResolvedValueOnce({ workspace: ws(null), closedSessions: [] })
      .mockResolvedValueOnce({ workspace: ws(null), closedSessions: [{ ...s1, closedAt: 600 }] });
    const patchWsSpy = vi
      .spyOn(daemonClient, 'patchWorkspace')
      .mockResolvedValue({ workspace: ws('ses_1') });

    seed({
      sessionsById: { ses_1: s1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      workflowRunsById: { wf_1: wf1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeSessionIdByWorkspace: { ws_1: null },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
      composerTextBySessionKey: { [draftTabComposerKey('ws_1')]: 'draft' },
    });
    await useWorkbenchStore.getState().closeSessionTab('ses_1', 'others');
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toBeUndefined();
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_1');
    expect(useWorkbenchStore.getState().draftTabByWorkspace['ws_1']).toBeUndefined();

    seed({
      sessionsById: { ses_1: s1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      workflowRunsById: { wf_1: wf1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeSessionIdByWorkspace: { ws_1: null },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      draftTabByWorkspace: { ws_1: DRAFT_TAB },
    });
    await useWorkbenchStore.getState().closeSessionTab('ses_1', 'right');
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual(['wf_1']);
    expect(useWorkbenchStore.getState().draftTabByWorkspace['ws_1']).toBeUndefined();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe('ses_1');
    expect(patchWsSpy).toHaveBeenCalledWith('ws_1', { activeSessionId: 'ses_1' });

    seed({
      sessionsById: { ses_1: s1 },
      primarySessionIdsByWorkspace: { ws_1: ['ses_1'] },
      workflowRunsById: { wf_1: wf1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeSessionIdByWorkspace: { ws_1: 'ses_1' },
      activeWorkflowRunIdByWorkspace: { ws_1: null },
    });
    await useWorkbenchStore.getState().closeSessionTab('ses_1', 'single');
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBeNull();
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_1');
    expect(closeSpy).toHaveBeenCalledTimes(3);
  });

  it('reopens closed workflow run optimistically on active workspace and views read-only on archived workspace', async () => {
    const closedRun = run('wf_closed', 300, { tabOpen: false });
    const d = deferred<{ run: WorkflowRun }>();
    const patchTabSpy = vi.spyOn(workflowApi, 'patchRunTab').mockReturnValueOnce(d.promise);

    seed({
      workspacesById: { ws_1: ws(null, 'active') },
      workflowRunsById: { wf_closed: closedRun },
      workflowRunIdsByWorkspace: { ws_1: ['wf_closed'] },
      openWorkflowRunTabsByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      rightDrawerMode: 'artifacts',
    });

    useWorkbenchStore.getState().selectWorkflowRunTab('ws_1', 'wf_closed');
    expect(useWorkbenchStore.getState().workflowRunsById['wf_closed']?.tabOpen).toBe(true);
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toEqual([
      'wf_closed',
    ]);
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_closed');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(patchTabSpy).toHaveBeenCalledWith('wf_closed', { open: true });

    d.resolve({ run: { ...closedRun, tabOpen: true, updatedAt: 400 } });
    await Promise.resolve();
    expect(useWorkbenchStore.getState().workflowRunsById['wf_closed']?.tabOpen).toBe(true);

    patchTabSpy.mockClear();
    seed({
      workspacesById: { ws_1: ws(null, 'archived') },
      workflowRunsById: { wf_closed: closedRun },
      workflowRunIdsByWorkspace: { ws_1: ['wf_closed'] },
      openWorkflowRunTabsByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_1: null },
      rightDrawerMode: 'artifacts',
    });

    useWorkbenchStore.getState().selectWorkflowRunTab('ws_1', 'wf_closed');
    expect(useWorkbenchStore.getState().workflowRunsById['wf_closed']?.tabOpen).toBe(false);
    expect(useWorkbenchStore.getState().openWorkflowRunTabsByWorkspace['ws_1']).toBeUndefined();
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe('wf_closed');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(patchTabSpy).not.toHaveBeenCalled();
  });

  it('preserves activeSessionIdByWorkspace when launching or starting a workflow without landingSession', async () => {
    const s1 = ses('ses_seed');
    const startedRun = run('wf_started', 300, { status: 'running', seedSessionId: s1.id });
    vi.spyOn(workflowApi, 'startRun').mockResolvedValueOnce({ run: startedRun });
    vi.spyOn(workflowApi, 'createRun').mockResolvedValueOnce({
      run: startedRun,
      workspace: ws(s1.id),
    });

    seed({
      workspacesById: { ws_1: ws(s1.id) },
      sessionsById: { [s1.id]: s1 },
      primarySessionIdsByWorkspace: { ws_1: [s1.id] },
      activeSessionIdByWorkspace: { ws_1: s1.id },
      workflowRunsById: { [startedRun.id]: { ...startedRun, status: 'draft' } },
      openWorkflowRunTabsByWorkspace: { ws_1: [startedRun.id] },
    });
    await useWorkbenchStore.getState().startDraftWorkflowRun(startedRun.id);
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe(s1.id);
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe(startedRun.id);

    seed({
      workspacesById: { ws_1: ws(s1.id) },
      sessionsById: { [s1.id]: s1 },
      primarySessionIdsByWorkspace: { ws_1: [s1.id] },
      activeSessionIdByWorkspace: { ws_1: s1.id },
    });
    await useWorkbenchStore.getState().launchWorkflowFromDraft({
      workspaceId: 'ws_1',
      directoryId: null,
      templateId: 'tpl_1',
      goal: 'run auto',
      composerKey: draftTabComposerKey('ws_1'),
    });
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace['ws_1']).toBe(s1.id);
    expect(useWorkbenchStore.getState().activeWorkflowRunIdByWorkspace['ws_1']).toBe(startedRun.id);
  });

  it('falls back to open workflow_node sessions when primarySessionIdsByWorkspace is empty', () => {
    const adopted: Session = {
      ...ses('ses_adopted'),
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:n1',
    };
    const resolved = resolveActiveMainSessionId({
      workspaceId: 'ws_1',
      workspacesById: { ws_1: ws('ses_stale') },
      sessionsById: { [adopted.id]: adopted },
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
    });
    expect(resolved).toBe('ses_adopted');
  });

  it('clears previewSlot and peek on closeWorkflowRunTab/openWorkflowNodeSession and resolves preview sessions strictly', async () => {
    const wf1 = run('wf_1', 300);
    const closedNode: Session = {
      ...ses('ses_prev'),
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:n1',
      closedAt: 400,
    };
    const closedPrimary: Session = { ...ses('ses_primary_closed'), closedAt: 400 };
    const otherWsNode: Session = {
      ...ses('ses_other_ws'),
      workspaceId: 'ws_2',
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:n1',
      closedAt: 400,
    };

    expect(
      resolveActiveMainSessionId({
        workspaceId: 'ws_1',
        workspacesById: { ws_1: ws(null) },
        sessionsById: {
          [closedNode.id]: closedNode,
          [closedPrimary.id]: closedPrimary,
          [otherWsNode.id]: otherWsNode,
        },
        primarySessionIdsByWorkspace: { ws_1: ['ses_primary_closed'] },
        activeSessionIdByWorkspace: { ws_1: 'ses_prev' },
        workflowTabGroupByWorkspace: { ws_1: { wf_1: { previewSessionId: 'ses_prev' } } },
      }),
    ).toBe('ses_prev');

    expect(
      resolveActiveMainSessionId({
        workspaceId: 'ws_1',
        workspacesById: { ws_1: ws(null) },
        sessionsById: { [closedPrimary.id]: closedPrimary, [otherWsNode.id]: otherWsNode },
        primarySessionIdsByWorkspace: { ws_1: ['ses_primary_closed'] },
        activeSessionIdByWorkspace: { ws_1: 'ses_primary_closed' },
        workflowTabGroupByWorkspace: { ws_1: { wf_1: { previewSessionId: 'ses_primary_closed' } } },
      }),
    ).toBeNull();

    expect(
      resolveActiveMainSessionId({
        workspaceId: 'ws_1',
        workspacesById: { ws_1: ws(null) },
        sessionsById: { [otherWsNode.id]: otherWsNode },
        primarySessionIdsByWorkspace: {},
        activeSessionIdByWorkspace: { ws_1: 'ses_other_ws' },
        workflowTabGroupByWorkspace: { ws_1: { wf_1: { previewSessionId: 'ses_other_ws' } } },
      }),
    ).toBeNull();

    vi.spyOn(workflowApi, 'patchRunTab').mockResolvedValue({
      run: { ...wf1, tabOpen: false, updatedAt: 500 },
    });
    seed({
      workflowRunsById: { wf_1: wf1 },
      openWorkflowRunTabsByWorkspace: { ws_1: ['wf_1'] },
      activeWorkflowRunIdByWorkspace: { ws_1: 'wf_1' },
      workflowTabGroupByWorkspace: { ws_1: { wf_1: { previewSessionId: 'ses_prev' } } },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wf_1', runId: 'wf_1', nodeId: 'n1', sessionId: 'ses_prev' },
      },
    });
    await useWorkbenchStore.getState().closeWorkflowRunTab('ws_1', 'wf_1', 'single');
    expect(
      useWorkbenchStore.getState().workflowTabGroupByWorkspace['ws_1']?.['wf_1']?.previewSessionId,
    ).toBeNull();
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();

    vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: ws('ses_prev'),
      session: { ...closedNode, closedAt: undefined },
    });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    seed({
      sessionsById: { [closedNode.id]: closedNode },
      workflowPeekByWorkspace: {
        ws_1: { rootRunId: 'wf_1', runId: 'wf_1', nodeId: 'n1', sessionId: 'ses_prev' },
      },
    });
    useWorkbenchStore.getState().openWorkflowNodeSession('ses_prev');
    expect(useWorkbenchStore.getState().workflowPeekByWorkspace['ws_1']).toBeNull();
  });
});
