import type {
  FileAttachment,
  MessageOrigin,
  QueueBatch,
  QueueBatchInput,
  QueuedMessage,
  SessionQueueState,
  TurnAnnotationRef,
  WebAnnotationGroupRef,
} from '@izzy/shared';
import type { DaemonDatabase } from '../database';
import { toTurnAnnotationRef, type AnnotationRepo } from './annotationRepo';
import type { AttachmentRepo } from './attachmentRepo';
import { newShortId } from './id';

interface StoredQueuedMessage {
  readonly id: string;
  readonly text: string;
  readonly attachmentIds: readonly string[];
  readonly annotationIds?: readonly string[];
  readonly webAnnotations?: readonly WebAnnotationGroupRef[];
  readonly originSessionId?: string;
  readonly origin?: MessageOrigin;
  readonly createdAt: number;
}

interface StoredQueueBatch {
  readonly id: string;
  readonly messages: readonly StoredQueuedMessage[];
}

interface QueueRow {
  session_id: string;
  batches_json: string;
  paused: number;
  updated_at: number;
}

interface QueueRowWithWorkspace extends QueueRow {
  workspace_id: string;
}

function parseRawBatches(jsonText: string): StoredQueueBatch[] {
  try {
    const parsed = JSON.parse(jsonText) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredQueueBatch[]) : [];
  } catch {
    return [];
  }
}

export class QueueRepo {
  constructor(
    private readonly db: DaemonDatabase,
    private readonly attachmentRepo: AttachmentRepo,
    private readonly annotationRepo: AnnotationRepo,
  ) {}

  getQueue(sessionId: string): SessionQueueState {
    const workspaceId = this.findWorkspaceId(sessionId);
    if (!workspaceId) {
      return { batches: [], paused: false };
    }
    const row = this.readQueueRow(sessionId);
    if (!row) {
      return { batches: [], paused: false };
    }
    const rawBatches = parseRawBatches(row.batches_json);
    const batches = this.hydrateBatches(sessionId, workspaceId, rawBatches);
    return { batches, paused: row.paused === 1 && batches.length > 0 };
  }

  listAllQueues(): Record<string, SessionQueueState> {
    const rows = this.db.sqlite
      .prepare(
        `SELECT q.session_id, q.batches_json, q.paused, q.updated_at, s.workspace_id
         FROM session_queues q
         JOIN sessions s ON s.id = q.session_id`,
      )
      .all() as unknown as QueueRowWithWorkspace[];

    const result: Record<string, SessionQueueState> = {};
    for (const row of rows) {
      const rawBatches = parseRawBatches(row.batches_json);
      const batches = this.hydrateBatches(row.session_id, row.workspace_id, rawBatches);
      if (batches.length === 0) continue;
      result[row.session_id] = {
        batches,
        paused: row.paused === 1,
      };
    }
    return result;
  }

  enqueueMessage(
    sessionId: string,
    workspaceId: string,
    input: {
      readonly id?: string;
      readonly text: string;
      readonly attachmentIds: readonly string[];
      readonly annotationIds?: readonly string[];
      readonly webAnnotations?: readonly WebAnnotationGroupRef[];
      readonly originSessionId?: string;
      readonly origin?: MessageOrigin;
    },
    now = Date.now(),
  ): SessionQueueState {
    return this.db.runInTransaction(() => {
      const existing = this.readQueueRow(sessionId);
      const currentRaw = existing ? parseRawBatches(existing.batches_json) : [];
      const annotationIds = input.annotationIds?.filter(Boolean) ?? [];
      const nextRaw: StoredQueueBatch[] = [
        ...currentRaw,
        {
          id: newShortId('qbt'),
          messages: [
            {
              id: input.id ?? newShortId('qmg'),
              text: input.text,
              attachmentIds: [...input.attachmentIds],
              ...(annotationIds.length > 0 ? { annotationIds } : {}),
              ...(input.webAnnotations?.length ? { webAnnotations: [...input.webAnnotations] } : {}),
              ...(input.originSessionId ? { originSessionId: input.originSessionId } : {}),
              ...(input.origin ? { origin: input.origin } : {}),
              createdAt: now,
            },
          ],
        },
      ];
      const nextPaused = existing?.paused === 1;
      this.upsertQueueRow(sessionId, nextRaw, nextPaused, now);
      return {
        batches: this.hydrateBatches(sessionId, workspaceId, nextRaw),
        paused: nextPaused,
      };
    });
  }

