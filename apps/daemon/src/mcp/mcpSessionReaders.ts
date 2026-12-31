import type { MessageOrigin } from '@izzy/shared';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { McpCallGuard } from './guard';
import {
  ListSessionsArgsSchema,
  ListSessionTurnsArgsSchema,
  ReadSessionArgsSchema,
  SendToSessionArgsSchema,
} from './mcpToolCatalog';

export interface SessionReaderDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
}

export interface SendSessionDeps {
  readonly sessionRepo: SessionRepo;
  readonly orchestrator: SessionOrchestrator;
}

const USER_PREVIEW_MAX_CHARS = 160;
const ASSISTANT_PREVIEW_MAX_CHARS = 200;

function truncatePreview(text: string, maxChars: number): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1))}…`;
}

export function resolveProductSessionOrThrow(
  sessionRepo: SessionRepo,
  sessionId: string,
  parentHintId?: string,
) {
  const session = sessionRepo.findById(sessionId);
  if (session) return session;
  const parentHint = parentHintId
    ? ` Your workspace primary session ID is "${parentHintId}".`
    : '';
  throw new Error(
    `Session not found: "${sessionId}". sessionId must be an Izzy product session ID (format: ses_...), not a provider-internal thread or conversation ID. Call list_sessions to discover valid Izzy session IDs.${parentHint}`,
  );
}

export function listProductSessions(deps: SessionReaderDeps, rawArgs: unknown) {
  const args = ListSessionsArgsSchema.parse(rawArgs);
  const workspaces = new Map(deps.workspaceRepo.listAll().map((w) => [w.id, w]));
  const sessions = deps.sessionRepo
    .listAll()
    .filter((s) => !args.workspaceId || s.workspaceId === args.workspaceId)
    .filter(
      (s) =>
        args.includeArchived ||
        Boolean(args.workspaceId) ||
        workspaces.get(s.workspaceId)?.status === 'active',
    )
    .map((s) => ({
      id: s.id,
      workspaceId: s.workspaceId,
      title: s.title,
      kind: s.kind,
      provider: s.provider,
      modelId: s.modelId,
      status: s.status,
      turnCount: s.turnCount,
    }));
  return { sessions };
}

export function listProductSessionTurns(
  deps: SessionReaderDeps,
  rawArgs: unknown,
  parentHintId?: string,
) {
  const args = ListSessionTurnsArgsSchema.parse(rawArgs);
  const session = resolveProductSessionOrThrow(deps.sessionRepo, args.sessionId, parentHintId);
  const { outlines, hasMore } = deps.turnRepo.listTurnOutlines(
    session.id,
    args.beforeSeq,
    args.limit,
  );
  return {
    session: {
      id: session.id,
      workspaceId: session.workspaceId,
      title: session.title,
      kind: session.kind,
      status: session.status,
      turnCount: session.turnCount,
    },
    turns: outlines.map((o) => ({
      seq: o.seq,
      status: o.status,
      userPreview: truncatePreview(o.userText, USER_PREVIEW_MAX_CHARS),
      assistantPreview: truncatePreview(o.assistantText, ASSISTANT_PREVIEW_MAX_CHARS),
      artifactCount: o.artifactCount,
      createdAt: o.createdAt,
    })),
    hasMore,
  };
}

export function readProductSessionTurns(
  deps: SessionReaderDeps,
  rawArgs: unknown,
  parentHintId?: string,
) {
  const args = ReadSessionArgsSchema.parse(rawArgs);
  const session = resolveProductSessionOrThrow(deps.sessionRepo, args.sessionId, parentHintId);
  const turns = args.turnSeqs
    ? deps.turnRepo.listBySeqs(session.id, args.turnSeqs)
    : deps.turnRepo.listBySessionCursor(session.id, undefined, args.tailTurns ?? 5).turns;
  return {
    session: {
      id: session.id,
      workspaceId: session.workspaceId,
      title: session.title,
      kind: session.kind,
      provider: session.provider,
      modelId: session.modelId,
      status: session.status,
      turnCount: session.turnCount,
    },
    turns: turns.map((t) => {
      const fullText = t.items
        .filter((i) => i.type === 'assistant_text')
        .map((i) => (i.type === 'assistant_text' ? i.text : ''))
        .join('\n');
      const errorText = t.items
        .filter((i) => i.type === 'error')
        .map((i) => (i.type === 'error' ? i.message : ''))
        .filter(Boolean)
        .join('\n');
      const totalChars = fullText.length;
      const start = Math.min(args.charOffset, totalChars);
      const end = Math.min(start + args.maxCharsPerTurn, totalChars);
      const truncated = end < totalChars;
      const assistantText = fullText.slice(start, end);
      return {
        seq: t.seq,
        status: t.status,
        userText: t.userText,
        userAnnotations: t.userAnnotations ?? [],
        assistantText,
        ...(errorText ? { errorMessage: errorText } : {}),
        truncated,
        totalChars,
        ...(start > 0 ? { charOffset: start } : {}),
        ...(truncated ? { nextCharOffset: end } : {}),
        artifactIds: t.items
          .filter((i) => i.type === 'artifact_ref')
          .map((i) => (i.type === 'artifact_ref' ? i.artifactId : '')),
      };
    }),
  };
}

export async function executeSendToProductSession(
  deps: SendSessionDeps,
  guard: McpCallGuard,
  callerId: string,
  rawArgs: unknown,
  opts?: {
    readonly originSessionId?: string;
    readonly origin?: MessageOrigin;
    readonly parentHintId?: string;
    readonly onDispatched?: (targetSessionId: string) => void;
  },
) {
  const args = SendToSessionArgsSchema.parse(rawArgs);
  const targetSession = resolveProductSessionOrThrow(
    deps.sessionRepo,
    args.targetSessionId,
    opts?.parentHintId,
  );
  const originOpt =
    opts?.originSessionId || opts?.origin
      ? {
          ...(opts.originSessionId ? { originSessionId: opts.originSessionId } : {}),
          ...(opts.origin ? { origin: opts.origin } : {}),
        }
      : undefined;
  const release = guard.enter(callerId, targetSession.id);

  if (deps.orchestrator.isSessionRunning(targetSession.id)) {
    try {
      const queueRes = await deps.orchestrator.enqueueMessage(
        targetSession.id,
        { text: args.message, attachmentIds: [], annotationIds: [] },
        originOpt,
      );
      opts?.onDispatched?.(targetSession.id);
      const allMessages = queueRes.batches.flatMap((b) => b.messages);
      const lastMessage = allMessages[allMessages.length - 1];
      return {
        delivery: 'queued' as const,
        accepted: true,
        sessionId: targetSession.id,
        queuedMessageId: lastMessage?.id ?? null,
        queuePosition: allMessages.length,
        note: 'Target session is currently running; message has been queued and will execute automatically after the active turn finishes.',
      };
    } finally {
      release();
    }
  }

  try {
    const sendRes = await deps.orchestrator.sendTurn(
      targetSession.id,
      { text: args.message, attachmentIds: [], annotationIds: [], quotes: [] },
      originOpt,
    );
    opts?.onDispatched?.(targetSession.id);
    const runPromise = deps.orchestrator.waitForTurnResult(targetSession.id);

    if (args.mode === 'async') {
      if (runPromise) {
        void runPromise.finally(release);
      } else {
        release();
      }
      return {
        delivery: 'started' as const,
        accepted: true,
        sessionId: targetSession.id,
        turnId: sendRes.turn.id,
      };
    }

    const result = runPromise
      ? await runPromise
      : { status: 'completed' as const, replySummary: '', artifactIds: [] };
    release();
    return {
      delivery: 'completed' as const,
      ...result,
    };
  } catch (err) {
    release();
    throw err;
  }
}
