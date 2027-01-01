import type { Session, WorkflowRun, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '@/store/workflowStoreTypes';
import {
  openMobileWorkflowRunInStore,
  openMobileWorkspaceInStore,
} from '../MobileNavigationProvider';
import {
  createMobileRouterController,
  type HistoryRoutePayload,
  type MobileHistoryAdapter,
} from '../useMobileRouter';

const initialState = useWorkbenchStore.getState();

function createFakeHistory(initialUrl = 'http://localhost/') {
  const entries: Array<{ state: HistoryRoutePayload; url: string }> = [];
  let index = -1;
  const pendingPops: Array<() => void> = [];

  const adapter: MobileHistoryAdapter = {
    getState: () => entries[index]?.state,
    getHref: () => entries[index]?.url ?? initialUrl,
    replaceState: (state, url) => {
      if (index < 0) {
        entries.push({ state, url });
        index = 0;
      } else {
        entries[index] = { state, url };
      }
    },
    pushState: (state, url) => {
      entries.splice(index + 1);
      entries.push({ state, url });
      index = entries.length - 1;
    },
    back: () => {
      pendingPops.push(() => {
        if (index > 0) index -= 1;
      });
    },
    go: (delta) => {
      pendingPops.push(() => {
        index = Math.max(0, Math.min(entries.length - 1, index + delta));
      });
    },
  };

  return {
    adapter,
    entries,
    getIndex: () => index,
    getCurrentState: () => entries[index]?.state,
    getCurrentUrl: () => entries[index]?.url ?? initialUrl,
    flushNextPop: (onPopState: (raw: unknown) => void) => {
      const fn = pendingPops.shift();
      if (!fn) throw new Error('No pending pop');
      fn();
      onPopState(entries[index]?.state);
    },
  };
}

function makeWs(id = 'ws_1', activeSessionId = 'ses_free'): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: activeSessionId,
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

function makeRun(id: string, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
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
    createdAt: 1,
    updatedAt: 1,
    completedAt: null,
    ...overrides,
  };
}

function makeSession(id: string, overrides: Partial<Session> = {}): Session {
  return {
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
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  useWorkbenchStore.setState(initialState, true);
});

describe('createMobileRouterController', () => {
  it('skips redundant onChange on matching programmatic popstate', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'artifacts', workspaceId: 'ws_1' });
    onChange.mockClear();

    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith(
      { tab: 'workspaces', stack: [{ kind: 'workspace', workspaceId: 'ws_1' }] },
      true,
    );

    onChange.mockClear();
    fake.flushNextPop(ctrl.handlePopState);
    expect(onChange).not.toHaveBeenCalled();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
  });

  it('does not deadlock subsequent back gestures when an unexpected seq arrives', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'browser', workspaceId: 'ws_1' });
    ctrl.pop();
    onChange.mockClear();

    ctrl.handlePopState({
      __izzyMobileRoute: true,
      seq: 999,
      route: { tab: 'workspaces', stack: [{ kind: 'workspace', workspaceId: 'ws_other' }] },
    });
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_other' }]);
    expect(onChange).toHaveBeenCalledTimes(1);

    ctrl.handlePopState({
      __izzyMobileRoute: true,
      seq: 0,
      route: { tab: 'workspaces', stack: [] },
    });
    expect(ctrl.getRoute().stack).toEqual([]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it('stays at [ws] without bouncing back on rapid double pop() before async popstate arrives', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();
    ctrl.push({ kind: 'workspace', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'artifacts', workspaceId: 'ws_1' });
    ctrl.push({ kind: 'artifact_preview', workspaceId: 'ws_1', artifactId: 'art_1' });
    onChange.mockClear();

    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([
      { kind: 'workspace', workspaceId: 'ws_1' },
      { kind: 'artifacts', workspaceId: 'ws_1' },
    ]);

    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    onChange.mockClear();

    fake.flushNextPop(ctrl.handlePopState);
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    expect(fake.getCurrentState()?.route.stack).toEqual([
      { kind: 'workspace', workspaceId: 'ws_1' },
    ]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps workspace strictly 1 layer so pop returns home in 1 step and unwinds overlays cleanly', () => {
    const fake = createFakeHistory();
    const onChange = vi.fn();
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange,
    });
    ctrl.init();

    ctrl.replaceTopWorkspace('ws_1');
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    expect(fake.entries).toHaveLength(2);

    ctrl.push({ kind: 'artifacts', workspaceId: 'ws_1' });
    expect(ctrl.getRoute().stack).toEqual([
      { kind: 'workspace', workspaceId: 'ws_1' },
      { kind: 'artifacts', workspaceId: 'ws_1' },
    ]);
    expect(fake.entries).toHaveLength(3);

    ctrl.replaceTopWorkspace('ws_1');
    expect(ctrl.getRoute().stack).toEqual([{ kind: 'workspace', workspaceId: 'ws_1' }]);
    fake.flushNextPop(ctrl.handlePopState);
    expect(fake.getIndex()).toBe(1);

    ctrl.pop();
    expect(ctrl.getRoute().stack).toEqual([]);
  });

  it('syncs ?ws=&wf= query via replaceState without pushing history and preserves initial deep link', () => {
    const fake = createFakeHistory('http://localhost/?ws=ws_1&wf=wfr_child');
    const ctrl = createMobileRouterController({
      initialRoute: { tab: 'workspaces', stack: [] },
      history: fake.adapter,
      onChange: vi.fn(),
    });
    ctrl.init();

    // Must not clobber initial deep link URL while stack is still empty
    ctrl.syncRouteQuery(null);
    expect(fake.getCurrentUrl()).toBe('http://localhost/?ws=ws_1&wf=wfr_child');

    ctrl.replaceTopWorkspace('ws_1');
    expect(fake.entries).toHaveLength(2);
    expect(fake.getCurrentUrl()).toBe('/?ws=ws_1');

    ctrl.syncRouteQuery('wfr_1');
    expect(fake.entries).toHaveLength(2);
    expect(fake.getCurrentUrl()).toBe('/?ws=ws_1&wf=wfr_1');

    ctrl.syncRouteQuery('wfr_child');
    expect(fake.entries).toHaveLength(2);
    expect(fake.getCurrentUrl()).toBe('/?ws=ws_1&wf=wfr_child');

    ctrl.push({ kind: 'artifacts', workspaceId: 'ws_1' });
    ctrl.pop();
    ctrl.syncRouteQuery('wfr_child');
    fake.flushNextPop(ctrl.handlePopState);
    expect(fake.getCurrentUrl()).toBe('/?ws=ws_1&wf=wfr_child');

    ctrl.syncRouteQuery(null);
    expect(fake.entries).toHaveLength(3);
    expect(fake.getIndex()).toBe(1);
    expect(fake.getCurrentUrl()).toBe('/?ws=ws_1');
  });
});

