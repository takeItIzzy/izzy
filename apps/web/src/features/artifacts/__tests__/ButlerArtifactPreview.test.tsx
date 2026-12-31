import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta, ServerWsEvent, Session, WorkflowRun, Workspace } from '@izzy/shared';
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

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { daemonClient } from '@/api/daemonClient';
import { workflowApi } from '@/api/workflowApi';
import { TooltipProvider } from '@/components/ui/tooltip';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import {
  DEFAULT_RIGHT_DRAWER_PREFERENCES,
  getSavedRightDrawerPreferences,
  saveRightDrawerPreferences,
} from '@/store/rightDrawerPreferences';
import { INITIAL_TASK_STATE } from '@/store/taskStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { INITIAL_WORKFLOW_STORE_STATE } from '@/store/workflowStoreTypes';
import { ArtifactDrawer, jumpToArtifactOriginSession } from '../ArtifactDrawer';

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

function makeWorkspace(
  id: string,
  title: string,
  status: Workspace['status'] = 'active',
): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title,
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

function makeSession(id: string, workspaceId: string, closedAt?: number): Session {
  return {
    id,
    workspaceId,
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
    ...(closedAt !== undefined ? { closedAt } : {}),
  };
}

function makeArtifact(id: string, workspaceId: string, title: string): ArtifactMeta {
  return {
    id,
    workspaceId,
    sessionId: `ses_${workspaceId}`,
    turnId: 'trn_1',
    kind: 'markdown',
    title,
    sourcePath: title,
    mimeType: 'text/markdown',
    sizeBytes: 120,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 200,
  };
}

