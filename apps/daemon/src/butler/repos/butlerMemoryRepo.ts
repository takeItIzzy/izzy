import type { ButlerMemory, ButlerMemorySource } from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';
import { newShortId } from '../../db/repos/id';

interface ButlerMemoryRow {
  id: string;
  content: string;
  source: ButlerMemorySource;
  created_at: number;
  updated_at: number;
}

function mapMemory(row: ButlerMemoryRow): ButlerMemory {
  return {
    id: row.id,
    content: row.content,
    source: row.source,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class ButlerMemoryRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): ButlerMemory[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, content, source, created_at, updated_at
         FROM butler_memories
         ORDER BY created_at DESC`,
      )
      .all() as unknown as ButlerMemoryRow[];
    return rows.map(mapMemory);
  }

  count(): number {
    const row = this.db.sqlite.prepare('SELECT COUNT(*) AS cnt FROM butler_memories').get() as {
      cnt: number;
    };
    return row.cnt;
  }

  findById(id: string): ButlerMemory | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, content, source, created_at, updated_at
         FROM butler_memories
         WHERE id = ?`,
      )
      .get(id) as unknown as ButlerMemoryRow | undefined;
    return row ? mapMemory(row) : null;
  }

  insert(content: string, source: ButlerMemorySource, now = Date.now()): ButlerMemory {
    const id = newShortId('bmem');
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_memories (id, content, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`,
      )
      .run(id, content, source, now, now);
    return this.findById(id)!;
  }

  update(id: string, content: string, now = Date.now()): ButlerMemory | null {
    const res = this.db.sqlite
      .prepare(
        `UPDATE butler_memories
         SET content = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(content, now, id);
    if (res.changes === 0) return null;
    return this.findById(id);
  }

  delete(id: string): boolean {
    const res = this.db.sqlite.prepare('DELETE FROM butler_memories WHERE id = ?').run(id);
    return res.changes > 0;
  }
}
