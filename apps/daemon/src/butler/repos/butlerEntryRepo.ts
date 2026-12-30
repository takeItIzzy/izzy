import type {
  ButlerActivityStep,
  ButlerBubble,
  ButlerConfirmation,
  ButlerEntityRef,
  ButlerEntry,
  ButlerEntryStatus,
  ProviderId,
  ThinkingLevel,
} from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';
import { newShortId } from '../../db/repos/id';
import type { ButlerConfirmationRepo } from './butlerConfirmationRepo';

interface ButlerEntryRow {
  id: string;
  seq: number;
  role: 'user' | 'assistant';
  segment_id: string | null;
  provider: ProviderId | null;
  model_id: string | null;
  thinking_level: ThinkingLevel | null;
  status: ButlerEntryStatus | null;
  user_text: string | null;
  bubbles_json: string;
  steps_json: string;
  entity_refs_json: string;
  live_status: string | null;
  error_message: string | null;
  created_at: number;
  completed_at: number | null;
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function mapEntry(row: ButlerEntryRow, confirmations: ButlerConfirmation[]): ButlerEntry {
  if (row.role === 'user') {
    return {
      id: row.id,
      seq: row.seq,
      role: 'user',
      text: row.user_text ?? '',
      createdAt: row.created_at,
    };
  }
  return {
    id: row.id,
    seq: row.seq,
    role: 'assistant',
    segmentId: row.segment_id ?? '',
    provider: row.provider ?? 'codex',
    modelId: row.model_id ?? '',
    thinkingLevel: row.thinking_level ?? 'high',
    status: row.status ?? 'completed',
    bubbles: parseJsonArray<ButlerBubble>(row.bubbles_json),
    steps: parseJsonArray<ButlerActivityStep>(row.steps_json),
    entityRefs: parseJsonArray<ButlerEntityRef>(row.entity_refs_json),
    confirmations,
    ...(row.live_status !== null ? { liveStatus: row.live_status } : {}),
    ...(row.error_message !== null ? { errorMessage: row.error_message } : {}),
    createdAt: row.created_at,
    ...(row.completed_at !== null ? { completedAt: row.completed_at } : {}),
  };
}

const SELECT_COLS = `id, seq, role, segment_id, provider, model_id, thinking_level, status,
  user_text, bubbles_json, steps_json, entity_refs_json, live_status, error_message,
  created_at, completed_at`;

export interface UpdateButlerAssistantPatch {
  readonly bubbles?: readonly ButlerBubble[];
  readonly steps?: readonly ButlerActivityStep[];
  readonly entityRefs?: readonly ButlerEntityRef[];
  readonly liveStatus?: string | null;
  readonly status?: ButlerEntryStatus;
  readonly errorMessage?: string | null;
  readonly completedAt?: number;
}

export interface ButlerEntryOutlineRow {
  readonly id: string;
  readonly seq: number;
  readonly role: 'user' | 'assistant';
  readonly status: ButlerEntryStatus | null;
  readonly userText: string | null;
  readonly bubbles: readonly ButlerBubble[];
  readonly entityRefs: readonly ButlerEntityRef[];
  readonly createdAt: number;
  readonly completedAt: number | null;
}

export interface ListButlerOutlineRowsOptions {
  readonly beforeSeq?: number;
  readonly limit: number;
  readonly role?: 'user' | 'assistant';
  readonly excludeEntryId?: string;
}

export interface ListButlerOutlineRowsResult {
  readonly rows: readonly ButlerEntryOutlineRow[];
  readonly hasMore: boolean;
}

export class ButlerEntryRepo {
  constructor(
    private readonly db: DaemonDatabase,
    private readonly confirmationRepo: ButlerConfirmationRepo,
  ) {}

  private hydrateRows(rows: readonly ButlerEntryRow[]): ButlerEntry[] {
    if (rows.length === 0) return [];
    const assistantIds = rows.filter((r) => r.role === 'assistant').map((r) => r.id);
    const confirmationsByEntry = this.confirmationRepo.listByEntryIds(assistantIds);
    return rows.map((row) =>
      mapEntry(row, row.role === 'assistant' ? (confirmationsByEntry.get(row.id) ?? []) : []),
    );
  }

