import {
  TASK_STATUS_ORDER,
  type ArtifactMeta,
  type Session,
  type Task,
  type TaskStatus,
  type Workspace,
} from '@izzy/shared';
import type { TaskDirectoryFilter } from '@/store/taskStoreTypes';

export interface TaskFilterOptions {
  readonly directoryFilter: TaskDirectoryFilter;
  readonly searchQuery: string;
  readonly workspacesById: Record<string, Workspace>;
}

export interface ProjectedTaskArtifact {
  readonly artifact: ArtifactMeta;
  readonly workspaceTitle: string;
}

export function getTaskLinkedWorkspaces(
  task: Task,
  workspacesById: Record<string, Workspace>,
): Workspace[] {
  const result: Workspace[] = [];
  for (const id of task.workspaceIds) {
    const ws = workspacesById[id];
    if (ws) result.push(ws);
  }
  return result;
}

export function getTaskDirectoryIds(
  task: Task,
  workspacesById: Record<string, Workspace>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of task.workspaceIds) {
    const ws = workspacesById[id];
    if (!ws || ws.directoryId === null || seen.has(ws.directoryId)) continue;
    seen.add(ws.directoryId);
    result.push(ws.directoryId);
  }
  return result;
}

export function matchesTaskFilter(task: Task, opts: TaskFilterOptions): boolean {
  const query = opts.searchQuery.trim().toLowerCase();
  if (query.length > 0) {
    const inTitle = task.title.toLowerCase().includes(query);
    const inDesc = task.description.toLowerCase().includes(query);
    if (!inTitle && !inDesc) return false;
  }

  const filter = opts.directoryFilter;
  if (!filter || filter === 'all') return true;
  if (filter === '__unassigned__') {
    return task.workspaceIds.length === 0;
  }
  if (filter === '__scratch__') {
    return task.workspaceIds.some((id) => opts.workspacesById[id]?.directoryId === null);
  }
  return task.workspaceIds.some((id) => opts.workspacesById[id]?.directoryId === filter);
}

export function compareActiveTasks(a: Task, b: Task): number {
  if (a.status === 'done' && b.status === 'done') {
    return b.updatedAt - a.updatedAt || b.createdAt - a.createdAt;
  }
  return a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt;
}

export function selectBoardColumns(
  tasksById: Record<string, Task>,
  taskOrder: readonly string[],
  opts: TaskFilterOptions,
): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = {
    todo: [],
    in_progress: [],
    review: [],
    done: [],
  };
  for (const id of taskOrder) {
    const task = tasksById[id];
    if (!task || task.archivedAt !== null) continue;
    if (!matchesTaskFilter(task, opts)) continue;
    columns[task.status].push(task);
  }
  for (const status of TASK_STATUS_ORDER) {
    columns[status].sort(compareActiveTasks);
  }
  return columns;
}

export function selectArchivedTasks(
  tasksById: Record<string, Task>,
  taskOrder: readonly string[],
  opts: TaskFilterOptions,
): Task[] {
  const result: Task[] = [];
  for (const id of taskOrder) {
    const task = tasksById[id];
    if (!task || task.archivedAt === null) continue;
    if (!matchesTaskFilter(task, opts)) continue;
    result.push(task);
  }
  result.sort((a, b) => (b.archivedAt ?? 0) - (a.archivedAt ?? 0) || b.updatedAt - a.updatedAt);
  return result;
}

export function getTaskProjectedSessions(
  workspaceId: string,
  sessionsById: Record<string, Session>,
): Session[] {
  const list: Session[] = [];
  for (const ses of Object.values(sessionsById)) {
    if (ses.workspaceId !== workspaceId || ses.kind !== 'primary') continue;
    list.push(ses);
  }
  list.sort((a, b) => {
    const aClosed = a.closedAt ? 1 : 0;
    const bClosed = b.closedAt ? 1 : 0;
    if (aClosed !== bClosed) return aClosed - bClosed;
    return b.updatedAt - a.updatedAt;
  });
  return list;
}

export function getTaskProjectedArtifacts(
  task: Task,
  workspacesById: Record<string, Workspace>,
  artifactIdsByWorkspace: Record<string, string[]>,
  artifactsById: Record<string, ArtifactMeta>,
): ProjectedTaskArtifact[] {
  const seen = new Set<string>();
  const result: ProjectedTaskArtifact[] = [];
  for (const wsId of task.workspaceIds) {
    const ws = workspacesById[wsId];
    if (!ws) continue;
    const ids = artifactIdsByWorkspace[wsId] ?? [];
    for (const artId of ids) {
      if (seen.has(artId)) continue;
      const artifact = artifactsById[artId];
      if (!artifact) continue;
      seen.add(artId);
      result.push({ artifact, workspaceTitle: ws.title });
    }
  }
  result.sort((a, b) => b.artifact.createdAt - a.artifact.createdAt);
  return result;
}
