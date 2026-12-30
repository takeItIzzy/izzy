import { renderToStaticMarkup } from 'react-dom/server';
import type {
  ButlerEntry,
  ModelDescriptor,
  Session,
  Task,
  WorkDirectory,
  Workspace,
} from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/butlerStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/butlerStore')>();
  const mockUseButlerStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useButlerStore.getState>) => T) => {
      const state = actual.useButlerStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useButlerStore,
  );
  return { ...actual, useButlerStore: mockUseButlerStore };
});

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

import styles from '@/components/patterns/MarkdownProse.module.css';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerMessageFeed } from '../ButlerMessageFeed';
import { ButlerView } from '../ButlerView';

const noop = () => {};

describe('ButlerMessageFeed markdown & whitespace handling', () => {
  const initialState = useButlerStore.getState();
  const initialWorkbenchState = useWorkbenchStore.getState();

  afterEach(() => {
    useButlerStore.setState(initialState, true);
    useWorkbenchStore.setState(initialWorkbenchState, true);
  });

  it('renders user and assistant messages with isomorphic MarkdownProse and drops blank bubbles', () => {
    const userEntry: ButlerEntry = {
      id: 'b_u1',
      seq: 1,
      role: 'user',
      text: '检查 `acme-backend` 的 **web/frontend**\n- 项一',
      createdAt: Date.now(),
    };
    const assistantEntry: ButlerEntry = {
      id: 'b_a1',
      seq: 2,
      role: 'assistant',
      segmentId: 'seg_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      bubbles: [
        { id: 'empty', text: '\n\n   \n' },
        { id: 'real1', text: '\n\n找到 `acme-backend` 目录。\n\n- **同步范围**：最近 7 天' },
      ],
      steps: [],
      entityRefs: [],
      confirmations: [],
      status: 'completed',
      createdAt: Date.now(),
      completedAt: Date.now(),
    };

    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_u1', 'b_a1'],
      entriesById: { b_u1: userEntry, b_a1: assistantEntry },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );

    // User bubble uses inverted MarkdownProse tone
    expect(html).toContain(styles.inverted);
    expect(html).toMatch(/<code[^>]*>acme-backend<\/code>/);
    expect(html).toContain('<strong>web/frontend</strong>');
    expect(html).toContain('<li>项一</li>');

    // Assistant bubble renders markdown, skips whitespace-only bubble, keeps rounded-tl-none on first visible bubble
    expect(html).toContain('<strong>同步范围</strong>');
    expect(html).toContain('rounded-tl-none');
    expect(html).not.toContain('whitespace-pre-wrap');
    expect(html.match(/rounded-\[16px\] rounded-tl-none/g)).toHaveLength(1);
    expect(html.match(/<p>找到 <code[^>]*>acme-backend<\/code> 目录。<\/p>/g)).toHaveLength(1);
  });

  it('positions ScrollToBottomButton inside the feed wrapper with default bottom-3 and no bottom-24', () => {
    useButlerStore.setState({
      hydrated: true,
      entryOrder: [],
      entriesById: {},
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderToStaticMarkup(<ButlerView />);
    expect(html).toContain('data-scroll-to-bottom="true"');
    expect(html).toContain('bottom-3');
    expect(html).not.toContain('bottom-24');
  });

  it('renders 新消息 unread divider immediately before the sessionUnreadDividerEntryId', () => {
    const userEntry: ButlerEntry = {
      id: 'b_u1',
      seq: 1,
      role: 'user',
      text: '之前的问题',
      createdAt: Date.now() - 2000,
    };
    const assistantEntry: ButlerEntry = {
      id: 'b_a1',
      seq: 2,
      role: 'assistant',
      segmentId: 'seg_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      bubbles: [{ id: 'real1', text: '新的回复' }],
      steps: [],
      entityRefs: [],
      confirmations: [],
      status: 'completed',
      createdAt: Date.now(),
      completedAt: Date.now(),
    };

    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_u1', 'b_a1'],
      entriesById: { b_u1: userEntry, b_a1: assistantEntry },
      sessionUnreadDividerEntryId: 'b_a1',
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );
    expect(html).toContain('data-butler-unread-divider="true"');
    expect(html).toContain('新消息');
    const dividerMatch = html.match(
      /<div[^>]*data-butler-unread-divider="true"[^>]*>([\s\S]*?)<\/div>/,
    );
    expect(dividerMatch).not.toBeNull();
    expect(dividerMatch![1]).not.toContain('rounded-full');
    expect(dividerMatch![1]).not.toContain('border ');
    expect(html.indexOf('data-butler-unread-divider="true"')).toBeLessThan(
      html.indexOf('data-virtual-key="b_a1"'),
    );
  });

  it('renders live SessionStatusCard for session/workspace, TaskCard for task, fallbacks when missing, and compact card for workflow_run', () => {
    const dir: WorkDirectory = {
      id: 'dir_acme',
      name: 'acme-backend',
      path: '/repo/acme-backend',
      kind: 'git',
      defaultRef: 'main',
      collapsed: false,
      createdAt: 1,
    };
    const wsDone: Workspace = {
      id: 'ws_done',
      directoryId: dir.id,
      primarySessionId: 'ses_done',
      activeSessionId: 'ses_done',
      kind: 'git',
      title: '排查同步未实现项',
      sourcePath: dir.path,
      worktreePath: '/wt/ws_done',
      worktreeState: 'active',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      status: 'active',
      createdAt: 1,
      lastUsedAt: 2,
    };
    const wsRunning: Workspace = {
      id: 'ws_run',
      directoryId: dir.id,
      primarySessionId: 'ses_run',
      activeSessionId: 'ses_run',
      kind: 'git',
      title: '工作区编排链路调整',
      sourcePath: dir.path,
      worktreePath: '/wt/ws_run',
      worktreeState: 'active',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      status: 'active',
      createdAt: 1,
      lastUsedAt: 3,
    };
    const sesDone: Session = {
      id: 'ses_done',
      workspaceId: wsDone.id,
      kind: 'primary',
      title: '核对近期消息与 web/frontend 未实现项',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 2,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 2,
    };
    const sesRunning: Session = {
      id: 'ses_run',
      workspaceId: wsRunning.id,
      kind: 'primary',
      title: '补齐前端校验',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 3,
    };
    const model: ModelDescriptor = {
      id: 'gemini-2.5-pro',
      provider: 'antigravity',
      label: 'Gemini 2.5 Pro',
      familyLabel: 'Gemini',
      defaultThinking: 'high',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      supportsVision: true,
    };

    const task: Task = {
      id: 'task_1',
      title: '排查登录超时重试问题',
      description: '',
      status: 'todo',
      priority: 'high',
      dueDate: '2026-12-30',
      workspaceIds: [wsDone.id],
      sortOrder: 1000,
      createdAt: 1,
      updatedAt: 2,
      archivedAt: null,
    };

    useWorkbenchStore.setState({
      directoriesById: { [dir.id]: dir },
      workspacesById: { [wsDone.id]: wsDone, [wsRunning.id]: wsRunning },
      sessionsById: { [sesDone.id]: sesDone, [sesRunning.id]: sesRunning },
      primarySessionIdsByWorkspace: {
        [wsDone.id]: [sesDone.id],
        [wsRunning.id]: [sesRunning.id],
      },
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      tasksById: { [task.id]: task },
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
      models: [model],
    });

    const assistantEntry: ButlerEntry = {
      id: 'b_cards',
      seq: 1,
      role: 'assistant',
      segmentId: 'seg_1',
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
      bubbles: [{ id: 'b1', text: '处理进展如下。' }],
      steps: [],
      entityRefs: [
        {
          kind: 'session',
          id: sesDone.id,
          title: sesDone.title,
          subtitle: '会话 · 排查同步未实现项',
          workspaceId: wsDone.id,
        },
        {
          kind: 'workspace',
          id: wsRunning.id,
          title: wsRunning.title,
          subtitle: '工作区',
        },
        {
          kind: 'session',
          id: 'ses_missing',
          title: '已清理的旧会话',
          subtitle: '会话 · 已完成',
        },
        {
          kind: 'task',
          id: 'task_1',
          title: '排查登录超时重试问题',
          subtitle: '任务 · 待办',
        },
        {
          kind: 'task',
          id: 'task_missing',
          title: '已删除的任务',
          subtitle: '任务 · 已删除',
        },
        {
          kind: 'workflow_run',
          id: 'wfr_1',
          title: '发版回归检查',
          subtitle: '工作流 · 运行中',
          workspaceId: wsRunning.id,
        },
      ],
      confirmations: [],
      status: 'completed',
      createdAt: Date.now(),
      completedAt: Date.now(),
    };

    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_cards'],
      entriesById: { b_cards: assistantEntry },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );

    expect(html).toContain('data-session-status-card="done"');
    expect(html).toContain('data-session-status-card="running"');
    expect(html).toContain('acme-backend');
    expect(html).toContain('Gemini 2.5 Pro');
    expect(html).toContain('1 会话');
    expect(html).toContain('max-w-[min(92%,420px)]');
    expect(html).toContain('已清理的旧会话');
    expect(html).toContain('data-aura-surface="running"');
    expect(html).toContain('<canvas');
    // Missing session falls back to done badge and '会话' footer
    expect(html.match(/data-session-status-card="done"/g)).toHaveLength(2);
    // Live task reuses TaskCard with status, priority, dueDate, workspace chip, and 420px cap
    expect(html).toContain('data-task-card-id="task_1"');
    expect(html).toContain('待办');
    expect(html).toContain('高');
    expect(html).toContain('2026-12-30');
    expect(html).toContain('data-task-ws-chip="ws_done"');
    expect(html).toContain('draggable="false"');
    expect(html).toContain('排查登录超时重试问题');
    // Missing task falls back gracefully
    expect(html).toContain('data-butler-task-fallback="task_missing"');
    expect(html).toContain('已删除的任务');
    // Workflow run stays on the compact jump card
    expect(html).toContain('发版回归检查');
    expect(html).toContain('max-w-[min(92%,360px)]');
  });

  it('renders unified butler ConversationLoadingStage instead of plain 加载中… before hydration', () => {
    useButlerStore.setState({
      hydrated: false,
      entryOrder: [],
      entriesById: {},
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );

    expect(html).toContain('data-loading-stage="butler"');
    expect(html).toContain('role="status"');
    expect(html).toContain('<canvas');
    expect(html).not.toContain('加载中…');
  });

  it('places horizontal padding on the outer scroll container so max-w-3xl matches ButlerComposer width', () => {
    const userEntry: ButlerEntry = {
      id: 'b_align',
      seq: 1,
      role: 'user',
      text: '对齐检查',
      createdAt: Date.now(),
    };
    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_align'],
      entriesById: { b_align: userEntry },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const desktopHtml = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );
    expect(desktopHtml).toContain('px-4 md:px-6');
    expect(desktopHtml).toContain('class="mx-auto w-full max-w-3xl"');

    const mobileHtml = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="mobile"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );
    expect(mobileHtml).toContain('overscroll-contain px-3"');
    expect(mobileHtml).toContain('class="mx-auto w-full max-w-3xl"');
  });
});
