import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ArtifactMeta,
  LocalFilePreviewDescriptor,
  Session,
  Turn,
  Workspace,
} from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  markdownCalls: [] as Array<{
    mediaAdapter?: {
      openActionVariant?: 'drawer' | 'preview';
      onOpenArtifact?: (artifactId: string) => void;
    };
    onOpenUrl?: (url: string) => void;
  }>,
  originClicks: [] as Array<(() => void) | undefined>,
  toasts: [] as Array<{ tone: string; message: string }>,
  externalUrls: [] as string[],
}));

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mock = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mock };
});

vi.mock('@/components/patterns/notifyToast', () => ({
  notifyToast: (tone: string, message: string) => captured.toasts.push({ tone, message }),
}));

vi.mock('@/api/desktopBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/desktopBridge')>();
  return { ...actual, openExternalUrl: (url: string) => captured.externalUrls.push(url) };
});

vi.mock('@/components/patterns/MarkdownProse', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/patterns/MarkdownProse')>();
  return {
    ...actual,
    MarkdownProse: (props: ComponentProps<typeof actual.MarkdownProse>) => {
      captured.markdownCalls.push({
        mediaAdapter: props.mediaAdapter,
        onOpenUrl: props.onOpenUrl,
      });
      return <actual.MarkdownProse {...props} />;
    },
  };
});

vi.mock('@/components/patterns/MessageOriginCapsule', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/components/patterns/MessageOriginCapsule')>();
  return {
    ...actual,
    MessageOriginCapsule: (props: ComponentProps<typeof actual.MessageOriginCapsule>) => {
      captured.originClicks.push(props.onClick);
      return <actual.MessageOriginCapsule {...props} />;
    },
  };
});

import { daemonClient } from '@/api/daemonClient';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ArtifactStackedPreviewSheet } from '@/features/artifacts/ArtifactStackedPreviewSheet';
import { MessageTurn } from '@/features/chat/MessageTurn';
import { MobileArtifactPreviewScreen } from '@/features/mobile/artifacts/MobileArtifactPreviewScreen';
import { MobileSideChatSheet } from '@/features/mobile/chat/MobileSideChatSheet';
import {
  createMobileNavigation,
  MobileNavigationProvider,
} from '@/features/mobile/navigation/MobileNavigationProvider';
import { INITIAL_ENTITIES_STATE } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  DEFAULT_DESKTOP_NAVIGATION,
  openDesktopSession,
  useWorkbenchNavigation,
  WorkbenchNavigationOverride,
  WorkbenchNavigationProvider,
  type WorkbenchNavigation,
} from '../WorkbenchNavigationContext';

const makeWs = (id: string, status: Workspace['status'] = 'active'): Workspace => ({
  id,
  directoryId: null,
  primarySessionId: `ses_${id}`,
  activeSessionId: `ses_${id}`,
  title: `WS ${id}`,
  kind: 'scratch',
  status,
  sourcePath: `/repo/${id}`,
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 100,
  createdAt: 100,
});

const makeSes = (id: string, workspaceId: string, overrides: Partial<Session> = {}): Session => ({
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
  ...overrides,
});

const makeArt = (
  id: string,
  workspaceId: string,
  kind: ArtifactMeta['kind'],
  title: string,
): ArtifactMeta => ({
  id,
  workspaceId,
  sessionId: `ses_${workspaceId}`,
  kind,
  title,
  sourcePath: title,
  mimeType: kind === 'image' ? 'image/png' : 'text/markdown',
  sizeBytes: 512,
  rawUrl: `/api/artifacts/${id}/raw`,
  createdAt: 100,
  updatedAt: 200,
});

const SAMPLE_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'markdown',
  title: 'local.md',
  filePath: '/repo/ws_1/local.md',
  mimeType: 'text/markdown',
  sizeBytes: 128,
  rawUrl: '/api/local-preview/lp_1/raw',
  contentUrl: '/api/local-preview/lp_1/content',
};

