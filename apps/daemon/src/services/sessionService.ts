import type {
  CloseSessionResponse,
  CloseSessionScope,
  ListTurnsMode,
  ListTurnsResponse,
  PatchSessionModelRequest,
  ReopenSessionResponse,
  Session,
  Turn,
  TurnItem,
  TurnStatus,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';

function resolveNextActiveSessionId(
  openTabs: readonly Session[],
  currentActiveId: string | null,
  closedIds: ReadonlySet<string>,
  anchorIdx: number,
): string | null {
  if (currentActiveId && !closedIds.has(currentActiveId)) {
    const stillOpen = openTabs.some((s) => s.id === currentActiveId);
    if (stillOpen) return currentActiveId;
  }

  const pivotIdx =
    currentActiveId !== null
      ? openTabs.findIndex((s) => s.id === currentActiveId)
      : anchorIdx;
  const startIdx = pivotIdx === -1 ? anchorIdx : pivotIdx;

  for (let i = startIdx + 1; i < openTabs.length; i++) {
    const candidate = openTabs[i]!;
    if (!closedIds.has(candidate.id)) return candidate.id;
  }
  for (let i = startIdx - 1; i >= 0; i--) {
    const candidate = openTabs[i]!;
    if (!closedIds.has(candidate.id)) return candidate.id;
  }
  return null;
}

const MAX_HTTP_TOOL_SUMMARY_CHARS = 160;
const MAX_HTTP_TOOL_PREVIEW_CHARS = 200;

function compactSingleLine(value: string | undefined, maxChars: number): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (trimmed.length <= maxChars) return trimmed;
  return `${trimmed.slice(0, maxChars - 1)}…`;
}

function compactTurnItemForHttp(item: TurnItem): TurnItem {
  if (item.type !== 'tool_call') return item;
  const summary = compactSingleLine(item.tool.summary, MAX_HTTP_TOOL_SUMMARY_CHARS) || item.tool.name;
  const argsPreview = compactSingleLine(item.tool.argsPreview, MAX_HTTP_TOOL_PREVIEW_CHARS);
  const outputPreview = compactSingleLine(item.tool.outputPreview, MAX_HTTP_TOOL_PREVIEW_CHARS);
  if (
    summary === item.tool.summary &&
    argsPreview === item.tool.argsPreview &&
    outputPreview === item.tool.outputPreview
  ) {
    return item;
  }
  return {
    ...item,
    tool: {
      ...item.tool,
      summary,
      ...(argsPreview !== undefined ? { argsPreview } : {}),
      ...(outputPreview !== undefined ? { outputPreview } : {}),
    },
  };
}

function compactTurnItemsForHttp(items: readonly TurnItem[]): {
  readonly items: TurnItem[];
  readonly changed: boolean;
} {
  let changed = false;
  const nextItems = items.map((item) => {
    const compacted = compactTurnItemForHttp(item);
    if (compacted !== item) changed = true;
    return compacted;
  });
  return { items: nextItems, changed };
}

function compactTurnForHttp(turn: Turn): Turn {
  const { items, changed } = compactTurnItemsForHttp(turn.items);
  return changed ? { ...turn, items } : turn;
}

export class SessionService {
  constructor(
    private readonly db: DaemonDatabase,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly turnRepo: TurnRepo,
    private readonly eventBus?: EventBus,
  ) {}

  computeTurnsEtag(
    sessionId: string,
    beforeSeq: number | undefined,
    limit: number,
    mode: ListTurnsMode,
  ): { readonly etag: string | null } {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const { fingerprint, hasRunning } = this.turnRepo.getSessionTurnsFingerprint(sessionId);
    if (session.status === 'running' || hasRunning) {
      return { etag: null };
    }
    const etag = `W/"turns:${sessionId}:${mode}:${beforeSeq ?? 'latest'}:${limit}:${session.updatedAt}:${session.turnCount}:${fingerprint}"`;
    return { etag };
  }

  listTurns(
    sessionId: string,
    beforeSeq?: number,
    limit = 50,
    mode: ListTurnsMode = 'full',
  ): ListTurnsResponse {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const result =
      mode === 'summary'
        ? this.turnRepo.listBySessionCursorSummary(sessionId, beforeSeq, limit)
        : this.turnRepo.listBySessionCursor(sessionId, beforeSeq, limit);
    return {
      turns: result.turns.map(compactTurnForHttp),
      hasMore: result.hasMore,
    };
  }

  getTurnItems(turnId: string): { turnId: string; status: TurnStatus; items: TurnItem[] } {
    const found = this.turnRepo.findTurnMetaAndItems(turnId);
    if (!found) {
      throw new AppError(404, 'NOT_FOUND', `Turn not found: ${turnId}`);
    }
    return {
      turnId,
      status: found.status,
      items: compactTurnItemsForHttp(found.items).items,
    };
  }

