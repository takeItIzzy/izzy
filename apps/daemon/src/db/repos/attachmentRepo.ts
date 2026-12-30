import type { AttachmentKind, FileAttachment } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface AttachmentRow {
  id: string;
  workspace_id: string;
  turn_id: string | null;
  kind: AttachmentKind;
  name: string;
  mime_type: string;
  size_bytes: number;
  local_path: string;
  created_at: number;
}

function mapAttachment(row: AttachmentRow): FileAttachment {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    kind: row.kind,
    name: row.name,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    localPath: row.local_path,
    assetUrl: `/api/attachments/${row.id}/raw`,
  };
}

export class AttachmentRepo {
  constructor(private readonly db: DaemonDatabase) {}

  insert(att: FileAttachment, createdAt: number): FileAttachment {
    this.db.sqlite
      .prepare(
        `INSERT INTO attachments (id, workspace_id, turn_id, kind, name, mime_type, size_bytes, local_path, created_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      )
      .run(att.id, att.workspaceId, att.kind, att.name, att.mimeType, att.sizeBytes, att.localPath, createdAt);
    return att;
  }

  findById(id: string): FileAttachment | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, workspace_id, turn_id, kind, name, mime_type, size_bytes, local_path, created_at
         FROM attachments WHERE id = ?`,
      )
      .get(id) as unknown as AttachmentRow | undefined;
    return row ? mapAttachment(row) : null;
  }

  findManyByIds(workspaceId: string, ids: readonly string[]): FileAttachment[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, workspace_id, turn_id, kind, name, mime_type, size_bytes, local_path, created_at
         FROM attachments
         WHERE workspace_id = ? AND id IN (${placeholders})`,
      )
      .all(workspaceId, ...ids) as unknown as AttachmentRow[];
    return rows.map(mapAttachment);
  }

  bindToTurn(ids: readonly string[], turnId: string): void {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(',');
    this.db.sqlite
      .prepare(`UPDATE attachments SET turn_id = ? WHERE id IN (${placeholders})`)
      .run(turnId, ...ids);
  }
}
