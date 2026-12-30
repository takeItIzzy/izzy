import { useEffect, useRef, useState } from 'react';
import type { Turn, Workspace, WorkspaceDiffStatResponse } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { cn } from '@/lib/utils';

const LIVE_DIFF_THROTTLE_MS = 1500;
const MAX_DIFF_CACHE_ENTRIES = 30;
const diffStatCache = new Map<string, WorkspaceDiffStatResponse>();

export function writeDiffStatCache(workspaceId: string, stat: WorkspaceDiffStatResponse): void {
  if (diffStatCache.has(workspaceId)) {
    diffStatCache.delete(workspaceId);
  }
  diffStatCache.set(workspaceId, stat);
  while (diffStatCache.size > MAX_DIFF_CACHE_ENTRIES) {
    const oldestKey = diffStatCache.keys().next().value;
    if (oldestKey === undefined) break;
    diffStatCache.delete(oldestKey);
  }
}

export function clearWorktreeDiffStatCache(): void {
  diffStatCache.clear();
}

export function getEligibleDiffWorkspaceId(workspace: Workspace | undefined): string | null {
  if (
    workspace &&
    workspace.kind === 'git' &&
    workspace.status === 'active' &&
    workspace.worktreeState === 'active'
  ) {
    return workspace.id;
  }
  return null;
}

export function countCompletedToolCalls(turn: Turn | undefined): number {
  if (!turn) return 0;
  let count = 0;
  for (const item of turn.items) {
    if (item.type === 'tool_call' && item.tool.status !== 'running') {
      count += 1;
    }
  }
  return count;
}

export function useWorktreeDiffStat(
  workspace: Workspace | undefined,
  lastTurn: Turn | undefined,
  options?: { readonly enabled?: boolean; readonly refreshTrigger?: boolean },
): WorkspaceDiffStatResponse | null {
  const enabled = options?.enabled ?? true;
  const eligibleWorkspaceId = getEligibleDiffWorkspaceId(workspace);
  const [entry, setEntry] = useState<{
    workspaceId: string;
    stat: WorkspaceDiffStatResponse;
  } | null>(() => {
    if (!eligibleWorkspaceId) return null;
    const cached = diffStatCache.get(eligibleWorkspaceId);
    return cached ? { workspaceId: eligibleWorkspaceId, stat: cached } : null;
  });
  const reqSeqRef = useRef(0);
  const lastFetchAtRef = useRef(0);
  const prevRefreshRef = useRef(Boolean(options?.refreshTrigger));

  const lastTurnId = lastTurn?.id;
  const lastTurnStatus = lastTurn?.status;
  const lastTurnCompletedAt = lastTurn?.completedAt;
  const completedToolCallCount = countCompletedToolCalls(lastTurn);

  useEffect(() => {
    if (!enabled || !eligibleWorkspaceId) {
      return;
    }

    let cancelled = false;

    const fetchStat = () => {
      const seq = ++reqSeqRef.current;
      lastFetchAtRef.current = Date.now();
      void daemonClient
        .getWorkspaceDiffStat(eligibleWorkspaceId)
        .then((stat) => {
          writeDiffStatCache(eligibleWorkspaceId, stat);
          if (!cancelled && seq === reqSeqRef.current) {
            setEntry({ workspaceId: eligibleWorkspaceId, stat });
          }
        })
        .catch(() => {});
    };

    fetchStat();
    window.addEventListener('focus', fetchStat);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', fetchStat);
    };
  }, [enabled, eligibleWorkspaceId, lastTurnId, lastTurnStatus, lastTurnCompletedAt]);

  useEffect(() => {
    if (
      !enabled ||
      !eligibleWorkspaceId ||
      lastTurnStatus !== 'running' ||
      completedToolCallCount <= 0
    ) {
      return;
    }

    let cancelled = false;

    const fetchStat = () => {
      const seq = ++reqSeqRef.current;
      lastFetchAtRef.current = Date.now();
      void daemonClient
        .getWorkspaceDiffStat(eligibleWorkspaceId)
        .then((stat) => {
          writeDiffStatCache(eligibleWorkspaceId, stat);
          if (!cancelled && seq === reqSeqRef.current) {
            setEntry({ workspaceId: eligibleWorkspaceId, stat });
          }
        })
        .catch(() => {});
    };

    const elapsed = Date.now() - lastFetchAtRef.current;
    if (elapsed >= LIVE_DIFF_THROTTLE_MS) {
      fetchStat();
      return () => {
        cancelled = true;
      };
    }

    const timer = window.setTimeout(fetchStat, LIVE_DIFF_THROTTLE_MS - elapsed);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [enabled, eligibleWorkspaceId, lastTurnId, lastTurnStatus, completedToolCallCount]);

  useEffect(() => {
    const nextTrigger = Boolean(options?.refreshTrigger);
    const transitionedToTrue = nextTrigger && !prevRefreshRef.current;
    prevRefreshRef.current = nextTrigger;
    if (!transitionedToTrue || !eligibleWorkspaceId) {
      return;
    }

    let cancelled = false;
    const seq = ++reqSeqRef.current;
    lastFetchAtRef.current = Date.now();
    void daemonClient
      .getWorkspaceDiffStat(eligibleWorkspaceId)
      .then((stat) => {
        writeDiffStatCache(eligibleWorkspaceId, stat);
        if (!cancelled && seq === reqSeqRef.current) {
          setEntry({ workspaceId: eligibleWorkspaceId, stat });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [options?.refreshTrigger, eligibleWorkspaceId]);

  if (!eligibleWorkspaceId) return null;
  if (entry && entry.workspaceId === eligibleWorkspaceId) return entry.stat;
  return diffStatCache.get(eligibleWorkspaceId) ?? null;
}

export function WorktreeDiffBadge({
  additions,
  deletions,
  className,
}: {
  readonly additions: number;
  readonly deletions: number;
  readonly className?: string;
}) {
  if (additions === 0 && deletions === 0) {
    return null;
  }

  return (
    <div
      data-testid="worktree-diff-badge"
      aria-label={`+${additions} -${deletions}`}
      className={cn(
        'inline-flex select-none items-center gap-1.5 font-mono text-[11.5px] font-medium tabular-nums',
        className,
      )}
    >
      <span className="text-success">+{additions}</span>
      <span className="text-destructive">-{deletions}</span>
    </div>
  );
}