function makeDraftRun(id: string, workspaceId: string): WorkflowRun {
  return {
    id,
    workspaceId,
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Draft Run',
    goal: '',
    status: 'draft',
    currentNodeId: 'n1',
    graph: {
      nodes: [
        {
          id: 'n1',
          kind: 'agent',
          title: 'Node 1',
          mode: 'auto',
          reentry: 'reuse',
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
          sop: '',
        },
      ],
      edges: [],
    },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {
      n1: { status: 'pending', round: 0, summary: '', artifactIds: [], sessionIds: [] },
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

function isButtonDisabled(html: string, ariaLabel: string): boolean {
  const match = html.match(new RegExp(`<[^>]*aria-label="${ariaLabel}"[^>]*>`));
  expect(match, `expected control with aria-label="${ariaLabel}"`).not.toBeNull();
  return match![0].includes('disabled=""');
}

describe('Butler in-place artifact preview & cross-view session jump', () => {
  const ws1 = makeWorkspace('ws_1', 'Workspace One');
  const ws2 = makeWorkspace('ws_2', 'Workspace Two');
  const ws3Archived = makeWorkspace('ws_3', 'Archived WS', 'archived');
  const ses1 = makeSession('ses_ws_1', 'ws_1');
  const ses2Open = makeSession('ses_ws_2', 'ws_2');
  const ses2Closed = makeSession('ses_ws_2_closed', 'ws_2', 150);
  const ses3Closed = makeSession('ses_ws_3', 'ws_3', 160);
  const artWs1 = makeArtifact('art_ws1', 'ws_1', 'ws1-only.md');
  const artWs2First = makeArtifact('art_ws2_1', 'ws_2', 'ws2-first.md');
  const artWs2Second = makeArtifact('art_ws2_2', 'ws_2', 'ws2-second.md');
  const s = () => useWorkbenchStore.getState();

  beforeEach(() => {
    capturedWsEventHandler = null;
    vi.stubGlobal('window', {
      localStorage: createMemoryStorage(),
      sessionStorage: createMemoryStorage(),
      location: { href: 'http://localhost:5173/' },
      history: { replaceState: vi.fn() },
      innerWidth: 1440,
    });
    vi.spyOn(daemonClient, 'getArtifactContent').mockResolvedValue({
      id: 'art_ws2_1',
      versionId: 'ver_art_ws2_1',
      kind: 'markdown',
      content: 'Preview content',
      updatedAt: 200,
    });
    vi.spyOn(daemonClient, 'activateWorkspace').mockImplementation(async (id) => ({
      workspace: id === 'ws_2' ? ws2 : id === 'ws_3' ? ws3Archived : ws1,
    }));
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockImplementation(async (id) => ({
      workspace: id === 'ws_2' ? ws2 : id === 'ws_3' ? ws3Archived : ws1,
    }));
    vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: ws2,
      session: { ...ses2Closed, closedAt: undefined },
    });
    vi.spyOn(daemonClient, 'refreshModels').mockResolvedValue({ providers: [], models: [] });

    const initialPrefs = {
      ...DEFAULT_RIGHT_DRAWER_PREFERENCES,
      butler: { mode: 'butler' as const, mainCollapsed: false },
    };
    saveRightDrawerPreferences(initialPrefs);

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      ...INITIAL_TASK_STATE,
      ...INITIAL_WORKFLOW_STORE_STATE,
      daemonStatus: 'ready',
      daemonError: null,
      mainView: 'butler',
      activeWorkspaceId: 'ws_1',
      workspacesById: { ws_1: ws1, ws_2: ws2, ws_3: ws3Archived },
      workspaceOrder: ['ws_1', 'ws_2', 'ws_3'],
      sessionsById: {
        [ses1.id]: ses1,
        [ses2Open.id]: ses2Open,
        [ses2Closed.id]: ses2Closed,
        [ses3Closed.id]: ses3Closed,
      },
      primarySessionIdsByWorkspace: {
        ws_1: [ses1.id],
        ws_2: [ses2Open.id, ses2Closed.id],
        ws_3: [ses3Closed.id],
      },
      artifactsById: {
        [artWs1.id]: artWs1,
        [artWs2First.id]: artWs2First,
        [artWs2Second.id]: artWs2Second,
      },
      artifactIdsByWorkspace: {
        ws_1: [artWs1.id],
        ws_2: [artWs2First.id, artWs2Second.id],
        ws_3: [],
      },
      activeArtifactIdByWorkspace: { ws_1: artWs1.id },
      butlerPreviewArtifactId: null,
      rightDrawerMode: 'butler',
      rightDrawerPrefs: initialPrefs,
      mainPaneCollapsed: false,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('opens and closes preview in place without switching views or mutating workspace/butler prefs', () => {
    const contentSpy = vi.spyOn(daemonClient, 'getArtifactContent');

    s().openButlerArtifactPreview('art_ws2_1');
    expect(s().mainView).toBe('butler');
    expect(s().activeWorkspaceId).toBe('ws_1');
    expect(s().butlerPreviewArtifactId).toBe('art_ws2_1');
    expect(s().rightDrawerMode).toBe('artifacts');
    expect(s().activeArtifactIdByWorkspace).toEqual({ ws_1: 'art_ws1' });
    expect(getSavedRightDrawerPreferences().butler).toEqual({
      mode: 'butler',
      mainCollapsed: false,
    });
    expect(contentSpy).toHaveBeenCalledWith('art_ws2_1', undefined);

    s().closeButlerArtifactPreview();
    expect(s().butlerPreviewArtifactId).toBeNull();
    expect(s().rightDrawerMode).toBe('closed');
    expect(s().mainPaneCollapsed).toBe(false);
    expect(s().activeArtifactIdByWorkspace).toEqual({ ws_1: 'art_ws1' });
    expect(getSavedRightDrawerPreferences().butler).toEqual({
      mode: 'butler',
      mainCollapsed: false,
    });
  });

  it('clears butlerPreviewArtifactId on drawer mode switches and leaving butler view without clobbering butler pref', async () => {
    vi.spyOn(workflowApi, 'startRun').mockResolvedValue({
      run: { ...makeDraftRun('wfr_draft', 'ws_2'), status: 'running' },
      landingSession: undefined,
    });

    s().openButlerArtifactPreview('art_ws2_1');
    s().setRightDrawerMode('closed');
    expect(s().butlerPreviewArtifactId).toBeNull();
    expect(getSavedRightDrawerPreferences().butler).toEqual({
      mode: 'butler',
      mainCollapsed: false,
    });

    s().openButlerArtifactPreview('art_ws2_1');
    s().setRightDrawerMode('butler');
    expect(s().butlerPreviewArtifactId).toBeNull();

    s().openButlerArtifactPreview('art_ws2_1');
    await s().selectWorkspace('ws_2');
    expect(s().butlerPreviewArtifactId).toBeNull();

    s().openButler();
    s().openButlerArtifactPreview('art_ws2_1');
    s().openTasksBoard();
    expect(s().butlerPreviewArtifactId).toBeNull();

    s().openButler();
    s().openButlerArtifactPreview('art_ws2_1');
    s().openWorkflowTemplates();
    expect(s().butlerPreviewArtifactId).toBeNull();

    s().openButler();
    s().openButlerArtifactPreview('art_ws2_1');
    await s().startDraftWorkflowRun('wfr_draft');
    expect(s().mainView).toBe('workspace');
    expect(s().butlerPreviewArtifactId).toBeNull();
    expect(s().rightDrawerMode).toBe('closed');
  });

  it('clears butler preview on workspace_deleted for target workspace and on bootstrap resync when artifact is missing', async () => {
    const bootBase = {
      directories: [],
      workspaces: [ws1, ws2],
      sessions: [ses1, ses2Open],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };
    const bootSpy = vi.spyOn(daemonClient, 'bootstrap').mockResolvedValue({
      ...bootBase,
      artifacts: [artWs1, artWs2First, artWs2Second],
    });
    await s().initialize();
    expect(capturedWsEventHandler).not.toBeNull();

    s().openButlerArtifactPreview('art_ws2_1');
    capturedWsEventHandler?.({ eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_3' });
    expect(s().butlerPreviewArtifactId).toBe('art_ws2_1');
    expect(s().rightDrawerMode).toBe('artifacts');

    // Resync with artifact still present keeps preview open
    await s().initialize();
    expect(s().butlerPreviewArtifactId).toBe('art_ws2_1');
    expect(s().rightDrawerMode).toBe('artifacts');

    // Resync without artifact clears preview and closes drawer
    bootSpy.mockResolvedValueOnce({ ...bootBase, artifacts: [artWs1] });
    await s().initialize();
    expect(s().butlerPreviewArtifactId).toBeNull();
    expect(s().rightDrawerMode).toBe('closed');

    // Deleting the workspace owning the previewed artifact clears it and closes drawer
    useWorkbenchStore.setState({
      artifactsById: { ...s().artifactsById, [artWs2First.id]: artWs2First },
      artifactIdsByWorkspace: { ...s().artifactIdsByWorkspace, ws_2: [artWs2First.id] },
    });
    s().openButlerArtifactPreview('art_ws2_1');
    capturedWsEventHandler?.({ eventSeq: 2, type: 'workspace_deleted', workspaceId: 'ws_2' });
    expect(s().butlerPreviewArtifactId).toBeNull();
    expect(s().rightDrawerMode).toBe('closed');
  });

  it('renders ArtifactDrawer in butler mode with workspace subtitle, 关闭预览, ws_2 prev/next, and empty state when null', () => {
    const emptyHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactDrawer />
      </TooltipProvider>,
    );
    expect(emptyHtml).toContain('暂无产物');
    expect(emptyHtml).not.toContain('ws1-only.md');

    s().openButlerArtifactPreview('art_ws2_1');
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactDrawer />
      </TooltipProvider>,
    );
    expect(html).toContain('ws2-first.md');
    expect(html).toContain('Workspace Two');
    expect(html).toContain('aria-label="关闭预览"');
    expect(html).not.toContain('ws1-only.md');
    expect(html).not.toContain('返回画布');
    expect(isButtonDisabled(html, '上一个')).toBe(true);
    expect(isButtonDisabled(html, '下一个')).toBe(false);
  });

  it('jumps from butler preview to open, closed, and archived origin sessions', async () => {
    const selectWsSpy = vi.spyOn(s(), 'selectWorkspace');
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession');

    await jumpToArtifactOriginSession('ws_2', 'ses_ws_2');
    expect(selectWsSpy).toHaveBeenCalledWith('ws_2');
    expect(s().mainView).toBe('workspace');
    expect(s().activeWorkspaceId).toBe('ws_2');
    expect(s().activeSessionIdByWorkspace.ws_2).toBe('ses_ws_2');

    useWorkbenchStore.setState({ mainView: 'butler' });
    await jumpToArtifactOriginSession('ws_2', 'ses_ws_2_closed');
    expect(reopenSpy).toHaveBeenCalledWith('ses_ws_2_closed');
    expect(s().activeSessionIdByWorkspace.ws_2).toBe('ses_ws_2_closed');

    reopenSpy.mockClear();
    useWorkbenchStore.setState({ mainView: 'butler' });
    await jumpToArtifactOriginSession('ws_3', 'ses_ws_3');
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(s().activeWorkspaceId).toBe('ws_3');
    expect(s().activeSessionIdByWorkspace.ws_3).toBe('ses_ws_3');
  });
});
