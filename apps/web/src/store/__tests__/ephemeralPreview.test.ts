import type {
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  ServerWsEvent,
  Session,
  Workspace,
} from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { daemonClient } from '@/api/daemonClient';
import { useWorkbenchStore } from '../useWorkbenchStore';

let capturedWsEventHandler: ((event: ServerWsEvent) => void) | null = null;

vi.mock('@/api/wsClient', () => ({
  DaemonWsClient: class {
    connect() {}
    disconnect() {}
    syncSubscribedSessions() {}
    sendPresence() {}
    markSessionRead() {}
    markButlerRead() {}
    triggerResumeCheck() {}
    constructor(onEvent: (event: ServerWsEvent) => void) {
      capturedWsEventHandler = onEvent;
    }
  },
}));

vi.mock('@/api/desktopBridge', () => ({
  resolveDaemonConnection: vi.fn(async () => ({ baseUrl: 'http://127.0.0.1:41931', token: 'tok' })),
  getDesktopBridge: vi.fn(() => null),
  canRevealInFinder: vi.fn(() => true),
  canOpenLocalPath: vi.fn(() => true),
  revealInFinder: vi.fn(async () => true),
  openLocalPath: vi.fn(async () => true),
  openExternalUrl: vi.fn(),
}));

function makeWorkspace(id: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: id,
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

function makeSession(wsId: string): Session {
  return {
    id: `ses_${wsId}`,
    workspaceId: wsId,
    kind: 'primary',
    title: 'Main',
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'default',
    status: 'idle',
    turnCount: 0,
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
    kind: 'html',
    title: `${id}.html`,
    mimeType: 'text/html; charset=utf-8',
    sizeBytes: 100,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 100,
  };
}

describe('ephemeralPreviewByWorkspace lifecycle', () => {
  beforeEach(() => {
    capturedWsEventHandler = null;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps ephemeral local previews isolated from artifactsById and clears them on artifact open or close', () => {
    const ws1 = makeWorkspace('ws_1');
    const art1 = makeArtifact('art_1', 'ws_1');
    const preview: LocalFilePreviewDescriptor = {
      kind: 'html',
      title: 'ADE.html',
      filePath: '/repo/main/ADE.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 1024,
      rawUrl: '/api/local-preview/lp_1/raw',
      contentUrl: '/api/local-preview/lp_1/content',
      previewUrl: '/preview/local/sig/lp_1/ADE.html',
    };

    useWorkbenchStore.setState({
      activeWorkspaceId: 'ws_1',
      workspacesById: { ws_1: ws1 },
      workspaceOrder: ['ws_1'],
      artifactsById: { art_1: art1 },
      artifactIdsByWorkspace: { ws_1: ['art_1'] },
      activeArtifactIdByWorkspace: {},
      ephemeralPreviewByWorkspace: {},
      rightDrawerMode: 'closed',
    });

    const s = useWorkbenchStore.getState;
    s().openEphemeralPreview('ws_1', preview);
    expect(s().rightDrawerMode).toBe('artifacts');
    expect(s().ephemeralPreviewByWorkspace.ws_1).toEqual(preview);
    expect(s().artifactIdsByWorkspace.ws_1).toEqual(['art_1']);
    expect(Object.keys(s().artifactsById)).toEqual(['art_1']);

    s().openArtifactInDrawer('art_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBe('art_1');
    expect(s().ephemeralPreviewByWorkspace.ws_1).toBeNull();

    s().openEphemeralPreview('ws_1', preview);
    s().closeArtifactPreview('ws_1');
    expect(s().activeArtifactIdByWorkspace.ws_1).toBeNull();
    expect(s().ephemeralPreviewByWorkspace.ws_1).toBeNull();
  });

  it('prunes deleted workspace key from ephemeralPreviewByWorkspace on workspace_deleted WS event', async () => {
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
      ephemeralPreviewByWorkspace: {
        ws_1: {
          kind: 'html',
          title: 'ADE.html',
          filePath: '/repo/ADE.html',
          mimeType: 'text/html; charset=utf-8',
          sizeBytes: 100,
          rawUrl: '/api/local-preview/lp_1/raw',
        },
        ws_2: {
          kind: 'markdown',
          title: 'note.md',
          filePath: '/repo/note.md',
          mimeType: 'text/markdown; charset=utf-8',
          sizeBytes: 50,
          rawUrl: '/api/local-preview/lp_2/raw',
        },
      },
    });
    await useWorkbenchStore.getState().initialize();

    expect(typeof capturedWsEventHandler).toBe('function');
    capturedWsEventHandler?.({ eventSeq: 1, type: 'workspace_deleted', workspaceId: 'ws_1' });

    const nextEph = useWorkbenchStore.getState().ephemeralPreviewByWorkspace;
    expect('ws_1' in nextEph).toBe(false);
    expect(nextEph.ws_2?.title).toBe('note.md');
  });
});
