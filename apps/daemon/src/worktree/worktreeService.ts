import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ActivateWorkspaceResponse,
  ArchiveWorkspaceResponse,
  EvictedWorkspaceRef,
  UnarchiveWorkspaceResponse,
  WorkDirectory,
  Workspace,
  WorkspaceDiffStatResponse,
} from '@izzy/shared';
import type { DaemonConfig } from '../config';
import { SessionRepo } from '../db/repos/sessionRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { DirectoryService } from '../services/directoryService';
import { AsyncLock } from './asyncLock';
import {
  addDetachedWorktree,
  commitExists,
  getDirtySummary,
  getHeadCommit,
  getWorktreeDiffStat,
  resolveDefaultRef,
} from './gitCli';
import { MAX_WORKTREES, selectLruVictimOrThrow } from './lruPolicy';
import { throwIfSetupAborted, type SetupProgressReporter } from './setupRegistry';
import { WorktreeTrashCleaner } from './worktreeTrash';

export interface EnsureWorktreeOptions {
  readonly forceEvictWorkspaceId?: string;
  readonly signal?: AbortSignal;
  readonly onProgress?: SetupProgressReporter;
}

export interface EnsureWorktreeResult {
  readonly workspace: Workspace;
  readonly evictedWorkspace?: EvictedWorkspaceRef;
  readonly fallbackWarning?: string;
}

export interface ArchiveHooks {
  readonly before?: (workspaceId: string) => Promise<void>;
  readonly after?: (workspaceId: string) => Promise<void>;
}

export class WorktreeService {
  private readonly lock = new AsyncLock();
  private readonly trashCleaner: WorktreeTrashCleaner;
  private archiveHooks: ArchiveHooks = {};

  constructor(
    private readonly config: DaemonConfig,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly sessionRepo: SessionRepo,
    private readonly directoryService: DirectoryService,
    private readonly eventBus: EventBus,
  ) {
    this.trashCleaner = new WorktreeTrashCleaner(config.worktreesDir);
  }

  setArchiveHooks(hooks: ArchiveHooks): void {
    this.archiveHooks = hooks;
  }

  sweepTrash(): Promise<void> {
    return this.trashCleaner.sweepOrphans();
  }

  flushPendingRemovals(): Promise<void> {
    return this.trashCleaner.flushPending();
  }

  private isExistingDir(dirPath: string): Promise<boolean> {
    return fs
      .stat(dirPath)
      .then((s) => s.isDirectory())
      .catch(() => false);
  }

  private async detachToTrashBestEffort(repoRoot: string, wtPath: string): Promise<void> {
    const trashPath = await this.trashCleaner.detachToTrash(repoRoot, wtPath).catch(() => null);
    this.trashCleaner.scheduleRemoval(trashPath);
  }

  async discardWorktree(workspace: Workspace): Promise<void> {
    if (workspace.kind !== 'git') return;
    await this.lock.runExclusive(async () => {
      const wtPath = workspace.worktreePath ?? path.join(this.config.worktreesDir, workspace.id);
      if (!(await this.isExistingDir(wtPath))) return;
      await this.detachToTrashBestEffort(workspace.repoRoot ?? workspace.sourcePath, wtPath);
    });
  }

  async ensureActiveWorktree(
    workspace: Workspace,
    forceOrOpts?: string | EnsureWorktreeOptions,
  ): Promise<EnsureWorktreeResult> {
    const opts: EnsureWorktreeOptions =
      typeof forceOrOpts === 'string' ? { forceEvictWorkspaceId: forceOrOpts } : (forceOrOpts ?? {});
    throwIfSetupAborted(opts.signal);
    if (workspace.kind !== 'git') {
      return { workspace };
    }
    if (
      workspace.worktreeState === 'active' &&
      workspace.worktreePath &&
      (await this.isExistingDir(workspace.worktreePath))
    ) {
      return { workspace };
    }

    return this.lock.runExclusive(async () => {
      throwIfSetupAborted(opts.signal);
      const fresh = this.requireWorkspace(workspace.id);
      if (
        fresh.worktreeState === 'active' &&
        fresh.worktreePath &&
        (await this.isExistingDir(fresh.worktreePath))
      ) {
        return { workspace: fresh };
      }
      return this.allocateWorktreeUnlocked(fresh, {
        forceEvictWorkspaceId: opts.forceEvictWorkspaceId,
        signal: opts.signal,
        onProgress: opts.onProgress,
        targetStatus: 'active',
        archivedAt: null,
      });
    });
  }