  saveQueue(
    sessionId: string,
    workspaceId: string,
    inputBatches: readonly QueueBatchInput[],
    paused?: boolean,
    now = Date.now(),
  ): SessionQueueState {
    return this.db.runInTransaction(() => {
      const existing = this.readQueueRow(sessionId);
      const normalized: StoredQueueBatch[] = inputBatches
        .filter((b) => b.messages.length > 0)
        .map((b) => ({
          id: b.id,
          messages: b.messages.map((m) => {
            const annotationIds = m.annotationIds?.filter(Boolean) ?? [];
            return {
              id: m.id,
              text: m.text,
              attachmentIds: [...m.attachmentIds],
              ...(annotationIds.length > 0 ? { annotationIds } : {}),
              ...(m.webAnnotations?.length ? { webAnnotations: [...m.webAnnotations] } : {}),
              ...(m.originSessionId ? { originSessionId: m.originSessionId } : {}),
              ...(m.origin ? { origin: m.origin } : {}),
              createdAt: m.createdAt,
            };
          }),
        }));

      const nextPaused =
        normalized.length === 0
          ? false
          : paused !== undefined
            ? paused
            : existing?.paused === 1;

      this.upsertQueueRow(sessionId, normalized, nextPaused, now);
      return {
        batches: this.hydrateBatches(sessionId, workspaceId, normalized),
        paused: nextPaused,
      };
    });
  }

  setPaused(
    sessionId: string,
    workspaceId: string,
    paused: boolean,
    now = Date.now(),
  ): SessionQueueState {
    return this.db.runInTransaction(() => {
      const existing = this.readQueueRow(sessionId);
      const rawBatches = existing ? parseRawBatches(existing.batches_json) : [];
      const nextPaused = rawBatches.length === 0 ? false : paused;
      this.upsertQueueRow(sessionId, rawBatches, nextPaused, now);
      return {
        batches: this.hydrateBatches(sessionId, workspaceId, rawBatches),
        paused: nextPaused,
      };
    });
  }

  popHeadBatch(
    sessionId: string,
    workspaceId: string,
    now = Date.now(),
  ): { readonly batch: QueueBatch; readonly queue: SessionQueueState } | null {
    return this.db.runInTransaction(() => {
      const existing = this.readQueueRow(sessionId);
      if (!existing || existing.paused === 1) return null;
      const rawBatches = parseRawBatches(existing.batches_json);
      if (rawBatches.length === 0) return null;

      const [head, ...rest] = rawBatches;
      if (!head || head.messages.length === 0) return null;

      this.upsertQueueRow(sessionId, rest, false, now);
      const hydratedHead = this.hydrateBatches(sessionId, workspaceId, [head])[0]!;
      const hydratedRest = this.hydrateBatches(sessionId, workspaceId, rest);
      return {
        batch: hydratedHead,
        queue: { batches: hydratedRest, paused: false },
      };
    });
  }

  removeMessage(
    sessionId: string,
    workspaceId: string,
    messageId: string,
    now = Date.now(),
  ): { readonly removed: QueuedMessage; readonly queue: SessionQueueState } | null {
    return this.db.runInTransaction(() => {
      const existing = this.readQueueRow(sessionId);
      if (!existing) return null;
      const rawBatches = parseRawBatches(existing.batches_json);
      let found: StoredQueuedMessage | null = null;
      const remainingRaw: StoredQueueBatch[] = [];

      for (const batch of rawBatches) {
        const filtered: StoredQueuedMessage[] = [];
        for (const m of batch.messages) {
          if (m.id === messageId && found === null) {
            found = m;
          } else {
            filtered.push(m);
          }
        }
        if (filtered.length > 0) {
          remainingRaw.push({ id: batch.id, messages: filtered });
        }
      }

      if (!found) return null;
      const nextPaused = remainingRaw.length === 0 ? false : existing.paused === 1;
      this.upsertQueueRow(sessionId, remainingRaw, nextPaused, now);

      const attMap = this.loadAttachmentMap(workspaceId, [
        ...found.attachmentIds,
        ...remainingRaw.flatMap((b) => b.messages.flatMap((m) => m.attachmentIds)),
      ]);
      const annMap = this.loadAnnotationMap(sessionId, [
        ...(found.annotationIds ?? []),
        ...remainingRaw.flatMap((b) => b.messages.flatMap((m) => m.annotationIds ?? [])),
      ]);

      return {
        removed: this.hydrateMessage(found, attMap, annMap),
        queue: {
          batches: remainingRaw.map((b) => ({
            id: b.id,
            messages: b.messages.map((m) => this.hydrateMessage(m, attMap, annMap)),
          })),
          paused: nextPaused,
        },
      };
    });
  }

