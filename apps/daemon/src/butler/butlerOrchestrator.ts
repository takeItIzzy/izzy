import type {
  ButlerConfirmation,
  ButlerEntityRef,
  ButlerEntry,
  ButlerModelConfig,
  ButlerStateResponse,
  ButlerStateSnapshot,
  ListButlerEntriesResponse,
  ProviderId,
  SendButlerMessageResponse,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { McpBridgeServer } from '../mcp/mcpBridgeServer';
import type { ProviderProcessPool } from '../providers/processPool';
import type { ProviderAdapter } from '../providers/types';
import type { ModelCatalogService } from '../services/modelCatalogService';
import {
  type ActiveButlerRun,
  type PendingButlerInput,
  createButlerMcpSink,
  executeButlerTurn,
  trySteerButlerRun,
} from './butlerActiveRun';
import { formatQueuedMessagesPrompt } from './butlerContextBuilder';
import type { ActiveButlerMcpSink } from './butlerMcpHandler';
import type { ButlerMemoryService } from './butlerMemoryService';
import { pickInitialButlerModel, reconcileButlerModelWithCatalog } from './butlerModelPolicy';
import { prepareSegmentForTurn } from './butlerSegmentLifecycle';
import type { ButlerActiveWatchSnapshot } from './butlerWatchService';
import type { ButlerConfigRepo } from './repos/butlerConfigRepo';
import type { ButlerConfirmationRepo } from './repos/butlerConfirmationRepo';
import type { ButlerEntryRepo } from './repos/butlerEntryRepo';
import type { ButlerSegmentRepo } from './repos/butlerSegmentRepo';

export interface ButlerOrchestratorDeps {
  readonly config: DaemonConfig;
  readonly db: DaemonDatabase;
  readonly configRepo: ButlerConfigRepo;
  readonly segmentRepo: ButlerSegmentRepo;
  readonly entryRepo: ButlerEntryRepo;
  readonly confirmationRepo: ButlerConfirmationRepo;
  readonly memoryService: ButlerMemoryService;
  readonly modelCatalogService: ModelCatalogService;
  readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>;
  readonly processPool: ProviderProcessPool;
  readonly mcpBridge: McpBridgeServer;
  readonly eventBus: EventBus;
  readonly getActiveWatches?: () => readonly ButlerActiveWatchSnapshot[];
}

export class ButlerOrchestrator {
  private activeRun: ActiveButlerRun | null = null;
  private pendingInputs: PendingButlerInput[] = [];
  private dispatchTail: Promise<void> = Promise.resolve();
  private drainTimer: NodeJS.Immediate | null = null;
  private disposing = false;
  private onIdleListener: (() => void) | null = null;
  private cachedNotifiableSeq: number | null = null;
  private cachedReadEntrySeq: number | null = null;

  constructor(private readonly deps: ButlerOrchestratorDeps) {}

  setOnIdleListener(listener: (() => void) | null): void {
    this.onIdleListener = listener;
  }

  get isRunning(): boolean {
    return this.activeRun !== null;
  }

  get isBusy(): boolean {
    return this.activeRun !== null || this.pendingInputs.length > 0;
  }

  getActiveMcpSink(): ActiveButlerMcpSink | null {
    return createButlerMcpSink({
      getActiveRun: () => this.activeRun,
      entryRepo: this.deps.entryRepo,
      eventBus: this.deps.eventBus,
    });
  }

  private getResolvedStoredConfig() {
    let stored = this.deps.configRepo.find() ?? this.deps.configRepo.getOrInit(this.pickInitialModel());
    const healed = reconcileButlerModelWithCatalog(stored.model, this.deps.modelCatalogService, this.deps.adapters);
    if (healed) stored = this.deps.configRepo.updateModel(healed);
    this.cachedNotifiableSeq = stored.latestNotifiableSeq;
    this.cachedReadEntrySeq = stored.lastReadEntrySeq;
    return stored;
  }

  getResolvedConfig(): ButlerModelConfig {
    return this.getResolvedStoredConfig().model;
  }

  getActiveEntrySeq(): number | null {
    return this.activeRun?.entrySeq ?? null;
  }

  advanceNotifiableSeq(entrySeq: number): number {
    if (!Number.isInteger(entrySeq) || entrySeq <= 0) return this.cachedNotifiableSeq ?? 0;
    this.getResolvedStoredConfig();
    if (this.cachedNotifiableSeq !== null && entrySeq <= this.cachedNotifiableSeq) {
      return this.cachedNotifiableSeq;
    }
    const next = this.deps.configRepo.advanceNotifiableSeq(entrySeq);
    this.cachedNotifiableSeq = next;
    return next;
  }

  markRead(upToEntrySeq: number): number | null {
    if (!Number.isInteger(upToEntrySeq) || upToEntrySeq <= 0) return null;
    if (this.cachedNotifiableSeq !== null && this.cachedReadEntrySeq !== null) {
      if (Math.min(upToEntrySeq, this.cachedNotifiableSeq) <= this.cachedReadEntrySeq) return null;
    }
    const updated = this.deps.configRepo.markRead(upToEntrySeq);
    if (updated === null) return null;
    this.cachedReadEntrySeq = updated;
    this.deps.eventBus.publish({ type: 'butler_read_updated', lastReadEntrySeq: updated });
    return updated;
  }

  getStateSnapshot(): ButlerStateSnapshot {
    const stored = this.getResolvedStoredConfig();
    return {
      config: stored.model,
      dispatchModel: stored.dispatchModel,
      isRunning: this.activeRun !== null,
      activeEntryId: this.activeRun?.entryId ?? null,
      pendingConfirmationCount: this.deps.confirmationRepo.countPending(),
      memoryCount: this.deps.memoryService.count(),
      latestSeq: this.deps.entryRepo.getLatestSeq(),
      latestNotifiableSeq: stored.latestNotifiableSeq,
      lastReadEntrySeq: stored.lastReadEntrySeq,
    };
  }

  getBootstrapState(limit = 40): ButlerStateResponse {
    const page = this.deps.entryRepo.listCursor(undefined, limit);
    return {
      state: this.getStateSnapshot(),
      entries: page.entries,
      hasMore: page.hasMore,
      memories: this.deps.memoryService.list(),
    };
  }

  listEntries(beforeSeq?: number, limit = 40): ListButlerEntriesResponse {
    return this.deps.entryRepo.listCursor(beforeSeq, limit);
  }

  /** Always allowed (even while a turn is running). Takes effect lazily on the next turn. */
  updateModel(nextConfig: ButlerModelConfig): ButlerModelConfig {
    const saved = this.deps.configRepo.updateModel(nextConfig);
    this.deps.eventBus.publish({
      type: 'butler_config_updated',
      config: saved.model,
      dispatchModel: saved.dispatchModel,
    });
    return saved.model;
  }

  updateDispatchModel(nextDispatchModel: ButlerModelConfig | null): ButlerModelConfig | null {
    const saved = this.deps.configRepo.updateDispatchModel(nextDispatchModel, this.pickInitialModel());
    this.deps.eventBus.publish({
      type: 'butler_config_updated',
      config: saved.model,
      dispatchModel: saved.dispatchModel,
    });
    return saved.dispatchModel;
  }

  getActiveSegmentId(): string | null {
    return this.activeRun?.segmentId ?? this.deps.segmentRepo.findActive()?.id ?? null;
  }

  attachEntityRefsToActiveTurn(refs: readonly ButlerEntityRef[]): void {
    this.getActiveMcpSink()?.onEntityRefs(refs);
  }

  private withDispatchLock<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.dispatchTail.then(fn, fn);
    this.dispatchTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private ensureRunnableConfig(): {
    readonly modelConfig: ButlerModelConfig;
    readonly adapter: ProviderAdapter;
  } {
    const modelConfig = this.resolveRunnableConfig(this.getResolvedConfig());
    const adapter = this.deps.adapters.get(modelConfig.provider);
    if (!adapter) {
      throw new AppError(503, 'PROVIDER_UNAVAILABLE', `Provider unavailable: ${modelConfig.provider}`);
    }
    return { modelConfig, adapter };
  }

  private steerDeps() {
    return {
      db: this.deps.db,
      entryRepo: this.deps.entryRepo,
      segmentRepo: this.deps.segmentRepo,
      confirmationRepo: this.deps.confirmationRepo,
      eventBus: this.deps.eventBus,
      getActiveRun: () => this.activeRun,
      getResolvedConfig: () => this.getResolvedConfig(),
      advanceNotifiableSeq: (seq: number) => this.advanceNotifiableSeq(seq),
      pendingInputs: this.pendingInputs,
    };
  }

  async sendContinuationFromConfirmation(
    c: ButlerConfirmation,
    instruction: string,
  ): Promise<ButlerEntry | undefined> {
    this.ensureRunnableConfig();
    const prompt = `用户已确认执行「${c.title}」（${c.summary}）。请继续按以下要求完成：\n${instruction}`;
    return this.withDispatchLock(async () => {
      if (!this.activeRun) {
        if (this.pendingInputs.length > 0) {
          this.pendingInputs.push({ kind: 'continuation', text: prompt });
          this.clearDrainTimer();
          return this.startPendingBatchTurn();
        }
        return this.startTurnInternal(prompt, { emitUserEntry: false }).assistantEntry;
      }
      const run = this.activeRun;
      const incoming: PendingButlerInput = { kind: 'continuation', text: prompt };
      const steered = await trySteerButlerRun(this.steerDeps(), run, incoming);
      if (steered.delivered) return steered.assistantEntry;
      if (this.disposing || run.abortController.signal.aborted) return undefined;
      this.pendingInputs.push(incoming);
      if (!this.activeRun) {
        this.clearDrainTimer();
        return this.startPendingBatchTurn();
      }
      return undefined;
    });
  }

  sendSystemCallbackTurn(prompt: string, entityRefs?: readonly ButlerEntityRef[]): ButlerEntry {
    if (this.isBusy) {
      throw new AppError(409, 'BUTLER_ALREADY_RUNNING', 'Butler is already processing a message');
    }
    return this.startTurnInternal(prompt, { emitUserEntry: false, initialEntityRefs: entityRefs })
      .assistantEntry;
  }

  async sendMessage(text: string): Promise<SendButlerMessageResponse> {
    const trimmed = text.trim();
    if (!trimmed) throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty');
    this.ensureRunnableConfig();

    return this.withDispatchLock(async () => {
      if (!this.activeRun) {
        if (this.pendingInputs.length === 0) {
          const started = this.startTurnInternal(trimmed, { emitUserEntry: true });
          return { ...started, delivery: 'started' as const };
        }
        const userEntry = this.deps.entryRepo.insertUser({ text: trimmed, createdAt: Date.now() });
        this.deps.eventBus.publish({ type: 'butler_entry_created', entry: userEntry });
        this.pendingInputs.push({ kind: 'user', entryId: userEntry.id, seq: userEntry.seq, text: trimmed });
        this.clearDrainTimer();
        const assistantEntry = this.startPendingBatchTurn();
        return { userEntry, assistantEntry, delivery: 'started' as const };
      }

      const run = this.activeRun;
      const userEntry = this.deps.entryRepo.insertUser({ text: trimmed, createdAt: Date.now() });
      this.deps.eventBus.publish({ type: 'butler_entry_created', entry: userEntry });
      const incoming: PendingButlerInput = {
        kind: 'user',
        entryId: userEntry.id,
        seq: userEntry.seq,
        text: trimmed,
      };
      const steered = await trySteerButlerRun(this.steerDeps(), run, incoming);
      if (steered.delivered) {
        return {
          userEntry,
          ...(steered.assistantEntry ? { assistantEntry: steered.assistantEntry } : {}),
          delivery: 'steered' as const,
        };
      }
      if (this.disposing || run.abortController.signal.aborted) {
        return { userEntry, delivery: 'queued' as const };
      }
      this.pendingInputs.push(incoming);
      if (!this.activeRun) {
        this.clearDrainTimer();
        const assistantEntry = this.startPendingBatchTurn();
        return { userEntry, assistantEntry, delivery: 'started' as const };
      }
      return { userEntry, delivery: 'queued' as const };
    });
  }

  private startPendingBatchTurn(): ButlerEntry {
    const batch = this.pendingInputs.splice(0);
    const excludeEntryIds = new Set(
      batch
        .filter((item): item is Extract<PendingButlerInput, { kind: 'user' }> => item.kind === 'user')
        .map((item) => item.entryId),
    );
    const prompt = formatQueuedMessagesPrompt(batch.map((item) => item.text));
    return this.startTurnInternal(prompt, { emitUserEntry: false, excludeEntryIds }).assistantEntry;
  }

  private scheduleDrainPendingInputs(): void {
    if (this.disposing || this.drainTimer || this.pendingInputs.length === 0) return;
    this.drainTimer = setImmediate(() => {
      this.drainTimer = null;
      void this.withDispatchLock(() => {
        if (this.disposing || this.activeRun || this.pendingInputs.length === 0) return;
        try {
          this.startPendingBatchTurn();
        } catch (err) {
          this.pendingInputs.length = 0;
          console.error('[butler] failed to drain queued user messages:', err);
        }
      });
    });
    this.drainTimer.unref();
  }

  private clearDrainTimer(): void {
    if (this.drainTimer) {
      clearImmediate(this.drainTimer);
      this.drainTimer = null;
    }
  }

  private startTurnInternal(
    trimmed: string,
    opts: {
      readonly emitUserEntry: boolean;
      readonly initialEntityRefs?: readonly ButlerEntityRef[];
      readonly excludeEntryIds?: ReadonlySet<string>;
    },
  ): { readonly userEntry: ButlerEntry; readonly assistantEntry: ButlerEntry } {
    if (this.activeRun) {
      throw new AppError(409, 'BUTLER_ALREADY_RUNNING', 'Butler is already processing a message');
    }
    const { modelConfig: targetConfig, adapter } = this.ensureRunnableConfig();

    const now = Date.now();
    const initialRefs = opts.initialEntityRefs ? [...opts.initialEntityRefs] : [];
    const memories = this.deps.memoryService.list();
    const pendingConfirmations = this.deps.confirmationRepo.listPending();
    const { userEntry, assistantEntry, segmentId, resumeProviderSessionId, handoffCapsule } =
      this.deps.db.runInTransaction(() => {
        const prepared = prepareSegmentForTurn({
          targetProvider: targetConfig.provider,
          configRepo: this.deps.configRepo,
          segmentRepo: this.deps.segmentRepo,
          entryRepo: this.deps.entryRepo,
          processPool: this.deps.processPool,
          memories,
          pendingConfirmations,
          activeWatches: this.deps.getActiveWatches?.(),
          now,
          excludeEntryIds: opts.excludeEntryIds,
        });
        const user = opts.emitUserEntry
          ? this.deps.entryRepo.insertUser({ text: trimmed, createdAt: now })
          : ({ id: 'implicit', seq: 1, role: 'user', text: trimmed, createdAt: now } as ButlerEntry);
        const assistant = this.deps.entryRepo.insertAssistant({
          segmentId: prepared.segment.id,
          provider: targetConfig.provider,
          modelId: targetConfig.modelId,
          thinkingLevel: targetConfig.thinkingLevel,
          status: 'running',
          entityRefs: initialRefs,
          createdAt: now,
        });
        return {
          userEntry: user,
          assistantEntry: assistant,
          segmentId: prepared.segment.id,
          resumeProviderSessionId: prepared.resumeProviderSessionId,
          handoffCapsule: prepared.handoffCapsule,
        };
      });

    if (opts.emitUserEntry) {
      this.deps.eventBus.publish({ type: 'butler_entry_created', entry: userEntry });
    }
    this.deps.eventBus.publish({ type: 'butler_entry_created', entry: assistantEntry });

    const run: ActiveButlerRun = {
      entryId: assistantEntry.id,
      entrySeq: assistantEntry.seq,
      segmentId,
      modelConfig: targetConfig,
      abortController: new AbortController(),
      userTextChars: trimmed.length,
      bubbles: [],
      steps: [],
      entityRefs: initialRefs,
      liveStatus: null,
      dirtyBubbles: false,
      flushTimer: null,
      adapter,
      promise: Promise.resolve(),
    };
    this.activeRun = run;
    run.promise = executeButlerTurn(
      {
        config: this.deps.config,
        db: this.deps.db,
        entryRepo: this.deps.entryRepo,
        segmentRepo: this.deps.segmentRepo,
        confirmationRepo: this.deps.confirmationRepo,
        processPool: this.deps.processPool,
        mcpBridge: this.deps.mcpBridge,
        eventBus: this.deps.eventBus,
        getResolvedConfig: () => this.getResolvedConfig(),
        advanceNotifiableSeq: (seq) => this.advanceNotifiableSeq(seq),
        pendingInputs: this.pendingInputs,
        onRunSettled: (settled) => {
          if (this.activeRun !== settled) return;
          this.activeRun = null;
          if (!this.disposing && this.pendingInputs.length > 0) this.scheduleDrainPendingInputs();
          else if (!this.disposing) {
            try {
              this.onIdleListener?.();
            } catch {
              // Keep turn settlement isolated from idle callback listeners
            }
          }
        },
      },
      run,
      {
        userText: trimmed,
        modelConfig: targetConfig,
        adapter,
        resumeProviderSessionId,
        handoffCapsule,
        memories,
        pendingConfirmations,
      },
    );
    return { userEntry, assistantEntry };
  }

  async interrupt(): Promise<void> {
    this.clearDrainTimer();
    this.pendingInputs.length = 0;
    const run = this.activeRun;
    if (!run) return;
    run.abortController.abort();
    if (run.handle && run.adapter) {
      await run.adapter.interruptTurn(run.handle).catch(() => {});
    }
  }

  async waitForIdle(): Promise<void> {
    while (true) {
      await this.dispatchTail;
      const run = this.activeRun;
      if (run) {
        await run.promise;
        continue;
      }
      if (!this.disposing && this.pendingInputs.length > 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        continue;
      }
      break;
    }
  }

  async shutdown(): Promise<void> {
    this.disposing = true;
    this.clearDrainTimer();
    this.pendingInputs.length = 0;
    await this.interrupt();
    await this.waitForIdle();
  }

  private pickInitialModel(): ButlerModelConfig {
    return pickInitialButlerModel(this.deps.modelCatalogService, this.deps.adapters);
  }

  private resolveRunnableConfig(saved: ButlerModelConfig): ButlerModelConfig {
    return reconcileButlerModelWithCatalog(saved, this.deps.modelCatalogService, this.deps.adapters) ?? saved;
  }
}
