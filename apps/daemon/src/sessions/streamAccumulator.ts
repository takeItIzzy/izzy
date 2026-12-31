import type {
  FileAttachment,
  TaskRefAction,
  ToolCallPayload,
  TurnAnnotationRef,
  TurnItem,
  UserInputAnswer,
  UserInputOrigin,
  UserInputQuestion,
  UserInputResolutionStatus,
  UserInputTurnItem,
  WebAnnotationGroupRef,
} from '@izzy/shared';
import { newShortId } from '../db/repos/id';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { EventBus } from '../http/wsHub';
import type { CanonicalProviderEvent } from '../providers/types';

export const MAX_TOOL_SUMMARY_BYTES = 256;
export const MAX_TOOL_ARGS_BYTES = 512;
export const MAX_TOOL_OUTPUT_BYTES = 1024;

export function truncateUtf8(value: string | undefined, maxBytes: number): string | undefined {
  if (value === undefined) return undefined;
  const buf = Buffer.from(value, 'utf8');
  if (buf.byteLength <= maxBytes) return value;
  const sliced = buf.subarray(0, maxBytes).toString('utf8');
  return `${sliced}\n...[truncated]`;
}

function sanitizeToolPayload(tool: ToolCallPayload): ToolCallPayload {
  return {
    ...tool,
    summary: truncateUtf8(tool.summary, MAX_TOOL_SUMMARY_BYTES) ?? tool.name,
    argsPreview: truncateUtf8(tool.argsPreview, MAX_TOOL_ARGS_BYTES),
    outputPreview: truncateUtf8(tool.outputPreview, MAX_TOOL_OUTPUT_BYTES),
  };
}

