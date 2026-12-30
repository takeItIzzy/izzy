import { describe, expect, it } from 'vitest';
import {
  isTaskOverdue,
  type ArtifactMeta,
  type Session,
  type Task,
  type Workspace,
} from '@izzy/shared';
import {
  getTaskProjectedArtifacts,
  getTaskProjectedSessions,
  selectArchivedTasks,
  selectBoardColumns,
} from '../taskSelectors';

const workspacesById: Record<string, Workspace> = {
  ws_git: {
    id: 'ws_git',
    directoryId: 'dir_1',
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Izzy',
    kind: 'git',
    status: 'active',
    sourcePath: '/repo/izzy',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  },
  ws_scratch: {
    id: 'ws_scratch',
    directoryId: null,
    primarySessionId: 'ses_2',
    activeSessionId: 'ses_2',
    title: '临时调研',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/scratch',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 200,
    createdAt: 200,
  },
};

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

describe('taskSelectors', () => {
  it('orders active columns by sortOrder ASC, done by updatedAt DESC, and archived by archivedAt DESC', () => {
    const tasks: Task[] = [
      makeTask({ id: 't1', status: 'todo', sortOrder: 2000, updatedAt: 500 }),
      makeTask({ id: 't2', status: 'todo', sortOrder: 1000, updatedAt: 100 }),
      makeTask({ id: 'd1', status: 'done', sortOrder: 1000, updatedAt: 200 }),
      makeTask({ id: 'd2', status: 'done', sortOrder: 2000, updatedAt: 900 }),
      makeTask({ id: 'a1', status: 'todo', archivedAt: 300, updatedAt: 999 }),
      makeTask({ id: 'a2', status: 'done', archivedAt: 700, updatedAt: 100 }),
    ];
    const tasksById = Object.fromEntries(tasks.map((t) => [t.id, t]));
    const taskOrder = tasks.map((t) => t.id);

    const cols = selectBoardColumns(tasksById, taskOrder, {
      directoryFilter: 'all',
      searchQuery: '',
      workspacesById,
    });
    expect(cols.todo.map((t) => t.id)).toEqual(['t2', 't1']);
    expect(cols.done.map((t) => t.id)).toEqual(['d2', 'd1']);

    const archived = selectArchivedTasks(tasksById, taskOrder, {
      directoryFilter: 'all',
      searchQuery: '',
      workspacesById,
    });
    expect(archived.map((t) => t.id)).toEqual(['a2', 'a1']);
  });

  it('filters by directory, scratch, unassigned, and case-insensitive title/description search', () => {
    const tasks: Task[] = [
      makeTask({ id: 'git_t', title: 'Alpha Board', workspaceIds: ['ws_git'] }),
      makeTask({
        id: 'scr_t',
        title: 'Beta',
        description: 'Shader prototype notes',
        workspaceIds: ['ws_scratch'],
      }),
      makeTask({ id: 'un_t', title: 'Gamma', workspaceIds: [] }),
    ];
    const tasksById = Object.fromEntries(tasks.map((t) => [t.id, t]));
    const taskOrder = tasks.map((t) => t.id);

    expect(
      selectBoardColumns(tasksById, taskOrder, {
        directoryFilter: 'dir_1',
        searchQuery: '',
        workspacesById,
      }).todo.map((t) => t.id),
    ).toEqual(['git_t']);

    expect(
      selectBoardColumns(tasksById, taskOrder, {
        directoryFilter: '__scratch__',
        searchQuery: '',
        workspacesById,
      }).todo.map((t) => t.id),
    ).toEqual(['scr_t']);

    expect(
      selectBoardColumns(tasksById, taskOrder, {
        directoryFilter: '__unassigned__',
        searchQuery: '',
        workspacesById,
      }).todo.map((t) => t.id),
    ).toEqual(['un_t']);

    expect(
      selectBoardColumns(tasksById, taskOrder, {
        directoryFilter: 'all',
        searchQuery: 'SHADER',
        workspacesById,
      }).todo.map((t) => t.id),
    ).toEqual(['scr_t']);
  });

  it('flags overdue only when dueDate is strictly before today and status is not done', () => {
    expect(isTaskOverdue({ dueDate: '2026-12-18', status: 'todo' }, '2026-12-19')).toBe(true);
    expect(isTaskOverdue({ dueDate: '2026-12-19', status: 'todo' }, '2026-12-19')).toBe(false);
    expect(isTaskOverdue({ dueDate: '2026-12-18', status: 'done' }, '2026-12-19')).toBe(false);
    expect(isTaskOverdue({ dueDate: null, status: 'todo' }, '2026-12-19')).toBe(false);
  });

  it('projects primary sessions (open first) and deduplicated artifacts sorted newest first', () => {
    const sessionsById: Record<string, Session> = {
      ses_side: {
        id: 'ses_side',
        workspaceId: 'ws_git',
        kind: 'side',
        parentSessionId: 'ses_1',
        title: 'Side',
        provider: 'antigravity',
        providerLocked: true,
        modelId: 'm',
        thinkingLevel: 'medium',
        status: 'idle',
        turnCount: 0,
        openedAt: 100,
        createdAt: 100,
        updatedAt: 500,
      },
      ses_closed: {
        id: 'ses_closed',
        workspaceId: 'ws_git',
        kind: 'primary',
        title: 'Closed',
        provider: 'codex',
        providerLocked: true,
        modelId: 'm',
        thinkingLevel: 'medium',
        status: 'idle',
        turnCount: 1,
        openedAt: 100,
        createdAt: 100,
        updatedAt: 900,
        closedAt: 900,
      },
      ses_open: {
        id: 'ses_open',
        workspaceId: 'ws_git',
        kind: 'primary',
        title: 'Open',
        provider: 'antigravity',
        providerLocked: true,
        modelId: 'm',
        thinkingLevel: 'medium',
        status: 'idle',
        turnCount: 2,
        openedAt: 100,
        createdAt: 100,
        updatedAt: 200,
      },
    };
    expect(getTaskProjectedSessions('ws_git', sessionsById).map((s) => s.id)).toEqual([
      'ses_open',
      'ses_closed',
    ]);

    const artifactsById: Record<string, ArtifactMeta> = {
      art_1: {
        id: 'art_1',
        workspaceId: 'ws_git',
        sessionId: 'ses_open',
        title: 'Spec',
        kind: 'markdown',
        sourcePath: 'spec.md',
        rawUrl: '/api/artifacts/art_1/raw',
        mimeType: 'text/markdown',
        sizeBytes: 10,
        createdAt: 100,
        updatedAt: 100,
      },
      art_2: {
        id: 'art_2',
        workspaceId: 'ws_scratch',
        sessionId: 'ses_2',
        title: 'Demo',
        kind: 'html',
        sourcePath: 'demo.html',
        rawUrl: '/api/artifacts/art_2/raw',
        mimeType: 'text/html',
        sizeBytes: 20,
        createdAt: 300,
        updatedAt: 300,
      },
    };
    const task = makeTask({ id: 't_proj', workspaceIds: ['ws_git', 'ws_scratch'] });
    const projected = getTaskProjectedArtifacts(
      task,
      workspacesById,
      { ws_git: ['art_1'], ws_scratch: ['art_2', 'art_1'] },
      artifactsById,
    );
    expect(projected.map((p) => p.artifact.id)).toEqual(['art_2', 'art_1']);
    expect(projected[0]?.workspaceTitle).toBe('临时调研');
    expect(projected[1]?.workspaceTitle).toBe('Izzy');
  });
});