describe('mobile navigation store helpers', () => {
  it('writes workflow depth stack without marking hidden chat unread read, preserves depth on workspace reopen, and previews closed node sessions', async () => {
    const root = makeRun('wfr_1');
    const child = makeRun('wfr_child', { parentRunId: 'wfr_1', parentNodeId: 'n1', depth: 1 });
    const freeSes = makeSession('ses_free');
    const closedNodeSes = makeSession('ses_node_closed', {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_1:n1',
      closedAt: 400,
    });
    const ws = makeWs('ws_1', 'ses_free');

    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [], turnBindings: [] });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession');

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      workspacesById: { ws_1: ws },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_free: freeSes, ses_node_closed: closedNodeSes },
      primarySessionIdsByWorkspace: { ws_1: ['ses_free'] },
      unreadCompletedSessionIds: { ses_free: true },
      workflowRunsById: { wfr_1: root, wfr_child: child },
    });

    openMobileWorkflowRunInStore('ws_1', 'wfr_child');
    await Promise.resolve();
    let st = useWorkbenchStore.getState();
    expect(st.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wfr_1');
    expect(st.workflowRunStackByWorkspace['ws_1']).toEqual(['wfr_1', 'wfr_child']);
    expect(st.rememberedRunStackByRoot['wfr_1']).toEqual(['wfr_1', 'wfr_child']);
    expect(st.unreadCompletedSessionIds['ses_free']).toBe(true);

    openMobileWorkspaceInStore('ws_1');
    await Promise.resolve();
    st = useWorkbenchStore.getState();
    expect(st.activeWorkflowRunIdByWorkspace['ws_1']).toBe('wfr_1');
    expect(st.workflowRunStackByWorkspace['ws_1']).toEqual(['wfr_1', 'wfr_child']);
    expect(st.unreadCompletedSessionIds['ses_free']).toBe(true);

    openMobileWorkspaceInStore('ws_1', 'ses_node_closed');
    await Promise.resolve();
    st = useWorkbenchStore.getState();
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(st.workflowTabGroupByWorkspace['ws_1']?.['wfr_1']?.previewSessionId).toBe(
      'ses_node_closed',
    );
    expect(st.activeWorkflowRunIdByWorkspace['ws_1']).toBeNull();
  });
});
