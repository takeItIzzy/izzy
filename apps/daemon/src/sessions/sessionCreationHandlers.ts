import fs from 'node:fs/promises';
import type {
  CreatePrimarySessionRequest,
  CreateSideSessionRequest,
  MessageOrigin,
  ProviderId,
  SendTurnResponse,
  Session,
  Turn,
  Workspace,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { AttachmentRepo } from '../db/repos/attachmentRepo';
import { newShortId } from '../db/repos/id';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderAdapter } from '../providers/types';
import { DEFAULT_DRAFT_TITLE } from '../services/workspaceService';
import { DEFAULT_SIDE_SESSION_TITLE, deriveSessionTitle } from './promptComposer';
import {
  publishWorkspacePrepNotices,
  type OrchestratorHooks,
} from './turnRunner';

export const DEFAULT_PRIMARY_TAB_TITLE = '新会话';

export interface SessionCreationDeps {
  readonly db: DaemonDatabase;
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly turnRepo: TurnRepo;
  readonly attachmentRepo: AttachmentRepo;
  readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>;
  readonly eventBus: EventBus;
  readonly getHooks: () => OrchestratorHooks;
  readonly startTurnExecution: (
    session: Session,
    workspace: Workspace,
    turn: Turn,
    adapter: ProviderAdapter,
  ) => void;
}

function requireActiveWorkspaceAndAdapter(
  deps: SessionCreationDeps,
  workspaceId: string,
  provider: ProviderId,
  archivedMsg: string,
): { readonly workspace: Workspace; readonly adapter: ProviderAdapter } {
  const preWorkspace = deps.workspaceRepo.findById(workspaceId);
  if (!preWorkspace) {
    throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
  }
  if (preWorkspace.status === 'archived') {
    throw new AppError(409, 'WORKSPACE_ARCHIVED', archivedMsg);
  }
  const adapter = deps.adapters.get(provider);
  if (!adapter) {
    throw new AppError(503, 'PROVIDER_UNAVAILABLE', `Provider unavailable: ${provider}`);
  }
  return { workspace: preWorkspace, adapter };
}

async function prepareWorkspaceDir(
  deps: SessionCreationDeps,
  preWorkspace: Workspace,
  forceEvictWorkspaceId?: string,
) {
  if (preWorkspace.kind === 'scratch') {
    await fs.mkdir(preWorkspace.sourcePath, { recursive: true });
  }
  const prepHook = deps.getHooks().prepareExecutionWorkspace;
  return prepHook
    ? await prepHook(preWorkspace, { forceEvictWorkspaceId })
    : { workspace: preWorkspace };
}

export async function createAndSendPrimarySessionHandler(
  deps: SessionCreationDeps,
  workspaceId: string,
  input: CreatePrimarySessionRequest,
  opts?: { readonly origin?: MessageOrigin },
): Promise<SendTurnResponse> {
  const { workspace: preWorkspace, adapter } = requireActiveWorkspaceAndAdapter(
    deps,
    workspaceId,
    input.provider,
    'Cannot create session in an archived workspace',
  );

  const attachments = deps.attachmentRepo.findManyByIds(preWorkspace.id, input.attachmentIds);
  const webAnnotations = input.webAnnotations ?? [];
  const shareCommentIds = input.shareCommentIds ?? [];
  if (
    !input.text.trim() &&
    attachments.length === 0 &&
    webAnnotations.length === 0 &&
    shareCommentIds.length === 0
  ) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty');
  }

  const prep = await prepareWorkspaceDir(deps, preWorkspace, input.forceEvictWorkspaceId);
  const resolveShareComments = deps.getHooks().resolveShareComments;
  const shareResolved =
    shareCommentIds.length > 0 && resolveShareComments
      ? await resolveShareComments(prep.workspace.id, shareCommentIds)
      : null;
  const effectiveAttachments = shareResolved
    ? [...attachments, ...shareResolved.attachments]
    : attachments;
  const effectiveWebAnnotations = shareResolved
    ? [...webAnnotations, ...shareResolved.webAnnotations]
    : webAnnotations;
  if (
    !input.text.trim() &&
    effectiveAttachments.length === 0 &&
    effectiveWebAnnotations.length === 0
  ) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty');
  }
  const now = Date.now();
  const sessionId = newShortId('ses');
  const turnId = newShortId('trn');
  const fallbackTitle =
    effectiveAttachments[0]?.name ??
    effectiveWebAnnotations[0]?.comments[0]?.text ??
    effectiveWebAnnotations[0]?.source.title ??
    '';
  const title = deriveSessionTitle(
    deps.getHooks().mentionResolver?.formatTitleText(input.text) ?? input.text,
    fallbackTitle,
    DEFAULT_PRIMARY_TAB_TITLE,
  );
  const shouldUpdateWorkspaceTitle =
    prep.workspace.title === DEFAULT_DRAFT_TITLE &&
    !deps.sessionRepo.hasAnyTurnsInWorkspace(prep.workspace.id);

  const session: Session = {
    id: sessionId,
    workspaceId: prep.workspace.id,
    kind: 'primary',
    title,
    provider: input.provider,
    providerLocked: true,
    modelId: input.modelId,
    thinkingLevel: input.thinkingLevel,
    status: 'running',
    turnCount: 1,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  const turn: Turn = {
    id: turnId,
    sessionId,
    seq: 1,
    userText: input.text,
    userAttachments: effectiveAttachments,
    ...(effectiveWebAnnotations.length > 0
      ? { userWebAnnotations: [...effectiveWebAnnotations] }
      : {}),
    ...(opts?.origin ? { origin: opts.origin } : {}),
    provider: input.provider,
    modelId: input.modelId,
    thinkingLevel: input.thinkingLevel,
    status: 'running',
    items: [],
    createdAt: now,
  };

  const updatedWorkspace = deps.db.runInTransaction(() => {
    if (shouldUpdateWorkspaceTitle && title !== prep.workspace.title) {
      deps.workspaceRepo.rename(prep.workspace.id, title);
    }
    deps.workspaceRepo.setActiveSessionId(prep.workspace.id, sessionId);
    deps.workspaceRepo.updateLastUsed(prep.workspace.id, now);
    deps.sessionRepo.insert(session);
    deps.turnRepo.insertTurn(turn);
    deps.attachmentRepo.bindToTurn(
      effectiveAttachments.map((a) => a.id),
      turnId,
    );
    return deps.workspaceRepo.findById(prep.workspace.id)!;
  });

  shareResolved?.markDiscussed(turnId);
  deps.eventBus.publish({ type: 'workspace_updated', workspace: updatedWorkspace });
  deps.eventBus.publish({ type: 'session_updated', session });
  deps.eventBus.publish({ type: 'turn_started', sessionId, turn });
  deps.getHooks().mentionResolver?.linkTurnMentionsToWorkspace(prep.workspace.id, [input.text]);
  publishWorkspacePrepNotices(deps.eventBus, prep);

  deps.startTurnExecution(session, updatedWorkspace, turn, adapter);
  return {
    turn,
    workspace: updatedWorkspace,
    session,
    ...(prep.evictedWorkspace ? { evictedWorkspace: prep.evictedWorkspace } : {}),
    ...(prep.fallbackWarning ? { fallbackWarning: prep.fallbackWarning } : {}),
  };
}

