import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta, Session, Turn, Workspace } from '@izzy/shared';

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

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSlice';
import { MobileChatScreen } from '../MobileChatScreen';
import { MobileChatStream } from '../MobileChatStream';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(): Workspace {
  return {
    id: 'ws_chat',
    directoryId: null,
    primarySessionId: 'ses_chat',
    activeSessionId: 'ses_chat',
    title: '滚动测试工作区',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(turnCount: number): Session {
  return {
    id: 'ses_chat',
    workspaceId: 'ws_chat',
    kind: 'primary',
    title: '主会话',
    provider: 'codex',
    providerLocked: false,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount,
    openedAt: 100,
    createdAt: 100,
    updatedAt: 100,
  };
}

function makeTurn(): Turn {
  return {
    id: 'trn_chat_1',
    sessionId: 'ses_chat',
    seq: 1,
    userText: '给我一份长总结',
    userAttachments: [],
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'completed',
    items: [
      {
        id: 'itm_text_1',
        seq: 1,
        type: 'assistant_text',
        text: '这是移动端自动滚动锚点测试内容。',
      },
    ],
    createdAt: 100,
    completedAt: 200,
  };
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

function makeCreationJob(overrides: Partial<WorkspaceCreationJob> = {}): WorkspaceCreationJob {
  return {
    clientJobId: 'wcj_test_1',
    workspaceId: null,
    sessionId: null,
    createdDirectoryId: null,
    uploadedAttachmentIds: [],
    phase: 'provisioning',
    startedAt: 100,
    targetLabel: '临时项目',
    targetFooterContext: '目录: 临时项目 · 取消将撤回创建并还原输入',
    promptText: '准备新工作区测试消息',
    rollback: {
      text: '准备新工作区测试消息',
      attachments: [],
      directoryId: null,
      model: {
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
      },
    },
    steps: [
      {
        key: 'session_connect',
        title: '启动会话与模型连接',
        detail: 'GPT-6.3-Astra · 注册 MCP Bridge 并派发首条消息',
        state: 'running',
        startedAt: 100,
      },
    ],
    ...overrides,
  };
}

describe('MobileChatStream and MobileChatScreen scroll integration', () => {
  it('renders scroll container attributes, MessageTurn anchors, and ScrollToBottomButton', () => {
    const ws = makeWorkspace();
    const session = makeSession(1);
    const turn = makeTurn();
    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      sessionsById: { [session.id]: session },
      primarySessionIdsByWorkspace: { [ws.id]: [session.id] },
      activeSessionIdByWorkspace: { [ws.id]: session.id },
      turnsBySession: { [session.id]: [turn] },
    });

    const html = renderToStaticMarkup(
      <MobileChatStream
        workspaceId={ws.id}
        sessionId={session.id}
        turns={[turn]}
        onOpenSideChat={() => {}}
      />,
    );

    const scrollerTag = html.match(/<div[^>]*data-mobile-chat-scroll="true"[^>]*>/)?.[0] ?? '';
    expect(scrollerTag).not.toBe('');
    expect(scrollerTag).toContain('tabindex="-1"');
    expect(scrollerTag).toContain('overflow-x-hidden');
    expect(scrollerTag).toContain('overflow-y-auto');
    expect(scrollerTag).toContain('overscroll-y-contain');
    expect(html).toContain(`data-turn-agent-body="${turn.id}"`);
    expect(html).toContain(`data-turn-assistant-turn="${turn.id}"`);
    expect(html).toContain('data-scroll-to-bottom="true"');
  });

  it('hides the stream in centered draft state and shows it once turns exist', () => {
    const ws = makeWorkspace();
    const emptySession = makeSession(0);
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { [emptySession.id]: emptySession },
      primarySessionIdsByWorkspace: { [ws.id]: [emptySession.id] },
      activeSessionIdByWorkspace: { [ws.id]: emptySession.id },
      turnsBySession: { [emptySession.id]: [] },
    });

    const draftHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={ws.id} onBack={() => {}} />,
    );
    expect(draftHtml).not.toContain('data-mobile-chat-scroll="true"');
    expect(draftHtml).not.toContain('data-scroll-to-bottom="true"');

    const turn = makeTurn();
    const populatedSession = makeSession(1);
    useWorkbenchStore.setState({
      sessionsById: { [populatedSession.id]: populatedSession },
      turnsBySession: { [populatedSession.id]: [turn] },
    });

    const streamHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={ws.id} onBack={() => {}} />,
    );
    expect(streamHtml).toContain('data-mobile-chat-scroll="true"');
    expect(streamHtml).toContain('data-scroll-to-bottom="true"');
  });

  it('shows WorkspaceCreationView across draft, transition frame, and created workspace while hiding composer and header actions', () => {
    const ws = makeWorkspace();
    const otherWs: Workspace = { ...ws, id: 'ws_other', title: '其他工作区' };
    const session = makeSession(0);
    const otherSession: Session = { ...session, id: 'ses_other', workspaceId: otherWs.id };

    // 1. Draft submit (workspaceId=null, job.workspaceId=null)
    useWorkbenchStore.setState({
      activeWorkspaceId: null,
      workspacesById: {},
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
      workspaceCreationJob: makeCreationJob({ workspaceId: null }),
    });
    const draftJobHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={null} onBack={() => {}} />,
    );
    expect(draftJobHtml).toContain('data-workspace-creation-view="true"');
    expect(draftJobHtml).toContain('data-step-progress-card="true"');
    expect(draftJobHtml).toContain('准备新工作区测试消息');
    expect(draftJobHtml).not.toContain('data-mobile-composer-input');
    expect(draftJobHtml).not.toContain('aria-label="更多操作"');

    // 2a. Transition frame (workspaceId=null, activeWorkspaceId=ws.id, job.workspaceId=ws.id)
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws, [otherWs.id]: otherWs },
      sessionsById: { [session.id]: session, [otherSession.id]: otherSession },
      primarySessionIdsByWorkspace: { [ws.id]: [session.id], [otherWs.id]: [otherSession.id] },
      activeSessionIdByWorkspace: { [ws.id]: session.id, [otherWs.id]: otherSession.id },
      workspaceCreationJob: makeCreationJob({ workspaceId: ws.id, sessionId: session.id }),
    });
    const transitionHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={null} onBack={() => {}} />,
    );
    expect(transitionHtml).toContain('data-workspace-creation-view="true"');
    expect(transitionHtml).not.toContain('data-mobile-composer-input');

    // 2b. Post-replaceTop (workspaceId=ws.id, job.workspaceId=ws.id)
    const createdJobHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={ws.id} onBack={() => {}} />,
    );
    expect(createdJobHtml).toContain('data-workspace-creation-view="true"');
    expect(createdJobHtml).not.toContain('data-mobile-composer-input');
    expect(createdJobHtml).not.toContain('aria-label="更多操作"');

    // 3. Unrelated workspace must not display the active creation job
    useWorkbenchStore.setState({ activeWorkspaceId: otherWs.id });
    const otherHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={otherWs.id} onBack={() => {}} />,
    );
    expect(otherHtml).not.toContain('data-workspace-creation-view="true"');
    expect(otherHtml).toContain('data-mobile-composer-input');

    // 4. Clearing job restores MobileChatStream and MobileComposerDock
    const turn = makeTurn();
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspaceCreationJob: null,
      sessionsById: { [session.id]: { ...session, turnCount: 1, providerLocked: true } },
      turnsBySession: { [session.id]: [turn] },
    });
    const restoredHtml = renderToStaticMarkup(
      <MobileChatScreen workspaceId={ws.id} onBack={() => {}} />,
    );
    expect(restoredHtml).not.toContain('data-workspace-creation-view="true"');
    expect(restoredHtml).toContain('data-mobile-chat-scroll="true"');
    expect(restoredHtml).toContain('data-mobile-composer-input');
  });

  it('renders top load-earlier sentinel only when hasMore and onLoadMore are provided', () => {
    const ws = makeWorkspace();
    const session = makeSession(25);
    const turn = makeTurn();
    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      sessionsById: { [session.id]: session },
      primarySessionIdsByWorkspace: { [ws.id]: [session.id] },
      activeSessionIdByWorkspace: { [ws.id]: session.id },
      turnsBySession: { [session.id]: [turn] },
    });

    const withMore = renderToStaticMarkup(
      <MobileChatStream
        workspaceId={ws.id}
        sessionId={session.id}
        turns={[turn]}
        hasMore
        onLoadMore={() => {}}
        onOpenSideChat={() => {}}
      />,
    );
    expect(withMore).toContain('data-load-earlier-sentinel="true"');
    expect(withMore).not.toContain('加载更早消息');

    const withoutMore = renderToStaticMarkup(
      <MobileChatStream
        workspaceId={ws.id}
        sessionId={session.id}
        turns={[turn]}
        hasMore={false}
        onLoadMore={() => {}}
        onOpenSideChat={() => {}}
      />,
    );
    expect(withoutMore).not.toContain('data-load-earlier-sentinel="true"');
    expect(withoutMore).not.toContain('加载更早消息');
  });

  it('renders browser button in header and pending web annotation pill in composer dock', () => {
    const ws = makeWorkspace();
    const session = makeSession(1);
    const turn = makeTurn();
    useWorkbenchStore.setState({
      activeWorkspaceId: ws.id,
      workspacesById: { [ws.id]: ws },
      sessionsById: { [session.id]: session },
      primarySessionIdsByWorkspace: { [ws.id]: [session.id] },
      activeSessionIdByWorkspace: { [ws.id]: session.id },
      turnsBySession: { [session.id]: [turn] },
      webAnnotationsByWorkspace: {
        [ws.id]: [
          {
            id: 'wag_1',
            workspaceKey: ws.id,
            source: {
              kind: 'browser',
              sourceKey: `browser:${ws.id}`,
              url: 'http://localhost:5173/home',
              title: 'Demo',
            },
            anchor: {
              elementKey: 'el_1',
              selector: '#cta',
              tagName: 'button',
              textExcerpt: 'Go',
              htmlSnippet: '\x3cbutton>Go\x3c/button>',
              rect: { x: 0, y: 0, width: 80, height: 32 },
              viewport: { width: 390, height: 844 },
              pinAnchorRatio: { rx: 0.5, ry: 0.5 },
            },
            comments: [{ id: 'c1', text: '调小间距', createdAt: 1 }],
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      },
    });

    const html = renderToStaticMarkup(
      <MobileChatScreen workspaceId={ws.id} onBack={() => {}} onOpenBrowser={() => {}} />,
    );
    expect(html).toContain('aria-label="浏览器"');
    expect(html).toContain('网页标注 · 1 条');
  });

  it('renders HTML artifact references as compact click-to-open cards without iframes', () => {
    const ws = makeWorkspace();
    const session = makeSession(1);
    const htmlArtifact: ArtifactMeta = {
      id: 'art_html_stream',
      workspaceId: ws.id,
      sessionId: session.id,
      turnId: 'trn_html_1',
      kind: 'html',
      title: 'journey.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 1_744_371,
      latestVersionId: 'ver_1',
      rawUrl: '/api/artifacts/art_html_stream/versions/ver_1/raw',
      previewUrl: '/preview/artifacts/tok/art_html_stream/ver_1/journey.html',
      createdAt: 100,
      updatedAt: 200,
    };
    const turn: Turn = {
      ...makeTurn(),
      id: 'trn_html_1',
      items: [
        {
          id: 'itm_art_1',
          seq: 1,
          type: 'artifact_ref',
          artifactId: htmlArtifact.id,
        },
      ],
    };
    useWorkbenchStore.setState({
      workspacesById: { [ws.id]: ws },
      sessionsById: { [session.id]: session },
      primarySessionIdsByWorkspace: { [ws.id]: [session.id] },
      activeSessionIdByWorkspace: { [ws.id]: session.id },
      turnsBySession: { [session.id]: [turn] },
      artifactsById: { [htmlArtifact.id]: htmlArtifact },
      artifactIdsByWorkspace: { [ws.id]: [htmlArtifact.id] },
    });

    const html = renderToStaticMarkup(
      <MobileChatStream
        workspaceId={ws.id}
        sessionId={session.id}
        turns={[turn]}
        onOpenArtifactPreview={() => {}}
        onOpenSideChat={() => {}}
      />,
    );
    expect(html).toContain('data-inline-html-card="compact"');
    expect(html).toContain('journey.html');
    expect(html).not.toContain('<iframe');
    expect(html).not.toContain('aria-label="内置浏览器打开"');
  });
});