  getLatestSeq(): number {
    const row = this.db.sqlite
      .prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM butler_entries')
      .get() as { maxSeq: number };
    return row.maxSeq;
  }

  nextSeq(): number {
    return this.getLatestSeq() + 1;
  }

  insertUser(input: {
    readonly id?: string;
    readonly seq?: number;
    readonly text: string;
    readonly createdAt?: number;
  }): ButlerEntry {
    const id = input.id ?? newShortId('bmsg');
    const seq = input.seq ?? this.nextSeq();
    const createdAt = input.createdAt ?? Date.now();
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_entries (
           id, seq, role, user_text, bubbles_json, steps_json, entity_refs_json, created_at
         ) VALUES (?, ?, 'user', ?, '[]', '[]', '[]', ?)`,
      )
      .run(id, seq, input.text, createdAt);
    return { id, seq, role: 'user', text: input.text, createdAt };
  }

  insertAssistant(input: {
    readonly id?: string;
    readonly seq?: number;
    readonly segmentId: string;
    readonly provider: ProviderId;
    readonly modelId: string;
    readonly thinkingLevel: ThinkingLevel;
    readonly status: ButlerEntryStatus;
    readonly bubbles?: readonly ButlerBubble[];
    readonly steps?: readonly ButlerActivityStep[];
    readonly entityRefs?: readonly ButlerEntityRef[];
    readonly liveStatus?: string | null;
    readonly errorMessage?: string | null;
    readonly createdAt?: number;
    readonly completedAt?: number | null;
  }): ButlerEntry {
    const id = input.id ?? newShortId('bmsg');
    const seq = input.seq ?? this.nextSeq();
    const createdAt = input.createdAt ?? Date.now();
    this.db.sqlite
      .prepare(
        `INSERT INTO butler_entries (
           id, seq, role, segment_id, provider, model_id, thinking_level, status,
           bubbles_json, steps_json, entity_refs_json, live_status, error_message,
           created_at, completed_at
         ) VALUES (?, ?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        seq,
        input.segmentId,
        input.provider,
        input.modelId,
        input.thinkingLevel,
        input.status,
        JSON.stringify(input.bubbles ?? []),
        JSON.stringify(input.steps ?? []),
        JSON.stringify(input.entityRefs ?? []),
        input.liveStatus ?? null,
        input.errorMessage ?? null,
        createdAt,
        input.completedAt ?? null,
      );
    return this.findById(id)!;
  }