export class TurnStreamAccumulator {
  private readonly items = new Map<string, TurnItem>();
  private readonly dirtyIds = new Set<string>();
  private readonly deltaUpdatedIds = new Set<string>();
  private readonly pendingDeltas = new Map<
    string,
    {
      readonly itemId: string;
      readonly itemType: 'assistant_text' | 'reasoning';
      readonly seq: number;
      textDelta: string;
    }
  >();
  private nextSeq = 1;
  private deltaTimer: NodeJS.Timeout | null = null;
  private persistTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly turnId: string,
    private readonly turnRepo: TurnRepo,
    private readonly eventBus: EventBus,
    private readonly opts: { readonly deltaFlushMs?: number; readonly persistFlushMs?: number } = {},
  ) {}

  get assistantSummaryText(): string {
    let bestSeq = -1;
    let bestText = '';
    for (const item of this.items.values()) {
      if (item.type !== 'assistant_text' || item.seq <= bestSeq) continue;
      const trimmed = item.text.trim();
      if (!trimmed) continue;
      bestSeq = item.seq;
      bestText = trimmed;
    }
    return bestText;
  }

  collectAssistantTexts(): string[] {
    return [...this.items.values()]
      .filter((item): item is Extract<TurnItem, { type: 'assistant_text' }> => item.type === 'assistant_text')
      .sort((a, b) => a.seq - b.seq)
      .map((item) => item.text);
  }

  applyEvent(event: CanonicalProviderEvent): void {
    switch (event.type) {
      case 'reasoning_delta':
        this.applyTextDelta(this.canonicalItemId(event.itemId), 'reasoning', event.delta);
        return;
      case 'assistant_delta':
        this.applyTextDelta(this.canonicalItemId(event.itemId), 'assistant_text', event.delta);
        return;
      case 'reasoning_done': {
        this.flushDeltas();
        const existing = this.items.get(this.canonicalItemId(event.itemId));
        if (existing && existing.type === 'reasoning') {
          const updated: TurnItem = {
            ...existing,
            durationMs: event.durationMs ?? existing.durationMs,
          };
          this.upsertItemNow(updated);
        }
        return;
      }
      case 'tool_start':
      case 'tool_end': {
        this.flushDeltas();
        const itemId = this.canonicalItemId(event.itemId);
        const sanitized = sanitizeToolPayload(event.tool);
        const existing = this.items.get(itemId);
        const seq = existing ? existing.seq : this.nextSeq++;
        this.upsertItemNow({
          id: itemId,
          seq,
          type: 'tool_call',
          tool: sanitized,
        });
        return;
      }
      case 'tool_update': {
        this.flushDeltas();
        const existing = this.items.get(this.canonicalItemId(event.itemId));
        if (!existing || existing.type !== 'tool_call') return;
        const merged = sanitizeToolPayload({
          ...existing.tool,
          ...event.tool,
        });
        this.upsertItemNow({
          ...existing,
          tool: merged,
        });
        return;
      }
      case 'turn_failed': {
        this.flushDeltas();
        const id = `err_${this.turnId}`;
        this.upsertItemNow({
          id,
          seq: this.nextSeq++,
          type: 'error',
          code: event.code,
          message: event.message,
        });
        return;
      }
      case 'artifact_candidate':
      case 'user_input_requested':
      case 'async_user_input_suggested':
      case 'turn_completed':
      case 'turn_interrupted':
        return;
    }
  }

  appendArtifactRef(artifactId: string): void {
    this.flushDeltas();
    const id = `ref_${this.turnId}_${artifactId}`;
    if (this.items.has(id)) return;
    this.upsertItemNow({
      id,
      seq: this.nextSeq++,
      type: 'artifact_ref',
      artifactId,
    });
  }

  appendTaskRef(taskId: string, action: TaskRefAction): void {
    this.flushDeltas();
    const id = `tref_${this.turnId}_${taskId}_${action}`;
    if (this.items.has(id)) return;
    this.upsertItemNow({
      id,
      seq: this.nextSeq++,
      type: 'task_ref',
      taskId,
      action,
    });
  }

  appendWorkflowRunRef(runId: string): void {
    this.flushDeltas();
    const id = `wref_${this.turnId}_${runId}`;
    if (this.items.has(id)) return;
    this.upsertItemNow({
      id,
      seq: this.nextSeq++,
      type: 'workflow_run_ref',
      runId,
    });
  }

  appendSessionRef(sessionId: string): void {
    this.flushDeltas();
    const id = `sref_${this.turnId}_${sessionId}`;
    if (this.items.has(id)) return;
    const item: TurnItem = {
      id,
      seq: this.nextSeq++,
      type: 'session_ref',
      sessionId,
    };
    this.items.set(item.id, item);
    this.dirtyIds.delete(item.id);
    this.turnRepo.upsertTurnItemsBatch(this.turnId, [item], Date.now());
    this.eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: this.sessionId,
      turnId: this.turnId,
      item,
    });
  }

  appendUserSteer(
    text: string,
    attachments: readonly FileAttachment[],
    annotations?: readonly TurnAnnotationRef[],
    webAnnotations?: readonly WebAnnotationGroupRef[],
  ): TurnItem {
    this.flushDeltas();
    const item: TurnItem = {
      id: newShortId('str'),
      seq: this.nextSeq++,
      type: 'user_steer',
      text,
      attachments: [...attachments],
      ...(annotations && annotations.length > 0 ? { annotations: [...annotations] } : {}),
      ...(webAnnotations && webAnnotations.length > 0
        ? { webAnnotations: [...webAnnotations] }
        : {}),
    };
    this.items.set(item.id, item);
    this.dirtyIds.delete(item.id);
    this.turnRepo.upsertTurnItemsBatch(this.turnId, [item], Date.now());
    this.eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: this.sessionId,
      turnId: this.turnId,
      item,
    });
    return item;
  }

  appendUserInput(params: {
    readonly requestId: string;
    readonly origin: UserInputOrigin;
    readonly title?: string;
    readonly questions: readonly UserInputQuestion[];
    readonly answers: Record<string, UserInputAnswer>;
    readonly status: UserInputResolutionStatus;
    readonly resolvedAt: number;
  }): UserInputTurnItem {
    this.flushDeltas();
    const item: UserInputTurnItem = {
      id: newShortId('uin'),
      seq: this.nextSeq++,
      type: 'user_input',
      requestId: params.requestId,
      origin: params.origin,
      ...(params.title ? { title: params.title } : {}),
      questions: [...params.questions],
      answers: params.answers,
      status: params.status,
      resolvedAt: params.resolvedAt,
    };
    this.items.set(item.id, item);
    this.dirtyIds.delete(item.id);
    this.turnRepo.appendTurnItem(this.turnId, item, params.resolvedAt);
    this.eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: this.sessionId,
      turnId: this.turnId,
      item,
    });
    return item;
  }

  appendInterruptedMarker(): void {
    this.flushDeltas();
    for (const [id, item] of this.items) {
      if (item.type === 'tool_call' && item.tool.status === 'running') {
        this.upsertItemNow({
          ...item,
          tool: { ...item.tool, status: 'error', outputPreview: item.tool.outputPreview ?? 'aborted' },
        });
        this.dirtyIds.add(id);
      }
    }
    this.upsertItemNow({
      id: `err_int_${this.turnId}`,
      seq: this.nextSeq++,
      type: 'error',
      code: 'INTERRUPTED',
      message: '已中断',
    });
  }

  flush(): void {
    if (this.deltaTimer) {
      clearTimeout(this.deltaTimer);
      this.deltaTimer = null;
    }
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.flushDeltas();
    this.flushToDatabase();
    for (const id of this.deltaUpdatedIds) {
      const item = this.items.get(id);
      if (item) {
        this.eventBus.publish({
          type: 'turn_item_upsert',
          sessionId: this.sessionId,
          turnId: this.turnId,
          item,
        });
      }
    }
    this.deltaUpdatedIds.clear();
  }

  private applyTextDelta(
    itemId: string,
    itemType: 'assistant_text' | 'reasoning',
    delta: string,
  ): void {
    if (!delta) return;
    const existing = this.items.get(itemId);
    let seq: number;
    if (!existing) {
      seq = this.nextSeq++;
      const initial: TurnItem =
        itemType === 'reasoning'
          ? { id: itemId, seq, type: 'reasoning', text: delta }
          : { id: itemId, seq, type: 'assistant_text', text: delta };
      this.items.set(itemId, initial);
      this.dirtyIds.add(itemId);
      this.eventBus.publish({
        type: 'turn_item_upsert',
        sessionId: this.sessionId,
        turnId: this.turnId,
        item: initial,
      });
      this.schedulePersist();
      return;
    }

    seq = existing.seq;
    if (existing.type === 'reasoning' || existing.type === 'assistant_text') {
      this.items.set(itemId, { ...existing, text: existing.text + delta });
      this.dirtyIds.add(itemId);
      this.deltaUpdatedIds.add(itemId);
    }

    const pending = this.pendingDeltas.get(itemId);
    if (pending) {
      pending.textDelta += delta;
    } else {
      this.pendingDeltas.set(itemId, { itemId, itemType, seq, textDelta: delta });
    }
    this.scheduleDeltaFlush();
    this.schedulePersist();
  }

  private upsertItemNow(item: TurnItem): void {
    this.items.set(item.id, item);
    this.dirtyIds.add(item.id);
    this.deltaUpdatedIds.delete(item.id);
    this.eventBus.publish({
      type: 'turn_item_upsert',
      sessionId: this.sessionId,
      turnId: this.turnId,
      item,
    });
    this.schedulePersist();
  }

  private canonicalItemId(rawItemId: string): string {
    const prefix = `${this.turnId}:`;
    return rawItemId.startsWith(prefix) ? rawItemId : `${prefix}${rawItemId}`;
  }

  private scheduleDeltaFlush(): void {
    if (this.deltaTimer) return;
    const delay = this.opts.deltaFlushMs ?? 33;
    this.deltaTimer = setTimeout(() => {
      this.deltaTimer = null;
      this.flushDeltas();
    }, delay);
  }

  private schedulePersist(): void {
    if (this.persistTimer) return;
    const delay = this.opts.persistFlushMs ?? 500;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        this.flushToDatabase();
      } catch (err) {
        console.error('[daemon] failed to persist turn items:', err);
      }
    }, delay);
  }

  private flushDeltas(): void {
    if (this.pendingDeltas.size === 0) return;
    for (const entry of this.pendingDeltas.values()) {
      this.eventBus.publish({
        type: 'turn_item_delta',
        sessionId: this.sessionId,
        turnId: this.turnId,
        itemId: entry.itemId,
        itemType: entry.itemType,
        seq: entry.seq,
        textDelta: entry.textDelta,
      });
    }
    this.pendingDeltas.clear();
  }

  private flushToDatabase(): void {
    if (this.dirtyIds.size === 0) return;
    const toWrite: TurnItem[] = [];
    for (const id of this.dirtyIds) {
      const item = this.items.get(id);
      if (item) toWrite.push(item);
    }
    this.turnRepo.upsertTurnItemsBatch(this.turnId, toWrite, Date.now());
    this.dirtyIds.clear();
  }
}
