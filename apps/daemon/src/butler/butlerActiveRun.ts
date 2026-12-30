import type {
  ButlerActivityStep,
  ButlerBubble,
  ButlerEntityRef,
  ButlerEntry,
  ButlerEntryStatus,
  ButlerModelConfig,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { EventBus } from '../http/wsHub';
import type { McpBridgeServer } from '../mcp/mcpBridgeServer';
import type { ProviderProcessPool } from '../providers/processPool';
import type { ProviderAdapter, ProviderSessionHandle } from '../providers/types';
import {
  buildButlerSystemPrompt,
  buildSteerUserPrompt,
  buildTurnUserPrompt,
  formatQueuedMessagesPrompt,
} from './butlerContextBuilder';
import type { ActiveButlerMcpSink } from './butlerMcpHandler';
import type { ButlerMemoryService } from './butlerMemoryService';
import { mergeEntityRefs } from './butlerStepFormatter';
import type { ButlerConfirmationRepo } from './repos/butlerConfirmationRepo';
import type { ButlerEntryRepo } from './repos/butlerEntryRepo';
import type { ButlerSegmentRepo } from './repos/butlerSegmentRepo';

const FLUSH_INTERVAL_MS = 250;

export interface ActiveButlerRun {
  entryId: string;
  entrySeq: number;
  readonly segmentId: string;
  readonly modelConfig: ButlerModelConfig;
  readonly abortController: AbortController;
  userTextChars: number;
  bubbles: ButlerBubble[];
  steps: ButlerActivityStep[];
  entityRefs: ButlerEntityRef[];
  liveStatus: string | null;
  dirtyBubbles: boolean;
  flushTimer: NodeJS.Timeout | null;
  handle?: ProviderSessionHandle;
  adapter?: ProviderAdapter;
  promise: Promise<void>;
}

export type PendingButlerInput =
  | { readonly kind: 'user'; readonly entryId: string; readonly seq: number; readonly text: string }
  | { readonly kind: 'continuation'; readonly text: string };

export function isSameButlerModelConfig(a: ButlerModelConfig, b: ButlerModelConfig): boolean {
  return a.provider === b.provider && a.modelId === b.modelId && a.thinkingLevel === b.thinkingLevel;
}

export function cleanButlerBubbles(bubbles: readonly ButlerBubble[]): ButlerBubble[] {
  return bubbles.map((b) => ({ id: b.id, text: b.text.trim() })).filter((b) => b.text.length > 0);
}

export function clearButlerFlushTimer(run: ActiveButlerRun): void {
  if (run.flushTimer) {
    clearTimeout(run.flushTimer);
    run.flushTimer = null;
  }
}

export function flushButlerRun(
  entryRepo: ButlerEntryRepo,
  run: ActiveButlerRun,
  includeMeta: boolean,
): void {
  clearButlerFlushTimer(run);
  run.dirtyBubbles = false;
  entryRepo.updateAssistantStream(run.entryId, {
    bubbles: run.bubbles,
    ...(includeMeta
      ? { steps: run.steps, entityRefs: run.entityRefs, liveStatus: run.liveStatus }
      : {}),
  });
}

function scheduleButlerFlush(entryRepo: ButlerEntryRepo, run: ActiveButlerRun): void {
  if (run.flushTimer) return;
  run.flushTimer = setTimeout(() => {
    run.flushTimer = null;
    flushButlerRun(entryRepo, run, false);
  }, FLUSH_INTERVAL_MS);
  run.flushTimer.unref();
}

function appendButlerBubbleDelta(
  deps: { readonly entryRepo: ButlerEntryRepo; readonly eventBus: EventBus },
  run: ActiveButlerRun,
  bubbleId: string,
  delta: string,
): void {
  if (!delta) return;
  const idx = run.bubbles.findIndex((b) => b.id === bubbleId);
  let emittedDelta = delta;
  if (idx === -1) {
    emittedDelta = delta.replace(/^\s+/, '');
    if (!emittedDelta) return;
    run.bubbles = [...run.bubbles, { id: bubbleId, text: emittedDelta }];
    flushButlerRun(deps.entryRepo, run, true);
  } else {
    const target = run.bubbles[idx]!;
    run.bubbles = [
      ...run.bubbles.slice(0, idx),
      { id: target.id, text: target.text + delta },
      ...run.bubbles.slice(idx + 1),
    ];
    run.dirtyBubbles = true;
    scheduleButlerFlush(deps.entryRepo, run);
  }
  deps.eventBus.publish({
    type: 'butler_bubble_delta',
    entryId: run.entryId,
    bubbleId,
    textDelta: emittedDelta,
  });
}

export function createButlerMcpSink(deps: {
  readonly getActiveRun: () => ActiveButlerRun | null;
  readonly entryRepo: ButlerEntryRepo;
  readonly eventBus: EventBus;
}): ActiveButlerMcpSink | null {
  const run = deps.getActiveRun();
  if (!run) return null;
  const boundEntryId = run.entryId;

  return {
    entryId: boundEntryId,
    segmentId: run.segmentId,
    onToolStart: (stepId, toolName, label) => {
      if (deps.getActiveRun() !== run || run.entryId !== boundEntryId) return;
      run.steps = [
        ...run.steps,
        { id: stepId, toolName, label, status: 'running', startedAt: Date.now() },
      ];
      run.liveStatus = label;
      flushButlerRun(deps.entryRepo, run, true);
      deps.eventBus.publish({
        type: 'butler_entry_patched',
        entryId: boundEntryId,
        patch: { steps: run.steps, liveStatus: label },
      });
    },
    onToolEnd: (stepId, ok) => {
      const now = Date.now();
      const nextStatus: ButlerActivityStep['status'] = ok ? 'done' : 'error';
      if (deps.getActiveRun() === run && run.entryId === boundEntryId) {
        run.steps = run.steps.map((s) =>
          s.id === stepId ? { ...s, status: nextStatus, completedAt: now } : s,
        );
        run.liveStatus = ok ? null : '步骤执行失败，正在调整…';
        flushButlerRun(deps.entryRepo, run, true);
        deps.eventBus.publish({
          type: 'butler_entry_patched',
          entryId: boundEntryId,
          patch: { steps: run.steps, liveStatus: run.liveStatus },
        });
        return;
      }

      const prev = deps.entryRepo.findById(boundEntryId);
      if (!prev || prev.role !== 'assistant') return;
      const steps: ButlerActivityStep[] = prev.steps.map((s) =>
        s.id === stepId ? { ...s, status: nextStatus, completedAt: now } : s,
      );
      deps.entryRepo.updateAssistantStream(boundEntryId, { steps });
      deps.eventBus.publish({ type: 'butler_entry_patched', entryId: boundEntryId, patch: { steps } });
    },
    onEntityRefs: (refs) => {
      if (deps.getActiveRun() === run && run.entryId === boundEntryId) {
        const merged = mergeEntityRefs(run.entityRefs, refs);
        if (merged.length === run.entityRefs.length) return;
        run.entityRefs = merged;
        flushButlerRun(deps.entryRepo, run, true);
        deps.eventBus.publish({
          type: 'butler_entry_patched',
          entryId: boundEntryId,
          patch: { entityRefs: run.entityRefs },
        });
        return;
      }

      const prev = deps.entryRepo.findById(boundEntryId);
      if (!prev || prev.role !== 'assistant') return;
      const merged = mergeEntityRefs(prev.entityRefs, refs);
      if (merged.length === prev.entityRefs.length) return;
      deps.entryRepo.updateAssistantStream(boundEntryId, { entityRefs: merged });
      deps.eventBus.publish({
        type: 'butler_entry_patched',
        entryId: boundEntryId,
        patch: { entityRefs: merged },
      });
    },
  };
}

export function rotateActiveButlerEntry(
  run: ActiveButlerRun,
  deps: {
    readonly db: DaemonDatabase;
    readonly entryRepo: ButlerEntryRepo;
    readonly segmentRepo: ButlerSegmentRepo;
    readonly eventBus: EventBus;
    readonly advanceNotifiableSeq: (entrySeq: number) => number;
  },
  opts: {
    readonly nextUserTextChars: number;
    readonly countPreviousTurn: boolean;
    readonly now?: number;
  },
): ButlerEntry {
  clearButlerFlushTimer(run);
  const now = opts.now ?? Date.now();
  const prevEntryId = run.entryId;
  const prevEntrySeq = run.entrySeq;
  const prevBubbles = cleanButlerBubbles(run.bubbles);
  const prevSteps = run.steps;
  const prevEntityRefs = run.entityRefs;
  const prevAssistantChars = prevBubbles.reduce((sum, b) => sum + b.text.length, 0);

  const nextEntry = deps.db.runInTransaction(() => {
    deps.entryRepo.updateAssistantStream(prevEntryId, {
      bubbles: prevBubbles,
      steps: prevSteps,
      entityRefs: prevEntityRefs,
      liveStatus: null,
      status: 'completed',
      completedAt: now,
    });
    const created = deps.entryRepo.insertAssistant({
      segmentId: run.segmentId,
      provider: run.modelConfig.provider,
      modelId: run.modelConfig.modelId,
      thinkingLevel: run.modelConfig.thinkingLevel,
      status: 'running',
      entityRefs: [],
      createdAt: now,
    });
    if (opts.countPreviousTurn) {
      deps.segmentRepo.incrementUsage(run.segmentId, 1, run.userTextChars + prevAssistantChars, now);
    }
    return created;
  });

  run.entryId = nextEntry.id;
  run.entrySeq = nextEntry.seq;
  run.bubbles = [];
  run.steps = [];
  run.entityRefs = [];
  run.liveStatus = null;
  run.dirtyBubbles = false;
  run.userTextChars = opts.nextUserTextChars;

  const latestNotifiableSeq =
    prevBubbles.length > 0 ? deps.advanceNotifiableSeq(prevEntrySeq) : undefined;

  // Publish next running entry before sealing prev so clients never flicker isRunning -> false.
  deps.eventBus.publish({ type: 'butler_entry_created', entry: nextEntry });
  deps.eventBus.publish({
    type: 'butler_entry_patched',
    entryId: prevEntryId,
    ...(latestNotifiableSeq !== undefined ? { latestNotifiableSeq } : {}),
    patch: {
      status: 'completed',
      liveStatus: null,
      steps: prevSteps,
      entityRefs: prevEntityRefs,
      completedAt: now,
    },
  });

  return nextEntry;
}

export async function trySteerButlerRun(
  deps: {
    readonly db: DaemonDatabase;
    readonly entryRepo: ButlerEntryRepo;
    readonly segmentRepo: ButlerSegmentRepo;
    readonly confirmationRepo: ButlerConfirmationRepo;
    readonly eventBus: EventBus;
    readonly getActiveRun: () => ActiveButlerRun | null;
    readonly getResolvedConfig: () => ButlerModelConfig;
    readonly advanceNotifiableSeq: (entrySeq: number) => number;
    readonly pendingInputs: PendingButlerInput[];
  },
  run: ActiveButlerRun,
  incoming: PendingButlerInput,
): Promise<{ readonly delivered: boolean; readonly assistantEntry?: ButlerEntry }> {
  if (
    deps.getActiveRun() !== run ||
    run.abortController.signal.aborted ||
    !run.handle ||
    !run.adapter?.capabilities.nativeSteer ||
    !run.adapter.steerTurn ||
    !isSameButlerModelConfig(deps.getResolvedConfig(), run.modelConfig)
  ) {
    return { delivered: false };
  }

  const batch = [...deps.pendingInputs, incoming];
  const unreportedResolutions = deps.confirmationRepo.listUnreportedResolved(run.segmentId);
  const steerPrompt = buildSteerUserPrompt({
    messages: batch.map((item) => item.text),
    unreportedResolutions,
  });
  try {
    await run.adapter.steerTurn(run.handle, {
      text: steerPrompt,
      attachments: [],
      modelId: run.modelConfig.modelId,
      thinkingLevel: run.modelConfig.thinkingLevel,
    });
  } catch {
    return { delivered: false };
  }

  deps.pendingInputs.length = 0;
  if (unreportedResolutions.length > 0) {
    deps.confirmationRepo.markReportedToSegment(
      unreportedResolutions.map((c) => c.id),
      run.segmentId,
    );
  }
  if (deps.getActiveRun() !== run) return { delivered: true };
  const assistantEntry = rotateActiveButlerEntry(
    run,
    deps,
    { nextUserTextChars: steerPrompt.length, countPreviousTurn: true },
  );
  return { delivered: true, assistantEntry };
}

export async function executeButlerTurn(
  deps: {
    readonly config: DaemonConfig;
    readonly db: DaemonDatabase;
    readonly entryRepo: ButlerEntryRepo;
    readonly segmentRepo: ButlerSegmentRepo;
    readonly confirmationRepo: ButlerConfirmationRepo;
    readonly processPool: ProviderProcessPool;
    readonly mcpBridge: McpBridgeServer;
    readonly eventBus: EventBus;
    readonly getResolvedConfig: () => ButlerModelConfig;
    readonly advanceNotifiableSeq: (entrySeq: number) => number;
    readonly pendingInputs: PendingButlerInput[];
    readonly onRunSettled: (run: ActiveButlerRun) => void;
  },
  run: ActiveButlerRun,
  input: {
    readonly userText: string;
    readonly modelConfig: ButlerModelConfig;
    readonly adapter: ProviderAdapter;
    readonly resumeProviderSessionId?: string;
    readonly handoffCapsule?: string;
    readonly memories: ReturnType<ButlerMemoryService['list']>;
    readonly pendingConfirmations: ReturnType<ButlerConfirmationRepo['listPending']>;
  },
): Promise<void> {
  const poolKey = `butler:${run.segmentId}`;
  let finalStatus: ButlerEntryStatus = 'completed';
  let errorMessage: string | null = null;

  try {
    const mcpConn = deps.mcpBridge.issuePrincipalConnection('butler');
    const systemPromptAppend = buildButlerSystemPrompt(input.memories);
    const unreportedResolutions = deps.confirmationRepo.listUnreportedResolved(run.segmentId);

    const handle = await deps.processPool.acquire(
      {
        productSessionId: poolKey,
        cwd: deps.config.butlerSandboxDir,
        modelId: input.modelConfig.modelId,
        thinkingLevel: input.modelConfig.thinkingLevel,
        accessMode: 'mcp-only',
        resumeProviderSessionId: input.resumeProviderSessionId,
        mcpEndpointUrl: mcpConn?.endpointUrl,
        mcpBearerToken: mcpConn?.bearerToken,
        mcpAllowedTools: mcpConn?.allowedTools,
        systemPromptAppend,
      },
      input.adapter,
      run.abortController.signal,
    );
    run.handle = handle;
    deps.segmentRepo.setProviderSessionId(run.segmentId, handle.providerSessionId);

    let effectiveUserText = input.userText;
    if (
      !run.abortController.signal.aborted &&
      deps.pendingInputs.length > 0 &&
      isSameButlerModelConfig(deps.getResolvedConfig(), run.modelConfig)
    ) {
      const queued = deps.pendingInputs.splice(0);
      effectiveUserText = formatQueuedMessagesPrompt([
        input.userText,
        ...queued.map((q) => q.text),
      ]);
      rotateActiveButlerEntry(run, deps, {
        nextUserTextChars: effectiveUserText.length,
        countPreviousTurn: false,
      });
    }

    const promptText = buildTurnUserPrompt({
      userText: effectiveUserText,
      pendingConfirmations: input.pendingConfirmations,
      unreportedResolutions,
      handoffCapsule: input.handoffCapsule,
    });
    if (unreportedResolutions.length > 0) {
      deps.confirmationRepo.markReportedToSegment(
        unreportedResolutions.map((c) => c.id),
        run.segmentId,
      );
    }

    for await (const evt of input.adapter.sendTurn(
      handle,
      {
        text: promptText,
        attachments: [],
        modelId: input.modelConfig.modelId,
        thinkingLevel: input.modelConfig.thinkingLevel,
      },
      run.abortController.signal,
    )) {
      if (evt.type === 'assistant_delta') appendButlerBubbleDelta(deps, run, evt.itemId, evt.delta);
      else if (evt.type === 'turn_interrupted') finalStatus = 'interrupted';
      else if (evt.type === 'turn_failed') {
        finalStatus = 'failed';
        errorMessage = evt.message;
      }
    }
  } catch (err) {
    if (run.abortController.signal.aborted) finalStatus = 'interrupted';
    else {
      finalStatus = 'failed';
      errorMessage = err instanceof Error ? err.message : 'Butler turn failed';
    }
  } finally {
    clearButlerFlushTimer(run);
    deps.processPool.release(poolKey);
    const completedAt = Date.now();
    if (finalStatus !== 'completed') {
      run.steps = run.steps.map((s) =>
        s.status === 'running' ? { ...s, status: 'error', completedAt } : s,
      );
    }
    run.liveStatus = null;
    run.bubbles = cleanButlerBubbles(run.bubbles);

    deps.entryRepo.updateAssistantStream(run.entryId, {
      bubbles: run.bubbles,
      steps: run.steps,
      entityRefs: run.entityRefs,
      liveStatus: null,
      status: finalStatus,
      errorMessage,
      completedAt,
    });
    const assistantChars = run.bubbles.reduce((sum, b) => sum + b.text.length, 0);
    deps.segmentRepo.incrementUsage(run.segmentId, 1, run.userTextChars + assistantChars, completedAt);

    const shouldNotify =
      (finalStatus === 'completed' && run.bubbles.length > 0) ||
      (finalStatus === 'failed' && Boolean(errorMessage));
    const latestNotifiableSeq = shouldNotify ? deps.advanceNotifiableSeq(run.entrySeq) : undefined;
    deps.eventBus.publish({
      type: 'butler_entry_patched',
      entryId: run.entryId,
      ...(latestNotifiableSeq !== undefined ? { latestNotifiableSeq } : {}),
      patch: {
        status: finalStatus,
        liveStatus: null,
        steps: run.steps,
        entityRefs: run.entityRefs,
        errorMessage,
        completedAt,
      },
    });
    deps.onRunSettled(run);
  }
}
