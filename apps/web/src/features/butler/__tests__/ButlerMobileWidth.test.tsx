import { renderToStaticMarkup } from 'react-dom/server';
import type { ButlerEntry, ButlerMemory, Task, Workspace } from '@izzy/shared';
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

import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ConfirmationBlock } from '../ButlerEntryCards';
import { ButlerMemoryPanel } from '../ButlerMemoryPanel';
import { ButlerMessageFeed } from '../ButlerMessageFeed';

const noop = () => {};

function seedFeedState() {
  const ws: Workspace = {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    kind: 'scratch',
    title: '工作区示例',
    sourcePath: '/tmp/ws_1',
    worktreePath: '/tmp/ws_1',
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    status: 'active',
    createdAt: 1,
    lastUsedAt: 2,
  };
  const task: Task = {
    id: 'task_1',
    title: '测试任务',
    description: '',
    status: 'todo',
    priority: 'medium',
    dueDate: null,
    workspaceIds: [ws.id],
    sortOrder: 1000,
    createdAt: 1,
    updatedAt: 2,
    archivedAt: null,
  };
  useWorkbenchStore.setState({
    workspacesById: { [ws.id]: ws },
    tasksById: { [task.id]: task },
    sessionsById: {},
    primarySessionIdsByWorkspace: { [ws.id]: [] },
    pendingUserInputsBySession: {},
    unreadCompletedSessionIds: {},
    workflowRunsById: {},
    workflowRunIdsByWorkspace: {},
  });

  const userEntry: ButlerEntry = {
    id: 'b_u1',
    seq: 1,
    role: 'user',
    text: '用户消息宽度测试',
    createdAt: 10,
  };
  const assistantEntry: ButlerEntry = {
    id: 'b_a1',
    seq: 2,
    role: 'assistant',
    segmentId: 'seg_1',
    provider: 'antigravity',
    modelId: 'gemini-2.5-pro',
    thinkingLevel: 'high',
    bubbles: [{ id: 'bub_1', text: '管家消息宽度测试' }],
    steps: [{ id: 'st_1', toolName: 'list_tasks', label: '步骤一', status: 'done', startedAt: 10 }],
    entityRefs: [
      { kind: 'session', id: 'ses_missing', title: '会话卡片', subtitle: '会话 · 已完成' },
      { kind: 'workspace', id: ws.id, title: ws.title, subtitle: '工作区' },
      { kind: 'task', id: task.id, title: task.title, subtitle: '任务 · 待办' },
      { kind: 'task', id: 'task_missing', title: '已删除任务', subtitle: '任务 · 已删除' },
      { kind: 'workflow_run', id: 'wfr_1', title: '工作流卡片', subtitle: '工作流 · 运行中' },
    ],
    confirmations: [
      {
        id: 'cf_1',
        entryId: 'b_a1',
        title: '确认创建任务',
        summary: '确认摘要',
        confirmLabel: '确认',
        cancelLabel: '取消',
        status: 'pending',
        createdAt: 10,
      },
    ],
    errorMessage: '执行失败详情',
    status: 'failed',
    createdAt: 10,
    completedAt: 20,
  };

  useButlerStore.setState({
    hydrated: true,
    entryOrder: ['b_u1', 'b_a1'],
    entriesById: { b_u1: userEntry, b_a1: assistantEntry },
    hasMore: false,
    loadingOlder: false,
    resolvingConfirmationIds: {},
  });
}

describe('ButlerMessageFeed responsive bubble & card widths', () => {
  const initialButler = useButlerStore.getState();
  const initialWorkbench = useWorkbenchStore.getState();

  afterEach(() => {
    useButlerStore.setState(initialButler, true);
    useWorkbenchStore.setState(initialWorkbench, true);
  });

  it('keeps desktop width caps on user bubbles, assistant bubbles, steps, error, confirmation, and entity cards', () => {
    seedFeedState();
    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="desktop"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );

    expect(html).toContain('max-w-[78%]');
    // assistant bubble + steps pill + error message
    expect(html.match(/max-w-\[92%\]/g)).toHaveLength(3);
    // confirmation + session + workspace + task + task fallback
    expect(html.match(/max-w-\[min\(92%,420px\)\]/g)).toHaveLength(5);
    // workflow_run card
    expect(html.match(/max-w-\[min\(92%,360px\)\]/g)).toHaveLength(1);
    expect(html).not.toContain('max-w-[86%]');
    expect(html).not.toContain('text-pretty');
  });

  it('uses max-w-full without desktop caps on mobile for all bubbles, status, confirmations, and entity cards', () => {
    seedFeedState();
    const html = renderToStaticMarkup(
      <ButlerMessageFeed
        variant="mobile"
        onQuickPrompt={noop}
        onResolveConfirmation={noop}
        onOpenEntity={noop}
      />,
    );

    expect(html).not.toContain('max-w-[86%]');
    expect(html).not.toContain('max-w-[78%]');
    expect(html).not.toContain('max-w-[92%]');
    expect(html).not.toContain('max-w-[min(92%,420px)]');
    expect(html).not.toContain('max-w-[min(92%,360px)]');

    // user + assistant bubble + steps pill + error + confirmation + 5 entity cards = 10
    expect(html.match(/max-w-full/g)?.length).toBeGreaterThanOrEqual(10);
    // min-w-0 guards prevent wide prose inside bubbles from overflowing flex rows
    expect(html).toMatch(/min-w-0 rounded-\[16px\] rounded-tr-none/);
    expect(html).toMatch(/min-w-0 w-fit border border-border\/90/);
    expect(html).not.toContain('text-pretty');
  });

  it('omits text-pretty on memory items and resolved confirmation notes', () => {
    const memory: ButlerMemory = {
      id: 'mem_1',
      content: '默认使用中文回复，并保持排版紧凑',
      source: 'user',
      createdAt: 10,
      updatedAt: 10,
    };
    const memoryHtml = renderToStaticMarkup(
      <ButlerMemoryPanel
        memories={[memory]}
        mobile
        onAddMemory={noop}
        onUpdateMemory={noop}
        onRemoveMemory={noop}
      />,
    );
    expect(memoryHtml).toContain(memory.content);
    expect(memoryHtml).not.toContain('text-pretty');

    const confirmationHtml = renderToStaticMarkup(
      <ConfirmationBlock
        card={{
          id: 'cf_done',
          entryId: 'b_a1',
          title: '确认创建任务',
          summary: '确认摘要文本',
          confirmLabel: '确认',
          cancelLabel: '取消',
          status: 'confirmed',
          resolvedNote: '已完成执行并同步更新状态',
          createdAt: 10,
        }}
        mobile
        busy={false}
        onResolve={noop}
      />,
    );
    expect(confirmationHtml).toContain('已完成执行并同步更新状态');
    expect(confirmationHtml).not.toContain('text-pretty');
  });
});
