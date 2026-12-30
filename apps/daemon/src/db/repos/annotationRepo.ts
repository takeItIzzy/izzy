import type { Annotation, AnnotationStatus, TurnAnnotationRef } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface AnnotationRow {
  id: string;
  workspace_id: string;
  session_id: string;
  turn_id: string;
  item_id: string;
  quote: string;
  prefix: string;
  suffix: string;
  start_offset: number;
  end_offset: number;
  comment: string;
  status: AnnotationStatus;
  queued_message_id: string | null;
  submitted_turn_id: string | null;
  created_at: number;
  updated_at: number;
}

const SELECT_COLS = `
  id, workspace_id, session_id, turn_id, item_id, quote, prefix, suffix,
  start_offset, end_offset, comment, status, queued_message_id, submitted_turn_id,
  created_at, updated_at
`;

function mapRow(row: AnnotationRow): Annotation {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    sessionId: row.session_id,
    anchor: {
      turnId: row.turn_id,
      itemId: row.item_id,
      quote: row.quote,
      prefix: row.prefix,
      suffix: row.suffix,
      startOffset: row.start_offset,
      endOffset: row.end_offset,
    },
    comment: row.comment,
    status: row.status,
    ...(row.queued_message_id ? { queuedMessageId: row.queued_message_id } : {}),
    ...(row.submitted_turn_id ? { submittedTurnId: row.submitted_turn_id } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toTurnAnnotationRef(ann: Annotation): TurnAnnotationRef {
  return {
    annotationId: ann.id,
    turnId: ann.anchor.turnId,
    itemId: ann.anchor.itemId,
    quote: ann.anchor.quote,
    comment: ann.comment,
  };
}

export class AnnotationRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listBySession(sessionId: string): Annotation[] {
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM annotations WHERE session_id = ? ORDER BY created_at ASC`)
      .all(sessionId) as unknown as AnnotationRow[];
    return rows.map(mapRow);
  }

  findById(id: string): Annotation | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM annotations WHERE id = ?`)
      .get(id) as unknown as AnnotationRow | undefined;
    return row ? mapRow(row) : null;
  }

  findManyByIds(sessionId: string, ids: readonly string[]): Annotation[] {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM annotations
         WHERE session_id = ? AND id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(sessionId, ...unique) as unknown as AnnotationRow[];
    return rows.map(mapRow);
  }

  findByQueuedMessageIds(sessionId: string, queuedMessageIds: readonly string[]): Annotation[] {
    const unique = [...new Set(queuedMessageIds)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM annotations
         WHERE session_id = ? AND queued_message_id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(sessionId, ...unique) as unknown as AnnotationRow[];
    return rows.map(mapRow);
  }

  insert(annotation: Annotation): Annotation {
    this.db.sqlite
      .prepare(
        `INSERT INTO annotations (${SELECT_COLS})
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        annotation.id,
        annotation.workspaceId,
        annotation.sessionId,
        annotation.anchor.turnId,
        annotation.anchor.itemId,
        annotation.anchor.quote,
        annotation.anchor.prefix,
        annotation.anchor.suffix,
        annotation.anchor.startOffset,
        annotation.anchor.endOffset,
        annotation.comment,
        annotation.status,
        annotation.queuedMessageId ?? null,
        annotation.submittedTurnId ?? null,
        annotation.createdAt,
        annotation.updatedAt,
      );
    return annotation;
  }

  updateComment(id: string, comment: string, updatedAt: number): Annotation | null {
    this.db.sqlite
      .prepare('UPDATE annotations SET comment = ?, updated_at = ? WHERE id = ?')
      .run(comment, updatedAt, id);
    return this.findById(id);
  }

  deleteById(id: string): boolean {
    const info = this.db.sqlite.prepare('DELETE FROM annotations WHERE id = ?').run(id);
    return Number(info.changes) > 0;
  }

  deletePendingBySession(sessionId: string): string[] {
    return this.db.runInTransaction(() => {
      const rows = this.db.sqlite
        .prepare("SELECT id FROM annotations WHERE session_id = ? AND status = 'pending'")
        .all(sessionId) as Array<{ id: string }>;
      if (rows.length === 0) return [];
      this.db.sqlite
        .prepare("DELETE FROM annotations WHERE session_id = ? AND status = 'pending'")
        .run(sessionId);
      return rows.map((r) => r.id);
    });
  }

  markQueued(
    sessionId: string,
    ids: readonly string[],
    queuedMessageId: string,
    updatedAt: number,
  ): Annotation[] {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    this.db.sqlite
      .prepare(
        `UPDATE annotations
         SET status = 'queued', queued_message_id = ?, updated_at = ?
         WHERE session_id = ? AND id IN (${placeholders}) AND status = 'pending'`,
      )
      .run(queuedMessageId, updatedAt, sessionId, ...unique);
    return this.findManyByIds(sessionId, unique);
  }

  restoreQueuedToPending(
    sessionId: string,
    queuedMessageIds: readonly string[],
    updatedAt: number,
  ): Annotation[] {
    const unique = [...new Set(queuedMessageIds)];
    if (unique.length === 0) return [];
    return this.db.runInTransaction(() => {
      const targets = this.findByQueuedMessageIds(sessionId, unique);
      if (targets.length === 0) return [];
      const placeholders = unique.map(() => '?').join(',');
      this.db.sqlite
        .prepare(
          `UPDATE annotations
           SET status = 'pending', queued_message_id = NULL, updated_at = ?
           WHERE session_id = ? AND queued_message_id IN (${placeholders}) AND status = 'queued'`,
        )
        .run(updatedAt, sessionId, ...unique);
      return this.findManyByIds(
        sessionId,
        targets.map((t) => t.id),
      );
    });
  }

  markSubmitted(
    sessionId: string,
    ids: readonly string[],
    submittedTurnId: string,
    updatedAt: number,
  ): Annotation[] {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    this.db.sqlite
      .prepare(
        `UPDATE annotations
         SET status = 'submitted', queued_message_id = NULL, submitted_turn_id = ?, updated_at = ?
         WHERE session_id = ? AND id IN (${placeholders}) AND status IN ('pending', 'queued')`,
      )
      .run(submittedTurnId, updatedAt, sessionId, ...unique);
    return this.findManyByIds(sessionId, unique);
  }
}
