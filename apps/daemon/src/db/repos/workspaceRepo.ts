import type { Workspace, WorkspaceKind, WorkspaceStatus, WorktreeState } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface WorkspaceRow {
  id: string;
  directory_id: string | null;
  primary_session_id: string;
  active_session_id: string | null;
  title: string;
  kind: WorkspaceKind;
  status: WorkspaceStatus;
  source_path: string;
  repo_root: string | null;
  default_ref: string | null;
  worktree_path: string | null;
  worktree_state: WorktreeState;
  head_commit_sha: string | null;
  dirty_files_count: number;
  unreferenced_commits: number;
  last_used_at: number;
  created_at: number;
  archived_at: number | null;
}

const SELECT_COLS = `
  id, directory_id, primary_session_id, active_session_id, title, kind, status, source_path,
  repo_root, default_ref, worktree_path, worktree_state, head_commit_sha,
  dirty_files_count, unreferenced_commits, last_used_at, created_at, archived_at
`;

function mapWorkspace(row: WorkspaceRow): Workspace {
  return {
    id: row.id,
    directoryId: row.directory_id,
    primarySessionId: row.primary_session_id,
    activeSessionId: row.active_session_id,
    title: row.title,
    kind: row.kind,
    status: row.status,
    sourcePath: row.source_path,
    repoRoot: row.repo_root ?? undefined,
    defaultRef: row.default_ref ?? undefined,
    worktreePath: row.worktree_path ?? undefined,
    worktreeState: row.worktree_state,
    headCommitSha: row.head_commit_sha ?? undefined,
    dirtyFilesCount: row.dirty_files_count,
    unreferencedCommits: row.unreferenced_commits,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
    archivedAt: row.archived_at ?? undefined,
  };
}

export class WorkspaceRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): Workspace[] {
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workspaces ORDER BY status ASC, last_used_at DESC`)
      .all() as unknown as WorkspaceRow[];
    return rows.map(mapWorkspace);
  }

  findById(id: string): Workspace | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workspaces WHERE id = ?`)
      .get(id) as unknown as WorkspaceRow | undefined;
    return row ? mapWorkspace(row) : null;
  }

  findByIds(ids: readonly string[]): Map<string, Workspace> {
    const result = new Map<string, Workspace>();
    if (ids.length === 0) return result;
    const unique = [...new Set(ids)];
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM workspaces WHERE id IN (${placeholders})`)
      .all(...unique) as unknown as WorkspaceRow[];
    for (const row of rows) {
      result.set(row.id, mapWorkspace(row));
    }
    return result;
  }

  countActiveInDirectory(directoryId: string): number {
    const row = this.db.sqlite
      .prepare(
        "SELECT COUNT(*) AS cnt FROM workspaces WHERE directory_id = ? AND status = 'active'",
      )
      .get(directoryId) as { cnt: number };
    return row.cnt;
  }

  countActiveWorktrees(): number {
    const row = this.db.sqlite
      .prepare(
        "SELECT COUNT(*) AS cnt FROM workspaces WHERE status = 'active' AND worktree_state = 'active'",
      )
      .get() as { cnt: number };
    return row.cnt;
  }

  listActiveWorktreesOrderedLru(): Workspace[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM workspaces
         WHERE status = 'active' AND worktree_state = 'active'
         ORDER BY last_used_at ASC`,
      )
      .all() as unknown as WorkspaceRow[];
    return rows.map(mapWorkspace);
  }

  insert(ws: Workspace): Workspace {
    this.db.sqlite
      .prepare(
        `INSERT INTO workspaces (${SELECT_COLS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ws.id,
        ws.directoryId,
        ws.primarySessionId,
        ws.activeSessionId,
        ws.title,
        ws.kind,
        ws.status,
        ws.sourcePath,
        ws.repoRoot ?? null,
        ws.defaultRef ?? null,
        ws.worktreePath ?? null,
        ws.worktreeState,
        ws.headCommitSha ?? null,
        ws.dirtyFilesCount,
        ws.unreferencedCommits,
        ws.lastUsedAt,
        ws.createdAt,
        ws.archivedAt ?? null,
      );
    return ws;
  }

  rename(id: string, title: string): Workspace | null {
    const res = this.db.sqlite.prepare('UPDATE workspaces SET title = ? WHERE id = ?').run(title, id);
    return res.changes > 0 ? this.findById(id) : null;
  }

  setActiveSessionId(id: string, activeSessionId: string | null): Workspace | null {
    const res = this.db.sqlite
      .prepare('UPDATE workspaces SET active_session_id = ? WHERE id = ?')
      .run(activeSessionId, id);
    return res.changes > 0 ? this.findById(id) : null;
  }

  updateDraftTarget(
    id: string,
    patch: {
      directoryId: string | null;
      kind: WorkspaceKind;
      sourcePath: string;
      repoRoot?: string;
      defaultRef?: string;
      lastUsedAt: number;
    },
  ): Workspace | null {
    this.db.sqlite
      .prepare(
        `UPDATE workspaces
         SET directory_id = ?, kind = ?, source_path = ?, repo_root = ?, default_ref = ?,
             worktree_path = NULL, worktree_state = 'none', head_commit_sha = NULL,
             dirty_files_count = 0, unreferenced_commits = 0, last_used_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.directoryId,
        patch.kind,
        patch.sourcePath,
        patch.repoRoot ?? null,
        patch.defaultRef ?? null,
        patch.lastUsedAt,
        id,
      );
    return this.findById(id);
  }

  updateLastUsed(id: string, lastUsedAt: number): void {
    this.db.sqlite.prepare('UPDATE workspaces SET last_used_at = ? WHERE id = ?').run(lastUsedAt, id);
  }

  deleteById(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
    return res.changes > 0;
  }

  updateWorktreeMeta(
    id: string,
    patch: {
      worktreePath?: string | null;
      worktreeState?: WorktreeState;
      headCommitSha?: string | null;
      dirtyFilesCount?: number;
      unreferencedCommits?: number;
      status?: WorkspaceStatus;
      archivedAt?: number | null;
      directoryId?: string | null;
      lastUsedAt?: number;
      sourcePath?: string;
    },
  ): Workspace | null {
    const current = this.findById(id);
    if (!current) return null;

    this.db.sqlite
      .prepare(
        `UPDATE workspaces
         SET worktree_path = ?, worktree_state = ?, head_commit_sha = ?,
             dirty_files_count = ?, unreferenced_commits = ?, status = ?,
             archived_at = ?, directory_id = ?, last_used_at = ?, source_path = ?
         WHERE id = ?`,
      )
      .run(
        patch.worktreePath !== undefined ? patch.worktreePath : (current.worktreePath ?? null),
        patch.worktreeState ?? current.worktreeState,
        patch.headCommitSha !== undefined ? patch.headCommitSha : (current.headCommitSha ?? null),
        patch.dirtyFilesCount ?? current.dirtyFilesCount,
        patch.unreferencedCommits ?? current.unreferencedCommits,
        patch.status ?? current.status,
        patch.archivedAt !== undefined ? patch.archivedAt : (current.archivedAt ?? null),
        patch.directoryId !== undefined ? patch.directoryId : current.directoryId,
        patch.lastUsedAt ?? current.lastUsedAt,
        patch.sourcePath ?? current.sourcePath,
        id,
      );
    return this.findById(id);
  }
}
