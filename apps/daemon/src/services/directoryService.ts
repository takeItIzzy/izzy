import type { WorkDirectory } from '@izzy/shared';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import { DirectoryRepo } from '../db/repos/directoryRepo';
import { newShortId } from '../db/repos/id';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { inspectDirectory } from '../worktree/gitCli';

export class DirectoryService {
  constructor(
    private readonly directoryRepo: DirectoryRepo,
    private readonly workspaceRepo: WorkspaceRepo,
    private readonly eventBus?: EventBus,
  ) {}

  listAll(): WorkDirectory[] {
    return this.directoryRepo.listAll();
  }

  async addDirectory(rawPath: string): Promise<WorkDirectory> {
    let inspected;
    try {
      inspected = await inspectDirectory(rawPath);
    } catch (err) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : `Invalid directory path: ${rawPath}`,
      );
    }

    const existing = this.directoryRepo.findByPath(inspected.path);
    if (existing) {
      return existing;
    }

    const directory: WorkDirectory = {
      id: newShortId('dir'),
      name: inspected.name,
      path: inspected.path,
      kind: inspected.kind,
      repoRoot: inspected.repoRoot,
      defaultRef: inspected.defaultRef,
      collapsed: false,
      createdAt: Date.now(),
    };
    const inserted = this.directoryRepo.insert(directory);
    this.eventBus?.publish({ type: 'directory_upserted', directory: inserted });
    return inserted;
  }

  setCollapsed(id: string, collapsed: boolean): WorkDirectory {
    const updated = this.directoryRepo.setCollapsed(id, collapsed);
    if (!updated) {
      throw new AppError(404, 'NOT_FOUND', `Directory not found: ${id}`);
    }
    return updated;
  }

  removeDirectory(id: string): void {
    const existing = this.directoryRepo.findById(id);
    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Directory not found: ${id}`);
    }

    const activeCount = this.workspaceRepo.countActiveInDirectory(id);
    if (activeCount > 0) {
      throw new AppError(
        409,
        'DIRECTORY_HAS_ACTIVE_WORKSPACES',
        `Cannot remove directory with ${activeCount} active workspace(s)`,
      );
    }

    if (this.directoryRepo.deleteById(id)) {
      this.eventBus?.publish({ type: 'directory_deleted', directoryId: id });
    }
  }
}
