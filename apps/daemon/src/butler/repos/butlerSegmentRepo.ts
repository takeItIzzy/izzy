import type { ProviderId } from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';
import { newShortId } from '../../db/repos/id';

export type ButlerSegmentStatus = 'active' | 'archived';

interface ButlerSegmentRow {
  id: string;
  provider: ProviderId;
  provider_session_id: string | null;
  status: ButlerSegmentStatus;
  turn_count: number;
  estimated_chars: number;
  handoff_from_seq: number;
  created_at: number;
  updated_at: number;
  archived_at: number | null;
}

export interface ButlerSegment {
  readonly id: string;
  readonly provider: ProviderId;
  readonly providerSessionId: string | null;
  readonly status: ButlerSegmentStatus;
  readonly turnCount: number;
  readonly estimatedChars: number;
  readonly handoffFromSeq: number;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly archivedAt: number | null;
}

function mapSegment(row: ButlerSegmentRow): ButlerSegment {
  return {
    id: row.id,
    provider: row.provider,
    providerSessionId: row.provider_session_id,
    status: row.status,
    turnCount: row.turn_count,
    estimatedChars: row.estimated_chars,
    handoffFromSeq: row.handoff_from_seq,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    archivedAt: row.archived_at,
  };
}

export class ButlerSegmentRepo {
  constructor(private readonly db: DaemonDatabase) {}

  findActive(): ButlerSegment | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, provider, provider_session_id, status, turn_count, estimated_chars,
                handoff_from_seq, created_at, updated_at, archived_at
         FROM butler_segments
         WHERE status = 'active'
         ORDER BY updated_at DESC
         LIMIT 1`,
      )
      .get() as unknown as ButlerSegmentRow | undefined;
    return row ? mapSegment(row) : null;
  }

  findById(id: string): ButlerSegment | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, provider, provider_session_id, status, turn_count, estimated_chars,
                handoff_from_seq, created_at, updated_at, archived_at
         FROM butler_segments
         WHERE id = ?`,
      )
      .get(id) as unknown as ButlerSegmentRow | undefined;
    return row ? mapSegment(row) : null;
  }

  create(
    input: {
      readonly provider: ProviderId;
      readonly handoffFromSeq: number;
      readonly id?: string;
    },
    now = Date.now(),
  ): ButlerSegment {
    const id = input.id ?? newShortId('bseg');
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_segments (
           id, provider, provider_session_id, status, turn_count, estimated_chars,
           handoff_from_seq, created_at, updated_at, archived_at
         ) VALUES (?, ?, NULL, 'active', 0, 0, ?, ?, ?, NULL)`,
      )
      .run(id, input.provider, input.handoffFromSeq, now, now);
    return this.findById(id)!;
  }

  setProviderSessionId(id: string, providerSessionId: string, now = Date.now()): void {
    this.db.sqlite
      .prepare(
        `UPDATE butler_segments
         SET provider_session_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(providerSessionId, now, id);
  }

  incrementUsage(id: string, deltaTurns: number, deltaChars: number, now = Date.now()): void {
    this.db.sqlite
      .prepare(
        `UPDATE butler_segments
         SET turn_count = turn_count + ?,
             estimated_chars = estimated_chars + ?,
             updated_at = ?
         WHERE id = ?`,
      )
      .run(deltaTurns, Math.max(0, Math.round(deltaChars)), now, id);
  }

  archive(id: string, now = Date.now()): void {
    this.db.sqlite
      .prepare(
        `UPDATE butler_segments
         SET status = 'archived', archived_at = COALESCE(archived_at, ?), updated_at = ?
         WHERE id = ?`,
      )
      .run(now, now, id);
  }
}