export async function createAndSendSideSessionHandler(
  deps: SessionCreationDeps,
  workspaceId: string,
  input: CreateSideSessionRequest,
): Promise<SendTurnResponse> {
  const { workspace: preWorkspace, adapter } = requireActiveWorkspaceAndAdapter(
    deps,
    workspaceId,
    input.provider,
    'Cannot create side session in an archived workspace',
  );

  const parentSession = deps.sessionRepo.findById(input.parentSessionId);
  if (!parentSession) {
    throw new AppError(404, 'NOT_FOUND', `Parent session not found: ${input.parentSessionId}`);
  }
  if (parentSession.workspaceId !== workspaceId || parentSession.kind === 'side') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'parentSessionId must belong to the workspace as a primary or workflow node session',
    );
  }

  const quotes = input.quotes ?? [];
  if (!input.text.trim() && quotes.length === 0) {
    throw new AppError(400, 'EMPTY_MESSAGE', 'Message cannot be empty');
  }

  const prep = await prepareWorkspaceDir(deps, preWorkspace, input.forceEvictWorkspaceId);
  const now = Date.now();
  const sideSessionId = newShortId('ses');
  const turnId = newShortId('trn');
  const title = deriveSessionTitle(input.text, quotes[0]?.quote ?? '', DEFAULT_SIDE_SESSION_TITLE);

  const sideSession: Session = {
    id: sideSessionId,
    workspaceId: prep.workspace.id,
    kind: 'side',
    title,
    provider: input.provider,
    providerLocked: true,
    modelId: input.modelId,
    thinkingLevel: input.thinkingLevel,
    parentSessionId: parentSession.id,
    status: 'running',
    turnCount: 1,
    openedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  const turn: Turn = {
    id: turnId,
    sessionId: sideSessionId,
    seq: 1,
    userText: input.text,
    userAttachments: [],
    ...(quotes.length > 0 ? { userQuotes: [...quotes] } : {}),
    provider: input.provider,
    modelId: input.modelId,
    thinkingLevel: input.thinkingLevel,
    status: 'running',
    items: [],
    createdAt: now,
  };

  const updatedWorkspace = deps.db.runInTransaction(() => {
    deps.workspaceRepo.updateLastUsed(prep.workspace.id, now);
    deps.sessionRepo.insert(sideSession);
    deps.turnRepo.insertTurn(turn);
    return deps.workspaceRepo.findById(prep.workspace.id)!;
  });

  deps.eventBus.publish({ type: 'workspace_updated', workspace: updatedWorkspace });
  deps.eventBus.publish({ type: 'session_updated', session: sideSession });
  deps.eventBus.publish({ type: 'turn_started', sessionId: sideSessionId, turn });
  publishWorkspacePrepNotices(deps.eventBus, prep);

  deps.startTurnExecution(sideSession, updatedWorkspace, turn, adapter);
  return {
    turn,
    workspace: updatedWorkspace,
    session: sideSession,
    ...(prep.evictedWorkspace ? { evictedWorkspace: prep.evictedWorkspace } : {}),
    ...(prep.fallbackWarning ? { fallbackWarning: prep.fallbackWarning } : {}),
  };
}
