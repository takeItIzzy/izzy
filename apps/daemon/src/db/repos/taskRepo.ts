import type { Task, TaskPriority, TaskStatus } from '@izzy/shared';
import type { DaemonDatabase } from '../database';
import { newShortId } from './id';

interface TaskRow {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string | null;
  sort_order: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

interface TaskWorkspaceRow {
  task_id: string;
  workspace_id: string;
}

export interface ListTasksFilter {
  readonly status?: TaskStatus;
  readonly archived?: 'active' | 'archived' | 'all';
  readonly workspaceId?: string;
}

export interface CreateTaskRecordInput {
  readonly id?: string;
  readonly title: string;
  readonly description: string;
  readonly status: TaskStatus;
  readonly priority: TaskPriority;
  readonly dueDate: string | null;
  readonly workspaceIds: readonly string[];
  readonly sortOrder: number;
  readonly now: number;
}

export interface UpdateTaskRecordPatch {
  readonly title?: string;
  readonly description?: string;
  readonly status?: TaskStatus;
  readonly priority?: TaskPriority;
  readonly dueDate?: string | null;
  readonly sortOrder?: number;
  readonly updatedAt: number;
}

const SORT_ORDER_STEP = 1000;

function mapTask(row: TaskRow, workspaceIds: string[]): Task {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.due_date,
    workspaceIds,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

export class TaskRepo {
  constructor(private readonly db: DaemonDatabase) {}

  private hydrateWorkspaceIds(rows: readonly TaskRow[]): Task[] {
    if (rows.length === 0) return [];
    const byTask = new Map<string, string[]>();
    const placeholders = rows.map(() => '?').join(', ');
    const linkRows = this.db.sqlite
      .prepare(
        `SELECT task_id, workspace_id
         FROM task_workspaces
         WHERE task_id IN (${placeholders})
         ORDER BY linked_at ASC, workspace_id ASC`,
      )
      .all(...rows.map((r) => r.id)) as unknown as TaskWorkspaceRow[];
    for (const link of linkRows) {
      const existing = byTask.get(link.task_id);
      if (existing) {
        existing.push(link.workspace_id);
      } else {
        byTask.set(link.task_id, [link.workspace_id]);
      }
    }
    return rows.map((row) => mapTask(row, byTask.get(row.id) ?? []));
  }

  listAll(filter: ListTasksFilter = {}): Task[] {
    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (filter.archived === 'active') {
      clauses.push('t.archived_at IS NULL');
    } else if (filter.archived === 'archived') {
      clauses.push('t.archived_at IS NOT NULL');
    }
    if (filter.status) {
      clauses.push('t.status = ?');
      params.push(filter.status);
    }

    let sql: string;
    if (filter.workspaceId) {
      clauses.push('tw.workspace_id = ?');
      params.push(filter.workspaceId);
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      sql = `SELECT t.*
             FROM task_workspaces tw
             JOIN tasks t ON t.id = tw.task_id
             ${whereSql}
             ORDER BY t.sort_order ASC, t.updated_at DESC`;
    } else {
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      if (filter.archived === 'archived') {
        sql = `SELECT t.* FROM tasks t ${whereSql} ORDER BY t.archived_at DESC`;
      } else if (filter.archived === 'active' && filter.status === 'done') {
        sql = `SELECT t.* FROM tasks t ${whereSql} ORDER BY t.updated_at DESC`;
      } else {
        sql = `SELECT t.* FROM tasks t ${whereSql} ORDER BY t.sort_order ASC, t.updated_at DESC`;
      }
    }

    const rows = this.db.sqlite.prepare(sql).all(...params) as unknown as TaskRow[];
    return this.hydrateWorkspaceIds(rows);
  }

  getById(id: string): Task | null {
    const row = this.db.sqlite
      .prepare('SELECT * FROM tasks WHERE id = ?')
      .get(id) as unknown as TaskRow | undefined;
    if (!row) return null;
    return this.hydrateWorkspaceIds([row])[0] ?? null;
  }

  findByIds(ids: readonly string[]): Map<string, Task> {
    const uniqueIds = [...new Set(ids.filter(Boolean))];
    const result = new Map<string, Task>();
    if (uniqueIds.length === 0) return result;
    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(`SELECT * FROM tasks WHERE id IN (${placeholders})`)
      .all(...uniqueIds) as unknown as TaskRow[];
    for (const task of this.hydrateWorkspaceIds(rows)) {
      result.set(task.id, task);
    }
    return result;
  }

  listByWorkspace(workspaceId: string, includeArchived = false): Task[] {
    return this.listAll({
      workspaceId,
      archived: includeArchived ? 'all' : 'active',
    });
  }

  getMaxSortOrder(status: TaskStatus): number {
    const row = this.db.sqlite
      .prepare(
        `SELECT MAX(sort_order) AS max_sort
         FROM tasks
         WHERE status = ? AND archived_at IS NULL`,
      )
      .get(status) as { max_sort: number | null } | undefined;
    return row?.max_sort ?? 0;
  }

  create(input: CreateTaskRecordInput): Task {
    const id = input.id ?? newShortId('tsk');
    const uniqueWorkspaceIds = [...new Set(input.workspaceIds)];
    return this.db.runInTransaction(() => {
      this.db.sqlite
        .prepare(
          `INSERT INTO tasks
            (id, title, description, status, priority, due_date, sort_order, created_at, updated_at, archived_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
        )
        .run(
          id,
          input.title,
          input.description,
          input.status,
          input.priority,
          input.dueDate,
          input.sortOrder,
          input.now,
          input.now,
        );

      const linkStmt = this.db.sqlite.prepare(
        `INSERT OR IGNORE INTO task_workspaces (task_id, workspace_id, linked_at)
         VALUES (?, ?, ?)`,
      );
      for (const workspaceId of uniqueWorkspaceIds) {
        linkStmt.run(id, workspaceId, input.now);
      }

      return this.getById(id)!;
    });
  }

  update(id: string, patch: UpdateTaskRecordPatch): Task | null {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    if (patch.title !== undefined) {
      sets.push('title = ?');
      params.push(patch.title);
    }
    if (patch.description !== undefined) {
      sets.push('description = ?');
      params.push(patch.description);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.priority !== undefined) {
      sets.push('priority = ?');
      params.push(patch.priority);
    }
    if (patch.dueDate !== undefined) {
      sets.push('due_date = ?');
      params.push(patch.dueDate);
    }
    if (patch.sortOrder !== undefined) {
      sets.push('sort_order = ?');
      params.push(patch.sortOrder);
    }
    sets.push('updated_at = ?');
    params.push(patch.updatedAt);
    params.push(id);

    const res = this.db.sqlite
      .prepare(`UPDATE tasks SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params);
    if (res.changes === 0) return null;
    return this.getById(id);
  }

  /**
   * Moves an active task into `targetStatus` at `targetIndex` using 1000-step gaps.
   * Re-indexes the column in a single transaction only when the gap collapses below 2.
   */
  move(
    id: string,
    targetStatus: TaskStatus,
    targetIndex: number | undefined,
    now: number,
  ): { task: Task; updatedTasks: Task[] } | null {
    return this.db.runInTransaction(() => {
      const current = this.getById(id);
      if (!current) return null;

      const siblings = this.db.sqlite
        .prepare(
          `SELECT * FROM tasks
           WHERE status = ? AND archived_at IS NULL AND id != ?
           ORDER BY sort_order ASC, updated_at DESC`,
        )
        .all(targetStatus, id) as unknown as TaskRow[];

      const clampedIndex =
        targetIndex === undefined
          ? siblings.length
          : Math.max(0, Math.min(targetIndex, siblings.length));

      const prev = clampedIndex > 0 ? siblings[clampedIndex - 1] : undefined;
      const next = clampedIndex < siblings.length ? siblings[clampedIndex] : undefined;

      let nextSortOrder: number;
      let needsReindex = false;
      if (!prev && !next) {
        nextSortOrder = SORT_ORDER_STEP;
      } else if (!prev && next) {
        if (next.sort_order > 1) {
          nextSortOrder = Math.floor(next.sort_order / 2);
          needsReindex = nextSortOrder < 1;
        } else {
          nextSortOrder = SORT_ORDER_STEP;
          needsReindex = true;
        }
      } else if (prev && !next) {
        nextSortOrder = prev.sort_order + SORT_ORDER_STEP;
      } else {
        const gap = next!.sort_order - prev!.sort_order;
        if (gap >= 2) {
          nextSortOrder = prev!.sort_order + Math.floor(gap / 2);
        } else {
          nextSortOrder = 0;
          needsReindex = true;
        }
      }

      if (!needsReindex) {
        this.db.sqlite
          .prepare('UPDATE tasks SET status = ?, sort_order = ?, updated_at = ? WHERE id = ?')
          .run(targetStatus, nextSortOrder, now, id);
        const updated = this.getById(id)!;
        return { task: updated, updatedTasks: [updated] };
      }

      const orderedIds = siblings.map((s) => s.id);
      orderedIds.splice(clampedIndex, 0, id);
      const updateSortStmt = this.db.sqlite.prepare(
        'UPDATE tasks SET sort_order = ? WHERE id = ?',
      );
      const updateMovedStmt = this.db.sqlite.prepare(
        'UPDATE tasks SET status = ?, sort_order = ?, updated_at = ? WHERE id = ?',
      );
      for (let i = 0; i < orderedIds.length; i += 1) {
        const rowId = orderedIds[i]!;
        const sortOrder = (i + 1) * SORT_ORDER_STEP;
        if (rowId === id) {
          updateMovedStmt.run(targetStatus, sortOrder, now, rowId);
        } else {
          updateSortStmt.run(sortOrder, rowId);
        }
      }
      const updatedRows = this.db.sqlite
        .prepare(
          `SELECT * FROM tasks
           WHERE status = ? AND archived_at IS NULL
           ORDER BY sort_order ASC, updated_at DESC`,
        )
        .all(targetStatus) as unknown as TaskRow[];
      const updatedTasks = this.hydrateWorkspaceIds(updatedRows);
      const movedTask = updatedTasks.find((t) => t.id === id)!;
      return { task: movedTask, updatedTasks };
    });
  }

  archive(id: string, now: number): Task | null {
    const res = this.db.sqlite
      .prepare(
        `UPDATE tasks
         SET archived_at = COALESCE(archived_at, ?), updated_at = ?
         WHERE id = ?`,
      )
      .run(now, now, id);
    if (res.changes === 0) return null;
    return this.getById(id);
  }

  unarchive(id: string, now: number): Task | null {
    const res = this.db.sqlite
      .prepare(
        `UPDATE tasks
         SET archived_at = NULL, updated_at = ?
         WHERE id = ?`,
      )
      .run(now, id);
    if (res.changes === 0) return null;
    return this.getById(id);
  }

  archiveCompleted(now: number): Task[] {
    return this.db.runInTransaction(() => {
      const targetRows = this.db.sqlite
        .prepare(
          `SELECT id FROM tasks
           WHERE status = 'done' AND archived_at IS NULL`,
        )
        .all() as Array<{ id: string }>;
      if (targetRows.length === 0) return [];
      this.db.sqlite
        .prepare(
          `UPDATE tasks
           SET archived_at = ?, updated_at = ?
           WHERE status = 'done' AND archived_at IS NULL`,
        )
        .run(now, now);
      const ids = targetRows.map((r) => r.id);
      const placeholders = ids.map(() => '?').join(', ');
      const updatedRows = this.db.sqlite
        .prepare(`SELECT * FROM tasks WHERE id IN (${placeholders}) ORDER BY archived_at DESC`)
        .all(...ids) as unknown as TaskRow[];
      return this.hydrateWorkspaceIds(updatedRows);
    });
  }

  delete(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    return res.changes > 0;
  }

  linkWorkspace(taskId: string, workspaceId: string, now: number): Task | null {
    return this.db.runInTransaction(() => {
      const exists = this.db.sqlite
        .prepare('SELECT 1 FROM tasks WHERE id = ?')
        .get(taskId);
      if (!exists) return null;
      const inserted = this.db.sqlite
        .prepare(
          `INSERT OR IGNORE INTO task_workspaces (task_id, workspace_id, linked_at)
           VALUES (?, ?, ?)`,
        )
        .run(taskId, workspaceId, now);
      if (inserted.changes > 0) {
        this.db.sqlite.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, taskId);
      }
      return this.getById(taskId);
    });
  }

  unlinkWorkspace(taskId: string, workspaceId: string, now: number): Task | null {
    return this.db.runInTransaction(() => {
      const exists = this.db.sqlite
        .prepare('SELECT 1 FROM tasks WHERE id = ?')
        .get(taskId);
      if (!exists) return null;
      const deleted = this.db.sqlite
        .prepare('DELETE FROM task_workspaces WHERE task_id = ? AND workspace_id = ?')
        .run(taskId, workspaceId);
      if (deleted.changes > 0) {
        this.db.sqlite.prepare('UPDATE tasks SET updated_at = ? WHERE id = ?').run(now, taskId);
      }
      return this.getById(taskId);
    });
  }
}
