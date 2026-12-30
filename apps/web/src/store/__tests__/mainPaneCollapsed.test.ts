import type {
  ServerWsEvent,
  Session,
  Task,
  WorkflowRun,
  WorkflowTemplate,
  Workspace,
} from '@izzy/shared';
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
import { INITIAL_ENTITIES_STATE } from '../entitiesSlice';
import {
  DEFAULT_RIGHT_DRAWER_PREFERENCES,
  getSavedRightDrawerPreferences,
  saveRightDrawerPreferences,
} from '../rightDrawerPreferences';
import { INITIAL_TASK_STATE } from '../taskStoreSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, String(value));
    },
  };
}

const CLOSED = { mode: 'closed' as const };
const ART_OPEN = { mode: 'artifacts' as const, mainCollapsed: false };
const ART_COLLAPSED = { mode: 'artifacts' as const, mainCollapsed: true };
const BROWSER_COLLAPSED = { mode: 'browser' as const, mainCollapsed: true };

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

function makeSession(workspaceId: string, id = `ses_${workspaceId}`): Session {
  return {
    id,
    workspaceId,
    kind: 'primary',
    title: `Ses ${id}`,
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
    workspaceIds: ['ws_1'],
    sortOrder: 1000,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
  };
}

function makeWorkflowTemplate(): WorkflowTemplate {
  return {
    id: 'wf_tpl_1',
    name: 'Template 1',
    description: '',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: 'Node 1',
          mode: 'manual',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: 'step',
        },
      ],
      edges: [],
    },
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeWorkflowRun(): WorkflowRun {
  return {
    id: 'run_1',
    workspaceId: 'ws_1',
    templateId: 'wf_tpl_1',
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Run 1',
    goal: '',
    status: 'running',
    currentNodeId: 'n1',
    graph: makeWorkflowTemplate().graph,
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: { status: 'running', round: 1, sessionIds: ['ses_ws_1'], artifactIds: [], summary: '' },
    },
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
  };
}

