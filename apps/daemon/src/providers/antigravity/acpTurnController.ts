import type { createAsyncEventQueue } from '../asyncEventQueue';
import type { CanonicalProviderEvent, ProviderUserInputResolution } from '../types';
import {
  formatAcpElicitationResponse,
  formatAcpInteractionPermissionOutcome,
  isAcpInteractionPermission,
  mapAcpElicitationParams,
  mapAcpInteractionPermissionParams,
  type MappedAcpElicitation,
} from './acpElicitation';
import type { AcpPermissionOutcome } from './acpPermissionPolicy';
import { closeAcpOpenSegments, type AcpUpdateStreamState } from './itemMapper';

type TurnEventQueue = ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>;

export interface AcpPromptResult {
  readonly stopReason?: string;
}

export interface ActivePromptRef {
  readonly gen: number;
  readonly promise: Promise<AcpPromptResult>;
  settled: boolean;
}

export interface ActiveAcpTurn {
  readonly queue: TurnEventQueue;
  readonly streamState: AcpUpdateStreamState;
  readonly pendingRequestIds: Set<string>;
  activePrompt: ActivePromptRef | null;
  promptGen: number;
  aborted: boolean;
  steerTail: Promise<void>;
}

type PendingAcpEntry =
  | {
      readonly kind: 'elicitation';
      readonly sessionId: string;
      readonly meta: MappedAcpElicitation;
      readonly resolve: (value: unknown) => void;
    }
  | {
      readonly kind: 'interaction_permission';
      readonly sessionId: string;
      readonly resolve: (value: AcpPermissionOutcome) => void;
    };

function trackPromptRef(gen: number, promise: Promise<AcpPromptResult>): ActivePromptRef {
  const ref: ActivePromptRef = { gen, promise, settled: false };
  promise.then(
    () => {
      ref.settled = true;
    },
    () => {
      ref.settled = true;
    },
  );
  return ref;
}

export class AcpTurnController {
  private readonly activeTurns = new Map<string, ActiveAcpTurn>();
  private readonly pendingRequests = new Map<string, PendingAcpEntry>();
  private nextSeq = 0;

  hasActiveTurn(sessionId: string): boolean {
    return this.activeTurns.has(sessionId);
  }

  hasActivePrompt(sessionId: string): boolean {
    const turn = this.activeTurns.get(sessionId);
    return Boolean(turn && !turn.aborted && turn.activePrompt && !turn.activePrompt.settled);
  }

  registerTurn(
    sessionId: string,
    queue: TurnEventQueue,
    streamState: AcpUpdateStreamState,
  ): { readonly turn: ActiveAcpTurn; readonly unregister: () => void } {
    const controller: ActiveAcpTurn = {
      queue,
      streamState,
      pendingRequestIds: new Set<string>(),
      activePrompt: null,
      promptGen: 0,
      aborted: false,
      steerTail: Promise.resolve(),
    };
    this.activeTurns.set(sessionId, controller);
    return {
      turn: controller,
      unregister: () => {
        if (this.activeTurns.get(sessionId) === controller) {
          this.activeTurns.delete(sessionId);
        }
        this.cancelControllerRequests(controller);
      },
    };
  }

  async runPromptLoop(
    turn: ActiveAcpTurn,
    sendInitialPrompt: () => Promise<AcpPromptResult>,
  ): Promise<AcpPromptResult | undefined> {
    const initialRef = trackPromptRef(++turn.promptGen, sendInitialPrompt());
    turn.activePrompt = initialRef;

    let current = initialRef;
    while (true) {
      let res: AcpPromptResult | undefined;
      try {
        res = await current.promise;
      } catch (err) {
        const latest = turn.activePrompt;
        if (latest && latest.gen !== current.gen) {
          current = latest;
          continue;
        }
        throw err;
      }
      const latest = turn.activePrompt;
      if (latest && latest.gen !== current.gen) {
        current = latest;
        continue;
      }
      return res;
    }
  }

