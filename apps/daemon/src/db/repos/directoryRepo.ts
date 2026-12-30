import type { DirectoryKind, WorkDirectory } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface DirectoryRow {
  id: string;
  name: string;
  path: string;
  kind: DirectoryKind;
  repo_root: string | null;
  default_ref: string | null;
  collapsed: number;
  created_at: number;
}

function mapDirectory(row: DirectoryRow): WorkDirectory {
  return {
    id: row.id,
    name: row.name,
    path: row.path,
    kind: row.kind,
    repoRoot: row.repo_root ?? undefined,
    defaultRef: row.default_ref ?? undefined,
    collapsed: row.collapsed === 1,
    createdAt: row.created_at,
  };
}

export class DirectoryRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): WorkDirectory[] {
    const rows = this.db.sqlite
      .prepare(
        'SELECT id, name, path, kind, repo_root, default_ref, collapsed, created_at FROM directories ORDER BY created_at ASC',
      )
      .all() as unknown as DirectoryRow[];
    return rows.map(mapDirectory);
  }

  findById(id: string): WorkDirectory | null {
    const row = this.db.sqlite
      .prepare(
        'SELECT id, name, path, kind, repo_root, default_ref, collapsed, created_at FROM directories WHERE id = ?',
      )
      .get(id) as unknown as DirectoryRow | undefined;
    return row ? mapDirectory(row) : null;
  }

  findByPath(dirPath: string): WorkDirectory | null {
    const row = this.db.sqlite
      .prepare(
        'SELECT id, name, path, kind, repo_root, default_ref, collapsed, created_at FROM directories WHERE path = ?',
      )
      .get(dirPath) as unknown as DirectoryRow | undefined;
    return row ? mapDirectory(row) : null;
  }

  insert(dir: WorkDirectory): WorkDirectory {
    this.db.sqlite
      .prepare(
        `INSERT INTO directories (id, name, path, kind, repo_root, default_ref, collapsed, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        dir.id,
        dir.name,
        dir.path,
        dir.kind,
        dir.repoRoot ?? null,
        dir.defaultRef ?? null,
        dir.collapsed ? 1 : 0,
        dir.createdAt,
      );
    return dir;
  }

  setCollapsed(id: string, collapsed: boolean): WorkDirectory | null {
    const res = this.db.sqlite
      .prepare('UPDATE directories SET collapsed = ? WHERE id = ?')
      .run(collapsed ? 1 : 0, id);
    if (res.changes === 0) return null;
    return this.findById(id);
  }

  deleteById(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM directories WHERE id = ?').run(id);
    return res.changes > 0;
  }
}
