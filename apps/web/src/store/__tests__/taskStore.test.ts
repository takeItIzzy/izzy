import type { Task } from '@izzy/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { taskApi } from '@/api/taskApi';
import { DEFAULT_RIGHT_DRAWER_PREFERENCES } from '../rightDrawerPreferences';
import {
  applyTaskWsEvent,
  hydrateTasksState,
  INITIAL_TASK_STATE,
  upsertTasksState,
} from '../taskStoreSlice';
import { useWorkbenchStore } from '../useWorkbenchStore';

function makeTask(overrides: Partial<Task> & { id: string }): Task {
  return {
    title: overrides.id,
    description: '',
    status: 'todo',
    priority: 'none',
    dueDate: null,
    workspaceIds: [],
    sortOrder: 1000,
    createdAt: 100,
    updatedAt: 100,
    archivedAt: null,
    ...overrides,
  };
}

describe('taskStoreSlice', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useWorkbenchStore.setState({
      ...INITIAL_TASK_STATE,
      rightDrawerMode: 'closed',
      rightDrawerPrefs: DEFAULT_RIGHT_DRAWER_PREFERENCES,
    });
  });

  it('hydrates tasks and maintains the activeTaskIdsByWorkspace inverted index', () => {
    const t1 = makeTask({
      id: 't1',
      status: 'todo',
      sortOrder: 2000,
      workspaceIds: ['ws_a', 'ws_b'],
    });
    const t2 = makeTask({
      id: 't2',
      status: 'todo',
      sortOrder: 1000,
      workspaceIds: ['ws_a'],
    });
    const tArchived = makeTask({
      id: 't3',
      status: 'done',
      archivedAt: 500,
      workspaceIds: ['ws_a'],
    });

    const hydrated = hydrateTasksState([t1, t2, tArchived]);
    expect(hydrated.taskOrder).toEqual(['t2', 't1', 't3']);
    expect(hydrated.activeTaskIdsByWorkspace).toEqual({
      ws_a: ['t2', 't1'],
      ws_b: ['t1'],
    });
  });

  it('optimistically moves a task and rolls back on API failure', async () => {
    const t1 = makeTask({ id: 't1', status: 'todo', sortOrder: 1000, workspaceIds: ['ws_a'] });
    const t2 = makeTask({ id: 't2', status: 'in_progress', sortOrder: 1000, workspaceIds: [] });
    useWorkbenchStore.setState(hydrateTasksState([t1, t2]));

    let rejectMove!: (err: Error) => void;
    vi.spyOn(taskApi, 'moveTask').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectMove = reject;
        }),
    );

    const pending = useWorkbenchStore.getState().moveTask('t1', 'in_progress', 0);
    expect(useWorkbenchStore.getState().tasksById.t1?.status).toBe('in_progress');
    expect(useWorkbenchStore.getState().tasksById.t1?.sortOrder).toBe(0);

    rejectMove(new Error('network down'));
    const ok = await pending;
    expect(ok).toBe(false);
    expect(useWorkbenchStore.getState().tasksById.t1?.status).toBe('todo');
    expect(useWorkbenchStore.getState().tasksById.t1?.sortOrder).toBe(1000);
    expect(useWorkbenchStore.getState().activeTaskIdsByWorkspace.ws_a).toEqual(['t1']);
  });

  it('applies WS task events and prunes deleted workspaceIds on workspace_deleted', () => {
    const t1 = makeTask({ id: 't1', status: 'todo', workspaceIds: ['ws_a', 'ws_b'] });
    useWorkbenchStore.setState({
      ...upsertTasksState(INITIAL_TASK_STATE, [t1]),
      activeTaskId: 't1',
      rightDrawerMode: 'task',
      hydratedTaskArtifactWorkspaces: { ws_a: true, ws_b: true },
    });

    const t2 = makeTask({ id: 't2', status: 'review', workspaceIds: ['ws_b'] });
    useWorkbenchStore.setState((s) =>
      applyTaskWsEvent(s, { eventSeq: 1, type: 'task_upserted', task: t2 }),
    );
    expect(useWorkbenchStore.getState().activeTaskIdsByWorkspace.ws_b).toEqual(['t1', 't2']);

    useWorkbenchStore.setState((s) =>
      applyTaskWsEvent(s, {
        eventSeq: 2,
        type: 'workspace_deleted',
        workspaceId: 'ws_a',
      }),
    );
    expect(useWorkbenchStore.getState().tasksById.t1?.workspaceIds).toEqual(['ws_b']);
    expect(useWorkbenchStore.getState().activeTaskIdsByWorkspace.ws_a).toBeUndefined();
    expect(useWorkbenchStore.getState().hydratedTaskArtifactWorkspaces.ws_a).toBeUndefined();

    useWorkbenchStore.setState((s) =>
      applyTaskWsEvent(s, {
        eventSeq: 3,
        type: 'tasks_batch_updated',
        tasks: [{ ...t2, archivedAt: 999 }],
      }),
    );
    expect(useWorkbenchStore.getState().activeTaskIdsByWorkspace.ws_b).toEqual(['t1']);

    useWorkbenchStore.setState((s) =>
      applyTaskWsEvent(s, { eventSeq: 4, type: 'task_deleted', taskId: 't1' }),
    );
    expect(useWorkbenchStore.getState().tasksById.t1).toBeUndefined();
    expect(useWorkbenchStore.getState().activeTaskId).toBeNull();
    expect(useWorkbenchStore.getState().rightDrawerMode).toBe('closed');
  });
});
