import type { ComponentProps } from 'react';
import { TASK_STATUS_ORDER, type Task } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  buttons: [] as Array<{ text: string; onClick?: () => void }>,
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

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/button')>();
  return {
    ...actual,
    Button: (props: ComponentProps<typeof actual.Button>) => {
      captured.buttons.push({
        text: typeof props.children === 'string' ? props.children : '',
        onClick: props.onClick ? () => (props.onClick as () => void)() : undefined,
      });
      return <actual.Button {...props} />;
    },
  };
});

import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { hydrateTasksState } from '@/store/taskStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileTasksScreen } from '../MobileTasksScreen';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  captured.buttons.length = 0;
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileTasksScreen', () => {
  it('renders accessible status tabs, omits duplicate detail sheet, and delegates task clicks to nav.openTask', () => {
    const tasks: Task[] = [
      {
        id: 'tsk_todo',
        title: 'Todo Task',
        description: '',
        status: 'todo',
        priority: 'medium',
        dueDate: null,
        workspaceIds: [],
        sortOrder: 1000,
        createdAt: 100,
        updatedAt: 100,
        archivedAt: null,
      },
      {
        id: 'tsk_done',
        title: 'Done Task',
        description: '',
        status: 'done',
        priority: 'low',
        dueDate: null,
        workspaceIds: [],
        sortOrder: 1000,
        createdAt: 100,
        updatedAt: 200,
        archivedAt: null,
      },
    ];
    useWorkbenchStore.setState({ ...hydrateTasksState(tasks) });
    const onOpenTask = vi.fn();

    const html = renderToStaticMarkup(
      <MobileNavigationProvider
        getTopWorkspaceId={() => null}
        onOpenArtifactPreview={vi.fn()}
        onOpenLocalFilePreview={vi.fn()}
        onOpenWorkspace={vi.fn()}
        onOpenWorkflowRun={vi.fn()}
        onOpenWorkflowTemplate={vi.fn()}
        onOpenButler={vi.fn()}
        onOpenBrowser={vi.fn()}
        onOpenTask={onOpenTask}
      >
        <MobileTasksScreen />
      </MobileNavigationProvider>,
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('data-mobile-tasks-snap="true"');
    expect(html).not.toContain('任务详情');

    const tabTags = html.match(/<button[^>]*role="tab"[^>]*>/g) ?? [];
    expect(tabTags).toHaveLength(TASK_STATUS_ORDER.length);
    expect(tabTags[0]).toContain('aria-selected="true"');
    expect(tabTags[0]).not.toContain('aria-pressed=');
    for (const tag of tabTags.slice(1)) {
      expect(tag).toContain('aria-selected="false"');
      expect(tag).not.toContain('aria-pressed=');
    }

    for (const status of TASK_STATUS_ORDER) {
      expect(html).toContain(`data-task-status-panel="${status}"`);
    }
    expect(html).toContain('Todo Task');
    expect(html).toContain('Done Task');

    captured.buttons.find((b) => b.text === 'Todo Task')?.onClick?.();
    expect(onOpenTask).toHaveBeenCalledWith('tsk_todo');
  });
});
