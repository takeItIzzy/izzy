import { TASK_STATUS_ORDER, type Task } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { hydrateTasksState } from '@/store/taskStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileTasksScreen } from '../MobileTasksScreen';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileTasksScreen', () => {
  it('renders accessible status tabs and all four scroll-snap status panels in SSR', () => {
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

    const html = renderToStaticMarkup(
      <MobileTasksScreen
        onOpenWorkspace={vi.fn()}
        onOpenSession={vi.fn()}
        onOpenArtifact={vi.fn()}
      />,
    );

    expect(html).toContain('role="tablist"');
    expect(html).toContain('data-mobile-tasks-snap="true"');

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
  });
});