  async activateWorkspace(
    workspaceId: string,
    forceEvictWorkspaceId?: string,
  ): Promise<ActivateWorkspaceResponse> {
    const existing = this.requireWorkspace(workspaceId);
    if (existing.status === 'archived') {
      this.workspaceRepo.updateLastUsed(workspaceId, Date.now());
      return { workspace: this.requireWorkspace(workspaceId) };
    }

    if (existing.kind === 'git' && existing.worktreeState === 'evicted') {
      return this.lock.runExclusive(async () => {
        const latest = this.requireWorkspace(workspaceId);
        if (latest.worktreeState !== 'evicted') {
          this.workspaceRepo.updateLastUsed(workspaceId, Date.now());
          return { workspace: this.requireWorkspace(workspaceId) };
        }
        return this.allocateWorktreeUnlocked(latest, {
          forceEvictWorkspaceId,
          targetStatus: 'active',
          archivedAt: null,
        });
      });
    }

    this.workspaceRepo.updateLastUsed(workspaceId, Date.now());
    return { workspace: this.requireWorkspace(workspaceId) };
  }

  async archiveWorkspace(
    workspaceId: string,
    forceDiscardDirty = false,
  ): Promise<ArchiveWorkspaceResponse> {
    return this.lock.runExclusive(async () => {
      const existing = this.requireWorkspace(workspaceId);
      if (existing.status === 'archived') {
        return { workspace: existing };
      }

      if (this.hasRunningSession(workspaceId)) {
        throw new AppError(
          409,
          'SESSION_ALREADY_RUNNING',
          'Cannot archive workspace while a session is running',
        );
      }

      let recordedHead = existing.headCommitSha;
      let pendingTrashPath: string | null = null;
      const hasWorktreeDir =
        existing.kind === 'git' &&
        existing.worktreeState === 'active' &&
        Boolean(existing.worktreePath) &&
        (await this.isExistingDir(existing.worktreePath!));

      if (hasWorktreeDir) {
        const wtPath = existing.worktreePath!;
        if (forceDiscardDirty) {
          recordedHead = (await getHeadCommit(wtPath)) ?? recordedHead;
        } else {
          const summary = await getDirtySummary(wtPath, { repoRoot: existing.repoRoot ?? existing.sourcePath, defaultRef: existing.defaultRef });
          recordedHead = summary.headCommitSha ?? recordedHead;
          if (summary.isDirty) {
            const refreshed = this.workspaceRepo.updateWorktreeMeta(workspaceId, {
              dirtyFilesCount: summary.dirtyFiles.length,
              unreferencedCommits: summary.unreferencedCommits,
              headCommitSha: recordedHead ?? null,
            });
            if (refreshed) {
              this.eventBus.publish({ type: 'workspace_updated', workspace: refreshed });
            }
            throw new AppError(409, 'WORKTREE_ARCHIVE_DIRTY', 'Worktree has unsaved changes', {
              workspaceId,
              dirtyFiles: summary.dirtyFiles,
              unreferencedCommits: summary.unreferencedCommits,
            });
          }
        }
        await this.archiveHooks.before?.(workspaceId);
        pendingTrashPath = await this.trashCleaner.detachToTrashOrThrow(
          existing.repoRoot ?? existing.sourcePath,
          wtPath,
          'Failed to remove git worktree on archive',
        );
      } else {
        await this.archiveHooks.before?.(workspaceId);
      }

      const now = Date.now();
      const nextWorktreeState =
        existing.kind === 'git' && existing.worktreeState !== 'none' ? 'cleaned' : 'none';
      const updated = this.workspaceRepo.updateWorktreeMeta(workspaceId, {
        status: 'archived', archivedAt: now, worktreeState: nextWorktreeState,
        worktreePath: null, headCommitSha: recordedHead ?? null,
        dirtyFilesCount: 0, unreferencedCommits: 0,
      })!;
      this.sessionRepo.markWorkspaceRead(workspaceId);
      this.eventBus.publish({ type: 'workspace_updated', workspace: updated });
      this.trashCleaner.scheduleRemoval(pendingTrashPath);
      await this.archiveHooks.after?.(workspaceId).catch(() => {});
      return { workspace: updated };
    });
  }

