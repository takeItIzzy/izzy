import type {
  ArtifactKind,
  FileAttachment,
  PendingUserInputRequest,
  Session,
  SessionKind,
  Turn,
  TurnStatus,
  WebAnnotationGroupRef,
  Workspace,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { ProviderAdapter, ProviderSessionHandle } from '../providers/types';
import { extractLocalArtifactRefs } from '../artifacts/markdownMediaExtractor';
import { buildIzzyHostPrompt } from './hostPromptBuilder';
import type { MentionContextResolver } from './mentionContext';
import { buildProviderTurnPayload } from './promptComposer';
import { TurnStreamAccumulator } from './streamAccumulator';
import {
  resolveSessionAccessMode,
  shouldAcceptArtifactCandidates,
  shouldRunAfterTurnGitRefresh,
} from './turnDispatchPolicy';
import type { SetupProgressReporter } from '../worktree/setupRegistry';
import type { UserInputCoordinator } from './userInputCoordinator';

export interface OrchestratorHooks {
  prepareExecutionWorkspace?: (
    workspace: Workspace,
    opts?: {
      forceEvictWorkspaceId?: string;
      signal?: AbortSignal;
      onProgress?: SetupProgressReporter;
    },
  ) => Promise<{
    workspace: Workspace;
    evictedWorkspace?: { id: string; title: string };
    fallbackWarning?: string;
  }>;
  afterTurnFinished?: (workspace: Workspace) => Promise<{ gitHeadAfter?: string }>;
  onArtifactCandidate?: (opts: {
    workspaceId: string;
    sessionId: string;
    turnId: string;
    filePath: string;
    title?: string;
    kind?: ArtifactKind;
  }) => Promise<string | null>;
  onMarkdownMediaRefs?: (opts: {
    workspaceId: string;
    sessionId: string;
    turnId: string;
    turnExecStartedAt: number;
    refs: readonly { readonly rawTarget: string; readonly label?: string }[];
  }) => Promise<void>;
  resolveMcpConnection?: (opts: {
    productSessionId: string;
    workspaceId: string;
    sessionKind: SessionKind;
    parentSessionId?: string;
  }) => { endpointUrl: string; bearerToken: string; allowedTools?: readonly string[] } | null;
  resolveExtraSystemPrompt?: (opts: { readonly session: Session; readonly workspace: Workspace }) => string | undefined;
  isShareEnabled?: () => boolean;
  onTurnStarted?: (opts: { readonly workspaceId: string; readonly sessionId: string; readonly turnId: string }) => void;
  onTurnSettled?: (opts: {
    readonly workspaceId: string;
    readonly sessionId: string;
    readonly turnId: string;
    readonly turnSeq?: number;
    readonly finalStatus: TurnStatus;
    readonly replySummary: string;
    readonly artifactIds: readonly string[];
    readonly errorMessage?: string;
  }) => void;
  onUserInputChanged?: (opts: { readonly sessionId: string; readonly pending: PendingUserInputRequest | null }) => void;
  mentionResolver?: MentionContextResolver;
  resolveShareComments?: (
    workspaceId: string,
    shareCommentIds: readonly string[],
  ) => Promise<{
    readonly webAnnotations: WebAnnotationGroupRef[];
    readonly attachments: FileAttachment[];
    readonly resolvedCommentIds: string[];
    markDiscussed(turnId: string): void;
  }>;
}

export interface ActiveRun {
  readonly turnId: string;
  readonly sessionId: string;
  readonly abortController: AbortController;
  promise: Promise<{ status: TurnStatus; replySummary: string; artifactIds: string[]; errorMessage?: string }>;
  handle?: ProviderSessionHandle;
  accumulator?: TurnStreamAccumulator;
  suppressAutoDrain: boolean;
}

export interface TurnRunnerDeps {
  readonly db: DaemonDatabase;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
  readonly processPool: ProviderProcessPool;
  readonly eventBus: EventBus;
  readonly activeRuns: Map<string, ActiveRun>;
  readonly getHooks: () => OrchestratorHooks;
  readonly userInputCoordinator?: UserInputCoordinator;
  readonly onPostTurnQueue: (
    sessionId: string,
    workspaceId: string,
    finalStatus: TurnStatus,
    completedAt: number,
  ) => void;
}

export async function runTurnLifecycle(
  deps: TurnRunnerDeps,
  activeRun: ActiveRun,
  opts: {
    readonly session: Session;
    readonly workspace: Workspace;
    readonly turn: Turn;
    readonly adapter: ProviderAdapter;
    readonly signal: AbortSignal;
    readonly setupSignal?: AbortSignal;
    readonly onSetupProgress?: SetupProgressReporter;
    readonly onSetupSettled?: () => void;
  },
): Promise<{ status: TurnStatus; replySummary: string; artifactIds: string[]; errorMessage?: string }> {
  const { session, workspace, turn, adapter, signal, setupSignal, onSetupProgress, onSetupSettled } = opts;
  const hooks = deps.getHooks();
  const acc = new TurnStreamAccumulator(session.id, turn.id, deps.turnRepo, deps.eventBus);
  activeRun.accumulator = acc;
  const createdArtifactIds: string[] = [];
  let finalStatus: TurnStatus = 'completed';
  let lastErrorMessage: string | undefined;
  let turnExecStartedAt = Date.now();
  let setupSettled = false;
  const settleSetup = () => {
    if (setupSettled) return;
    setupSettled = true;
    onSetupSettled?.();
  };

  try {
    if (setupSignal?.aborted) {
      settleSetup();
      return { status: 'interrupted', replySummary: '', artifactIds: [] };
    }
    const cwd = workspace.worktreePath ?? workspace.sourcePath;
    const mcpConn = hooks.resolveMcpConnection?.({
      productSessionId: session.id,
      workspaceId: workspace.id,
      sessionKind: session.kind,
      parentSessionId: session.parentSessionId,
    });
    const extraSystemPrompt = hooks.resolveExtraSystemPrompt?.({ session, workspace });
    const systemPromptAppend = buildIzzyHostPrompt({
      productSessionId: session.id,
      role: session.kind,
      primarySessionId: session.parentSessionId,
      cwd,
      mcpEnabled: Boolean(mcpConn),
      shareEnabled: hooks.isShareEnabled?.() ?? false,
      extraSystemPrompt,
    });

    onSetupProgress?.({
      stage: 'session_connect',
      status: 'running',
      detail: session.modelId,
    });

    let handle: ProviderSessionHandle;
    try {
      handle = await deps.processPool.acquire(
        {
          productSessionId: session.id,
          cwd,
          modelId: session.modelId,
          thinkingLevel: session.thinkingLevel,
          accessMode: resolveSessionAccessMode(session),
          resumeProviderSessionId: session.providerSessionId,
          mcpEndpointUrl: mcpConn?.endpointUrl,
          mcpBearerToken: mcpConn?.bearerToken,
          mcpAllowedTools: mcpConn?.allowedTools,
          systemPromptAppend,
          resumedExtraSystemPrompt: extraSystemPrompt,
        },
        adapter,
        setupSignal,
      );
    } catch (acquireErr) {
      if (setupSignal?.aborted) {
        await deps.processPool.evict(session.id);
        settleSetup();
        return { status: 'interrupted', replySummary: '', artifactIds: [] };
      }
      onSetupProgress?.({
        stage: 'session_connect',
        status: 'error',
        errorCode: 'PROVIDER_UNAVAILABLE',
        errorMessage:
          acquireErr instanceof Error ? acquireErr.message : 'Failed to connect provider session',
      });
      settleSetup();
      throw acquireErr;
    }

    if (setupSignal?.aborted) {
      await deps.processPool.evict(session.id);
      settleSetup();
      return { status: 'interrupted', replySummary: '', artifactIds: [] };
    }

    onSetupProgress?.({
      stage: 'session_connect',
      status: 'done',
      detail: session.modelId,
    });
    settleSetup();
    activeRun.handle = handle;

    if (handle.providerSessionId && handle.providerSessionId !== session.providerSessionId) {
      deps.sessionRepo.setProviderSessionId(session.id, handle.providerSessionId, Date.now());
    }

    const providerInput = buildProviderTurnPayload(
      turn,
      (originId) => deps.sessionRepo.findById(originId)?.title,
      session.parentSessionId,
      hooks.mentionResolver,
    );
    turnExecStartedAt = Date.now();
    if (signal.aborted) {
      finalStatus = 'interrupted';
      acc.appendInterruptedMarker();
    } else {
      for await (const evt of adapter.sendTurn(
        handle,
        {
          ...providerInput,
          modelId: session.modelId,
          thinkingLevel: session.thinkingLevel,
        },
        signal,
      )) {
        if (evt.type === 'turn_completed') {
          finalStatus = 'completed';
        } else if (evt.type === 'turn_interrupted') {
          finalStatus = 'interrupted';
          acc.appendInterruptedMarker();
        } else if (evt.type === 'turn_failed') {
          finalStatus = 'failed';
          lastErrorMessage = evt.message;
          acc.applyEvent(evt);
        } else if (
          evt.type === 'artifact_candidate' &&
          shouldAcceptArtifactCandidates(session) &&
          hooks.onArtifactCandidate
        ) {
          const artId = await hooks.onArtifactCandidate({
            workspaceId: workspace.id,
            sessionId: session.id,
            turnId: turn.id,
            filePath: evt.filePath,
            title: evt.title,
            kind: evt.kind,
          });
          if (artId) {
            createdArtifactIds.push(artId);
            acc.appendArtifactRef(artId);
          }
        } else if (evt.type === 'user_input_requested') {
          deps.userInputCoordinator?.registerSyncPending({
            sessionId: session.id,
            turnId: turn.id,
            provider: session.provider,
            requestId: evt.requestId,
            origin: evt.origin,
            title: evt.title,
            questions: evt.questions,
            adapter,
            handle,
            accumulator: acc,
          });
        } else if (evt.type === 'async_user_input_suggested') {
          deps.userInputCoordinator?.registerAsyncPending({
            sessionId: session.id,
            turnId: turn.id,
            provider: session.provider,
            requestId: evt.requestId,
            title: evt.title,
            questions: evt.questions,
          });
        } else if (evt.type !== 'artifact_candidate') {
          acc.applyEvent(evt);
        }
      }
    }
  } catch (err) {
    if (signal.aborted) {
      finalStatus = 'interrupted';
      acc.appendInterruptedMarker();
    } else {
      finalStatus = 'failed';
      lastErrorMessage = err instanceof Error ? err.message : 'Unexpected provider execution error';
      acc.applyEvent({
        type: 'turn_failed',
        code: 'ORCHESTRATOR_ERROR',
        message: lastErrorMessage,
      });
    }
  } finally {
    settleSetup();
    if (setupSignal?.aborted) {
      activeRun.handle = undefined;
      activeRun.accumulator = undefined;
      const isCurrentRun = deps.activeRuns.get(session.id) === activeRun;
      if (isCurrentRun) {
        await deps.processPool.evict(session.id);
        deps.activeRuns.delete(session.id);
      }
      hooks.onTurnSettled?.({
        workspaceId: workspace.id,
        sessionId: session.id,
        turnId: turn.id,
        turnSeq: turn.seq,
        finalStatus: 'interrupted',
        replySummary: '',
        artifactIds: [],
      });
    } else {
      if (signal.aborted && finalStatus === 'completed') {
        finalStatus = 'interrupted';
        acc.appendInterruptedMarker();
      }
      deps.userInputCoordinator?.finalizeTurn(session.id, turn.id, finalStatus, acc);
      if (shouldAcceptArtifactCandidates(session) && hooks.onMarkdownMediaRefs) {
        const texts = acc.collectAssistantTexts();
        if (texts.length > 0) {
          const extracted = extractLocalArtifactRefs(texts.join('\n\n'));
          if (extracted.length > 0) {
            const uniqueRefs = new Map<string, { readonly rawTarget: string; readonly label?: string }>();
            for (const ref of extracted) {
              if (!uniqueRefs.has(ref.rawTarget)) {
                uniqueRefs.set(ref.rawTarget, {
                  rawTarget: ref.rawTarget,
                  ...(ref.label ? { label: ref.label } : {}),
                });
              }
            }
            await hooks
              .onMarkdownMediaRefs({
                workspaceId: workspace.id,
                sessionId: session.id,
                turnId: turn.id,
                turnExecStartedAt,
                refs: [...uniqueRefs.values()],
              })
              .catch(() => {});
          }
        }
      }
      acc.flush();
      // Provider turn stream has ended; detach live handle/accumulator before async git refresh so a
      // fast follow-up send waits for cleanup and starts a fresh turn instead of steering a finished one.
      activeRun.handle = undefined;
      activeRun.accumulator = undefined;
      if (deps.activeRuns.get(session.id) === activeRun) {
        deps.processPool.release(session.id);
      }

      const post =
        shouldRunAfterTurnGitRefresh(session) && hooks.afterTurnFinished
          ? await hooks.afterTurnFinished(workspace).catch(() => ({ gitHeadAfter: undefined }))
          : { gitHeadAfter: undefined };

      const completedAt = Date.now();
      const isCurrentRun = deps.activeRuns.get(session.id) === activeRun;
      deps.db.runInTransaction(() => {
        deps.turnRepo.updateTurnStatus(turn.id, finalStatus, completedAt, post.gitHeadAfter);
        if (isCurrentRun) {
          if (finalStatus === 'completed') {
            deps.sessionRepo.markTurnCompleted(session.id, 'idle', turn.seq, completedAt);
          } else {
            deps.sessionRepo.setStatus(session.id, finalStatus === 'failed' ? 'error' : 'idle', completedAt);
          }
        }
      });

      if (isCurrentRun) {
        deps.activeRuns.delete(session.id);
      }
      hooks.onTurnSettled?.({
        workspaceId: workspace.id,
        sessionId: session.id,
        turnId: turn.id,
        turnSeq: turn.seq,
        finalStatus,
        replySummary: acc.assistantSummaryText,
        artifactIds: createdArtifactIds,
        ...(lastErrorMessage ? { errorMessage: lastErrorMessage } : {}),
      });
      deps.eventBus.publish({
        type: 'turn_finished',
        sessionId: session.id,
        turnId: turn.id,
        turnSeq: turn.seq,
        status: finalStatus,
        gitHeadAfter: post.gitHeadAfter,
        completedAt,
      });
      if (isCurrentRun) {
        const updatedSession = deps.sessionRepo.findById(session.id)!;
        deps.eventBus.publish({ type: 'session_updated', session: updatedSession });

        if (!activeRun.suppressAutoDrain) {
          deps.onPostTurnQueue(session.id, workspace.id, finalStatus, completedAt);
        }
      }
    }
  }

  return {
    status: finalStatus,
    replySummary: acc.assistantSummaryText,
    artifactIds: createdArtifactIds,
    ...(lastErrorMessage ? { errorMessage: lastErrorMessage } : {}),
  };
}

export function publishWorkspacePrepNotices(
  eventBus: EventBus,
  prep: {
    evictedWorkspace?: { id: string; title: string };
    fallbackWarning?: string;
  },
): void {
  if (prep.evictedWorkspace) {
    eventBus.publish({
      type: 'toast',
      tone: 'info',
      message: `Worktree 已满，已清理「${prep.evictedWorkspace.title}」`,
    });
  }
  if (prep.fallbackWarning) {
    eventBus.publish({ type: 'toast', tone: 'warning', message: prep.fallbackWarning });
  }
}
