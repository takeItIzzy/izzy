import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  CancelWorkspaceSetupRequest,
  CancelWorkspaceSetupResponse,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import type { DaemonDatabase } from '../db/database';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkspaceSetupRegistry } from '../worktree/setupRegistry';
import type { WorktreeService } from '../worktree/worktreeService';

/** Coordinates cancelling and rolling back a newly created workspace while provisioning or failed before completion. */
export class WorkspaceSetupService {
  constructor(
    private readonly config: DaemonConfig,
    private readonly db: DaemonDatabase,
    private readonly directoryRepo: DirectoryRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly turnRepo: TurnRepo,
    private readonly worktreeService: WorktreeService,
    private readonly orchestrator: SessionOrchestrator,
    private readonly processPool: ProviderProcessPool,
    private readonly setupRegistry: WorkspaceSetupRegistry,
    private readonly eventBus: EventBus,
    private readonly onWorkspaceDeleted?: (workspaceId: string) => Promise<void>,
  ) {}

  async cancelWorkspaceSetup(
    workspaceId: string,
    opts: CancelWorkspaceSetupRequest = {},
  ): Promise<CancelWorkspaceSetupResponse> {
    const existing = this.workspaceRepo.findById(workspaceId);
    if (!existing) {
      return { cancelled: true, workspaceId };
    }

    const sessions = this.sessionRepo.listByWorkspace(workspaceId);
    const inActiveSetup = this.setupRegistry.has(workspaceId);
    const hasCommittedWork =
      this.turnRepo.hasCommittedWorkInWorkspace(workspaceId) ||
      sessions.some((s) => s.kind !== 'primary');

    if (!inActiveSetup && hasCommittedWork) {
      throw new AppError(
        409,
        'WORKSPACE_SETUP_COMMITTED',
        'Workspace has already completed setup',
      );
    }

    await this.setupRegistry.abort(workspaceId);
    await Promise.all(sessions.map((s) => this.orchestrator.interruptSession(s.id)));
    await Promise.all(sessions.map((s) => this.processPool.evict(s.id)));

    await this.worktreeService.discardWorktree(existing);
    await fs
      .rm(path.join(this.config.attachmentsDir, workspaceId), { recursive: true, force: true })
      .catch(() => {});
    if (existing.kind === 'scratch') {
      await fs.rm(existing.sourcePath, { recursive: true, force: true }).catch(() => {});
    }

    let removedDirectoryId: string | undefined;
    this.db.runInTransaction(() => {
      this.workspaceRepo.deleteById(workspaceId);
      if (
        opts.removeDirectoryId &&
        this.workspaceRepo.countActiveInDirectory(opts.removeDirectoryId) === 0
      ) {
        if (this.directoryRepo.deleteById(opts.removeDirectoryId)) {
          removedDirectoryId = opts.removeDirectoryId;
        }
      }
    });

    this.eventBus.publish({
      type: 'workspace_deleted',
      workspaceId,
      ...(removedDirectoryId ? { removedDirectoryId } : {}),
    });
    if (this.onWorkspaceDeleted) {
      await this.onWorkspaceDeleted(workspaceId).catch(() => {});
    }

    return {
      cancelled: true,
      workspaceId,
      ...(removedDirectoryId ? { removedDirectoryId } : {}),
    };
  }
}