  updateModel(sessionId: string, input: PatchSessionModelRequest): Session {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot change model on an archived workspace');
    }
    if (session.status === 'running') {
      throw new AppError(
        409,
        'SESSION_ALREADY_RUNNING',
        'Cannot switch model while a turn is running',
      );
    }
    if (session.providerLocked && input.provider !== session.provider) {
      throw new AppError(
        409,
        'PROVIDER_LOCKED',
        `Session provider is locked to "${session.provider}" after the first turn`,
      );
    }

    const updated = this.sessionRepo.updateModelSelection(
      sessionId,
      input.provider,
      input.modelId,
      input.thinkingLevel,
      Date.now(),
    )!;
    this.eventBus?.publish({ type: 'session_updated', session: updated });
    return updated;
  }

  renameSession(sessionId: string, title: string): Session {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot rename session in an archived workspace');
    }
    const trimmed = title.trim();
    if (!trimmed) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Session title cannot be blank');
    }

    const updated = this.sessionRepo.setTitle(sessionId, trimmed, Date.now())!;
    this.eventBus?.publish({ type: 'session_updated', session: updated });
    return updated;
  }

  closeSessions(sessionId: string, scope: CloseSessionScope): CloseSessionResponse {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    if (session.kind === 'side') {
      throw new AppError(409, 'VALIDATION_ERROR', 'Only primary or workflow node session tabs can be closed');
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot close tabs in an archived workspace');
    }

    if (session.closedAt !== undefined && scope === 'single') {
      return { workspace, closedSessions: [] };
    }

    const now = Date.now();
    const outcome = this.db.runInTransaction(() => {
      const openTabs = this.sessionRepo.listOpenTabSessionsByWorkspace(workspace.id);
      const anchorIdx = openTabs.findIndex((s) => s.id === sessionId);
      if (anchorIdx === -1) {
        return { workspace, closedSessions: [] as Session[] };
      }

      let targetIds: string[];
      if (scope === 'single') {
        targetIds = [sessionId];
      } else if (scope === 'others') {
        targetIds = openTabs.filter((s) => s.id !== sessionId).map((s) => s.id);
      } else if (scope === 'all') {
        targetIds = openTabs.map((s) => s.id);
      } else {
        targetIds = openTabs.slice(anchorIdx + 1).map((s) => s.id);
      }

      if (targetIds.length === 0) {
        return { workspace, closedSessions: [] as Session[] };
      }

      const closedSessions = this.sessionRepo.closeSessions(targetIds, now, now);
      const closedSet = new Set(closedSessions.map((s) => s.id));
      const nextActiveId = resolveNextActiveSessionId(
        openTabs,
        workspace.activeSessionId,
        closedSet,
        anchorIdx,
      );
      const updatedWorkspace =
        nextActiveId !== workspace.activeSessionId
          ? this.workspaceRepo.setActiveSessionId(workspace.id, nextActiveId)!
          : workspace;

      return { workspace: updatedWorkspace, closedSessions };
    });

    if (outcome.closedSessions.length > 0) {
      this.eventBus?.publish({ type: 'sessions_batch_updated', sessions: outcome.closedSessions });
      this.eventBus?.publish({ type: 'workspace_updated', workspace: outcome.workspace });
    }
    return outcome;
  }

  reopenSession(sessionId: string): ReopenSessionResponse {
    const session = this.sessionRepo.findById(sessionId);
    if (!session) {
      throw new AppError(404, 'NOT_FOUND', `Session not found: ${sessionId}`);
    }
    if (session.kind === 'side') {
      throw new AppError(
        409,
        'VALIDATION_ERROR',
        'Only primary or workflow node sessions can be reopened as tabs',
      );
    }
    const workspace = this.workspaceRepo.findById(session.workspaceId);
    if (!workspace || workspace.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot reopen tabs in an archived workspace');
    }

    const now = Date.now();
    const outcome = this.db.runInTransaction(() => {
      const reopened =
        session.closedAt !== undefined
          ? this.sessionRepo.reopenSession(sessionId, now, now)!
          : session;
      const updatedWorkspace =
        workspace.activeSessionId !== sessionId
          ? this.workspaceRepo.setActiveSessionId(workspace.id, sessionId)!
          : workspace;
      return { workspace: updatedWorkspace, session: reopened };
    });

    this.eventBus?.publish({ type: 'session_updated', session: outcome.session });
    this.eventBus?.publish({ type: 'workspace_updated', workspace: outcome.workspace });
    return outcome;
  }

  markSessionRead(sessionId: string, upToTurnSeq: number): number | null {
    const trimmedId = sessionId.trim();
    if (!trimmedId || !Number.isInteger(upToTurnSeq) || upToTurnSeq <= 0) {
      return null;
    }
    const updatedSeq = this.sessionRepo.markRead(trimmedId, upToTurnSeq);
    if (updatedSeq !== null) {
      this.eventBus?.publish({
        type: 'session_read_updated',
        sessionId: trimmedId,
        lastReadTurnSeq: updatedSeq,
      });
    }
    return updatedSeq;
  }
}