  async unarchiveWorkspace(
    workspaceId: string,
    forceEvictWorkspaceId?: string,
  ): Promise<UnarchiveWorkspaceResponse> {
    return this.lock.runExclusive(async () => {
      const existing = this.requireWorkspace(workspaceId);
      if (existing.status !== 'archived') {
        return { workspace: existing };
      }

      let restoredDirectory: WorkDirectory | undefined;
      let targetDirectoryId = existing.directoryId;

      if (existing.kind !== 'scratch' && existing.directoryId === null) {
        const dir = await this.directoryService.addDirectory(existing.sourcePath);
        restoredDirectory = dir;
        targetDirectoryId = dir.id;
      }

      const shouldRestoreWorktree =
        existing.kind === 'git' &&
        (existing.worktreeState === 'cleaned' ||
          existing.worktreeState === 'evicted' ||
          Boolean(existing.headCommitSha) ||
          this.sessionRepo.hasAnyTurnsInWorkspace(workspaceId));

      if (shouldRestoreWorktree) {
        const hydratedInput: Workspace = {
          ...existing,
          directoryId: targetDirectoryId,
        };
        const result = await this.allocateWorktreeUnlocked(hydratedInput, {
          forceEvictWorkspaceId,
          targetStatus: 'active',
          archivedAt: null,
          directoryIdOverride: targetDirectoryId,
        });
        return {
          workspace: result.workspace,
          ...(restoredDirectory ? { directory: restoredDirectory } : {}),
          ...(result.evictedWorkspace ? { evictedWorkspace: result.evictedWorkspace } : {}),
          ...(result.fallbackWarning ? { fallbackWarning: result.fallbackWarning } : {}),
        };
      }

      const updated = this.workspaceRepo.updateWorktreeMeta(workspaceId, {
        status: 'active',
        archivedAt: null,
        directoryId: targetDirectoryId,
        lastUsedAt: Date.now(),
      })!;
      this.eventBus.publish({ type: 'workspace_updated', workspace: updated });
      return {
        workspace: updated,
        ...(restoredDirectory ? { directory: restoredDirectory } : {}),
      };
    });
  }

  async refreshPostTurnDirtySummary(workspace: Workspace): Promise<{ gitHeadAfter?: string }> {
    if (
      workspace.kind !== 'git' ||
      workspace.worktreeState !== 'active' ||
      !workspace.worktreePath ||
      !(await this.isExistingDir(workspace.worktreePath))
    ) {
      return {};
    }

    const summary = await getDirtySummary(workspace.worktreePath, { repoRoot: workspace.repoRoot ?? workspace.sourcePath, defaultRef: workspace.defaultRef });
    const updated = this.workspaceRepo.updateWorktreeMeta(workspace.id, {
      dirtyFilesCount: summary.dirtyFiles.length,
      unreferencedCommits: summary.unreferencedCommits,
      headCommitSha: summary.headCommitSha ?? null,
    });
    if (updated) {
      this.eventBus.publish({ type: 'workspace_updated', workspace: updated });
    }
    return { gitHeadAfter: summary.headCommitSha };
  }

  async getWorkspaceDiffStat(workspaceId: string): Promise<WorkspaceDiffStatResponse> {
    const workspace = this.requireWorkspace(workspaceId);
    if (
      workspace.kind !== 'git' ||
      workspace.worktreeState !== 'active' ||
      !workspace.worktreePath ||
      !(await this.isExistingDir(workspace.worktreePath))
    ) {
      return { available: false, additions: 0, deletions: 0 };
    }

    const repoRoot = workspace.repoRoot ?? workspace.sourcePath;
    const baseRef = workspace.defaultRef ?? (await resolveDefaultRef(repoRoot));
    const stat = await getWorktreeDiffStat(workspace.worktreePath, baseRef).catch(() => null);
    if (!stat) {
      return { available: false, additions: 0, deletions: 0 };
    }
    return { available: true, additions: stat.additions, deletions: stat.deletions };
  }

