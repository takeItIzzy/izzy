import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from '../http/errors';
import { pruneWorktrees, removeWorktree } from './gitCli';

/**
 * Detaches removed worktree directories via O(1) rename into `<worktreesDir>/.trash`
 * and executes recursive deletion asynchronously so user-facing archive/evict calls
 * return immediately once git worktree metadata is pruned.
 */
export class WorktreeTrashCleaner {
  readonly trashDir: string;
  private readonly pending = new Set<Promise<void>>();

  constructor(worktreesDir: string) {
    this.trashDir = path.join(worktreesDir, '.trash');
  }

  /**
   * Atomically moves `targetPath` out of the worktree directory and prunes git worktree metadata.
   * Returns the staged trash path for background removal, or `null` if no directory needed staging.
   */
  async detachToTrash(repoRoot: string, targetPath: string): Promise<string | null> {
    const exists = await fs
      .stat(targetPath)
      .then(() => true)
      .catch(() => false);

    if (!exists) {
      await pruneWorktrees(repoRoot);
      return null;
    }

    await fs.mkdir(this.trashDir, { recursive: true });
    const trashPath = path.join(
      this.trashDir,
      `${path.basename(targetPath)}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
    );

    try {
      await fs.rename(targetPath, trashPath);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT') {
        await pruneWorktrees(repoRoot);
        return null;
      }
      if (code === 'EXDEV') {
        await removeWorktree(repoRoot, targetPath, true);
        return null;
      }
      throw err;
    }

    await pruneWorktrees(repoRoot);
    return trashPath;
  }

  async detachToTrashOrThrow(
    repoRoot: string,
    targetPath: string,
    fallbackMessage: string,
  ): Promise<string | null> {
    try {
      return await this.detachToTrash(repoRoot, targetPath);
    } catch (err) {
      throw new AppError(
        500,
        'GIT_OPERATION_FAILED',
        err instanceof Error ? err.message : fallbackMessage,
      );
    }
  }

  /**
   * Schedules non-blocking recursive deletion for a detached trash directory.
   */
  scheduleRemoval(trashPath: string | null): void {
    if (!trashPath) return;
    const task = fs
      .rm(trashPath, { recursive: true, force: true })
      .catch((err) => {
        console.warn('[worktree] background trash cleanup failed:', trashPath, err);
      })
      .finally(() => {
        this.pending.delete(task);
      });
    this.pending.add(task);
  }

  /**
   * Sweeps leftover staged directories in `.trash` (e.g. after an abrupt daemon exit).
   */
  async sweepOrphans(): Promise<void> {
    const entries = await fs.readdir(this.trashDir).catch(() => [] as string[]);
    for (const entry of entries) {
      this.scheduleRemoval(path.join(this.trashDir, entry));
    }
    await this.flushPending();
  }

  /**
   * Waits until all currently scheduled background deletions finish.
   */
  async flushPending(): Promise<void> {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending]);
    }
  }
}
