import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Task, TurnItem, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  taskCardProps: [] as Array<{
    onOpen: (taskId: string) => void;
    onJumpWorkspace: (wsId: string) => void;
  }>,
  toasts: [] as Array<{ tone: string; message: string }>,
  butlerFeedOnOpenEntity: undefined as
    | ((entity: { kind: 'task'; id: string; title: string; subtitle: string }) => void)
    | undefined,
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

vi.mock('@/features/butler/ButlerMessageFeed', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/butler/ButlerMessageFeed')>();
  return {
    ...actual,
    ButlerMessageFeed: (props: ComponentProps<typeof actual.ButlerMessageFeed>) => {
      captured.butlerFeedOnOpenEntity = props.onOpenEntity;
      return <actual.ButlerMessageFeed {...props} />;
    },
  };
});

vi.mock('../TaskCard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../TaskCard')>();
  return {
    ...actual,
    TaskCard: (props: ComponentProps<typeof actual.TaskCard>) => {
      captured.taskCardProps.push({
        onOpen: props.onOpen,
        onJumpWorkspace: props.onJumpWorkspace,
      });
      return <actual.TaskCard {...props} />;
    },
  };
});

import { partitionTurnSegments } from '@/features/chat/turnSegments';
import { MobileButlerScreen } from '@/features/mobile/butler/MobileButlerScreen';
import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { InlineTaskCard } from '../InlineTaskCard';
import { TaskCard } from '../TaskCard';

const sampleWorkspace: Workspace = {
  id: 'ws_1',
  directoryId: null,
  primarySessionId: 'ses_1',
  activeSessionId: 'ses_1',
  title: 'Izzy Core',
  kind: 'scratch',
  status: 'active',
  sourcePath: '/tmp/ws_1',
  worktreeState: 'none',
  dirtyFilesCount: 0,
  unreferencedCommits: 0,
  lastUsedAt: 100,
  createdAt: 100,
};

const sampleTask: Task = {
  id: 'tsk_1',
  title: 'Implement Task Card',
  description: '',
  status: 'in_progress',
  priority: 'high',
  dueDate: '2026-12-30',
  workspaceIds: ['ws_1'],
  sortOrder: 1000,
  createdAt: 100,
  updatedAt: 200,
  archivedAt: null,
};

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  captured.taskCardProps.length = 0;
  captured.toasts.length = 0;
  captured.butlerFeedOnOpenEntity = undefined;
  useWorkbenchStore.setState(initialState, true);
});

describe('task_ref turn visibility and InlineTaskCard', () => {
  it('keeps task_ref visible in visibleSegments on completed turns', () => {
    const items: TurnItem[] = [
      { id: 'i1', seq: 0, type: 'reasoning', text: 'planning' },
      { id: 'i2', seq: 1, type: 'task_ref', taskId: 'tsk_1', action: 'created' },
      { id: 'i3', seq: 2, type: 'assistant_text', text: 'Done.' },
    ];
    const partitioned = partitionTurnSegments(items, 'completed');
    const visibleTypes = partitioned.visibleSegments.map((s) =>
      s.kind === 'item' ? s.item.type : 'trace',
    );
    expect(visibleTypes).toEqual(['task_ref', 'assistant_text']);
  });

  it('renders shared TaskCard in inline chat mode with status, action pill, priority, and workspace chip', () => {
    const createdHtml = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        inlineAction="created"
        draggable={false}
        todayIso="2026-12-19"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(createdHtml).toContain('Implement Task Card');
    expect(createdHtml).toContain('进行中');
    expect(createdHtml).toContain('已创建');
    expect(createdHtml).toContain('高');
    expect(createdHtml).toContain('Izzy Core');
    expect(createdHtml).toContain('draggable="false"');

    const updatedHtml = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        inlineAction="updated"
        draggable={false}
        todayIso="2026-12-19"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(updatedHtml).toContain('已更新');
  });

  it('supports showStatus without inlineAction and merges custom className', () => {
    const html = renderToStaticMarkup(
      <TaskCard
        task={sampleTask}
        workspacesById={{ ws_1: sampleWorkspace }}
        showStatus
        draggable={false}
        todayIso="2026-12-19"
        className="w-full max-w-[min(92%,420px)]"
        onOpen={vi.fn()}
        onJumpWorkspace={vi.fn()}
      />,
    );
    expect(html).toContain('进行中');
    expect(html).not.toContain('已创建');
    expect(html).not.toContain('已更新');
    expect(html).toContain('max-w-[min(92%,420px)]');
  });

  it('renders deleted fallback pill when referenced task no longer exists', () => {
    const html = renderToStaticMarkup(<InlineTaskCard taskId="tsk_missing" action="created" />);
    expect(html).toContain('任务已删除');
    expect(html).toContain('data-task-ref-deleted="tsk_missing"');
  });

  it('routes InlineTaskCard and MobileButlerScreen task clicks through MobileNavigationProvider without mutating rightDrawerMode', () => {
    useWorkbenchStore.setState({
      rightDrawerMode: 'closed',
      workspacesById: { ws_1: sampleWorkspace },
      tasksById: { tsk_1: sampleTask },
    });
    const onOpenTask = vi.fn();
    const onOpenWorkspace = vi.fn();
    const onOpenTasks = vi.fn();

    renderToStaticMarkup(
      <MobileNavigationProvider
        getTopWorkspaceId={() => 'ws_1'}
        onOpenArtifactPreview={vi.fn()}
        onOpenLocalFilePreview={vi.fn()}
        onOpenWorkspace={onOpenWorkspace}
        onOpenWorkflowRun={vi.fn()}
        onOpenWorkflowTemplate={vi.fn()}
        onOpenButler={vi.fn()}
        onOpenBrowser={vi.fn()}
        onOpenTask={onOpenTask}
      >
        <InlineTaskCard taskId="tsk_1" action="created" />
        <MobileButlerScreen
          onBack={vi.fn()}
          onOpenWorkspace={onOpenWorkspace}
          onOpenSession={vi.fn()}
          onOpenTasks={onOpenTasks}
          onOpenWorkflows={vi.fn()}
          onOpenWorkflowRun={vi.fn()}
          onOpenArtifactPreview={vi.fn()}
        />
      </MobileNavigationProvider>,
    );

    captured.taskCardProps[0]?.onOpen('tsk_1');
    captured.taskCardProps[0]?.onJumpWorkspace('ws_1');
    expect(onOpenTask).toHaveBeenCalledWith('tsk_1');
    expect(onOpenWorkspace).toHaveBeenCalledWith('ws_1');

    captured.taskCardProps[0]?.onOpen('tsk_missing');
    expect(captured.toasts.at(-1)).toEqual({ tone: 'info', message: '该任务已不存在或已删除' });

    onOpenTask.mockClear();
    captured.butlerFeedOnOpenEntity?.({
      kind: 'task',
      id: 'tsk_1',
      title: sampleTask.title,
      subtitle: '任务',
    });
    expect(onOpenTask).toHaveBeenCalledWith('tsk_1');
    expect(onOpenTasks).not.toHaveBeenCalled();

    captured.butlerFeedOnOpenEntity?.({
      kind: 'task',
      id: 'tsk_gone',
      title: 'Deleted',
      subtitle: '任务',
    });
    expect(onOpenTasks).toHaveBeenCalledTimes(1);
    expect(captured.toasts.at(-1)).toEqual({ tone: 'info', message: '该任务已不存在或已删除' });
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
  });
});