  private async allocateWorktreeUnlocked(
    workspace: Workspace,
    opts: {
      forceEvictWorkspaceId?: string;
      signal?: AbortSignal;
      onProgress?: SetupProgressReporter;
      targetStatus: 'active';
      archivedAt: null;
      directoryIdOverride?: string | null;
    },
  ): Promise<EnsureWorktreeResult> {
    throwIfSetupAborted(opts.signal);
    const repoRoot = workspace.repoRoot ?? workspace.sourcePath;
    const atCapacity = this.workspaceRepo.countActiveWorktrees() >= MAX_WORKTREES;
    if (atCapacity) {
      opts.onProgress?.({ stage: 'lru_evict', status: 'running' });
    }
    let evictedWorkspace: EvictedWorkspaceRef | undefined;
    try {
      evictedWorkspace = await this.evictIfAtCapacityUnlocked(
        workspace.id,
        opts.forceEvictWorkspaceId,
      );
    } catch (err) {
      if (atCapacity && !opts.signal?.aborted) {
        opts.onProgress?.({
          stage: 'lru_evict',
          status: 'error',
          errorCode: err instanceof AppError ? err.code : 'GIT_OPERATION_FAILED',
          errorMessage: err instanceof Error ? err.message : 'Failed to evict worktree',
        });
      }
      throw err;
    }
    if (evictedWorkspace) {
      opts.onProgress?.({ stage: 'lru_evict', status: 'done', detail: evictedWorkspace.title });
    }

    throwIfSetupAborted(opts.signal);
    let ref = workspace.defaultRef ?? (await resolveDefaultRef(repoRoot));
    let fallbackWarning: string | undefined;

    if (workspace.headCommitSha) {
      if (await commitExists(repoRoot, workspace.headCommitSha)) {
        ref = workspace.headCommitSha;
      } else {
        fallbackWarning = '原 worktree 提交已被 Git 清理，已从默认分支重新检出';
      }
    }

    throwIfSetupAborted(opts.signal);
    const worktreePath = path.join(this.config.worktreesDir, workspace.id);
    await this.detachToTrashBestEffort(repoRoot, worktreePath);

    opts.onProgress?.({ stage: 'worktree_create', status: 'running', detail: ref });
    let checkedOutHead: string | undefined;
    try {
      checkedOutHead = await addDetachedWorktree(repoRoot, worktreePath, ref, opts.signal);
    } catch (err) {
      if (opts.signal?.aborted) {
        await this.detachToTrashBestEffort(repoRoot, worktreePath);
        throwIfSetupAborted(opts.signal);
      }
      const message = err instanceof Error ? err.message : 'Failed to create detached git worktree';
      opts.onProgress?.({
        stage: 'worktree_create',
        status: 'error',
        errorCode: 'GIT_OPERATION_FAILED',
        errorMessage: message,
      });
      throw new AppError(500, 'GIT_OPERATION_FAILED', message);
    }
    if (opts.signal?.aborted) {
      await this.detachToTrashBestEffort(repoRoot, worktreePath);
      throwIfSetupAborted(opts.signal);
    }
    opts.onProgress?.({ stage: 'worktree_create', status: 'done', detail: worktreePath });

    const now = Date.now();
    const updated = this.workspaceRepo.updateWorktreeMeta(workspace.id, {
      status: opts.targetStatus,
      archivedAt: opts.archivedAt,
      directoryId: opts.directoryIdOverride,
      worktreePath,
      worktreeState: 'active',
      headCommitSha: checkedOutHead ?? null,
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: now,
    })!;

    this.eventBus.publish({ type: 'workspace_updated', workspace: updated });
    return {
      workspace: updated,
      ...(evictedWorkspace ? { evictedWorkspace } : {}),
      ...(fallbackWarning ? { fallbackWarning } : {}),
    };
  }

  private async evictIfAtCapacityUnlocked(
    excludeWorkspaceId: string,
    forceEvictWorkspaceId?: string,
  ): Promise<EvictedWorkspaceRef | undefined> {
    if (this.workspaceRepo.countActiveWorktrees() < MAX_WORKTREES) {
      return undefined;
    }

    const victim = await selectLruVictimOrThrow({
      activeWorktrees: this.workspaceRepo.listActiveWorktreesOrderedLru(),
      runningWorkspaceIds: this.collectRunningWorkspaceIds(),
      excludeWorkspaceId,
      forceEvictWorkspaceId,
    });

    const repoRoot = victim.repoRoot ?? victim.sourcePath;
    let savedHead = victim.headCommitSha;
    let evictedTrash: string | null = null;
    if (victim.worktreePath) {
      savedHead = (await getHeadCommit(victim.worktreePath).catch(() => undefined)) ?? savedHead;
      evictedTrash = await this.trashCleaner.detachToTrashOrThrow(
        repoRoot,
        victim.worktreePath,
        'Failed to evict LRU git worktree',
      );
    }

    const evicted = this.workspaceRepo.updateWorktreeMeta(victim.id, {
      worktreePath: null,
      worktreeState: 'evicted',
      headCommitSha: savedHead ?? null,
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
    });
    if (evicted) {
      this.eventBus.publish({ type: 'workspace_updated', workspace: evicted });
    }
    this.trashCleaner.scheduleRemoval(evictedTrash);

    return { id: victim.id, title: victim.title };
  }

  private collectRunningWorkspaceIds(): Set<string> {
    return new Set(this.sessionRepo.listAll().filter((s) => s.status === 'running').map((s) => s.workspaceId));
  }

  private hasRunningSession(workspaceId: string): boolean {
    return this.sessionRepo.listByWorkspace(workspaceId).some((s) => s.status === 'running');
  }

  private requireWorkspace(workspaceId: string): Workspace {
    const ws = this.workspaceRepo.findById(workspaceId);
    if (!ws) {
      throw new AppError(404, 'NOT_FOUND', `Workspace not found: ${workspaceId}`);
    }
    return ws;
  }
}
