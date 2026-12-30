import type {
  ArtifactMeta,
  ServerWsEvent,
  Session,
  Task,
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
import { DEFAULT_RIGHT_DRAWER_PREFERENCES } from '../rightDrawerPreferences';
import { INITIAL_TASK_STATE } from '../taskStoreSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '../workflowStoreTypes';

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

function makeArtifact(id: string, workspaceId: string): ArtifactMeta {
  return {
    id,
    workspaceId,
    sessionId: `ses_${workspaceId}`,
    turnId: `trn_${workspaceId}`,
    kind: 'markdown',
    title: `${id}.md`,
    sourcePath: `${id}.md`,
    mimeType: 'text/markdown',
    sizeBytes: 64,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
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

function makeTemplate(id: string): WorkflowTemplate {
  return {
    id,
    name: `Template ${id}`,
    description: 'desc',
    graph: {
      nodes: [
        {
          id: 'n1',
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

describe('stacked artifact level-2 preview memory', () => {
  beforeEach(() => {
    vi.stubGlobal('window', {
      localStorage: createMemoryStorage(),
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
      activeArtifactIdByWorkspace: {},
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

  it('preserves workspace level-2 artifact preview across workspace switches, view switches, and drawer toggles', async () => {
    const ws1 = makeWorkspace('ws_1');
    const ws2 = makeWorkspace('ws_2');
    const art1 = makeArtifact('art_1', 'ws_1');
    const art2 = makeArtifact('art_2', 'ws_2');
    const tpl1 = makeTemplate('wf_1');

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: art1.id,
      versionId: art1.latestVersionId,
      kind: 'markdown',
      content: '# body',
      updatedAt: 100,
    });
    vi.spyOn(daemonClient, 'listArtifacts').mockImplementation(async (workspaceId) => ({
      artifacts: workspaceId === 'ws_1' ? [art1] : workspaceId === 'ws_2' ? [art2] : [],
    }));
    vi.spyOn(daemonClient, 'activateWorkspace').mockImplementation(async (workspaceId) => ({
      workspace: workspaceId === 'ws_1' ? ws1 : ws2,
    }));

    useWorkbenchStore.setState({
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      sessionsById: {
        ses_ws_1: makeSession('ws_1'),
        ses_ws_2: makeSession('ws_2'),
      },
      primarySessionIdsByWorkspace: {
        ws_1: ['ses_ws_1'],
        ws_2: ['ses_ws_2'],
      },
      artifactsById: { art_1: art1, art_2: art2 },
      artifactIdsByWorkspace: { ws_1: ['art_1'], ws_2: ['art_2'] },
      workflowsById: { wf_1: tpl1 },
      workflowOrder: ['wf_1'],
      activeWorkspaceId: 'ws_1',
    });

    const s = () => useWorkbenchStore.getState();

    s().openArtifactInDrawer('art_1');
    expect(s().rightDrawerMode).toBe('artifacts');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    // Switch ws_1 -> ws_2 -> ws_1 keeps both workspaces' level-2 previews independent
    await s().selectWorkspace('ws_2');
    s().openArtifactInDrawer('art_2');
    expect(s().activeArtifactIdByWorkspace.ws_2).toBe('art_2');

    await s().selectWorkspace('ws_1');
    expect(s().rightDrawerMode).toBe('artifacts');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');
    expect(s().activeArtifactIdByWorkspace.ws_2).toBe('art_2');

    // View switches (tasks / workflows / butler) -> back to ws_1 preserve art_1
    s().openTasksBoard();
    await s().selectWorkspace('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    s().openWorkflowTemplates();
    await s().selectWorkspace('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    s().openButler();
    await s().selectWorkspace('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    // Close drawer or switch to browser -> reopen artifacts preserves art_1
    s().setRightDrawerMode('closed');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');
    s().setRightDrawerMode('artifacts');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    s().setRightDrawerMode('browser');
    s().setRightDrawerMode('artifacts');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');

    // Explicit back/closeArtifactPreview returns to level-1 canvas and stays cleared
    s().closeArtifactPreview('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBeNull();
    s().setRightDrawerMode('closed');
    s().setRightDrawerMode('artifacts');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBeNull();
    await s().selectWorkspace('ws_2');
    await s().selectWorkspace('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBeNull();
    expect(s().activeArtifactIdByWorkspace.ws_2).toBe('art_2');
  });

  it('removes deleted workspace key from activeArtifactIdByWorkspace on workspace_deleted WS event', async () => {
    const ws1 = makeWorkspace('ws_1');
    const ws2 = makeWorkspace('ws_2');
    const art1 = makeArtifact('art_1', 'ws_1');
    const art2 = makeArtifact('art_2', 'ws_2');

    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [ws1, ws2],
      sessions: [makeSession('ws_1'), makeSession('ws_2')],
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
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [art1] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      artifactsById: { art_1: art1, art_2: art2 },
      artifactIdsByWorkspace: { ws_1: ['art_1'], ws_2: ['art_2'] },
      activeArtifactIdByWorkspace: { ws_1: 'art_1', ws_2: 'art_2' },
    });
    await useWorkbenchStore.getState().initialize();

    expect(capturedWsEventHandler).not.toBeNull();
    capturedWsEventHandler?.({ eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_1' });

    const next = useWorkbenchStore.getState().activeArtifactIdByWorkspace;
    expect('ws_1' in next).toBe(false);
    expect(next.ws_2).toBe('art_2');
  });

  it('remembers per-task stacked artifacts across view switches, drawer close/reopen, and task switches', async () => {
    const ws1 = makeWorkspace('ws_1');
    const art1 = makeArtifact('art_1', 'ws_1');
    const t1 = makeTask('tsk_1', ['ws_1']);
    const t2 = makeTask('tsk_2', []);
    const tpl1 = makeTemplate('wf_1');

    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [art1] });
    vi.spyOn(daemonClient, 'activateWorkspace').mockResolvedValue({ workspace: ws1 });
    const contentSpy = vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: art1.id,
      versionId: art1.latestVersionId,
      kind: 'markdown',
      content: '# task artifact',
      updatedAt: 100,
    });

    useWorkbenchStore.setState({
      mainView: 'tasks',
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      sessionsById: { ses_ws_1: makeSession('ws_1') },
      primarySessionIdsByWorkspace: { ws_1: ['ses_ws_1'] },
      artifactsById: { art_1: art1 },
      artifactIdsByWorkspace: { ws_1: ['art_1'] },
      tasksById: { tsk_1: t1, tsk_2: t2 },
      taskOrder: ['tsk_1', 'tsk_2'],
      workflowsById: { wf_1: tpl1 },
      workflowOrder: ['wf_1'],
    });

    const s = () => useWorkbenchStore.getState();

    s().openTaskDrawer('tsk_1');
    s().openStackedArtifact('art_1');
    expect(s().stackedArtifactId).toBe('art_1');
    expect(s().stackedArtifactIdByTask.tsk_1).toBe('art_1');
    expect(contentSpy).toHaveBeenCalledWith('art_1', undefined);

    // View switches away and back via openTasksBoard restore activeTaskId + stackedArtifactId
    contentSpy.mockClear();
    await s().selectWorkspace('ws_1');
    useWorkbenchStore.setState({ artifactContentById: {}, artifactContentOrder: [] });
    s().openTasksBoard();
    expect(s().activeTaskId).toBe('tsk_1');
    expect(s().stackedArtifactId).toBe('art_1');
    expect(contentSpy).toHaveBeenCalledWith('art_1', undefined);

    await s().jumpToSessionFromTask('ses_ws_1');
    expect(s().stackedArtifactId).toBeNull();
    s().openTasksBoard();
    expect(s().activeTaskId).toBe('tsk_1');
    expect(s().stackedArtifactId).toBe('art_1');

    s().openWorkflowTemplates();
    s().openTasksBoard();
    expect(s().stackedArtifactId).toBe('art_1');

    s().openButler();
    s().openTasksBoard();
    expect(s().stackedArtifactId).toBe('art_1');

    // Closing task drawer and reopening restores remembered stacked artifact
    s().closeTaskDrawer();
    expect(s().activeTaskId).toBeNull();
    expect(s().stackedArtifactId).toBeNull();
    s().openTaskDrawer('tsk_1');
    expect(s().stackedArtifactId).toBe('art_1');

    s().setRightDrawerMode('closed');
    expect(s().stackedArtifactId).toBeNull();
    s().openTaskDrawer('tsk_1');
    expect(s().stackedArtifactId).toBe('art_1');

    // Switching tasks keeps independent memory per task
    s().openTaskDrawer('tsk_2');
    expect(s().stackedArtifactId).toBeNull();
    s().openTaskDrawer('tsk_1');
    expect(s().stackedArtifactId).toBe('art_1');

    // Explicit closeStackedArtifact clears both live and remembered state
    s().closeStackedArtifact();
    expect(s().stackedArtifactId).toBeNull();
    expect(s().stackedArtifactIdByTask.tsk_1).toBeNull();
    s().openTaskDrawer('tsk_2');
    s().openTaskDrawer('tsk_1');
    expect(s().stackedArtifactId).toBeNull();
  });

  it('clears and prunes task stacked artifact memory on unlink, delete, and workspace_deleted', async () => {
    const ws1 = makeWorkspace('ws_1');
    const ws2 = makeWorkspace('ws_2');
    const art1 = makeArtifact('art_1', 'ws_1');
    const art2 = makeArtifact('art_2', 'ws_2');
    const t1 = makeTask('tsk_1', ['ws_1']);
    const t2 = makeTask('tsk_2', ['ws_2']);
    const t3 = makeTask('tsk_3', ['ws_1']);

    vi.spyOn(taskApi, 'unlinkWorkspace').mockResolvedValue({
      task: { ...t1, workspaceIds: [] },
    });
    vi.spyOn(taskApi, 'deleteTask').mockResolvedValue();
    vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      directories: [],
      workspaces: [ws1, ws2],
      sessions: [makeSession('ws_1'), makeSession('ws_2')],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [t1, t2, t3],
      workflowTemplates: [],
      workflowRuns: [],
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });

    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      mainView: 'tasks',
      workspacesById: { ws_1: ws1, ws_2: ws2 },
      workspaceOrder: ['ws_1', 'ws_2'],
      artifactsById: { art_1: art1, art_2: art2 },
      artifactIdsByWorkspace: { ws_1: ['art_1'], ws_2: ['art_2'] },
      tasksById: { tsk_1: t1, tsk_2: t2, tsk_3: t3 },
      taskOrder: ['tsk_1', 'tsk_2', 'tsk_3'],
      activeTaskId: 'tsk_1',
      stackedArtifactId: 'art_1',
      stackedArtifactIdByTask: { tsk_1: 'art_1', tsk_2: 'art_2', tsk_3: 'art_1' },
      pendingDeleteTaskId: 'tsk_2',
      rightDrawerMode: 'task',
    });
    await useWorkbenchStore.getState().initialize();
    useWorkbenchStore.setState({
      activeTaskId: 'tsk_1',
      stackedArtifactId: 'art_1',
      stackedArtifactIdByTask: { tsk_1: 'art_1', tsk_2: 'art_2', tsk_3: 'art_1' },
      pendingDeleteTaskId: 'tsk_2',
      rightDrawerMode: 'task',
    });

    const s = () => useWorkbenchStore.getState();

    // Unlinking ws_1 clears tsk_1's active & remembered stacked artifact referencing ws_1
    await s().unlinkWorkspaceFromTask('tsk_1', 'ws_1');
    expect(s().stackedArtifactId).toBeNull();
    expect(s().stackedArtifactIdByTask.tsk_1).toBeNull();
    expect(s().stackedArtifactIdByTask.tsk_3).toBe('art_1');

    // confirmDeleteTask removes tsk_2 entry from stackedArtifactIdByTask
    await s().confirmDeleteTask();
    expect('tsk_2' in s().stackedArtifactIdByTask).toBe(false);

    // WS workspace_deleted nulls out remembered task stacked artifact pointing to deleted ws_1
    useWorkbenchStore.setState({
      activeTaskId: 'tsk_3',
      stackedArtifactId: 'art_1',
      stackedArtifactIdByTask: { ...s().stackedArtifactIdByTask, tsk_3: 'art_1' },
    });
    expect(capturedWsEventHandler).not.toBeNull();
    capturedWsEventHandler?.({ eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_1' });
    expect(s().stackedArtifactId).toBeNull();
    expect(s().stackedArtifactIdByTask.tsk_3).toBeNull();

    // WS task_deleted removes task key completely
    useWorkbenchStore.setState({
      stackedArtifactIdByTask: { ...s().stackedArtifactIdByTask, tsk_3: 'art_2' },
    });
    capturedWsEventHandler?.({ eventSeq: 2, type: 'task_deleted', taskId: 'tsk_3' });
    expect('tsk_3' in s().stackedArtifactIdByTask).toBe(false);
  });
});
