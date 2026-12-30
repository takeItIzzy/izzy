import type {
  ButlerConfirmation,
  ButlerConfirmationStatus,
  ButlerProposedActionSpec,
} from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';
import { newShortId } from '../../db/repos/id';

interface ButlerConfirmationRow {
  id: string;
  entry_id: string;
  title: string;
  summary: string;
  confirm_label: string;
  cancel_label: string;
  action_payload_json: string;
  status: ButlerConfirmationStatus;
  resolved_note: string | null;
  reported_to_seg_id: string | null;
  created_at: number;
  resolved_at: number | null;
}

export interface StoredButlerConfirmation extends ButlerConfirmation {
  readonly actions: readonly ButlerProposedActionSpec[];
  readonly reportedToSegId: string | null;
}

function parseActions(raw: string): ButlerProposedActionSpec[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ButlerProposedActionSpec[]) : [];
  } catch {
    return [];
  }
}

export function toPublicButlerConfirmation(row: ButlerConfirmationRow): ButlerConfirmation {
  return {
    id: row.id,
    entryId: row.entry_id,
    title: row.title,
    summary: row.summary,
    confirmLabel: row.confirm_label,
    cancelLabel: row.cancel_label,
    status: row.status,
    ...(row.resolved_note !== null ? { resolvedNote: row.resolved_note } : {}),
    createdAt: row.created_at,
    ...(row.resolved_at !== null ? { resolvedAt: row.resolved_at } : {}),
  };
}

function mapStored(row: ButlerConfirmationRow): StoredButlerConfirmation {
  return {
    ...toPublicButlerConfirmation(row),
    actions: parseActions(row.action_payload_json),
    reportedToSegId: row.reported_to_seg_id,
  };
}

const SELECT_COLS = `id, entry_id, title, summary, confirm_label, cancel_label,
  action_payload_json, status, resolved_note, reported_to_seg_id, created_at, resolved_at`;

export class ButlerConfirmationRepo {
  constructor(private readonly db: DaemonDatabase) {}

  insert(input: {
    readonly id?: string;
    readonly entryId: string;
    readonly title: string;
    readonly summary: string;
    readonly confirmLabel: string;
    readonly cancelLabel: string;
    readonly actions: readonly ButlerProposedActionSpec[];
    readonly createdAt?: number;
  }): StoredButlerConfirmation {
    const id = input.id ?? newShortId('bcf');
    const createdAt = input.createdAt ?? Date.now();
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_confirmations (
           id, entry_id, title, summary, confirm_label, cancel_label,
           action_payload_json, status, resolved_note, reported_to_seg_id, created_at, resolved_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, NULL)`,
      )
      .run(
        id,
        input.entryId,
        input.title,
        input.summary,
        input.confirmLabel,
        input.cancelLabel,
        JSON.stringify(input.actions),
        createdAt,
      );
    return this.findById(id)!;
  }

  findById(id: string): StoredButlerConfirmation | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM butler_confirmations WHERE id = ?`)
      .get(id) as unknown as ButlerConfirmationRow | undefined;
    return row ? mapStored(row) : null;
  }

  listByEntryIds(entryIds: readonly string[]): Map<string, ButlerConfirmation[]> {
    const grouped = new Map<string, ButlerConfirmation[]>();
    if (entryIds.length === 0) return grouped;
    const placeholders = entryIds.map(() => '?').join(', ');
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_confirmations
         WHERE entry_id IN (${placeholders})
         ORDER BY created_at ASC`,
      )
      .all(...entryIds) as unknown as ButlerConfirmationRow[];
    for (const row of rows) {
      const item = toPublicButlerConfirmation(row);
      const list = grouped.get(row.entry_id);
      if (list) {
        list.push(item);
      } else {
        grouped.set(row.entry_id, [item]);
      }
    }
    return grouped;
  }

  listPending(): StoredButlerConfirmation[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_confirmations
         WHERE status = 'pending'
         ORDER BY created_at ASC`,
      )
      .all() as unknown as ButlerConfirmationRow[];
    return rows.map(mapStored);
  }

  countPending(): number {
    const row = this.db.sqlite
      .prepare("SELECT COUNT(*) AS cnt FROM butler_confirmations WHERE status = 'pending'")
      .get() as { cnt: number };
    return row.cnt;
  }

  listUnreportedResolved(activeSegmentId: string | null): StoredButlerConfirmation[] {
    const rows = activeSegmentId
      ? (this.db.sqlite
          .prepare(
            `SELECT ${SELECT_COLS}
             FROM butler_confirmations
             WHERE status != 'pending'
               AND (reported_to_seg_id IS NULL OR reported_to_seg_id != ?)
             ORDER BY resolved_at ASC, created_at ASC
             LIMIT 10`,
          )
          .all(activeSegmentId) as unknown as ButlerConfirmationRow[])
      : (this.db.sqlite
          .prepare(
            `SELECT ${SELECT_COLS}
             FROM butler_confirmations
             WHERE status != 'pending' AND reported_to_seg_id IS NULL
             ORDER BY resolved_at ASC, created_at ASC
             LIMIT 10`,
          )
          .all() as unknown as ButlerConfirmationRow[]);
    return rows.map(mapStored);
  }

  markResolved(
    id: string,
    status: Exclude<ButlerConfirmationStatus, 'pending'>,
    resolvedNote: string | null,
    reportedToSegId: string | null,
    resolvedAt = Date.now(),
  ): StoredButlerConfirmation | null {
    this.db.sqlite
      .prepare(
        `UPDATE butler_confirmations
         SET status = ?, resolved_note = ?, reported_to_seg_id = ?, resolved_at = ?
         WHERE id = ?`,
      )
      .run(status, resolvedNote, reportedToSegId, resolvedAt, id);
    return this.findById(id);
  }

  markReportedToSegment(ids: readonly string[], segmentId: string): void {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => '?').join(', ');
    this.db.sqlite
      .prepare(
        `UPDATE butler_confirmations
         SET reported_to_seg_id = ?
         WHERE id IN (${placeholders})`,
      )
      .run(segmentId, ...ids);
  }
}