  findById(id: string): ButlerEntry | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${SELECT_COLS} FROM butler_entries WHERE id = ?`)
      .get(id) as unknown as ButlerEntryRow | undefined;
    return row ? this.hydrateRows([row])[0]! : null;
  }

  findRunning(): ButlerEntry | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_entries
         WHERE status = 'running'
         ORDER BY seq DESC
         LIMIT 1`,
      )
      .get() as unknown as ButlerEntryRow | undefined;
    return row ? this.hydrateRows([row])[0]! : null;
  }

  updateAssistantStream(id: string, patch: UpdateButlerAssistantPatch): void {
    const sets: string[] = [];
    const params: Array<string | number | null> = [];
    if (patch.bubbles !== undefined) {
      sets.push('bubbles_json = ?');
      params.push(JSON.stringify(patch.bubbles));
    }
    if (patch.steps !== undefined) {
      sets.push('steps_json = ?');
      params.push(JSON.stringify(patch.steps));
    }
    if (patch.entityRefs !== undefined) {
      sets.push('entity_refs_json = ?');
      params.push(JSON.stringify(patch.entityRefs));
    }
    if (patch.liveStatus !== undefined) {
      sets.push('live_status = ?');
      params.push(patch.liveStatus);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      params.push(patch.status);
    }
    if (patch.errorMessage !== undefined) {
      sets.push('error_message = ?');
      params.push(patch.errorMessage);
    }
    if (patch.completedAt !== undefined) {
      sets.push('completed_at = ?');
      params.push(patch.completedAt);
    }
    if (sets.length === 0) return;
    params.push(id);
    this.db.sqlite
      .prepare(`UPDATE butler_entries SET ${sets.join(', ')} WHERE id = ? AND role = 'assistant'`)
      .run(...params);
  }

  /** Returns entries ordered chronologically (ascending seq). */
  listCursor(
    beforeSeq?: number,
    limit = 40,
  ): { readonly entries: ButlerEntry[]; readonly hasMore: boolean } {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const rows =
      beforeSeq !== undefined
        ? (this.db.sqlite
            .prepare(
              `SELECT ${SELECT_COLS}
               FROM butler_entries
               WHERE seq < ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(beforeSeq, safeLimit + 1) as unknown as ButlerEntryRow[])
        : (this.db.sqlite
            .prepare(
              `SELECT ${SELECT_COLS}
               FROM butler_entries
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(safeLimit + 1) as unknown as ButlerEntryRow[]);
    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    pageRows.reverse();
    return { entries: this.hydrateRows(pageRows), hasMore };
  }

  listRange(afterSeq: number, upToSeq: number): ButlerEntry[] {
    if (upToSeq <= afterSeq) return [];
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_entries
         WHERE seq > ? AND seq <= ?
         ORDER BY seq ASC`,
      )
      .all(afterSeq, upToSeq) as unknown as ButlerEntryRow[];
    return this.hydrateRows(rows);
  }

  listRecentAssistantAndUser(limit: number): ButlerEntry[] {
    if (limit <= 0) return [];
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_entries
         ORDER BY seq DESC
         LIMIT ?`,
      )
      .all(limit) as unknown as ButlerEntryRow[];
    rows.reverse();
    return this.hydrateRows(rows);
  }

  /** Lightweight projection ordered descending by seq; omits steps_json and confirmations. */
  listOutlineRows(opts: ListButlerOutlineRowsOptions): ListButlerOutlineRowsResult {
    const safeLimit = Math.max(1, Math.min(200, opts.limit));
    const clauses: string[] = [];
    const params: Array<string | number> = [];
    if (opts.beforeSeq !== undefined) {
      clauses.push('seq < ?');
      params.push(opts.beforeSeq);
    }
    if (opts.role !== undefined) {
      clauses.push('role = ?');
      params.push(opts.role);
    }
    if (opts.excludeEntryId !== undefined) {
      clauses.push('id != ?');
      params.push(opts.excludeEntryId);
    }
    const whereClause = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rawRows = this.db.sqlite
      .prepare(
        `SELECT id, seq, role, status, user_text, bubbles_json, entity_refs_json, created_at, completed_at
         FROM butler_entries
         ${whereClause}
         ORDER BY seq DESC
         LIMIT ?`,
      )
      .all(...params, safeLimit + 1) as unknown as Array<
      Pick<
        ButlerEntryRow,
        | 'id'
        | 'seq'
        | 'role'
        | 'status'
        | 'user_text'
        | 'bubbles_json'
        | 'entity_refs_json'
        | 'created_at'
        | 'completed_at'
      >
    >;
    const hasMore = rawRows.length > safeLimit;
    const pageRows = hasMore ? rawRows.slice(0, safeLimit) : rawRows;
    const rows: ButlerEntryOutlineRow[] = pageRows.map((row) => ({
      id: row.id,
      seq: row.seq,
      role: row.role,
      status: row.status,
      userText: row.user_text,
      bubbles: parseJsonArray<ButlerBubble>(row.bubbles_json),
      entityRefs: parseJsonArray<ButlerEntityRef>(row.entity_refs_json),
      createdAt: row.created_at,
      completedAt: row.completed_at,
    }));
    return { rows, hasMore };
  }

  listBySeqs(seqs: readonly number[]): ButlerEntry[] {
    const unique = [...new Set(seqs)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${SELECT_COLS}
         FROM butler_entries
         WHERE seq IN (${placeholders})
         ORDER BY seq ASC`,
      )
      .all(...unique) as unknown as ButlerEntryRow[];
    return this.hydrateRows(rows);
  }
}
