import { renderToStaticMarkup } from 'react-dom/server';
import type { ButlerEntry, ModelDescriptor, Task, WorkDirectory } from '@izzy/shared';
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
import { TooltipProvider } from '@/components/ui/tooltip';
import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerMessageFeed } from '../ButlerMessageFeed';
import { ButlerView } from '../ButlerView';
import { MobileButlerScreen } from '@/features/mobile/butler/MobileButlerScreen';
import {
  makeAssistantEntry,
  makeTestArtifact,
  makeTestSession,
  makeTestWorkflowRun,
  makeTestWorkspace,
} from './butlerFeedTestFixtures';

const noop = () => {};

function renderFeed(variant: 'desktop' | 'mobile') {
  return renderToStaticMarkup(
    <TooltipProvider>
      <ButlerMessageFeed
        variant={variant}
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />
    </TooltipProvider>,
  );
}

describe('ButlerMessageFeed markdown, cards, and artifact/workflow upgrades', () => {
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
    const assistantEntry = makeAssistantEntry('b_a1', 2, {
      bubbles: [
        { id: 'empty', text: '\n\n   \n' },
        { id: 'real1', text: '\n\n找到 `acme-backend` 目录。\n\n- **同步范围**：最近 7 天' },
      ],
    });
    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_u1', 'b_a1'],
      entriesById: { b_u1: userEntry, b_a1: assistantEntry },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderFeed('desktop');
    expect(html).toContain(styles.inverted);
    expect(html).toMatch(/<code[^>]*>acme-backend<\/code>/);
    expect(html).toContain('<strong>web/frontend</strong>');
    expect(html).toContain('<li>项一</li>');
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

  it('renders 新消息 unread divider immediately before sessionUnreadDividerEntryId', () => {
    const userEntry: ButlerEntry = {
      id: 'b_u1',
      seq: 1,
      role: 'user',
      text: '之前的问题',
      createdAt: Date.now() - 2000,
    };
    const assistantEntry = makeAssistantEntry('b_a1', 2, {
      bubbles: [{ id: 'real1', text: '新的回复' }],
    });
    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_u1', 'b_a1'],
      entriesById: { b_u1: userEntry, b_a1: assistantEntry },
      sessionUnreadDividerEntryId: 'b_a1',
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderFeed('desktop');
    expect(html).toContain('data-butler-unread-divider="true"');
    expect(html).toContain('新消息');
    const dividerMatch = html.match(
      /<div[^>]*data-butler-unread-divider="true"[^>]*>([\s\S]*?)<\/div>/,
    );
    expect(dividerMatch).not.toBeNull();
    expect(dividerMatch![1]).not.toContain('rounded-full');
    expect(dividerMatch![1]).not.toContain('border ');
    expect(html.indexOf('data-butler-unread-divider="true"')).toBeLessThan(
      html.indexOf('data-butler-entry-id="b_a1"'),
    );
    expect(html).not.toContain('translate3d(');
    expect(html).not.toContain('data-virtual-key');
  });

  it('renders live SessionStatusCard, TaskCard, fallbacks, and deleted workflow_run jump card', () => {
    const dir: WorkDirectory = {
      id: 'dir_acme',
      name: 'acme-backend',
      path: '/repo/acme-backend',
      kind: 'git',
      defaultRef: 'main',
      collapsed: false,
      createdAt: 1,
    };
    const wsDone = makeTestWorkspace('ws_done', '排查同步未实现项', 2);
    const wsRunning = makeTestWorkspace('ws_run', '工作区编排链路调整', 3);
    const sesDone = makeTestSession(
      'ses_done',
      wsDone.id,
      '核对近期消息与 web/frontend 未实现项',
      'idle',
      2,
    );
    const sesRunning = makeTestSession('ses_run', wsRunning.id, '补齐前端校验', 'running', 1);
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
      primarySessionIdsByWorkspace: { [wsDone.id]: [sesDone.id], [wsRunning.id]: [sesRunning.id] },
      pendingUserInputsBySession: {},
      unreadCompletedSessionIds: {},
      tasksById: { [task.id]: task },
      workflowRunsById: {},
      workflowRunIdsByWorkspace: {},
      models: [model],
    });
    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_cards'],
      entriesById: {
        b_cards: makeAssistantEntry('b_cards', 1, {
          entityRefs: [
            {
              kind: 'session',
              id: sesDone.id,
              title: sesDone.title,
              subtitle: '会话 · 排查同步未实现项',
              workspaceId: wsDone.id,
            },
            { kind: 'workspace', id: wsRunning.id, title: wsRunning.title, subtitle: '工作区' },
            {
              kind: 'session',
              id: 'ses_missing',
              title: '已清理的旧会话',
              subtitle: '会话 · 已完成',
            },
            { kind: 'task', id: 'task_1', title: '排查登录超时重试问题', subtitle: '任务 · 待办' },
            { kind: 'task', id: 'task_missing', title: '已删除的任务', subtitle: '任务 · 已删除' },
            {
              kind: 'workflow_run',
              id: 'wfr_1',
              title: '发版回归检查',
              subtitle: '工作流 · 运行中',
              workspaceId: wsRunning.id,
            },
          ],
        }),
      },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const html = renderFeed('desktop');
    expect(html).toContain('data-session-status-card="done"');
    expect(html).toContain('data-session-status-card="running"');
    expect(html).toContain('acme-backend');
    expect(html).toContain('Gemini 2.5 Pro');
    expect(html).toContain('1 会话');
    expect(html).toContain('max-w-[min(92%,420px)]');
    expect(html).toContain('已清理的旧会话');
    expect(html).toContain('data-aura-surface="running"');
    expect(html).toContain('<canvas');
    expect(html.match(/data-session-status-card="done"/g)).toHaveLength(2);
    expect(html).toContain('data-task-card-id="task_1"');
    expect(html).toContain('待办');
    expect(html).toContain('data-task-ws-chip="ws_done"');
    expect(html).toContain('draggable="false"');
    expect(html).toContain('data-butler-task-fallback="task_missing"');
    expect(html).toContain('data-butler-workflow-fallback="wfr_1"');
    expect(html).toContain('工作流已不存在');
    expect(html).toContain('max-w-[min(92%,360px)]');
  });

  it('renders live HTML/Markdown/image artifact cards, live/draft InlineWorkflowCard, deleted fallbacks, and template card on desktop and mobile', () => {
    const wsRun = makeTestWorkspace('ws_run', '巡检工作区', 3);
    const artHtml = {
      ...makeTestArtifact('art_html', 'html', 'report.html'),
      previewUrl: '/preview/artifacts/tok/art_html/av_art_html/report.html',
    };
    const artMd = makeTestArtifact('art_md', 'markdown', 'notes.md');
    const artImg = makeTestArtifact('art_img', 'image', 'shot.png');
    const runLive = makeTestWorkflowRun('wfr_live', 'running', '发布流程');
    const runDraft = makeTestWorkflowRun('wfr_draft', 'draft', '草稿流程');

    useWorkbenchStore.setState({
      workspacesById: { [wsRun.id]: wsRun },
      artifactsById: { art_html: artHtml, art_md: artMd, art_img: artImg },
      artifactIdsByWorkspace: { [wsRun.id]: ['art_html', 'art_md', 'art_img'] },
      artifactContentById: { art_md: '# 巡检结论\n关键指标正常' },
      workflowRunsById: { wfr_live: runLive, wfr_draft: runDraft },
      workflowRunIdsByWorkspace: { [wsRun.id]: ['wfr_live', 'wfr_draft'] },
    });
    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_rich'],
      entriesById: {
        b_rich: makeAssistantEntry('b_rich', 1, {
          entityRefs: [
            {
              kind: 'artifact',
              id: 'art_html',
              title: 'report.html',
              subtitle: 'HTML',
              workspaceId: wsRun.id,
              artifactKind: 'html',
            },
            {
              kind: 'artifact',
              id: 'art_md',
              title: 'notes.md',
              subtitle: 'Markdown',
              workspaceId: wsRun.id,
              artifactKind: 'markdown',
            },
            {
              kind: 'artifact',
              id: 'art_img',
              title: 'shot.png',
              subtitle: 'Image',
              workspaceId: wsRun.id,
              artifactKind: 'image',
            },
            {
              kind: 'artifact',
              id: 'art_gone',
              title: 'deleted.html',
              subtitle: 'HTML',
              workspaceId: wsRun.id,
              artifactKind: 'html',
            },
            {
              kind: 'workflow_run',
              id: 'wfr_live',
              title: '发布流程',
              subtitle: '工作流',
              workspaceId: wsRun.id,
            },
            {
              kind: 'workflow_run',
              id: 'wfr_draft',
              title: '草稿流程',
              subtitle: '草稿',
              workspaceId: wsRun.id,
            },
            {
              kind: 'workflow_run',
              id: 'wfr_gone',
              title: '旧流程',
              subtitle: '工作流',
              workspaceId: wsRun.id,
            },
            { kind: 'workflow_template', id: 'wf_tpl_1', title: '回归模板', subtitle: '模板' },
          ],
        }),
      },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });

    const desktopHtml = renderFeed('desktop');
    expect(desktopHtml).toContain('data-butler-artifact-card="art_html"');
    expect(desktopHtml).toContain('<iframe');
    expect(desktopHtml).not.toContain('data-inline-html-card="compact"');
    expect(desktopHtml).toContain('aria-label="在右侧预览"');
    expect(desktopHtml).toContain('aria-label="内置浏览器打开"');
    expect(desktopHtml).toContain('data-butler-artifact-card="art_md"');
    expect(desktopHtml).toContain('巡检结论 · 关键指标正常');
    expect(desktopHtml).toContain('data-butler-artifact-card="art_img"');
    expect(desktopHtml).toContain('shot.png');
    expect(desktopHtml).toContain('data-butler-artifact-fallback="art_gone"');
    expect(desktopHtml).toContain('产物已不存在');
    expect(desktopHtml).toContain('data-butler-workflow-card="wfr_live"');
    expect(desktopHtml).toContain('data-inline-workflow-card="wfr_live"');
    expect(desktopHtml).toContain('data-butler-workflow-card="wfr_draft"');
    expect(desktopHtml).toContain('data-inline-workflow-start="true"');
    expect(desktopHtml).toContain('开始运行');
    expect(desktopHtml).toContain('data-butler-workflow-fallback="wfr_gone"');
    expect(desktopHtml).toContain('工作流已不存在');
    expect(desktopHtml).toContain('回归模板');
    expect(desktopHtml).toContain('max-w-[min(92%,540px)]');
    expect(desktopHtml).not.toContain('flex flex-col pt-0.5');

    const mobileHtml = renderFeed('mobile');
    expect(mobileHtml).toContain('data-butler-artifact-card="art_html"');
    expect(mobileHtml).toContain('data-inline-html-card="compact"');
    expect(mobileHtml).not.toContain('<iframe');
    expect(mobileHtml).not.toContain('aria-label="内置浏览器打开"');
    expect(mobileHtml).toContain('data-butler-workflow-card="wfr_live"');
    expect(mobileHtml).toContain('flex flex-col pt-0.5');
    expect(mobileHtml).toContain('data-butler-artifact-fallback="art_gone"');
    expect(mobileHtml).toContain('data-butler-workflow-fallback="wfr_gone"');
    expect(mobileHtml).not.toContain('max-w-[min(92%,540px)]');
    expect(mobileHtml).not.toContain('max-w-[min(92%,360px)]');
  });

  it('renders unified butler ConversationLoadingStage before hydration and aligns horizontal padding', () => {
    useButlerStore.setState({ hydrated: false, entryOrder: [], entriesById: {} });
    const loadingHtml = renderFeed('desktop');
    expect(loadingHtml).toContain('data-loading-stage="butler"');
    expect(loadingHtml).toContain('role="status"');
    expect(loadingHtml).not.toContain('加载中…');

    useButlerStore.setState({
      hydrated: true,
      entryOrder: ['b_align'],
      entriesById: {
        b_align: { id: 'b_align', seq: 1, role: 'user', text: '对齐检查', createdAt: Date.now() },
      },
      hasMore: false,
      loadingOlder: false,
      resolvingConfirmationIds: {},
    });
    const desktopHtml = renderFeed('desktop');
    expect(desktopHtml).toContain('px-4 md:px-6');
    expect(desktopHtml).toContain('class="mx-auto w-full max-w-3xl"');
    const mobileHtml = renderFeed('mobile');
    expect(mobileHtml).toContain('overscroll-contain px-3"');
    expect(mobileHtml).toContain('class="mx-auto w-full max-w-3xl"');
  });

  it('mounts ScrollToBottomButton inside MobileButlerScreen main container', () => {
    useButlerStore.setState({ hydrated: true, entryOrder: [], entriesById: {} });
    const html = renderToStaticMarkup(
      <MobileButlerScreen
        onBack={noop}
        onOpenWorkspace={noop}
        onOpenSession={noop}
        onOpenTasks={noop}
        onOpenWorkflows={noop}
        onOpenWorkflowRun={noop}
        onOpenArtifactPreview={noop}
      />,
    );
    expect(html).toContain('relative flex min-h-0 flex-1 flex-col overflow-hidden');
    expect(html).toContain('data-scroll-to-bottom="true"');
  });
});