describe('mainPaneCollapsed state transitions', () => {
  let localStorageMock: Storage;
  const s = () => useWorkbenchStore.getState();

  beforeEach(() => {
    localStorageMock = createMemoryStorage();
    capturedWsEventHandler = null;
    vi.stubGlobal('window', {
      localStorage: localStorageMock,
      sessionStorage: createMemoryStorage(),
      location: { href: 'http://localhost:5173/' },
      history: { replaceState: vi.fn() },
      innerWidth: 1440,
    });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: 'art_1',
      versionId: 'ver_1',
      kind: 'markdown',
      content: 'hello',
      updatedAt: 100,
    });
    vi.spyOn(daemonClient, 'activateWorkspace').mockImplementation(async (id) => ({
      workspace: makeWorkspace(id),
    }));

    const ws1 = makeWorkspace('ws_1');
    const ws2 = makeWorkspace('ws_2');
    const ses1 = makeSession('ws_1');
    const ses1b = makeSession('ws_1', 'ses_ws_1_b');
    const ses2 = makeSession('ws_2');
    const tpl = makeWorkflowTemplate();
    const run = makeWorkflowRun();

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_TASK_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      daemonStatus: 'ready',
      daemonError: null,
      sidebarOpen: true,
      mainView: 'workspace',
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: { [ses1.id]: ses1, [ses1b.id]: ses1b, [ses2.id]: ses2 },
      primarySessionIdsByWorkspace: { ws_1: [ses1.id, ses1b.id], ws_2: [ses2.id] },
      activeWorkspaceId: 'ws_1',
      activeSessionIdByWorkspace: { ws_1: ses1.id, ws_2: ses2.id },
      tasksById: { tsk_1: makeTask('tsk_1') },
      taskOrder: ['tsk_1'],
      workflowsById: { [tpl.id]: tpl },
      workflowOrder: [tpl.id],
      workflowRunsById: { [run.id]: run },
      activeWorkflowRunIdByWorkspace: { ws_1: run.id },
      rightDrawerMode: 'closed',
      rightDrawerPrefs: DEFAULT_RIGHT_DRAWER_PREFERENCES,
      mainPaneCollapsed: false,
      artifactsById: {
        art_1: {
          id: 'art_1',
          workspaceId: 'ws_1',
          sessionId: 'ses_ws_1',
          turnId: 'turn_1',
          kind: 'markdown',
          title: 'doc.md',
          sourcePath: 'doc.md',
          mimeType: 'text/markdown',
          sizeBytes: 10,
          latestVersionId: 'ver_1',
          rawUrl: '/api/artifacts/art_1/raw',
          createdAt: 100,
          updatedAt: 100,
        },
      },
      artifactIdsByWorkspace: { ws_1: ['art_1'] },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('allows collapsing main pane only while right drawer is open', () => {
    s().setMainPaneCollapsed(true);
    expect(s().mainPaneCollapsed).toBe(false);
    s().setRightDrawerMode('artifacts');
    s().setMainPaneCollapsed(true);
    expect(s().mainPaneCollapsed).toBe(true);
  });

  it('preserves mainPaneCollapsed when switching open drawer modes or opening stacked artifact preview', () => {
    s().setRightDrawerMode('artifacts');
    s().setMainPaneCollapsed(true);
    s().openArtifactInDrawer('art_1');
    expect(s().mainPaneCollapsed).toBe(true);
    s().setRightDrawerMode('browser');
    expect(s().mainPaneCollapsed).toBe(true);
  });

  it('resets mainPaneCollapsed when closing right drawer modes', () => {
    const cases: Array<[() => void, () => void]> = [
      [() => s().setRightDrawerMode('artifacts'), () => s().setRightDrawerMode('closed')],
      [() => s().openTaskDrawer('tsk_1'), () => s().closeTaskDrawer()],
      [
        () => s().openWorkflowInspector({ type: 'node', id: 'n1' }),
        () => s().closeWorkflowInspector(),
      ],
    ];
    for (const [open, close] of cases) {
      open();
      s().setMainPaneCollapsed(true);
      close();
      expect(s().mainPaneCollapsed).toBe(false);
    }
  });

  it('resets mainPaneCollapsed on session jumps, workspace switches, draft composer, and view switches', async () => {
    const actions: Array<() => void | Promise<void>> = [
      () => s().selectSessionTab('ws_1', 'ses_ws_1_b'),
      () => s().openWorkflowNodeSession('ses_ws_1'),
      () => s().selectWorkspace('ws_2'),
      () => s().openDraftComposer(),
      () => s().openTasksBoard(),
      () => s().openWorkflowTemplates(),
      () => s().openButler(),
    ];
    for (const runAction of actions) {
      s().setRightDrawerMode('artifacts');
      s().setMainPaneCollapsed(true);
      expect(s().mainPaneCollapsed).toBe(true);
      await runAction();
      expect(s().mainPaneCollapsed).toBe(false);
    }
  });

  it('persists and restores mainPaneCollapsed independently per workspace and open drawer mode', async () => {
    s().setRightDrawerMode('artifacts');
    s().setMainPaneCollapsed(true);
    expect(getSavedRightDrawerPreferences().byWorkspace.ws_1).toEqual(ART_COLLAPSED);

    await s().selectWorkspace('ws_2');
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['closed', false]);
    await s().selectWorkspace('ws_1');
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['artifacts', true]);

    s().setRightDrawerMode('browser');
    expect(s().mainPaneCollapsed).toBe(true);
    expect(getSavedRightDrawerPreferences().byWorkspace.ws_1).toEqual(BROWSER_COLLAPSED);
    await s().selectWorkspace('ws_2');
    await s().selectWorkspace('ws_1');
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['browser', true]);

    s().setMainPaneCollapsed(false);
    await s().selectWorkspace('ws_2');
    await s().selectWorkspace('ws_1');
    expect(s().mainPaneCollapsed).toBe(false);

    s().setMainPaneCollapsed(true);
    s().setRightDrawerMode('closed');
    expect(getSavedRightDrawerPreferences().byWorkspace.ws_1).toEqual(CLOSED);
    s().setRightDrawerMode('artifacts');
    expect(s().mainPaneCollapsed).toBe(false);
  });

  it('persists mainPaneCollapsed across tasks, workflows, and butler views', async () => {
    s().openTasksBoard();
    s().openTaskDrawer('tsk_1');
    s().setMainPaneCollapsed(true);
    expect(getSavedRightDrawerPreferences().tasks).toEqual({
      mode: 'task',
      taskId: 'tsk_1',
      mainCollapsed: true,
    });
    s().openTasksBoard();
    expect(s().mainPaneCollapsed).toBe(true);

    s().openWorkflowTemplates();
    expect(s().mainPaneCollapsed).toBe(false);
    s().openWorkflowInspector({ type: 'node', id: 'n1' });
    s().setMainPaneCollapsed(true);
    expect(getSavedRightDrawerPreferences().workflows).toEqual({
      mode: 'workflow',
      mainCollapsed: true,
    });

    s().openButler();
    expect(s().mainPaneCollapsed).toBe(false);
    s().setRightDrawerMode('butler');
    s().setMainPaneCollapsed(true);
    expect(getSavedRightDrawerPreferences().butler).toEqual({
      mode: 'butler',
      mainCollapsed: true,
    });

    s().openTasksBoard();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['task', true]);
    s().openWorkflowTemplates();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['workflow', true]);
    s().openButler();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['butler', true]);

    s().openTasksBoard();
    await s().selectWorkspace('ws_1');
    s().setRightDrawerMode('artifacts');
    s().setMainPaneCollapsed(true);
    s().openTasksBoard();
    await s().jumpToWorkspaceFromTask('ws_1');
    expect([s().mainView, s().rightDrawerMode, s().mainPaneCollapsed]).toEqual([
      'workspace',
      'artifacts',
      true,
    ]);
  });

  it('isolates transient overlays from persisted mainPaneCollapsed preferences', () => {
    s().setRightDrawerMode('artifacts');
    s().setMainPaneCollapsed(false);
    const baseline = getSavedRightDrawerPreferences();
    for (const open of [
      () => s().openTaskDrawer('tsk_1'),
      () => s().openWorkflowInspector({ type: 'node', id: 'n1' }),
      () => {
        s().openDraftComposer();
        s().setRightDrawerMode('browser');
      },
    ]) {
      open();
      s().setMainPaneCollapsed(true);
      expect(getSavedRightDrawerPreferences()).toEqual(baseline);
    }
  });

  it('persists mainCollapsed false on explicit main-pane-focusing actions', async () => {
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: makeWorkspace('ws_1'),
      session: makeSession('ws_1', 'ses_ws_1_b'),
    });
    const patchWsSpy = vi.spyOn(daemonClient, 'patchWorkspace').mockResolvedValue({
      workspace: makeWorkspace('ws_1'),
    });
    const actions: Array<() => void | Promise<void>> = [
      () => s().selectSessionTab('ws_1', 'ses_ws_1_b'),
      () => s().openDraftTab('ws_1'),
      () => s().reopenSessionTab('ses_ws_1_b'),
      () => s().jumpToSessionFromTask('ses_ws_1_b'),
      () => s().openWorkflowNodeSession('ses_ws_1'),
    ];
    for (const action of actions) {
      s().setRightDrawerMode('artifacts');
      s().setMainPaneCollapsed(true);
      await action();
      expect(s().mainPaneCollapsed).toBe(false);
      expect(getSavedRightDrawerPreferences().byWorkspace.ws_1).toEqual(ART_OPEN);
      await s().selectWorkspace('ws_2');
      await s().selectWorkspace('ws_1');
      expect(s().mainPaneCollapsed).toBe(false);
    }
    expect(reopenSpy).toHaveBeenCalled();
    expect(patchWsSpy).toHaveBeenCalled();
  });

  it('restores mainPaneCollapsed on initialize and resets it on deletions', async () => {
    const t1 = makeTask('tsk_1');
    saveRightDrawerPreferences({
      byWorkspace: { ws_1: ART_COLLAPSED, ws_gone: BROWSER_COLLAPSED },
      tasks: { mode: 'task', taskId: 'tsk_1', mainCollapsed: true },
      workflows: { mode: 'workflow', mainCollapsed: true },
      butler: CLOSED,
    });
    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [makeWorkspace('ws_1')],
      sessions: [makeSession('ws_1')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [t1],
      workflowTemplates: [makeWorkflowTemplate()],
      workflowRuns: [],
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });
    vi.spyOn(taskApi, 'deleteTask').mockResolvedValue();

    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      activeWorkspaceId: null,
      mainView: 'workspace',
      rightDrawerMode: 'closed',
      mainPaneCollapsed: false,
      rightDrawerPrefs: getSavedRightDrawerPreferences(),
    });
    await s().initialize();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['artifacts', true]);
    expect(getSavedRightDrawerPreferences().byWorkspace).toEqual({ ws_1: ART_COLLAPSED });

    capturedWsEventHandler?.({ eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_1' });
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['closed', false]);

    s().openTasksBoard();
    expect(s().mainPaneCollapsed).toBe(true);
    s().requestDeleteTask('tsk_1');
    await s().confirmDeleteTask();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['closed', false]);

    useWorkbenchStore.setState({
      tasksById: { tsk_1: t1 },
      taskOrder: ['tsk_1'],
      activeTaskId: 'tsk_1',
      mainView: 'tasks',
      rightDrawerMode: 'task',
      mainPaneCollapsed: true,
    });
    capturedWsEventHandler?.({ eventSeq: 2, type: 'task_deleted', taskId: 'tsk_1' });
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['closed', false]);

    s().openWorkflowTemplates();
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['workflow', true]);
    capturedWsEventHandler?.({
      eventSeq: 3,
      type: 'workflow_template_deleted',
      templateId: 'wf_tpl_1',
    });
    expect([s().rightDrawerMode, s().mainPaneCollapsed]).toEqual(['closed', false]);
  });
});
