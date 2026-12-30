import type {
  DailySessionActivityPoint,
  FileAttachment,
  MessageOrigin,
  ProviderId,
  QuoteReference,
  RecentSessionActivity,
  Turn,
  TurnAnnotationRef,
  TurnCollapsedTraceSummary,
  TurnItem,
  TurnStatus,
  TurnUserMessage,
  WebAnnotationGroupRef,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface TurnRow {
  id: string;
  session_id: string;
  seq: number;
  user_text: string;
  attachments_json: string;
  user_messages_json: string | null;
  annotations_json: string | null;
  web_annotations_json: string | null;
  quotes_json: string | null;
  origin_session_id: string | null;
  origin_json: string | null;
  provider: ProviderId;
  model_id: string;
  thinking_level: string;
  status: TurnStatus;
  git_head_after: string | null;
  created_at: number;
  completed_at: number | null;
}

interface TurnItemRow {
  id: string;
  turn_id: string;
  seq: number;
  type: TurnItem['type'];
  payload_json: string;
}

interface TurnItemMetaRow {
  id: string;
  turn_id: string;
  seq: number;
  type: TurnItem['type'];
  has_non_empty_text: number;
  is_error: number;
}

const ITEM_ID_CHUNK_SIZE = 500;

function formatLocalDayKey(ms: number): string {
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export interface TurnOutlineRow {
  readonly turnId: string;
  readonly seq: number;
  readonly status: TurnStatus;
  readonly userText: string;
  readonly assistantText: string;
  readonly artifactCount: number;
  readonly createdAt: number;
}

export interface SessionWebAnnotationTurnRow {
  readonly id: string;
  readonly seq: number;
  readonly createdAt: number;
  readonly userWebAnnotations: readonly WebAnnotationGroupRef[];
  readonly userMessages?: readonly TurnUserMessage[];
}

const TURN_SELECT_COLS = `
  id, session_id, seq, user_text, attachments_json, user_messages_json,
  annotations_json, web_annotations_json, quotes_json, origin_session_id, origin_json, provider,
  model_id, thinking_level, status, git_head_after, created_at, completed_at
`;

function mapTurnRow(
  row: TurnRow,
  items: TurnItem[],
  collapsedTrace?: TurnCollapsedTraceSummary,
): Turn {
  const userMessages = row.user_messages_json
    ? (JSON.parse(row.user_messages_json) as TurnUserMessage[])
    : undefined;
  const userAnnotations = row.annotations_json
    ? (JSON.parse(row.annotations_json) as TurnAnnotationRef[])
    : undefined;
  const userWebAnnotations = row.web_annotations_json
    ? (JSON.parse(row.web_annotations_json) as WebAnnotationGroupRef[])
    : undefined;
  const userQuotes = row.quotes_json
    ? (JSON.parse(row.quotes_json) as QuoteReference[])
    : undefined;
  const origin = row.origin_json
    ? (JSON.parse(row.origin_json) as MessageOrigin)
    : undefined;

  return {
    id: row.id,
    sessionId: row.session_id,
    seq: row.seq,
    userText: row.user_text,
    userAttachments: JSON.parse(row.attachments_json) as FileAttachment[],
    ...(userMessages && userMessages.length > 0 ? { userMessages } : {}),
    ...(userAnnotations && userAnnotations.length > 0 ? { userAnnotations } : {}),
    ...(userWebAnnotations && userWebAnnotations.length > 0 ? { userWebAnnotations } : {}),
    ...(userQuotes && userQuotes.length > 0 ? { userQuotes } : {}),
    ...(row.origin_session_id ? { originSessionId: row.origin_session_id } : {}),
    ...(origin ? { origin } : {}),
    provider: row.provider,
    modelId: row.model_id,
    thinkingLevel: row.thinking_level,
    status: row.status,
    gitHeadAfter: row.git_head_after ?? undefined,
    items,
    ...(collapsedTrace ? { collapsedTrace } : {}),
    createdAt: row.created_at,
    completedAt: row.completed_at ?? undefined,
  };
}

function summarizeCompletedTurnMeta(rows: readonly TurnItemMetaRow[]): {
  readonly fullFallback: boolean;
  readonly visibleItemIds: string[];
  readonly collapsedTrace?: TurnCollapsedTraceSummary;
} {
  let lastNonEmptyAssistantIdx = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const r = rows[i]!;
    if (r.type === 'assistant_text' && r.has_non_empty_text === 1) {
      lastNonEmptyAssistantIdx = i;
      break;
    }
  }
  if (lastNonEmptyAssistantIdx === -1) {
    return { fullFallback: true, visibleItemIds: [] };
  }

  const lastNonEmptyAssistantSeq = rows[lastNonEmptyAssistantIdx]!.seq;
  const visibleItemIds: string[] = [];
  let toolCallCount = 0;
  let reasoningCount = 0;
  let userInputCount = 0;
  let intermediateAssistantCount = 0;
  let hasError = false;
  let collapsedSegmentCount = 0;
  let inTraceSegment = false;

  for (const r of rows) {
    const isTrace = r.type === 'reasoning' || r.type === 'tool_call';
    if (isTrace) {
      if (!inTraceSegment) {
        collapsedSegmentCount += 1;
        inTraceSegment = true;
      }
      if (r.type === 'tool_call') {
        toolCallCount += 1;
        if (r.is_error === 1) hasError = true;
      } else {
        reasoningCount += 1;
      }
      continue;
    }

    inTraceSegment = false;
    if (r.type === 'assistant_text' && r.seq < lastNonEmptyAssistantSeq) {
      intermediateAssistantCount += 1;
      collapsedSegmentCount += 1;
      continue;
    }
    if (r.type === 'user_input' && r.seq < lastNonEmptyAssistantSeq) {
      userInputCount += 1;
      if (r.is_error === 1) hasError = true;
      collapsedSegmentCount += 1;
      continue;
    }
    visibleItemIds.push(r.id);
  }

  if (collapsedSegmentCount === 0) {
    return { fullFallback: false, visibleItemIds };
  }

  const primarySteps = toolCallCount + userInputCount;
  return {
    fullFallback: false,
    visibleItemIds,
    collapsedTrace: {
      stepCount: primarySteps > 0 ? primarySteps : reasoningCount,
      toolCallCount,
      reasoningCount,
      userInputCount,
      intermediateAssistantCount,
      hasError,
      onlyTrace:
        collapsedSegmentCount === 1 && intermediateAssistantCount === 0 && userInputCount === 0,
    },
  };
}

export class TurnRepo {
  constructor(private readonly db: DaemonDatabase) {}

  nextSeqForSession(sessionId: string): number {
    const row = this.db.sqlite
      .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM turns WHERE session_id = ?')
      .get(sessionId) as { nextSeq: number };
    return row.nextSeq;
  }

  hasCommittedWorkInWorkspace(workspaceId: string): boolean {
    const row = this.db.sqlite
      .prepare(
        `SELECT 1 AS found
         FROM turns t
         JOIN sessions s ON s.id = t.session_id
         WHERE s.workspace_id = ?
           AND (
             t.status IN ('completed', 'interrupted')
             OR EXISTS (
               SELECT 1 FROM turn_items ti
               WHERE ti.turn_id = t.id AND ti.type != 'error'
             )
           )
         LIMIT 1`,
      )
      .get(workspaceId) as { found: number } | undefined;
    return row !== undefined;
  }

  getRecentDailySessionActivity(dayCount = 7, nowMs = Date.now()): RecentSessionActivity {
    const safeDays = Math.max(1, Math.min(31, Math.floor(dayCount)));
    const now = new Date(nowMs);
    const dayKeys: string[] = [];
    let startMs = 0;

    for (let i = safeDays - 1; i >= 0; i -= 1) {
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i, 0, 0, 0, 0);
      if (i === safeDays - 1) {
        startMs = midnight.getTime();
      }
      dayKeys.push(formatLocalDayKey(midnight.getTime()));
    }

    const buckets = new Map<string, Set<string>>();
    for (const key of dayKeys) {
      buckets.set(key, new Set<string>());
    }

    const rows = this.db.sqlite
      .prepare(
        `SELECT session_id, created_at
         FROM turns
         WHERE created_at >= ?`,
      )
      .all(startMs) as Array<{ session_id: string; created_at: number }>;

    for (const row of rows) {
      const key = formatLocalDayKey(row.created_at);
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.add(row.session_id);
      }
    }

    const todayKey = dayKeys[dayKeys.length - 1]!;
    const days: DailySessionActivityPoint[] = dayKeys.map((date) => ({
      date,
      sessionCount: buckets.get(date)?.size ?? 0,
    }));

    return {
      days,
      todaySessionIds: Array.from(buckets.get(todayKey) ?? []),
    };
  }

  nextItemSeqForTurn(turnId: string): number {
    const row = this.db.sqlite
      .prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS nextSeq FROM turn_items WHERE turn_id = ?')
      .get(turnId) as { nextSeq: number };
    return row.nextSeq;
  }

  insertTurn(turn: Turn): Turn {
    const now = turn.createdAt;
    this.db.runInTransaction(() => {
      this.db.sqlite
        .prepare(
          `INSERT INTO turns (
             id, session_id, seq, user_text, attachments_json, user_messages_json,
             annotations_json, web_annotations_json, quotes_json, origin_session_id, origin_json, provider,
             model_id, thinking_level, status, git_head_after, created_at, completed_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          turn.id,
          turn.sessionId,
          turn.seq,
          turn.userText,
          JSON.stringify(turn.userAttachments),
          turn.userMessages ? JSON.stringify(turn.userMessages) : null,
          turn.userAnnotations?.length ? JSON.stringify(turn.userAnnotations) : null,
          turn.userWebAnnotations?.length ? JSON.stringify(turn.userWebAnnotations) : null,
          turn.userQuotes?.length ? JSON.stringify(turn.userQuotes) : null,
          turn.originSessionId ?? null,
          turn.origin ? JSON.stringify(turn.origin) : null,
          turn.provider,
          turn.modelId,
          turn.thinkingLevel,
          turn.status,
          turn.gitHeadAfter ?? null,
          turn.createdAt,
          turn.completedAt ?? null,
        );

      for (const item of turn.items) {
        this.upsertItemStmt(turn.id, item, now);
      }
    });
    return turn;
  }

  upsertTurnItemsBatch(turnId: string, items: readonly TurnItem[], updatedAt = Date.now()): void {
    if (items.length === 0) return;
    this.db.runInTransaction(() => {
      for (const item of items) {
        this.upsertItemStmt(turnId, item, updatedAt);
      }
    });
  }

  appendTurnItem(turnId: string, item: TurnItem, updatedAt = Date.now()): void {
    this.upsertItemStmt(turnId, item, updatedAt);
  }

  updateTurnStatus(
    turnId: string,
    status: TurnStatus,
    completedAt?: number,
    gitHeadAfter?: string,
  ): void {
    this.db.sqlite
      .prepare(
        `UPDATE turns
         SET status = ?,
             completed_at = COALESCE(?, completed_at),
             git_head_after = COALESCE(?, git_head_after)
         WHERE id = ?`,
      )
      .run(status, completedAt ?? null, gitHeadAfter ?? null, turnId);
  }

  findById(turnId: string): Turn | null {
    const row = this.db.sqlite
      .prepare(`SELECT ${TURN_SELECT_COLS} FROM turns WHERE id = ?`)
      .get(turnId) as unknown as TurnRow | undefined;
    if (!row) return null;
    const items = this.loadItemsForTurnIds([turnId]).get(turnId) ?? [];
    return mapTurnRow(row, items);
  }

  findTurnMetaAndItems(turnId: string): { status: TurnStatus; items: TurnItem[] } | null {
    const row = this.db.sqlite
      .prepare('SELECT status FROM turns WHERE id = ?')
      .get(turnId) as { status: TurnStatus } | undefined;
    if (!row) return null;
    const items = this.loadItemsForTurnIds([turnId]).get(turnId) ?? [];
    return { status: row.status, items };
  }

  getSessionTurnsFingerprint(sessionId: string): {
    readonly fingerprint: string;
    readonly hasRunning: boolean;
  } {
    const row = this.db.sqlite
      .prepare(
        `SELECT
           COUNT(*) AS cnt,
           COALESCE(MAX(seq), 0) AS maxSeq,
           COALESCE(MAX(completed_at), 0) AS maxCompletedAt,
           COALESCE(MAX(CASE WHEN status = 'running' THEN 1 ELSE 0 END), 0) AS hasRunning
         FROM turns
         WHERE session_id = ?`,
      )
      .get(sessionId) as {
      cnt: number;
      maxSeq: number;
      maxCompletedAt: number;
      hasRunning: number;
    };
    return {
      fingerprint: `${row.cnt}:${row.maxSeq}:${row.maxCompletedAt}`,
      hasRunning: row.hasRunning === 1,
    };
  }

  listWebAnnotationTurnsBySession(
    sessionId: string,
    limit = 200,
  ): SessionWebAnnotationTurnRow[] {
    const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)));
    const rows = (
      this.db.sqlite
        .prepare(
          `SELECT id, seq, created_at, web_annotations_json, user_messages_json
           FROM turns
           WHERE session_id = ? AND (web_annotations_json IS NOT NULL OR user_messages_json IS NOT NULL)
           ORDER BY seq DESC
           LIMIT ?`,
        )
        .all(sessionId, safeLimit) as unknown as Array<{
        id: string;
        seq: number;
        created_at: number;
        web_annotations_json: string | null;
        user_messages_json: string | null;
      }>
    ).reverse();

    const result: SessionWebAnnotationTurnRow[] = [];
    for (const row of rows) {
      let userWebAnnotations: WebAnnotationGroupRef[] = [];
      let userMessages: TurnUserMessage[] | undefined;
      if (row.web_annotations_json) {
        try {
          const parsed = JSON.parse(row.web_annotations_json) as unknown;
          if (Array.isArray(parsed)) userWebAnnotations = parsed as WebAnnotationGroupRef[];
        } catch {
          userWebAnnotations = [];
        }
      }
      if (row.user_messages_json) {
        try {
          const parsed = JSON.parse(row.user_messages_json) as unknown;
          if (Array.isArray(parsed)) userMessages = parsed as TurnUserMessage[];
        } catch {
          userMessages = undefined;
        }
      }
      const hasMsgAnnotations =
        userMessages?.some((m) => Array.isArray(m.webAnnotations) && m.webAnnotations.length > 0) ??
        false;
      if (userWebAnnotations.length === 0 && !hasMsgAnnotations) continue;
      result.push({
        id: row.id,
        seq: row.seq,
        createdAt: row.created_at,
        userWebAnnotations,
        ...(userMessages && userMessages.length > 0 ? { userMessages } : {}),
      });
    }
    return result;
  }

  listBySessionCursor(
    sessionId: string,
    beforeSeq?: number,
    limit = 50,
  ): { turns: Turn[]; hasMore: boolean } {
    const { pageRows, hasMore } = this.fetchSessionTurnRows(sessionId, beforeSeq, limit);
    if (pageRows.length === 0) {
      return { turns: [], hasMore: false };
    }

    const itemsByTurnId = this.loadItemsForTurnIds(pageRows.map((r) => r.id));
    const chronological = pageRows
      .reverse()
      .map((row) => mapTurnRow(row, itemsByTurnId.get(row.id) ?? []));

    return { turns: chronological, hasMore };
  }

  listBySessionCursorSummary(
    sessionId: string,
    beforeSeq?: number,
    limit = 50,
  ): { turns: Turn[]; hasMore: boolean } {
    const { pageRows, hasMore } = this.fetchSessionTurnRows(sessionId, beforeSeq, limit);
    if (pageRows.length === 0) {
      return { turns: [], hasMore: false };
    }

    const nonCompletedIds: string[] = [];
    const completedIds: string[] = [];
    for (const row of pageRows) {
      if (row.status === 'completed') {
        completedIds.push(row.id);
      } else {
        nonCompletedIds.push(row.id);
      }
    }

    const itemsByTurnId = new Map<string, TurnItem[]>();
    const collapsedByTurnId = new Map<string, TurnCollapsedTraceSummary>();
    const fallbackFullIds = [...nonCompletedIds];

    if (completedIds.length > 0) {
      const metaByTurn = this.loadItemMetaForTurnIds(completedIds);
      const visibleItemIds: string[] = [];
      for (const turnId of completedIds) {
        const metaRows = metaByTurn.get(turnId);
        if (!metaRows || metaRows.length === 0) {
          itemsByTurnId.set(turnId, []);
          continue;
        }
        const summary = summarizeCompletedTurnMeta(metaRows);
        if (summary.fullFallback) {
          fallbackFullIds.push(turnId);
          continue;
        }
        if (summary.collapsedTrace) {
          collapsedByTurnId.set(turnId, summary.collapsedTrace);
        }
        for (const id of summary.visibleItemIds) {
          visibleItemIds.push(id);
        }
      }

      if (visibleItemIds.length > 0) {
        const visibleMap = this.loadItemsByIds(visibleItemIds);
        for (const [turnId, list] of visibleMap) {
          itemsByTurnId.set(turnId, list);
        }
      }
    }

    if (fallbackFullIds.length > 0) {
      const fullMap = this.loadItemsForTurnIds(fallbackFullIds);
      for (const [turnId, list] of fullMap) {
        itemsByTurnId.set(turnId, list);
      }
    }

    const chronological = pageRows
      .reverse()
      .map((row) => mapTurnRow(row, itemsByTurnId.get(row.id) ?? [], collapsedByTurnId.get(row.id)));

    return { turns: chronological, hasMore };
  }

  private fetchSessionTurnRows(
    sessionId: string,
    beforeSeq?: number,
    limit = 50,
  ): { pageRows: TurnRow[]; hasMore: boolean } {
    const safeLimit = Math.max(1, Math.min(100, limit));
    const turnRows = (
      beforeSeq !== undefined
        ? this.db.sqlite
            .prepare(
              `SELECT ${TURN_SELECT_COLS}
               FROM turns
               WHERE session_id = ? AND seq < ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(sessionId, beforeSeq, safeLimit + 1)
        : this.db.sqlite
            .prepare(
              `SELECT ${TURN_SELECT_COLS}
               FROM turns
               WHERE session_id = ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(sessionId, safeLimit + 1)
    ) as unknown as TurnRow[];

    const hasMore = turnRows.length > safeLimit;
    const pageRows = hasMore ? turnRows.slice(0, safeLimit) : turnRows;
    return { pageRows, hasMore };
  }

  listBySeqs(sessionId: string, seqs: readonly number[]): Turn[] {
    const unique = [...new Set(seqs)];
    if (unique.length === 0) return [];
    const placeholders = unique.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT ${TURN_SELECT_COLS}
         FROM turns
         WHERE session_id = ? AND seq IN (${placeholders})
         ORDER BY seq ASC`,
      )
      .all(sessionId, ...unique) as unknown as TurnRow[];
    if (rows.length === 0) return [];
    const itemsByTurnId = this.loadItemsForTurnIds(rows.map((r) => r.id));
    return rows.map((row) => mapTurnRow(row, itemsByTurnId.get(row.id) ?? []));
  }

  listTurnOutlines(
    sessionId: string,
    beforeSeq?: number,
    limit = 30,
  ): { outlines: TurnOutlineRow[]; hasMore: boolean } {
    const safeLimit = Math.max(1, Math.min(50, limit));
    const rows = (
      beforeSeq !== undefined
        ? this.db.sqlite
            .prepare(
              `SELECT id, seq, status, user_text, created_at
               FROM turns
               WHERE session_id = ? AND seq < ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(sessionId, beforeSeq, safeLimit + 1)
        : this.db.sqlite
            .prepare(
              `SELECT id, seq, status, user_text, created_at
               FROM turns
               WHERE session_id = ?
               ORDER BY seq DESC
               LIMIT ?`,
            )
            .all(sessionId, safeLimit + 1)
    ) as Array<{
      id: string;
      seq: number;
      status: TurnStatus;
      user_text: string;
      created_at: number;
    }>;

    const hasMore = rows.length > safeLimit;
    const pageRows = hasMore ? rows.slice(0, safeLimit) : rows;
    if (pageRows.length === 0) {
      return { outlines: [], hasMore: false };
    }

    const placeholders = pageRows.map(() => '?').join(',');
    const itemRows = this.db.sqlite
      .prepare(
        `SELECT turn_id, type, payload_json
         FROM turn_items
         WHERE turn_id IN (${placeholders})
           AND type IN ('assistant_text', 'artifact_ref')
         ORDER BY seq ASC`,
      )
      .all(...pageRows.map((r) => r.id)) as Array<{
      turn_id: string;
      type: TurnItem['type'];
      payload_json: string;
    }>;

    const summaryByTurn = new Map<string, { texts: string[]; artifactCount: number }>();
    for (const itemRow of itemRows) {
      let entry = summaryByTurn.get(itemRow.turn_id);
      if (!entry) {
        entry = { texts: [], artifactCount: 0 };
        summaryByTurn.set(itemRow.turn_id, entry);
      }
      if (itemRow.type === 'assistant_text') {
        const parsed = JSON.parse(itemRow.payload_json) as { text?: string };
        if (parsed.text) entry.texts.push(parsed.text);
      } else if (itemRow.type === 'artifact_ref') {
        entry.artifactCount += 1;
      }
    }

    const outlines = pageRows.reverse().map((row): TurnOutlineRow => {
      const agg = summaryByTurn.get(row.id);
      return {
        turnId: row.id,
        seq: row.seq,
        status: row.status,
        userText: row.user_text,
        assistantText: agg ? agg.texts.join('\n') : '',
        artifactCount: agg?.artifactCount ?? 0,
        createdAt: row.created_at,
      };
    });

    return { outlines, hasMore };
  }

  private loadItemMetaForTurnIds(turnIds: readonly string[]): Map<string, TurnItemMetaRow[]> {
    const metaByTurnId = new Map<string, TurnItemMetaRow[]>();
    if (turnIds.length === 0) return metaByTurnId;
    const placeholders = turnIds.map(() => '?').join(',');
    const rows = this.db.sqlite
      .prepare(
        `SELECT
           id,
           turn_id,
           seq,
           type,
           CASE
             WHEN type = 'assistant_text' AND length(trim(COALESCE(json_extract(payload_json, '$.text'), ''))) > 0 THEN 1
             ELSE 0
           END AS has_non_empty_text,
           CASE
             WHEN type = 'tool_call' AND json_extract(payload_json, '$.tool.status') = 'error' THEN 1
             WHEN type = 'user_input' AND json_extract(payload_json, '$.status') = 'interrupted' THEN 1
             ELSE 0
           END AS is_error
         FROM turn_items
         WHERE turn_id IN (${placeholders})
         ORDER BY turn_id ASC, seq ASC`,
      )
      .all(...turnIds) as unknown as TurnItemMetaRow[];
    for (const row of rows) {
      const list = metaByTurnId.get(row.turn_id) ?? [];
      list.push(row);
      metaByTurnId.set(row.turn_id, list);
    }
    return metaByTurnId;
  }

  private loadItemsByIds(itemIds: readonly string[]): Map<string, TurnItem[]> {
    const itemsByTurnId = new Map<string, TurnItem[]>();
    for (let i = 0; i < itemIds.length; i += ITEM_ID_CHUNK_SIZE) {
      const chunk = itemIds.slice(i, i + ITEM_ID_CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');
      const rows = this.db.sqlite
        .prepare(
          `SELECT id, turn_id, seq, type, payload_json
           FROM turn_items
           WHERE id IN (${placeholders})`,
        )
        .all(...chunk) as unknown as TurnItemRow[];
      for (const row of rows) {
        const list = itemsByTurnId.get(row.turn_id) ?? [];
        list.push(JSON.parse(row.payload_json) as TurnItem);
        itemsByTurnId.set(row.turn_id, list);
      }
    }
    for (const list of itemsByTurnId.values()) {
      list.sort((a, b) => a.seq - b.seq);
    }
    return itemsByTurnId;
  }

  private loadItemsForTurnIds(turnIds: readonly string[]): Map<string, TurnItem[]> {
    const itemsByTurnId = new Map<string, TurnItem[]>();
    if (turnIds.length === 0) return itemsByTurnId;
    const placeholders = turnIds.map(() => '?').join(',');
    const itemRows = this.db.sqlite
      .prepare(
        `SELECT id, turn_id, seq, type, payload_json
         FROM turn_items
         WHERE turn_id IN (${placeholders})
         ORDER BY seq ASC`,
      )
      .all(...turnIds) as unknown as TurnItemRow[];
    for (const row of itemRows) {
      const list = itemsByTurnId.get(row.turn_id) ?? [];
      list.push(JSON.parse(row.payload_json) as TurnItem);
      itemsByTurnId.set(row.turn_id, list);
    }
    return itemsByTurnId;
  }

  private upsertItemStmt(turnId: string, item: TurnItem, now: number): void {
    this.db.sqlite
      .prepare(
        `INSERT INTO turn_items (id, turn_id, seq, type, payload_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           seq = excluded.seq,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`,
      )
      .run(item.id, turnId, item.seq, item.type, JSON.stringify(item), now, now);
  }
}
