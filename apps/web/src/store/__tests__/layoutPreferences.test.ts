import type { Session, Task, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let capturedWsEventHandler: ((event: import('@izzy/shared').ServerWsEvent) => void) | null = null;

vi.mock('@/api/wsClient', () => ({
  DaemonWsClient: class MockDaemonWsClient {
    constructor(onEvent: (event: import('@izzy/shared').ServerWsEvent) => void) {
      capturedWsEventHandler = onEvent;
    }
    connect() {}
    disconnect() {}
    syncSubscribedSessions() {}
  },
}));

import { daemonClient } from '@/api/daemonClient';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import {
  DEFAULT_RIGHT_DRAWER_PREFERENCES,
  getSavedRightDrawerPreferences,
  pruneRightDrawerPreferences,
  resolveWorkspaceRightDrawerMode,
  RIGHT_DRAWER_PREFERENCES_STORAGE_KEY,
  saveRightDrawerPreferences,
} from '../rightDrawerPreferences';
import {
  getSavedSidebarOpen,
  saveSidebarOpen,
  SIDEBAR_OPEN_STORAGE_KEY,
} from '../layoutPreferences';
import { INITIAL_TASK_STATE } from '../taskStoreSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
  };
}

function makeWorkspace(id: string, status: Workspace['status'] = 'active'): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `WS ${id}`,
    kind: 'scratch',
    status,
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(workspaceId: string): Session {
  return {
    id: `ses_${workspaceId}`,
    workspaceId,
    kind: 'primary',
    title: `Ses ${workspaceId}`,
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

function makeTask(id: string): Task {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    status: 'todo',
    priority: 'none',
    dueDate: null,
    workspaceIds: [],
    sortOrder: 1000,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
  };
}

describe('layoutPreferences & per-workspace right drawer persistence', () => {
  let localStorageMock: Storage;
  let sessionStorageMock: Storage;

  beforeEach(() => {
    localStorageMock = createMemoryStorage();
    sessionStorageMock = createMemoryStorage();
    vi.stubGlobal('window', {
      localStorage: localStorageMock,
      sessionStorage: sessionStorageMock,
      location: { href: 'http://localhost:5173/' },
      history: { replaceState: vi.fn() },
      innerWidth: 1440,
    });
    capturedWsEventHandler = null;
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_TASK_STATE,
      daemonStatus: 'ready',
      daemonError: null,
      sidebarOpen: true,
      mainView: 'workspace',
      activeWorkspaceId: null,
      activeSessionIdByWorkspace: {},
      rightDrawerMode: 'closed',
      rightDrawerPrefs: DEFAULT_RIGHT_DRAWER_PREFERENCES,
      browserByWorkspace: {},
      browserPoolLruOrder: [],
      browserActivityByWorkspace: {},
      sideChatOpenBySession: {},
      workspaceCreationJob: null,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('persists global sidebarOpen with default true and tolerates invalid storage values', () => {
    expect(getSavedSidebarOpen()).toBe(true);

    localStorageMock.setItem(SIDEBAR_OPEN_STORAGE_KEY, 'invalid');
    expect(getSavedSidebarOpen()).toBe(true);

    saveSidebarOpen(false);
    expect(localStorageMock.getItem(SIDEBAR_OPEN_STORAGE_KEY)).toBe('false');
    expect(getSavedSidebarOpen()).toBe(false);

    useWorkbenchStore.setState({ sidebarOpen: false });
    useWorkbenchStore.getState().toggleSidebar();
    expect(useWorkbenchStore.getState().sidebarOpen).toBe(true);
    expect(localStorageMock.getItem(SIDEBAR_OPEN_STORAGE_KEY)).toBe('true');

    useWorkbenchStore.getState().toggleSidebar();
    expect(useWorkbenchStore.getState().sidebarOpen).toBe(false);
    expect(localStorageMock.getItem(SIDEBAR_OPEN_STORAGE_KEY)).toBe('false');
  });

  it('validates persisted right drawer maps, resolves defaults to closed, and prunes stale entries', () => {
    localStorageMock.setItem(RIGHT_DRAWER_PREFERENCES_STORAGE_KEY, '{bad json');
    expect(getSavedRightDrawerPreferences()).toEqual(DEFAULT_RIGHT_DRAWER_PREFERENCES);

    localStorageMock.setItem(
      RIGHT_DRAWER_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        byWorkspace: {
          ws_a: 'artifacts',
          ws_b: { mode: 'browser', mainCollapsed: true },
          ws_c: { mode: 'closed', mainCollapsed: true },
          ws_task: 'task',
          ws_bad: 'unknown',
        },
        tasks: { mode: 'task', taskId: 'tsk_keep', mainCollapsed: true },
        workflows: 'workflow',
        butler: { mode: 'butler', mainCollapsed: true },
      }),
    );
    const loaded = getSavedRightDrawerPreferences();
    expect(loaded).toEqual({
      byWorkspace: {
        ws_a: { mode: 'artifacts', mainCollapsed: false },
        ws_b: { mode: 'browser', mainCollapsed: true },
        ws_c: { mode: 'closed' },
      },
      tasks: { mode: 'task', taskId: 'tsk_keep', mainCollapsed: true },
      workflows: { mode: 'workflow', mainCollapsed: false },
      butler: { mode: 'butler', mainCollapsed: true },
    });

    expect(resolveWorkspaceRightDrawerMode(loaded, null)).toBe('closed');
    expect(resolveWorkspaceRightDrawerMode(loaded, 'ws_missing')).toBe('closed');
    expect(resolveWorkspaceRightDrawerMode(loaded, 'ws_a')).toBe('artifacts');

    const pruned = pruneRightDrawerPreferences(loaded, {
      validWorkspaceIds: new Set(['ws_a', 'ws_c']),
      validTaskIds: new Set(['tsk_keep']),
      hasWorkflowTemplates: true,
    });
    expect(pruned).toEqual({
      byWorkspace: {
        ws_a: { mode: 'artifacts', mainCollapsed: false },
        ws_c: { mode: 'closed' },
      },
      tasks: { mode: 'task', taskId: 'tsk_keep', mainCollapsed: true },
      workflows: { mode: 'workflow', mainCollapsed: false },
      butler: { mode: 'butler', mainCollapsed: true },
    });
    expect(getSavedRightDrawerPreferences()).toEqual(pruned);
  });

  it('remembers right drawer mode independently per workspace across switches', async () => {
    const ws1 = makeWorkspace('ws_1');
    const ws2 = makeWorkspace('ws_2');
    const ws3 = makeWorkspace('ws_3');
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockImplementation(async (id) => ({
      workspace: id === 'ws_1' ? ws1 : id === 'ws_2' ? ws2 : ws3,
    }));

    useWorkbenchStore.setState({
      workspacesById: { ws_1: ws1, ws_2: ws2, ws_3: ws3 },
      workspaceOrder: ['ws_1', 'ws_2', 'ws_3'],
      sessionsById: {
        ses_ws_1: makeSession('ws_1'),
        ses_ws_2: makeSession('ws_2'),
        ses_ws_3: makeSession('ws_3'),
      },
      primarySessionIdsByWorkspace: {
        ws_1: ['ses_ws_1'],
        ws_2: ['ses_ws_2'],
        ws_3: ['ses_ws_3'],
      },
      activeWorkspaceId: 'ws_1',
      rightDrawerMode: 'closed',
      rightDrawerPrefs: DEFAULT_RIGHT_DRAWER_PREFERENCES,
    });

    useWorkbenchStore.getState().setRightDrawerMode('artifacts');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('artifacts');

    await useWorkbenchStore.getState().selectWorkspace('ws_2');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    useWorkbenchStore.getState().setRightDrawerMode('browser');
    expect(useWorkbenchStore.getState().browserPoolLruOrder).toContain('ws_2');

    await useWorkbenchStore.getState().selectWorkspace('ws_3');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');

    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('artifacts');

    await useWorkbenchStore.getState().selectWorkspace('ws_2');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('browser');
    expect(useWorkbenchStore.getState().browserPoolLruOrder.at(-1)).toBe('ws_2');

    expect(getSavedRightDrawerPreferences().byWorkspace).toEqual({
      ws_1: { mode: 'artifacts', mainCollapsed: false },
      ws_2: { mode: 'browser', mainCollapsed: false },
    });
  });

  it('always collapses right drawer on draft and new workspace creation without touching sidebarOpen or persisting draft mode', async () => {
    const ws1 = makeWorkspace('ws_1');
    const wsNew = makeWorkspace('ws_new');
    const sesNew = makeSession('ws_new');
    vi.spyOn(daemonClient, 'createWorkspace').mockResolvedValue({
      workspace: wsNew,
      session: sesNew,
    });
    vi.spyOn(daemonClient, 'sendTurn').mockResolvedValue({
      workspace: wsNew,
      session: sesNew,
      turn: {
        id: 'trn_1',
        sessionId: sesNew.id,
        seq: 1,
        userText: 'hello',
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'running',
        items: [],
        createdAt: 100,
      },
    });

    useWorkbenchStore.setState({
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_ws_1: makeSession('ws_1') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_ws_1'] },
      activeWorkspaceId: 'ws_1',
      sidebarOpen: false,
      rightDrawerMode: 'artifacts',
      rightDrawerPrefs: {
        ...DEFAULT_RIGHT_DRAWER_PREFERENCES,
        byWorkspace: { ws_1: { mode: 'artifacts', mainCollapsed: false } },
      },
    });

    useWorkbenchStore.getState().openDraftComposer();
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().sidebarOpen).toBe(false);

    useWorkbenchStore.getState().setRightDrawerMode('browser');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('browser');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: { mode: 'artifacts', mainCollapsed: false },
    });

    const ok = await useWorkbenchStore.getState().startDraftWorkspaceCreation('hello');
    expect(ok).toBe(true);
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBe('ws_new');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: { mode: 'artifacts', mainCollapsed: false },
    });
  });

  it('does not overwrite workspace remembered right drawer mode when opening tasks board or task drawer', async () => {
    const ws1 = makeWorkspace('ws_1');
    const t1 = makeTask('tsk_1');
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws1 });

    useWorkbenchStore.setState({
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_ws_1: makeSession('ws_1') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_ws_1'] },
      tasksById: { tsk_1: t1 },
      taskOrder: ['tsk_1'],
      activeWorkspaceId: 'ws_1',
      rightDrawerMode: 'artifacts',
      rightDrawerPrefs: {
        ...DEFAULT_RIGHT_DRAWER_PREFERENCES,
        byWorkspace: { ws_1: { mode: 'artifacts', mainCollapsed: false } },
      },
    });

    useWorkbenchStore.getState().openTaskDrawer('tsk_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('task');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: { mode: 'artifacts', mainCollapsed: false },
    });

    useWorkbenchStore.getState().openTasksBoard();
    expect(useWorkbenchStore.getState().mainView).toBe('tasks');
    useWorkbenchStore.getState().setRightDrawerMode('closed');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: { mode: 'artifacts', mainCollapsed: false },
    });

    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    expect(useWorkbenchStore.getState().mainView).toBe('workspace');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('artifacts');
  });

  it('prunes deleted workspaces on initialize, restores saved browser drawer, and cleans up on workspace_deleted', async () => {
    const ws1 = makeWorkspace('ws_1');
    saveRightDrawerPreferences({
      ...DEFAULT_RIGHT_DRAWER_PREFERENCES,
      byWorkspace: {
        ws_1: { mode: 'browser', mainCollapsed: false },
        ws_deleted: { mode: 'artifacts', mainCollapsed: true },
      },
    });

    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [ws1],
      sessions: [makeSession('ws_1')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      activeWorkspaceId: null,
      rightDrawerMode: 'closed',
      rightDrawerPrefs: getSavedRightDrawerPreferences(),
    });

    await useWorkbenchStore.getState().initialize();
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: { mode: 'browser', mainCollapsed: false },
    });
    expect(getSavedRightDrawerPreferences().byWorkspace).toEqual({
      ws_1: { mode: 'browser', mainCollapsed: false },
    });
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('browser');
    expect(useWorkbenchStore.getState().browserPoolLruOrder).toContain('ws_1');

    // Deleting active workspace clears its persisted mode and collapses drawer
    expect(capturedWsEventHandler).not.toBeNull();
    capturedWsEventHandler?.({
      eventSeq: 99,
      type: 'workspace_deleted',
      workspaceId: 'ws_1',
    });
    expect(useWorkbenchStore.getState().activeWorkspaceId).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({});
    expect(getSavedRightDrawerPreferences().byWorkspace).toEqual({});

    // Re-initializing with no workspaces keeps rightDrawerMode closed
    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [],
      sessions: [],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    });
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      activeWorkspaceId: null,
      rightDrawerMode: 'artifacts',
    });
    await useWorkbenchStore.getState().initialize();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
  });
});
