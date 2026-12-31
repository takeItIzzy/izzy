import type { ButlerWatchMode, ButlerWatchTargetKind } from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';

export interface StoredButlerWatch {
  readonly targetKind: ButlerWatchTargetKind;
  readonly targetId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string;
  readonly turnId?: string;
  readonly skipTurnId?: string;
  readonly lastNotifiedKey?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface UpsertButlerWatchInput {
  readonly targetKind: ButlerWatchTargetKind;
  readonly targetId: string;
  readonly workspaceId: string;
  readonly title: string;
  readonly mode: ButlerWatchMode;
  readonly guidance?: string | null;
  readonly turnId?: string | null;
  readonly skipTurnId?: string | null;
  readonly lastNotifiedKey?: string | null;
  readonly now?: number;
}

interface ButlerWatchRow {
  target_kind: ButlerWatchTargetKind;
  target_id: string;
  workspace_id: string;
  title: string;
  mode: ButlerWatchMode;
  guidance: string | null;
  turn_id: string | null;
  skip_turn_id: string | null;
  last_notified_key: string | null;
  created_at: number;
  updated_at: number;
}

function mapWatch(row: ButlerWatchRow): StoredButlerWatch {
  return {
    targetKind: row.target_kind,
    targetId: row.target_id,
    workspaceId: row.workspace_id,
    title: row.title,
    mode: row.mode,
    ...(row.guidance !== null ? { guidance: row.guidance } : {}),
    ...(row.turn_id !== null ? { turnId: row.turn_id } : {}),
    ...(row.skip_turn_id !== null ? { skipTurnId: row.skip_turn_id } : {}),
    ...(row.last_notified_key !== null ? { lastNotifiedKey: row.last_notified_key } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_COLS = `target_kind, target_id, workspace_id, title, mode, guidance,
  turn_id, skip_turn_id, last_notified_key, created_at, updated_at`;

export class ButlerWatchRepo {
  constructor(private readonly db: DaemonDatabase) {}

  listAll(): StoredButlerWatch[] {
    const rows = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM butler_watches ORDER BY updated_at DESC`)
      .all() as unknown as ButlerWatchRow[];
    return rows.map(mapWatch);
  }

  find(targetKind: ButlerWatchTargetKind, targetId: string): StoredButlerWatch | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS} FROM butler_watches WHERE target_kind = ? AND target_id = ?`,
      )
      .get(targetKind, targetId) as unknown as ButlerWatchRow | undefined;
    return row ? mapWatch(row) : null;
  }

  upsert(input: UpsertButlerWatchInput): StoredButlerWatch {
    const now = input.now ?? Date.now();
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_watches (
           target_kind, target_id, workspace_id, title, mode, guidance,
           turn_id, skip_turn_id, last_notified_key, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(target_kind, target_id) DO UPDATE SET
           workspace_id = excluded.workspace_id,
           title = excluded.title,
           mode = excluded.mode,
           guidance = excluded.guidance,
           turn_id = excluded.turn_id,
           skip_turn_id = excluded.skip_turn_id,
           last_notified_key = excluded.last_notified_key,
           updated_at = excluded.updated_at`,
      )
      .run(
        input.targetKind,
        input.targetId,
        input.workspaceId,
        input.title,
        input.mode,
        input.guidance ?? null,
        input.turnId ?? null,
        input.skipTurnId ?? null,
        input.lastNotifiedKey ?? null,
        now,
        now,
      );
    return this.find(input.targetKind, input.targetId)!;
  }

  updateTurnTracking(
    targetKind: ButlerWatchTargetKind,
    targetId: string,
    patch: { readonly turnId?: string | null; readonly skipTurnId?: string | null },
    now = Date.now(),
  ): void {
    const sets: string[] = ['updated_at = ?'];
    const params: Array<string | number | null> = [now];
    if (patch.turnId !== undefined) {
      sets.push('turn_id = ?');
      params.push(patch.turnId);
    }
    if (patch.skipTurnId !== undefined) {
      sets.push('skip_turn_id = ?');
      params.push(patch.skipTurnId);
    }
    params.push(targetKind, targetId);
    this.db.sqlite
      .prepare(
        `UPDATE butler_watches SET ${sets.join(', ')} WHERE target_kind = ? AND target_id = ?`,
      )
      .run(...params);
  }

  updateLastNotifiedKey(
    targetKind: ButlerWatchTargetKind,
    targetId: string,
    lastNotifiedKey: string | null,
    now = Date.now(),
  ): void {
    this.db.sqlite
      .prepare(
        `UPDATE butler_watches SET last_notified_key = ?, updated_at = ?
         WHERE target_kind = ? AND target_id = ?`,
      )
      .run(lastNotifiedKey, now, targetKind, targetId);
  }

  delete(targetKind: ButlerWatchTargetKind, targetId: string): boolean {
    const res = this.db.sqlite
      .prepare('DELETE FROM butler_watches WHERE target_kind = ? AND target_id = ?')
      .run(targetKind, targetId);
    return Number(res.changes) > 0;
  }

  deleteByWorkspace(workspaceId: string): number {
    const res = this.db.sqlite
      .prepare('DELETE FROM butler_watches WHERE workspace_id = ?')
      .run(workspaceId);
    return Number(res.changes);
  }
}
