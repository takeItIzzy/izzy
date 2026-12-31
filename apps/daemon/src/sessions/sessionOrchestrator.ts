import type {
  Annotation,
  CreatePrimarySessionRequest,
  CreateSideSessionRequest,
  DirectSendQueuedMessageRequest,
  EnqueueMessageRequest,
  MessageOrigin,
  PendingUserInputRequest,
  ProviderId,
  ReplaceQueueRequest,
  ResolveUserInputRequest,
  ResolveUserInputResponse,
  ResumeSessionRequest,
  SendTurnRequest,
  SendTurnResponse,
  Session,
  SessionQueueResponse,
  TaskRefAction,
  Turn,
  TurnStatus,
  TurnUserMessage,
  Workspace,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { AnnotationRepo } from '../db/repos/annotationRepo';
import { AttachmentRepo } from '../db/repos/attachmentRepo';
import { newShortId } from '../db/repos/id';
import { QueueRepo } from '../db/repos/queueRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { ProviderAdapter } from '../providers/types';
import {
  createAndSendPrimarySessionHandler,
  createAndSendSideSessionHandler,
  type SessionCreationDeps,
} from './sessionCreationHandlers';
import { DEFAULT_DRAFT_TITLE } from '../services/workspaceService';
import {
  SessionQueueCoordinator,
  validatePendingAnnotationsForTurn,
} from './sessionQueueCoordinator';
import { resolveTurnTitles } from './turnDispatchPolicy';
import { buildTurnMessagePayload } from './turnQueueHelpers';
import {
  publishWorkspacePrepNotices,
  runTurnLifecycle,
  type ActiveRun,
  type OrchestratorHooks,
} from './turnRunner';
import { handleRunningDirectSend } from './turnSteer';
import {
  WorkspaceSetupRegistry,
  createSetupProgressReporter,
  prepareScratchDirectory,
  throwIfSetupAborted,
  type SetupProgressReporter,
} from '../worktree/setupRegistry';
import { UserInputCoordinator } from './userInputCoordinator';

export type { OrchestratorHooks } from './turnRunner';

export class SessionOrchestrator {
  private readonly activeRuns = new Map<string, ActiveRun>();
  private readonly dispatchTails = new Map<string, Promise<void>>();
  private readonly dispatchInFlightCounts = new Map<string, number>();
  private readonly queueCoordinator: SessionQueueCoordinator;
  private readonly userInputCoordinator: UserInputCoordinator;
  private hooks: OrchestratorHooks;

  constructor(
    private readonly db: DaemonDatabase,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly turnRepo: TurnRepo,
    private readonly attachmentRepo: AttachmentRepo,
    private readonly annotationRepo: AnnotationRepo,
    queueRepo: QueueRepo,
    private readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>,
    private readonly processPool: ProviderProcessPool,
    private readonly eventBus: EventBus,
    hooks: OrchestratorHooks = {},
    private readonly setupRegistry: WorkspaceSetupRegistry = new WorkspaceSetupRegistry(),
  ) {
    this.hooks = hooks;
    this.queueCoordinator = new SessionQueueCoordinator(db, queueRepo, annotationRepo, eventBus, {
      requireWritableSession: (sessionId) => this.requireWritableSession(sessionId),
      isSessionRunning: (sessionId) =>
        this.isSessionRunning(sessionId) || this.hasInFlightDispatch(sessionId),
      sendTurn: (sessionId, input, opts) => this.sendTurn(sessionId, input, opts),
      dispatchMessagesForSession: (sessionId, segments) =>
        this.withSessionDispatchLock(sessionId, async () => {
          await this.userInputCoordinator.skipPendingBeforeSteer(sessionId);
          const { session, workspace } = this.requireWritableSession(sessionId);
          if (this.activeRuns.has(sessionId) || session.status === 'running') {
            throw new AppError(409, 'SESSION_ALREADY_RUNNING', 'Session already has a running turn');
          }
          return this.dispatchMessages(session, workspace, segments);
        }),
    });
    this.userInputCoordinator = new UserInputCoordinator({
      turnRepo,
      eventBus,
      requireWritableSession: (sessionId) => {
        this.requireWritableSession(sessionId);
      },
      sendContinuationTurn: async (sessionId, text) => {
        await this.sendTurn(sessionId, { text, attachmentIds: [] });
      },
      onPendingChanged: (sessionId, pending) => {
        this.hooks.onUserInputChanged?.({ sessionId, pending });
      },
    });
  }

  setHooks(hooks: OrchestratorHooks): void {
    this.hooks = { ...this.hooks, ...hooks };
  }

  isSessionRunning(sessionId: string): boolean {
    if (this.activeRuns.has(sessionId)) return true;
    return this.sessionRepo.findById(sessionId)?.status === 'running';
  }

  getActiveTurnId(sessionId: string): string | undefined {
    return this.activeRuns.get(sessionId)?.turnId;
  }

  hasPendingUserInput(sessionId: string): boolean {
    return this.userInputCoordinator.hasPending(sessionId);
  }

  appendTurnTaskRef(sid: string, taskId: string, action: TaskRefAction): void { this.activeRuns.get(sid)?.accumulator?.appendTaskRef(taskId, action); }
  appendTurnWorkflowRunRef(sid: string, runId: string): void { this.activeRuns.get(sid)?.accumulator?.appendWorkflowRunRef(runId); }
  appendTurnSessionRef(sid: string, targetSid: string): void { this.activeRuns.get(sid)?.accumulator?.appendSessionRef(targetSid); }

  private hasInFlightDispatch(sessionId: string): boolean {
    return (this.dispatchInFlightCounts.get(sessionId) ?? 0) > 0;
  }

  private async withSessionDispatchLock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    this.dispatchInFlightCounts.set(sessionId, (this.dispatchInFlightCounts.get(sessionId) ?? 0) + 1);
    const prev = this.dispatchTails.get(sessionId) ?? Promise.resolve();
    const gate = Promise.withResolvers<void>();
    const tail = prev.then(() => gate.promise);
    this.dispatchTails.set(sessionId, tail);
    await prev;
    try {
      return await fn();
    } finally {
      gate.resolve();
      const nextCount = (this.dispatchInFlightCounts.get(sessionId) ?? 1) - 1;
      if (nextCount <= 0) this.dispatchInFlightCounts.delete(sessionId);
      else this.dispatchInFlightCounts.set(sessionId, nextCount);
      if (this.dispatchTails.get(sessionId) === tail) this.dispatchTails.delete(sessionId);
    }
  }

  async resumeSession(sessionId: string, input: ResumeSessionRequest = {}): Promise<SendTurnResponse> {
    return this.withSessionDispatchLock(sessionId, async () => {
      this.requireWritableSession(sessionId);
      if (this.isSessionRunning(sessionId)) {
        throw new AppError(409, 'SESSION_ALREADY_RUNNING', 'Session already has a running turn');
      }
      await this.processPool.evict(sessionId);
      return this.sendTurnLocked(sessionId, { text: input.text?.trim() || '继续', attachmentIds: [] });
    });
  }

  listPendingUserInputs(): Record<string, PendingUserInputRequest> {
    return this.userInputCoordinator.listPending();
  }

  resolveUserInput(sid: string, input: ResolveUserInputRequest): Promise<ResolveUserInputResponse> {
    return this.userInputCoordinator.resolveUserInput(sid, input);
  }

  enqueueMessage(sessionId: string, input: EnqueueMessageRequest, opts?: { readonly originSessionId?: string; readonly origin?: MessageOrigin }): Promise<SessionQueueResponse> {
    return this.queueCoordinator.enqueueMessage(sessionId, input, opts);
  }

  replaceQueue(sessionId: string, input: ReplaceQueueRequest): SessionQueueResponse {
    return this.queueCoordinator.replaceQueue(sessionId, input);
  }

  resumeQueue(sessionId: string): Promise<SessionQueueResponse> {
    return this.queueCoordinator.resumeQueue(sessionId);
  }

  directSendQueuedMessage(sessionId: string, input: DirectSendQueuedMessageRequest): Promise<SendTurnResponse> {
    return this.queueCoordinator.directSendQueuedMessage(sessionId, input);
  }

  async createAndSendPrimarySession(workspaceId: string, input: CreatePrimarySessionRequest, opts?: { readonly origin?: MessageOrigin }): Promise<SendTurnResponse> {
    return createAndSendPrimarySessionHandler(this.creationDeps(), workspaceId, input, opts);
  }

  async createAndSendSideSession(workspaceId: string, input: CreateSideSessionRequest): Promise<SendTurnResponse> {
    return createAndSendSideSessionHandler(this.creationDeps(), workspaceId, input);
  }

  private creationDeps(): SessionCreationDeps {
    return {
      db: this.db, workspaceRepo: this.workspaceRepo, sessionRepo: this.sessionRepo,
      turnRepo: this.turnRepo, attachmentRepo: this.attachmentRepo, adapters: this.adapters,
      eventBus: this.eventBus, getHooks: () => this.hooks,
      startTurnExecution: (session, workspace, turn, adapter) => {
        this.startTurnExecution(session, workspace, turn, adapter);
      },
    };
  }

  sendTurn(sessionId: string, input: SendTurnRequest, opts?: { readonly originSessionId?: string; readonly origin?: MessageOrigin }): Promise<SendTurnResponse> {
    return this.withSessionDispatchLock(sessionId, () => this.sendTurnLocked(sessionId, input, opts));
  }

  private async sendTurnLocked(sessionId: string, input: SendTurnRequest, opts?: { readonly originSessionId?: string; readonly origin?: MessageOrigin }): Promise<SendTurnResponse> {
    const { session: preSession, workspace: preWorkspace } = this.requireWritableSession(sessionId);
    const annotationIds = input.annotationIds ?? [];
    const webAnnotations = input.webAnnotations ?? [];
    const shareCommentIds = input.shareCommentIds ?? [];
    const quotes = input.quotes ?? [];
    if (!input.text.trim() && input.attachmentIds.length === 0 && annotationIds.length === 0 && webAnnotations.length === 0 && shareCommentIds.length === 0 && quotes.length === 0) {
      throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty');
    }

    await this.userInputCoordinator.skipPendingBeforeSteer(sessionId);
    const shareResolved =
      shareCommentIds.length > 0 && this.hooks.resolveShareComments
        ? await this.hooks.resolveShareComments(preWorkspace.id, shareCommentIds)
        : null;
    const effectiveInput: SendTurnRequest = shareResolved
      ? {
          ...input,
          attachmentIds: [...input.attachmentIds, ...shareResolved.attachments.map((a) => a.id)],
          webAnnotations: [...webAnnotations, ...shareResolved.webAnnotations],
        }
      : input;
    const active = this.activeRuns.get(sessionId);
    if (preSession.status === 'running' || active) {
      const steered = await handleRunningDirectSend({
        db: this.db, eventBus: this.eventBus, attachmentRepo: this.attachmentRepo,
        annotationRepo: this.annotationRepo, sessionRepo: this.sessionRepo, turnRepo: this.turnRepo,
        activeRuns: this.activeRuns, adapters: this.adapters, preSession, preWorkspace, active,
        input: effectiveInput, mentionResolver: this.hooks.mentionResolver,
        interruptSession: (id) => this.interruptSession(id),
      });
      if (steered) {
        shareResolved?.markDiscussed(steered.turn.id);
        return steered;
      }
    }

    if (this.activeRuns.has(sessionId)) {
      throw new AppError(409, 'SESSION_ALREADY_RUNNING', 'Session already has a running turn');
    }

    const { session: freshSession, workspace: freshWorkspace } = this.requireWritableSession(sessionId);
    const attachments = this.attachmentRepo.findManyByIds(freshWorkspace.id, input.attachmentIds);
    const mergedAttachments = shareResolved ? [...attachments, ...shareResolved.attachments] : attachments;
    const mergedWebAnnotations = shareResolved
      ? [...webAnnotations, ...shareResolved.webAnnotations]
      : webAnnotations;
    const annotations = validatePendingAnnotationsForTurn(freshSession, this.annotationRepo, annotationIds);

    return this.dispatchMessages(
      freshSession, freshWorkspace,
      [{
        text: input.text,
        attachments: mergedAttachments,
        ...(annotations.length > 0 ? { annotations } : {}),
        ...(mergedWebAnnotations.length > 0 ? { webAnnotations: mergedWebAnnotations } : {}),
        ...(quotes.length > 0 ? { quotes: [...quotes] } : {}),
        ...(opts?.originSessionId ? { originSessionId: opts.originSessionId } : {}),
        ...(opts?.origin ? { origin: opts.origin } : {}),
      }],
      input.forceEvictWorkspaceId,
      shareResolved ? (turnId) => shareResolved.markDiscussed(turnId) : undefined,
    );
  }

  async interruptSession(sessionId: string): Promise<void> {
    const active = this.activeRuns.get(sessionId);
    this.userInputCoordinator.interruptPending(sessionId, active?.accumulator);
    if (!active) return;
    active.abortController.abort();
    await active.promise.catch(() => {});
  }

  async shutdownAll(): Promise<void> {
    const entries = [...this.activeRuns.values()];
    for (const active of entries) {
      this.userInputCoordinator.interruptPending(active.sessionId, active.accumulator);
      active.suppressAutoDrain = true;
      active.abortController.abort();
    }
    await Promise.allSettled(entries.map((active) => active.promise));
  }

  async waitForIdle(sessionId: string): Promise<void> {
    const active = this.activeRuns.get(sessionId);
    if (active) await active.promise.catch(() => {});
  }

  async waitForTurnResult(sessionId: string): Promise<{
    status: TurnStatus;
    replySummary: string;
    artifactIds: string[];
    errorMessage?: string;
  } | null> {
    const active = this.activeRuns.get(sessionId);
    return active ? active.promise : null;
  }

  private requireWritableSession(sessionId: string): { session: Session; workspace: Workspace } {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${session.workspaceId}`);
    }
    if (workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot modify an archived workspace');
    }
    return { session, workspace };
  }

  private async dispatchMessages(
    preSession: Session,
    preWorkspace: Workspace,
    segments: readonly TurnUserMessage[],
    forceEvictWorkspaceId?: string,
    onTurnCommitted?: (turnId: string) => void,
  ): Promise<SendTurnResponse> {
    const adapter = this.adapters.get(preSession.provider);
    if (!adapter) {
      throw new AppError(503, 'PROVIDER_UNAVAILABLE', `Provider unavailable: ${preSession.provider}`);
    }

    const isInitialWorkspaceSetup =
      preSession.kind === 'primary' &&
      preSession.turnCount === 0 &&
      !this.sessionRepo.hasAnyTurnsInWorkspace(preWorkspace.id);
    const setupHandle = isInitialWorkspaceSetup
      ? this.setupRegistry.begin(preWorkspace.id, preSession.id)
      : null;
    let setupTransferredToRunner = false;
    const reportSetup: SetupProgressReporter | undefined = setupHandle
      ? createSetupProgressReporter(this.eventBus, preWorkspace.id, preSession.id)
      : undefined;

    try {
      throwIfSetupAborted(setupHandle?.signal);

      if (preWorkspace.kind === 'scratch') {
        await prepareScratchDirectory(preWorkspace.sourcePath, setupHandle?.signal, reportSetup);
      }

      const prep = this.hooks.prepareExecutionWorkspace
        ? await this.hooks.prepareExecutionWorkspace(preWorkspace, {
            forceEvictWorkspaceId,
            signal: setupHandle?.signal,
            onProgress: reportSetup,
          })
        : { workspace: preWorkspace };

      throwIfSetupAborted(setupHandle?.signal);

      const now = Date.now();
      const payload = buildTurnMessagePayload(segments);
      const { nextWorkspaceTitle, nextSessionTitle } = resolveTurnTitles({
        session: preSession, workspace: prep.workspace,
        userText: this.hooks.mentionResolver?.formatTitleText(payload.userText) ?? payload.userText,
        quotes: payload.userQuotes, defaultWorkspaceTitle: DEFAULT_DRAFT_TITLE,
      });

      const turnId = newShortId('trn');
      const seq = this.turnRepo.nextSeqForSession(preSession.id);
      const turn: Turn = {
        id: turnId,
        sessionId: preSession.id,
        seq,
        userText: payload.userText,
        userAttachments: payload.userAttachments,
        ...(payload.userMessages ? { userMessages: payload.userMessages } : {}),
        ...(payload.userAnnotations ? { userAnnotations: payload.userAnnotations } : {}),
        ...(payload.userWebAnnotations ? { userWebAnnotations: payload.userWebAnnotations } : {}),
        ...(payload.userQuotes ? { userQuotes: payload.userQuotes } : {}),
        ...(payload.originSessionId ? { originSessionId: payload.originSessionId } : {}),
        ...(payload.origin ? { origin: payload.origin } : {}),
        provider: preSession.provider,
        modelId: preSession.modelId,
        thinkingLevel: preSession.thinkingLevel,
        status: 'running',
        items: [],
        createdAt: now,
      };

      const annIdsToSubmit = (payload.userAnnotations ?? []).map((a) => a.annotationId);
      const { updatedWorkspace, updatedSession, submittedAnns } = this.db.runInTransaction(() => {
        if (nextWorkspaceTitle !== prep.workspace.title) {
          this.workspaceRepo.rename(prep.workspace.id, nextWorkspaceTitle);
        }
        this.workspaceRepo.updateLastUsed(prep.workspace.id, now);
        const lockedSession = this.sessionRepo.lockProviderAndIncrementTurn(
          preSession.id,
          nextSessionTitle,
          now,
        )!;
        this.turnRepo.insertTurn(turn);
        this.attachmentRepo.bindToTurn(
          payload.userAttachments.map((a) => a.id),
          turnId,
        );
        const updatedAnns: Annotation[] =
          annIdsToSubmit.length > 0
            ? this.annotationRepo.markSubmitted(preSession.id, annIdsToSubmit, turnId, now)
            : [];
        return {
          updatedWorkspace: this.workspaceRepo.findById(prep.workspace.id)!,
          updatedSession: lockedSession,
          submittedAnns: updatedAnns,
        };
      });

      if (submittedAnns.length > 0) {
        this.eventBus.publish({
          type: 'annotations_batch_updated',
          sessionId: preSession.id,
          annotations: submittedAnns,
        });
      }
      this.eventBus.publish({ type: 'workspace_updated', workspace: updatedWorkspace });
      this.eventBus.publish({ type: 'session_updated', session: updatedSession });
      this.eventBus.publish({ type: 'turn_started', sessionId: preSession.id, turn });
      onTurnCommitted?.(turnId);
      this.hooks.mentionResolver?.linkTurnMentionsToWorkspace(prep.workspace.id, segments.map((s) => s.text));
      publishWorkspacePrepNotices(this.eventBus, prep);

      setupTransferredToRunner = true;
      const setupCtx = setupHandle
        ? { setupSignal: setupHandle.signal, onSetupProgress: reportSetup, onSetupSettled: setupHandle.markSettled }
        : undefined;
      this.startTurnExecution(updatedSession, updatedWorkspace, turn, adapter, setupCtx);
      return {
        turn,
        workspace: updatedWorkspace,
        session: updatedSession,
        ...(prep.evictedWorkspace ? { evictedWorkspace: prep.evictedWorkspace } : {}),
        ...(prep.fallbackWarning ? { fallbackWarning: prep.fallbackWarning } : {}),
      };
    } finally {
      if (setupHandle && !setupTransferredToRunner) {
        setupHandle.markSettled();
      }
    }
  }

  private startTurnExecution(
    session: Session,
    workspace: Workspace,
    turn: Turn,
    adapter: ProviderAdapter,
    setupCtx?: {
      readonly setupSignal?: AbortSignal;
      readonly onSetupProgress?: SetupProgressReporter;
      readonly onSetupSettled?: () => void;
    },
  ): void {
    const abortController = new AbortController();
    const activeRun: ActiveRun = {
      turnId: turn.id,
      sessionId: session.id,
      abortController,
      promise: Promise.resolve({ status: 'completed', replySummary: '', artifactIds: [] }),
      suppressAutoDrain: false,
    };
    this.activeRuns.set(session.id, activeRun);
    this.hooks.onTurnStarted?.({ workspaceId: workspace.id, sessionId: session.id, turnId: turn.id });
    activeRun.promise = runTurnLifecycle(
      {
        db: this.db, sessionRepo: this.sessionRepo, turnRepo: this.turnRepo,
        processPool: this.processPool, eventBus: this.eventBus, activeRuns: this.activeRuns,
        getHooks: () => this.hooks, userInputCoordinator: this.userInputCoordinator,
        onPostTurnQueue: (sid, wid, s, t) => this.queueCoordinator.handlePostTurnQueue(sid, wid, s, t),
      },
      activeRun,
      { session, workspace, turn, adapter, signal: abortController.signal, ...(setupCtx ?? {}) },
    );
  }
}