  handoverPrompt(sessionId: string, sendPrompt: () => Promise<AcpPromptResult>): Promise<void> {
    const controller = this.activeTurns.get(sessionId);
    if (!controller || controller.aborted) {
      return Promise.reject(new Error('No active Antigravity turn to steer'));
    }
    const run = controller.steerTail.then(() =>
      this.performHandover(sessionId, controller, sendPrompt),
    );
    controller.steerTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performHandover(
    sessionId: string,
    controller: ActiveAcpTurn,
    sendPrompt: () => Promise<AcpPromptResult>,
  ): Promise<void> {
    if (
      this.activeTurns.get(sessionId) !== controller ||
      controller.aborted ||
      !controller.activePrompt ||
      controller.activePrompt.settled
    ) {
      throw new Error('No active Antigravity turn to steer');
    }

    const prev = controller.activePrompt;
    const rawNext = sendPrompt();
    const next = trackPromptRef(++controller.promptGen, rawNext);
    controller.activePrompt = next;

    const outcome = await Promise.race([
      prev.promise.then(
        (res) => ({ kind: 'prev_resolved' as const, res }),
        (err: unknown) => ({ kind: 'prev_rejected' as const, err }),
      ),
      rawNext.then(
        () => ({ kind: 'next_resolved' as const }),
        (err: unknown) => ({ kind: 'next_rejected' as const, err }),
      ),
    ]);

    if (outcome.kind === 'next_rejected') {
      if (controller.activePrompt === next) {
        controller.activePrompt = prev;
      }
      throw outcome.err;
    }
    if (outcome.kind === 'prev_rejected') {
      if (controller.activePrompt === next) {
        controller.activePrompt = prev;
      }
      throw outcome.err;
    }
    if (outcome.kind === 'prev_resolved') {
      if (controller.aborted || outcome.res?.stopReason === 'cancelled') {
        throw new Error('Antigravity turn was cancelled during steer');
      }
    } else {
      if (controller.aborted) {
        throw new Error('Antigravity turn was cancelled during steer');
      }
      if (!prev.settled && controller.activePrompt === next) {
        controller.activePrompt = prev;
      }
    }

    for (const evt of closeAcpOpenSegments(controller.streamState)) {
      controller.queue.push(evt);
    }
  }

  cancelSession(sessionId: string): void {
    const controller = this.activeTurns.get(sessionId);
    if (controller) {
      controller.aborted = true;
      this.cancelControllerRequests(controller);
    }
  }

  dispose(): void {
    for (const sessionId of [...this.activeTurns.keys()]) {
      this.cancelSession(sessionId);
    }
    this.activeTurns.clear();
  }

  resolveUserInput(requestId: string, resolution: ProviderUserInputResolution): void {
    const entry = this.pendingRequests.get(requestId);
    if (!entry) return;
    this.pendingRequests.delete(requestId);
    this.activeTurns.get(entry.sessionId)?.pendingRequestIds.delete(requestId);

    if (entry.kind === 'elicitation') {
      entry.resolve(formatAcpElicitationResponse(entry.meta, resolution));
    } else {
      entry.resolve(formatAcpInteractionPermissionOutcome(resolution));
    }
  }

  async handleElicitationRequest(params: unknown): Promise<unknown> {
    const mapped = mapAcpElicitationParams(params);
    if (!mapped) {
      return { action: 'decline' };
    }
    const sessionId =
      mapped.sessionId ??
      (this.activeTurns.size === 1 ? [...this.activeTurns.keys()][0] : undefined);
    const controller = sessionId ? this.activeTurns.get(sessionId) : undefined;
    if (!controller || !sessionId) {
      return { action: 'decline' };
    }

    const requestId = `agy_elicit_${++this.nextSeq}`;
    return new Promise((resolve) => {
      this.pendingRequests.set(requestId, {
        kind: 'elicitation',
        sessionId,
        meta: mapped,
        resolve,
      });
      controller.pendingRequestIds.add(requestId);
      controller.queue.push({
        type: 'user_input_requested',
        requestId,
        origin: 'antigravity_elicitation',
        ...(mapped.title ? { title: mapped.title } : {}),
        questions: mapped.questions,
      });
    });
  }

  async handlePermissionRequest(
    params: unknown,
    fallback: (params: unknown) => AcpPermissionOutcome | Promise<AcpPermissionOutcome>,
  ): Promise<AcpPermissionOutcome> {
    if (!isAcpInteractionPermission(params)) {
      return fallback(params);
    }

    const mapped = mapAcpInteractionPermissionParams(params);
    const sessionId =
      mapped?.sessionId ??
      (this.activeTurns.size === 1 ? [...this.activeTurns.keys()][0] : undefined);
    const controller = sessionId ? this.activeTurns.get(sessionId) : undefined;
    if (!mapped || !controller || !sessionId) {
      return fallback(params);
    }

    const requestId = `agy_perm_${++this.nextSeq}`;
    return new Promise<AcpPermissionOutcome>((resolve) => {
      this.pendingRequests.set(requestId, {
        kind: 'interaction_permission',
        sessionId,
        resolve,
      });
      controller.pendingRequestIds.add(requestId);
      controller.queue.push({
        type: 'user_input_requested',
        requestId,
        origin: 'antigravity_interaction_permission',
        questions: mapped.questions,
      });
    });
  }

  private cancelControllerRequests(controller: { readonly pendingRequestIds: Set<string> }): void {
    for (const requestId of controller.pendingRequestIds) {
      const entry = this.pendingRequests.get(requestId);
      if (!entry) continue;
      this.pendingRequests.delete(requestId);
      if (entry.kind === 'elicitation') {
        entry.resolve({ action: 'cancel' });
      } else {
        entry.resolve({ outcome: { outcome: 'cancelled' } });
      }
    }
    controller.pendingRequestIds.clear();
  }
}
