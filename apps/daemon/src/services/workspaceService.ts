import path from 'node:path';
import type {
  CreateWorkspaceRequest,
  CreateWorkspaceResponse,
  PatchWorkspaceRequest,
  PatchWorkspaceResponse,
  WorkDirectory,
  Workspace,
  Session,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import { DirectoryRepo } from '../db/repos/directoryRepo';
import { newShortId } from '../db/repos/id';
import { SessionRepo } from '../db/repos/sessionRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { DirectoryService } from './directoryService';
import type { ModelCatalogService } from './modelCatalogService';

export const DEFAULT_DRAFT_TITLE = '新工作区';
export const DEFAULT_SESSION_TITLE = '新会话';

export class WorkspaceService {
  constructor(
    private readonly config: DaemonConfig,
    private readonly db: DaemonDatabase,
    private readonly directoryRepo: DirectoryRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly directoryService: DirectoryService,
    private readonly eventBus?: EventBus,
    private readonly modelCatalogService?: ModelCatalogService,
  ) {}

  createDraftWorkspace(input: CreateWorkspaceRequest): CreateWorkspaceResponse {
    const boundDir =
      input.directoryId !== undefined && input.directoryId !== null
        ? this.directoryRepo.findById(input.directoryId)
        : null;
    if (input.directoryId && !boundDir) {
      throw new AppError(404, 'NOT_FOUND', `Directory not found: ${input.directoryId}`);
    }

    const now = Date.now();
    const wsId = newShortId('ws');
    const sesId = newShortId('ses');

    const workspace: Workspace = {
      id: wsId,
      directoryId: boundDir ? boundDir.id : null,
      primarySessionId: sesId,
      activeSessionId: sesId,
      title: DEFAULT_DRAFT_TITLE,
      kind: boundDir ? boundDir.kind : 'scratch',
      status: 'active',
      sourcePath: boundDir ? boundDir.path : path.join(this.config.scratchDir, wsId),
      repoRoot: boundDir?.repoRoot,
      defaultRef: boundDir?.defaultRef,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: now,
      createdAt: now,
    };

    const catalogModels = this.modelCatalogService?.getCachedCatalog().models ?? [];
    const defaultModel = input.modelId
      ? undefined
      : input.provider
        ? catalogModels.find((m) => m.provider === input.provider)
        : (catalogModels.find((m) => m.provider === 'codex') ?? catalogModels[0]);
    const resolvedProvider = input.provider ?? defaultModel?.provider ?? 'codex';
    const resolvedModelId =
      input.modelId ??
      defaultModel?.id ??
      (resolvedProvider === 'antigravity' ? 'gemini-2.5-pro' : 'gpt-5.4');
    const resolvedThinking = input.thinkingLevel ?? defaultModel?.defaultThinking ?? 'high';

    const session: Session = {
      id: sesId,
      workspaceId: wsId,
      kind: 'primary',
      title: DEFAULT_SESSION_TITLE,
      provider: resolvedProvider,
      providerLocked: false,
      modelId: resolvedModelId,
      thinkingLevel: resolvedThinking,
      status: 'idle',
      turnCount: 0,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    this.db.runInTransaction(() => {
      this.workspaceRepo.insert(workspace);
      this.sessionRepo.insert(session);
    });

    this.eventBus?.publish({ type: 'workspace_updated', workspace });
    this.eventBus?.publish({ type: 'session_updated', session });
    return { workspace, session };
  }

  async patchWorkspace(id: string, input: PatchWorkspaceRequest): Promise<PatchWorkspaceResponse> {
    const existing = this.workspaceRepo.findById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${id}`);
    }
    if (existing.status === 'archived') {
      throw new AppError(409, 'WORKSPACE_ARCHIVED', 'Cannot modify an archived workspace');
    }

    let updatedDirectory: WorkDirectory | undefined;

    if (input.target) {
      if (this.sessionRepo.hasAnyTurnsInWorkspace(id)) {
        throw new AppError(
          409,
          'WORKSPACE_DRAFT_LOCKED',
          'Workspace directory target is locked after the first message',
        );
      }

      const now = Date.now();
      if (input.target.kind === 'scratch') {
        this.workspaceRepo.updateDraftTarget(id, {
          directoryId: null,
          kind: 'scratch',
          sourcePath: path.join(this.config.scratchDir, id),
          lastUsedAt: now,
        });
      } else {
        const dir =
          input.target.kind === 'directory'
            ? this.directoryRepo.findById(input.target.directoryId)
            : await this.directoryService.addDirectory(input.target.path);
        if (!dir) {
          throw new AppError(404, 'NOT_FOUND', 'Target directory not found');
        }
        updatedDirectory = dir;
        this.workspaceRepo.updateDraftTarget(id, {
          directoryId: dir.id,
          kind: dir.kind,
          sourcePath: dir.path,
          repoRoot: dir.repoRoot,
          defaultRef: dir.defaultRef,
          lastUsedAt: now,
        });
      }
    }

    if (input.title !== undefined) {
      const trimmed = input.title.trim();
      if (!trimmed) {
        throw new AppError(400, 'VALIDATION_ERROR', 'Workspace title cannot be blank');
      }
      this.workspaceRepo.rename(id, trimmed);
    }

    if (input.activeSessionId !== undefined) {
      if (input.activeSessionId !== null) {
        const targetSession = this.sessionRepo.findById(input.activeSessionId);
        if (!targetSession) {
          throw new AppError(404, 'NOT_FOUND', `Session not found: ${input.activeSessionId}`);
        }
        if (targetSession.workspaceId !== id || targetSession.kind === 'side') {
          throw new AppError(
            400,
            'VALIDATION_ERROR',
            'activeSessionId must belong to the workspace as a primary or workflow node session',
          );
        }
        if (targetSession.closedAt !== undefined) {
          throw new AppError(
            409,
            'VALIDATION_ERROR',
            'Cannot activate a closed session tab without reopening it',
          );
        }
      }
      this.workspaceRepo.setActiveSessionId(id, input.activeSessionId);
    }

    const latest = this.workspaceRepo.findById(id)!;
    this.eventBus?.publish({ type: 'workspace_updated', workspace: latest });
    return { workspace: latest, ...(updatedDirectory ? { directory: updatedDirectory } : {}) };
  }
}
