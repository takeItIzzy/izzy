import type { ServerWsEvent, Session, Task, WorkflowTemplate, Workspace } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let capturedWsEventHandler: ((event: ServerWsEvent) => void) | null = null;

vi.mock('@/api/wsClient', () => ({
  DaemonWsClient: class MockDaemonWsClient {
    constructor(onEvent: (event: ServerWsEvent) => void) {
      capturedWsEventHandler = onEvent;
    }
    connect() {}
    disconnect() {}
    syncSubscribedSessions() {}
  },
}));

import { daemonClient } from '@/api/daemonClient';
import { taskApi } from '@/api/taskApi';
import { workflowApi } from '@/api/workflowApi';
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import {
  DEFAULT_RIGHT_DRAWER_PREFERENCES,
  getSavedRightDrawerPreferences,
  LEGACY_RIGHT_DRAWER_BY_WORKSPACE_STORAGE_KEY,
  RIGHT_DRAWER_PREFERENCES_STORAGE_KEY,
  saveRightDrawerPreferences,
  type RightDrawerPreferences,
} from '../rightDrawerPreferences';
import { INITIAL_TASK_STATE } from '../taskStoreSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

const CLOSED = { mode: 'closed' as const };
const ART_OPEN = { mode: 'artifacts' as const, mainCollapsed: false };
const BROWSER_OPEN = { mode: 'browser' as const, mainCollapsed: false };
const WF_OPEN = { mode: 'workflow' as const, mainCollapsed: false };
const prefs = (over?: Partial<RightDrawerPreferences>): RightDrawerPreferences => ({
  byWorkspace: {},
  tasks: CLOSED,
  workflows: CLOSED,
  butler: CLOSED,
  ...over,
});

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