  private findWorkspaceId(sessionId: string): string | null {
    const row = this.db.sqlite
      .prepare('SELECT workspace_id FROM sessions WHERE id = ?')
      .get(sessionId) as { workspace_id: string } | undefined;
    return row?.workspace_id ?? null;
  }

  private readQueueRow(sessionId: string): QueueRow | null {
    const row = this.db.sqlite
      .prepare('SELECT session_id, batches_json, paused, updated_at FROM session_queues WHERE session_id = ?')
      .get(sessionId) as unknown as QueueRow | undefined;
    return row ?? null;
  }

  private upsertQueueRow(
    sessionId: string,
    batches: readonly StoredQueueBatch[],
    paused: boolean,
    now: number,
  ): void {
    this.db.sqlite
      .prepare(
        `INSERT INTO session_queues (session_id, batches_json, paused, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           batches_json = excluded.batches_json,
           paused = excluded.paused,
           updated_at = excluded.updated_at`,
      )
      .run(sessionId, JSON.stringify(batches), paused ? 1 : 0, now);
  }

  private loadAttachmentMap(
    workspaceId: string,
    ids: readonly string[],
  ): Map<string, FileAttachment> {
    const unique = [...new Set(ids)];
    const map = new Map<string, FileAttachment>();
    if (unique.length === 0) return map;
    for (const att of this.attachmentRepo.findManyByIds(workspaceId, unique)) {
      map.set(att.id, att);
    }
    return map;
  }

  private loadAnnotationMap(
    sessionId: string,
    ids: readonly string[],
  ): Map<string, TurnAnnotationRef> {
    const unique = [...new Set(ids)];
    const map = new Map<string, TurnAnnotationRef>();
    if (unique.length === 0) return map;
    for (const ann of this.annotationRepo.findManyByIds(sessionId, unique)) {
      map.set(ann.id, toTurnAnnotationRef(ann));
    }
    return map;
  }

  private hydrateBatches(
    sessionId: string,
    workspaceId: string,
    rawBatches: readonly StoredQueueBatch[],
  ): QueueBatch[] {
    if (rawBatches.length === 0) return [];
    const allAttIds = rawBatches.flatMap((b) => b.messages.flatMap((m) => m.attachmentIds));
    const allAnnIds = rawBatches.flatMap((b) => b.messages.flatMap((m) => m.annotationIds ?? []));
    const attMap = this.loadAttachmentMap(workspaceId, allAttIds);
    const annMap = this.loadAnnotationMap(sessionId, allAnnIds);
    return rawBatches
      .filter((b) => b.messages.length > 0)
      .map((b) => ({
        id: b.id,
        messages: b.messages.map((m) => this.hydrateMessage(m, attMap, annMap)),
      }));
  }

  private hydrateMessage(
    msg: StoredQueuedMessage,
    attMap: ReadonlyMap<string, FileAttachment>,
    annMap: ReadonlyMap<string, TurnAnnotationRef>,
  ): QueuedMessage {
    const attachments: FileAttachment[] = [];
    for (const id of msg.attachmentIds) {
      const att = attMap.get(id);
      if (att) attachments.push(att);
    }
    const annotations: TurnAnnotationRef[] = [];
    for (const id of msg.annotationIds ?? []) {
      const ref = annMap.get(id);
      if (ref) annotations.push(ref);
    }
    return {
      id: msg.id,
      text: msg.text,
      attachments,
      ...(annotations.length > 0 ? { annotations } : {}),
      ...(msg.webAnnotations?.length ? { webAnnotations: [...msg.webAnnotations] } : {}),
      ...(msg.originSessionId ? { originSessionId: msg.originSessionId } : {}),
      ...(msg.origin ? { origin: msg.origin } : {}),
      createdAt: msg.createdAt,
    };
  }
}