describe('WorkbenchNavigationContext and dual-host providers', () => {
  const initialState = useWorkbenchStore.getState();

  beforeEach(() => {
    captured.markdownCalls.length = 0;
    captured.originClicks.length = 0;
    captured.toasts.length = 0;
    captured.externalUrls.length = 0;

    useWorkbenchStore.setState({
      ...INITIAL_ENTITIES_STATE,
      daemonStatus: 'ready',
      mainView: 'workspace',
      rightDrawerMode: 'closed',
      activeWorkspaceId: 'ws_1',
      workspacesById: {
        ws_1: makeWs('ws_1'),
        ws_2: makeWs('ws_2'),
        ws_3: makeWs('ws_3', 'archived'),
      },
      workspaceOrder: ['ws_1', 'ws_2', 'ws_3'],
      sessionsById: {
        ses_ws_1: makeSes('ses_ws_1', 'ws_1'),
        ses_ws_2: makeSes('ses_ws_2', 'ws_2'),
        ses_ws_2_closed: makeSes('ses_ws_2_closed', 'ws_2', { closedAt: 150 }),
        ses_ws_3_closed: makeSes('ses_ws_3_closed', 'ws_3', { closedAt: 160 }),
        ses_node: makeSes('ses_node', 'ws_2', { kind: 'workflow_node' }),
        ses_side: makeSes('ses_side', 'ws_1', { kind: 'side', parentSessionId: 'ses_ws_1' }),
      },
      primarySessionIdsByWorkspace: {
        ws_1: ['ses_ws_1'],
        ws_2: ['ses_ws_2', 'ses_ws_2_closed'],
        ws_3: ['ses_ws_3_closed'],
      },
      sideSessionIdsByParent: { ses_ws_1: ['ses_side'] },
      activeSideSessionByParent: { ses_ws_1: 'ses_side' },
      artifactsById: {
        art_img: makeArt('art_img', 'ws_1', 'image', 'shot.png'),
        art_md_1: makeArt('art_md_1', 'ws_1', 'markdown', 'spec.md'),
        art_md_2: makeArt('art_md_2', 'ws_2', 'markdown', 'other.md'),
      },
      artifactIdsByWorkspace: { ws_1: ['art_img', 'art_md_1'], ws_2: ['art_md_2'] },
      artifactContentById: {
        art_md_1: 'See [Other](other.md) and http://localhost:5173/demo and https://example.com',
      },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState(initialState, true);
  });

  it('routes openDesktopSession across workflow_node, open, closed, and archived sessions', async () => {
    const { ws_2: ws2, ws_3: ws3 } = useWorkbenchStore.getState().workspacesById;
    const sesClosed = useWorkbenchStore.getState().sessionsById.ses_ws_2_closed!;
    vi.spyOn(daemonClient, 'activateWorkspace').mockImplementation(async (id) => ({
      workspace: id === 'ws_3' ? ws3! : ws2!,
    }));
    vi.spyOn(daemonClient, 'listTurns').mockResolvedValue({ turns: [], hasMore: false });
    vi.spyOn(daemonClient, 'listArtifacts').mockResolvedValue({ artifacts: [] });
    vi.spyOn(daemonClient, 'listAnnotations').mockResolvedValue({ annotations: [] });
    vi.spyOn(daemonClient, 'patchWorkspace').mockImplementation(async (id) => ({
      workspace: id === 'ws_3' ? ws3! : ws2!,
    }));
    const reopenSpy = vi.spyOn(daemonClient, 'reopenSession').mockResolvedValue({
      workspace: ws2!,
      session: { ...sesClosed, closedAt: undefined },
    });
    const openNodeSpy = vi.spyOn(useWorkbenchStore.getState(), 'openWorkflowNodeSession');
    const selectWsSpy = vi.spyOn(useWorkbenchStore.getState(), 'selectWorkspace');

    await openDesktopSession('ws_2', 'ses_node');
    expect(openNodeSpy).toHaveBeenCalledWith('ses_node');

    selectWsSpy.mockClear();
    useWorkbenchStore.setState({ mainView: 'workspace', activeWorkspaceId: 'ws_1' });
    await openDesktopSession('ws_1', 'ses_ws_1');
    expect(selectWsSpy).not.toHaveBeenCalled();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace.ws_1).toBe('ses_ws_1');

    selectWsSpy.mockClear();
    await openDesktopSession('ws_2', 'ses_ws_2_closed');
    expect(selectWsSpy).toHaveBeenCalledWith('ws_2');
    expect(reopenSpy).toHaveBeenCalledWith('ses_ws_2_closed');

    reopenSpy.mockClear();
    await openDesktopSession('ws_3', 'ses_ws_3_closed');
    expect(reopenSpy).not.toHaveBeenCalled();
    expect(useWorkbenchStore.getState().activeSessionIdByWorkspace.ws_3).toBe('ses_ws_3_closed');

    // Unhydrated session in ws_2 should activate ws_2 first before selecting the session
    selectWsSpy.mockClear();
    openNodeSpy.mockClear();
    const selectTabSpy = vi.spyOn(useWorkbenchStore.getState(), 'selectSessionTab');
    useWorkbenchStore.setState({ mainView: 'butler', activeWorkspaceId: null });
    await openDesktopSession('ws_2', 'ses_lazy');
    expect(openNodeSpy).not.toHaveBeenCalled();
    expect(selectWsSpy).toHaveBeenCalledWith('ws_2');
    expect(selectTabSpy).toHaveBeenCalledWith('ws_2', 'ses_lazy');
    expect(DEFAULT_DESKTOP_NAVIGATION.host).toBe('desktop');
  });

  it('merges WorkbenchNavigationOverride, runs beforeNavigate first, and keeps openSideSession optional', () => {
    const order: string[] = [];
    const parentNav: WorkbenchNavigation = {
      host: 'mobile',
      openArtifact: () => order.push('parent:artifact'),
      openLocalFilePreview: () => order.push('parent:local'),
      openSession: () => order.push('parent:session'),
      openWorkflowRun: () => order.push('parent:wf'),
      openTask: () => order.push('parent:task'),
      openWorkspace: () => order.push('parent:ws'),
      openButler: () => order.push('parent:butler'),
      openUrl: () => order.push('parent:url'),
    };
    let withoutSide: WorkbenchNavigation | undefined;
    let withSide: WorkbenchNavigation | undefined;
    function Probe({ slot }: { readonly slot: 'a' | 'b' }) {
      const nav = useWorkbenchNavigation();
      if (slot === 'a') withoutSide = nav;
      else withSide = nav;
      return null;
    }

    renderToStaticMarkup(
      <WorkbenchNavigationProvider value={parentNav}>
        <WorkbenchNavigationOverride
          beforeNavigate={() => order.push('before')}
          openArtifact={() => order.push('override:artifact')}
        >
          <Probe slot="a" />
          <WorkbenchNavigationOverride openSideSession={() => order.push('override:side')}>
            <Probe slot="b" />
          </WorkbenchNavigationOverride>
        </WorkbenchNavigationOverride>
      </WorkbenchNavigationProvider>,
    );

    expect(withoutSide?.openSideSession).toBeUndefined();
    withoutSide?.openArtifact('art_md_1');
    withoutSide?.openSession('ws_1', 'ses_ws_1');
    expect(order).toEqual(['before', 'override:artifact', 'before', 'parent:session']);
    order.length = 0;
    withSide?.openSideSession?.('ses_side');
    expect(order).toEqual(['override:side']);
  });

  it('routes createMobileNavigation intents without touching desktop rightDrawerMode', () => {
    const deps = {
      getTopWorkspaceId: () => 'ws_2',
      onOpenArtifactPreview: vi.fn(),
      onOpenLocalFilePreview: vi.fn(),
      onOpenWorkspace: vi.fn(),
      onOpenWorkflowRun: vi.fn(),
      onOpenButler: vi.fn(),
      onOpenBrowser: vi.fn(),
      onOpenTask: vi.fn(),
    };
    const nav = createMobileNavigation(deps);
    nav.openArtifact('art_md_1');
    expect(deps.onOpenArtifactPreview).toHaveBeenCalledWith('ws_1', 'art_md_1');
    nav.openArtifact('art_missing');
    expect(captured.toasts.at(-1)).toEqual({ tone: 'info', message: '该产物已不存在' });
    nav.openLocalFilePreview('ws_1', SAMPLE_PREVIEW);
    expect(deps.onOpenLocalFilePreview).toHaveBeenCalledWith('ws_1', SAMPLE_PREVIEW);
    nav.openSession('', 'ses_ws_2');
    expect(deps.onOpenWorkspace).toHaveBeenCalledWith('ws_2', 'ses_ws_2');
    nav.openWorkflowRun('ws_1', 'wfr_1');
    expect(deps.onOpenWorkflowRun).toHaveBeenCalledWith('ws_1', 'wfr_1');
    nav.openWorkspace('ws_1');
    expect(deps.onOpenWorkspace).toHaveBeenCalledWith('ws_1');
    nav.openWorkspace('ws_missing');
    expect(captured.toasts.at(-1)).toEqual({ tone: 'info', message: '该工作区已不存在或已归档' });
    nav.openButler();
    expect(deps.onOpenButler).toHaveBeenCalledTimes(1);
    nav.openUrl('http://localhost:5173/a', { workspaceId: 'ws_1' });
    nav.openUrl('http://127.0.0.1:3000/b');
    nav.openUrl('https://example.com/docs');
    expect(deps.onOpenBrowser).toHaveBeenNthCalledWith(1, 'ws_1', 'http://localhost:5173/a');
    expect(deps.onOpenBrowser).toHaveBeenNthCalledWith(2, 'ws_2', 'http://127.0.0.1:3000/b');
    expect(captured.externalUrls).toEqual(['https://example.com/docs']);
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
  });

  it('wires mobile MessageTurn media cards, artifact links, and node origin capsules via MobileNavigationProvider', () => {
    const deps = {
      getTopWorkspaceId: () => 'ws_1',
      onOpenArtifactPreview: vi.fn(),
      onOpenLocalFilePreview: vi.fn(),
      onOpenWorkspace: vi.fn(),
      onOpenWorkflowRun: vi.fn(),
      onOpenButler: vi.fn(),
      onOpenBrowser: vi.fn(),
    };
    const turn: Turn = {
      id: 'trn_m1',
      sessionId: 'ses_ws_1',
      seq: 1,
      userText: '检查产物',
      userAttachments: [],
      origin: { kind: 'session_message', sourceSessionId: 'ses_missing_node', label: 'Node' },
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        { id: 'i1', seq: 1, type: 'assistant_text', text: '![Shot](shot.png)\n[Spec](spec.md)' },
        { id: 'i2', seq: 2, type: 'artifact_ref', artifactId: 'art_img' },
      ],
      createdAt: 1,
      completedAt: 2,
    };
    renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider {...deps}>
          <MessageTurn turn={turn} compact mobile />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );
    const md = captured.markdownCalls.at(-1);
    expect(md?.mediaAdapter?.openActionVariant).toBe('preview');
    md?.mediaAdapter?.onOpenArtifact?.('art_img');
    md?.mediaAdapter?.onOpenArtifact?.('art_md_1');
    expect(deps.onOpenArtifactPreview).toHaveBeenNthCalledWith(1, 'ws_1', 'art_img');
    expect(deps.onOpenArtifactPreview).toHaveBeenNthCalledWith(2, 'ws_1', 'art_md_1');
    captured.originClicks.at(0)?.();
    expect(deps.onOpenWorkspace).toHaveBeenCalledWith('ws_1', 'ses_missing_node');
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
  });

  it('closes MobileSideChatSheet before delegating navigation and overrides preview screens', () => {
    const order: string[] = [];
    const sideTurn: Turn = {
      id: 'trn_side_1',
      sessionId: 'ses_side',
      seq: 1,
      userText: '追问',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [{ id: 's1', seq: 1, type: 'assistant_text', text: '[Spec](spec.md)' }],
      createdAt: 1,
      completedAt: 2,
    };
    useWorkbenchStore.setState({ turnsBySession: { ses_side: [sideTurn] } });
    renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_1'}
          onOpenArtifactPreview={() => order.push('openArtifact')}
          onOpenWorkspace={() => order.push('openSession')}
          onOpenWorkflowRun={() => order.push('openWorkflowRun')}
          onOpenButler={() => order.push('openButler')}
          onOpenBrowser={() => order.push('openBrowser')}
        >
          <MobileSideChatSheet
            open
            workspaceId="ws_1"
            parentSessionId="ses_ws_1"
            onClose={() => order.push('onClose')}
          />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );
    captured.markdownCalls.at(-1)?.mediaAdapter?.onOpenArtifact?.('art_md_1');
    expect(order).toEqual(['onClose', 'openArtifact']);

    captured.markdownCalls.length = 0;
    const onSelectArtifact = vi.fn();
    const onOpenArtifactPreview = vi.fn();
    const onOpenBrowser = vi.fn();
    renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_1'}
          onOpenArtifactPreview={onOpenArtifactPreview}
          onOpenWorkspace={vi.fn()}
          onOpenWorkflowRun={vi.fn()}
          onOpenButler={vi.fn()}
          onOpenBrowser={onOpenBrowser}
        >
          <MobileArtifactPreviewScreen
            workspaceId="ws_1"
            artifactId="art_md_1"
            onBack={vi.fn()}
            onSelectArtifact={onSelectArtifact}
            onJumpSession={vi.fn()}
          />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );
    const mobileMd = captured.markdownCalls.at(-1);
    mobileMd?.mediaAdapter?.onOpenArtifact?.('art_img');
    expect(onSelectArtifact).toHaveBeenCalledWith('art_img');
    expect(onOpenArtifactPreview).not.toHaveBeenCalled();
    mobileMd?.mediaAdapter?.onOpenArtifact?.('art_md_2');
    expect(onOpenArtifactPreview).toHaveBeenCalledWith('ws_2', 'art_md_2');
    onSelectArtifact.mockClear();
    mobileMd?.mediaAdapter?.onOpenArtifact?.('art_missing');
    expect(onSelectArtifact).not.toHaveBeenCalled();
    expect(captured.toasts.at(-1)).toEqual({ tone: 'info', message: '该产物已不存在' });
    mobileMd?.onOpenUrl?.('http://localhost:5173/demo');
    mobileMd?.onOpenUrl?.('https://example.com');
    expect(onOpenBrowser).toHaveBeenCalledWith('ws_1', 'http://localhost:5173/demo');
    expect(captured.externalUrls).toEqual(['https://example.com']);

    captured.markdownCalls.length = 0;
    const onDesktopSelect = vi.fn();
    const drawerSpy = vi.spyOn(useWorkbenchStore.getState(), 'openArtifactInDrawer');
    renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactStackedPreviewSheet
          artifact={useWorkbenchStore.getState().artifactsById.art_md_1!}
          orderedArtifacts={[useWorkbenchStore.getState().artifactsById.art_md_1!]}
          backLabel="关闭预览"
          onSelectArtifact={onDesktopSelect}
          onBack={vi.fn()}
        />
      </TooltipProvider>,
    );
    const desktopMd = captured.markdownCalls.at(-1);
    expect(desktopMd?.mediaAdapter?.openActionVariant).toBe('drawer');
    desktopMd?.mediaAdapter?.onOpenArtifact?.('art_img');
    expect(onDesktopSelect).toHaveBeenCalledWith('art_img');
    expect(drawerSpy).not.toHaveBeenCalled();
  });
});