function makeWorkspace(id: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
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

function makeTask(id: string, workspaceIds: string[] = []): Task {
  return {
    id,
    title: `Task ${id}`,
    description: '',
    status: 'todo',
    priority: 'none',
    dueDate: null,
    workspaceIds,
    sortOrder: 1000,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
  };
}

function makeTemplate(id: string, nodeId = 'n1'): WorkflowTemplate {
  return {
    id,
    name: `Template ${id}`,
    description: 'desc',
    graph: {
      nodes: [
        {
          id: nodeId,
          kind: 'agent',
          title: 'Plan',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: 'sop',
        },
      ],
      edges: [],
    },
    createdAt: 100,
    updatedAt: 100,
  };
}

describe('unified rightDrawerPreferences across workspace, tasks, and workflows', () => {
  let localStorageMock: Storage;

  beforeEach(() => {
    localStorageMock = createMemoryStorage();
    vi.stubGlobal('window', {
      localStorage: localStorageMock,
      sessionStorage: createMemoryStorage(),
      location: { href: 'http://localhost:5173/' },
      history: { replaceState: vi.fn() },
      innerWidth: 1440,
    });
    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_TASK_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      daemonStatus: 'ready',
      daemonError: null,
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

  it('migrates legacy workspace storage and tolerates corrupted subfields', () => {
    localStorageMock.setItem(
      LEGACY_RIGHT_DRAWER_BY_WORKSPACE_STORAGE_KEY,
      JSON.stringify({ ws_1: 'artifacts', ws_bad: 'task' }),
    );
    expect(getSavedRightDrawerPreferences()).toEqual(prefs({ byWorkspace: { ws_1: ART_OPEN } }));

    localStorageMock.setItem(
      RIGHT_DRAWER_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        byWorkspace: { ws_2: 'browser' },
        tasks: { mode: 'task', taskId: '   ' },
        workflows: 'invalid',
        butler: 'invalid',
      }),
    );
    expect(getSavedRightDrawerPreferences()).toEqual(
      prefs({ byWorkspace: { ws_2: BROWSER_OPEN } }),
    );

    const saved = prefs({
      byWorkspace: { ws_2: { mode: 'browser', mainCollapsed: true } },
      tasks: { mode: 'task', taskId: 'tsk_1', mainCollapsed: true },
      workflows: { mode: 'workflow', mainCollapsed: true },
    });
    saveRightDrawerPreferences(saved);
    expect(getSavedRightDrawerPreferences()).toEqual(saved);
  });

  it('persists tasks drawer across view switches and restores linked artifacts', async () => {
    const ws1 = makeWorkspace('ws_1');
    const t1 = makeTask('tsk_1', ['ws_1']);
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    const listArtifactsSpy = vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({
      artifacts: [],
    });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws1 });

    useWorkbenchStore.setState({
      mainView: 'tasks',
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_ws_1: makeSession('ws_1') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_ws_1'] },
      tasksById: { tsk_1: t1 },
      taskOrder: ['tsk_1'],
      activeWorkspaceId: 'ws_1',
      rightDrawerPrefs: {
        ...DEFAULT_RIGHT_DRAWER_PREFERENCES,
        byWorkspace: { ws_1: { mode: 'artifacts', mainCollapsed: false } },
      },
    });

    useWorkbenchStore.getState().openTaskDrawer('tsk_1');
    expect(getSavedRightDrawerPreferences().tasks).toEqual({
      mode: 'task',
      taskId: 'tsk_1',
      mainCollapsed: false,
    });
    expect(listArtifactsSpy).toHaveBeenCalledWith('ws_1');

    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('artifacts');

    useWorkbenchStore.setState({
      artifactIdsByWorkspace: {},
      hydratedTaskArtifactWorkspaces: {},
    });
    listArtifactsSpy.mockClear();
    useWorkbenchStore.getState().openTasksBoard();
    expect(useWorkbenchStore.getState().mainView).toBe('tasks');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('task');
    expect(useWorkbenchStore.getState().activeTaskId).toBe('tsk_1');
    expect(listArtifactsSpy).toHaveBeenCalledWith('ws_1');

    useWorkbenchStore.getState().closeTaskDrawer();
    expect(getSavedRightDrawerPreferences().tasks).toEqual(CLOSED);

    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    useWorkbenchStore.getState().openTasksBoard();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().activeTaskId).toBeNull();

    // Closing via setRightDrawerMode('closed') in tasks also persists closed & clears activeTaskId
    useWorkbenchStore.getState().openTaskDrawer('tsk_1');
    useWorkbenchStore.getState().setRightDrawerMode('closed');
    expect(useWorkbenchStore.getState().activeTaskId).toBeNull();
    expect(getSavedRightDrawerPreferences().tasks).toEqual(CLOSED);
  });

  it('keeps workspace task overlay isolated from persisted workspace and tasks preferences', () => {
    const t1 = makeTask('tsk_1');
    useWorkbenchStore.setState({
      mainView: 'workspace',
      activeWorkspaceId: 'ws_1',
      tasksById: { tsk_1: t1 },
      taskOrder: ['tsk_1'],
      rightDrawerMode: 'artifacts',
      rightDrawerPrefs: prefs({ byWorkspace: { ws_1: ART_OPEN } }),
    });

    useWorkbenchStore.getState().openTaskDrawer('tsk_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('task');
    expect(useWorkbenchStore.getState().rightDrawerPrefs).toEqual(
      prefs({ byWorkspace: { ws_1: ART_OPEN } }),
    );

    useWorkbenchStore.getState().setRightDrawerMode('closed');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({ ws_1: ART_OPEN });
  });

  it('prunes deleted tasks via confirmDeleteTask, WS event, and bootstrap initialize', async () => {
    const t1 = makeTask('tsk_1');
    const t2 = makeTask('tsk_2', ['ws_1']);
    const ws1 = makeWorkspace('ws_1');
    vi.spyOn(taskApi, 'deleteTask').mockResolvedValue();
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      mainView: 'tasks',
      tasksById: { tsk_1: t1, tsk_2: t2 },
      taskOrder: ['tsk_1', 'tsk_2'],
      activeTaskId: 'tsk_1',
      pendingDeleteTaskId: 'tsk_1',
      rightDrawerMode: 'task',
      rightDrawerPrefs: prefs({ tasks: { mode: 'task', taskId: 'tsk_1', mainCollapsed: false } }),
    });

    await useWorkbenchStore.getState().confirmDeleteTask();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(getSavedRightDrawerPreferences().tasks).toEqual(CLOSED);

    // WS task_deleted clears persisted task even when viewing workspace
    const persistedTask2 = prefs({
      tasks: { mode: 'task', taskId: 'tsk_2', mainCollapsed: false },
    });
    saveRightDrawerPreferences(persistedTask2);
    useWorkbenchStore.setState({
      mainView: 'workspace',
      tasksById: { tsk_2: t2 },
      taskOrder: ['tsk_2'],
      rightDrawerPrefs: persistedTask2,
    });
    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [ws1],
      sessions: [makeSession('ws_1')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [t2],
      workflowTemplates: [],
      workflowRuns: [],
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });
    useWorkbenchStore.setState({ daemonStatus: 'connecting' });
    await useWorkbenchStore.getState().initialize();

    expect(getSavedRightDrawerPreferences().tasks).toEqual({
      mode: 'task',
      taskId: 'tsk_2',
      mainCollapsed: false,
    });
    expect(capturedWsEventHandler).not.toBeNull();
    capturedWsEventHandler?.({ eventSeq: 1, type: 'task_deleted', taskId: 'tsk_2' });
    expect(getSavedRightDrawerPreferences().tasks).toEqual(CLOSED);

    // Bootstrap prunes nonexistent persisted taskId
    saveRightDrawerPreferences(
      prefs({
        tasks: { mode: 'task', taskId: 'tsk_gone', mainCollapsed: true },
        workflows: { mode: 'workflow', mainCollapsed: true },
      }),
    );
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      rightDrawerPrefs: getSavedRightDrawerPreferences(),
    });
    await useWorkbenchStore.getState().initialize();
    expect(getSavedRightDrawerPreferences()).toEqual(prefs());
  });

  it('persists workflows drawer, prevents cross-view leak into tasks, and isolates instance inspector', async () => {
    const ws1 = makeWorkspace('ws_1');
    const tpl = makeTemplate('wf_1', 'n1');
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws1 });
    vi.spyOn(workflowApi, 'deleteTemplate').mockResolvedValue();

    useWorkbenchStore.setState({
      mainView: 'workflows',
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_ws_1: makeSession('ws_1') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_ws_1'] },
      workflowsById: { wf_1: tpl },
      workflowOrder: ['wf_1'],
      activeWorkflowTemplateId: 'wf_1',
      rightDrawerPrefs: prefs({ byWorkspace: { ws_1: BROWSER_OPEN } }),
    });

    useWorkbenchStore.getState().openWorkflowInspector({ type: 'node', id: 'n1' });
    expect(getSavedRightDrawerPreferences().workflows).toEqual(WF_OPEN);

    // Switching directly from workflows -> tasks closes workflow drawer cleanly
    useWorkbenchStore.getState().openTasksBoard();
    expect(useWorkbenchStore.getState().mainView).toBe('tasks');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');

    // Returning to workflows restores drawer and valid node target
    useWorkbenchStore.getState().openWorkflowTemplates();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('workflow');
    expect(useWorkbenchStore.getState().workflowTemplateInspectorTarget).toEqual({
      type: 'node',
      id: 'n1',
    });

    // Instance inspector in workspace does not mutate template target or workflows/workspace prefs
    await useWorkbenchStore.getState().selectWorkspace('ws_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('browser');
    useWorkbenchStore.getState().openWorkflowInspector({ type: 'node', id: 'inst_n' });
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('workflow');
    expect(useWorkbenchStore.getState().rightDrawerPrefs.byWorkspace).toEqual({
      ws_1: BROWSER_OPEN,
    });
    expect(useWorkbenchStore.getState().rightDrawerPrefs.workflows).toEqual(WF_OPEN);
    expect(useWorkbenchStore.getState().workflowTemplateInspectorTarget).toEqual({
      type: 'node',
      id: 'n1',
    });
    useWorkbenchStore.getState().closeWorkflowInspector();
    expect(useWorkbenchStore.getState().workflowTemplateInspectorTarget).toEqual({
      type: 'node',
      id: 'n1',
    });
    expect(useWorkbenchStore.getState().rightDrawerPrefs.workflows).toEqual(WF_OPEN);

    // Closing template drawer persists closed
    useWorkbenchStore.getState().openWorkflowTemplates();
    useWorkbenchStore.getState().closeWorkflowInspector();
    expect(getSavedRightDrawerPreferences().workflows).toEqual(CLOSED);

    // Deleting last template resets persisted workflows pref to closed
    useWorkbenchStore.getState().setRightDrawerMode('workflow');
    expect(getSavedRightDrawerPreferences().workflows).toEqual(WF_OPEN);
    await useWorkbenchStore.getState().deleteWorkflowTemplate('wf_1');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(getSavedRightDrawerPreferences().workflows).toEqual(CLOSED);
  });

  it('persists workflow drawer on createWorkflowTemplate and resets on WS last template delete', async () => {
    const created = makeTemplate('wf_created', 'n_plan');
    vi.spyOn(workflowApi, 'createTemplate').mockResolvedValue({ template: created });
    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [],
      sessions: [],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [created],
      workflowRuns: [],
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });

    useWorkbenchStore.setState({ mainView: 'workflows', daemonStatus: 'connecting' });
    await useWorkbenchStore.getState().initialize();
    await useWorkbenchStore.getState().createWorkflowTemplate();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('workflow');
    expect(getSavedRightDrawerPreferences().workflows).toEqual(WF_OPEN);

    expect(capturedWsEventHandler).not.toBeNull();
    capturedWsEventHandler?.({
      eventSeq: 2,
      type: 'workflow_template_deleted',
      templateId: 'wf_created',
    });
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
    expect(getSavedRightDrawerPreferences().workflows).toEqual(CLOSED);
  });
});
