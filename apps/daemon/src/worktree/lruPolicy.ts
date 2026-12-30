import fs from 'node:fs/promises';
import type { DirtyLruCandidate, Workspace } from '@izzy/shared';
import { AppError } from '../http/errors';
import { getDirtySummary } from './gitCli';

export const MAX_WORKTREES = 15;

export type LruPickResult =
  | { readonly kind: 'clean'; readonly workspace: Workspace }
  | { readonly kind: 'blocked'; readonly dirtyCandidates: DirtyLruCandidate[] }
  | { readonly kind: 'none_eligible' };

export async function pickCleanLruVictim(opts: {
  activeWorktrees: readonly Workspace[];
  runningWorkspaceIds: ReadonlySet<string>;
  excludeWorkspaceId: string;
}): Promise<LruPickResult> {
  const dirtyCandidates: DirtyLruCandidate[] = [];

  for (const candidate of opts.activeWorktrees) {
    if (candidate.id === opts.excludeWorkspaceId) continue;
    if (opts.runningWorkspaceIds.has(candidate.id)) continue;

    if (!candidate.worktreePath) {
      return { kind: 'clean', workspace: candidate };
    }

    const exists = await fs
      .stat(candidate.worktreePath)
      .then((s) => s.isDirectory())
      .catch(() => false);
    if (!exists) {
      return { kind: 'clean', workspace: candidate };
    }

    const summary = await getDirtySummary(candidate.worktreePath, {
      repoRoot: candidate.repoRoot ?? candidate.sourcePath,
      defaultRef: candidate.defaultRef,
    });
    if (!summary.isDirty) {
      return { kind: 'clean', workspace: candidate };
    }

    dirtyCandidates.push({
      workspaceId: candidate.id,
      title: candidate.title,
      lastUsedAt: candidate.lastUsedAt,
      dirtyFiles: summary.dirtyFiles,
      unreferencedCommits: summary.unreferencedCommits,
    });
  }

  if (dirtyCandidates.length > 0) {
    return { kind: 'blocked', dirtyCandidates };
  }
  return { kind: 'none_eligible' };
}

export async function selectLruVictimOrThrow(opts: {
  activeWorktrees: readonly Workspace[];
  runningWorkspaceIds: ReadonlySet<string>;
  excludeWorkspaceId: string;
  forceEvictWorkspaceId?: string;
}): Promise<Workspace> {
  if (opts.forceEvictWorkspaceId) {
    const victim = opts.activeWorktrees.find((w) => w.id === opts.forceEvictWorkspaceId);
    if (!victim || victim.id === opts.excludeWorkspaceId) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Invalid forceEvictWorkspaceId target');
    }
    if (opts.runningWorkspaceIds.has(victim.id)) {
      throw new AppError(
        409,
        'SESSION_ALREADY_RUNNING',
        'Cannot evict a workspace with an active running session',
      );
    }
    return victim;
  }

  const picked = await pickCleanLruVictim(opts);
  if (picked.kind === 'clean') {
    return picked.workspace;
  }
  throw new AppError(
    409,
    'WORKTREE_LRU_DIRTY_BLOCKED',
    picked.kind === 'blocked'
      ? 'All LRU worktree candidates contain unsaved changes or unreferenced commits'
      : 'No eligible worktree available to evict while all slots are active',
    {
      maxWorktrees: MAX_WORKTREES,
      dirtyCandidates: picked.kind === 'blocked' ? picked.dirtyCandidates : [],
    },
  );
}
