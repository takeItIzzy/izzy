import { useState } from 'react';
import { AlertTriangle, FileDiff, FolderGit2, GitCommitHorizontal, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useWorkbenchStore, type PendingDirtyLruPrompt } from '@/store/useWorkbenchStore';

/**
 * Always-mounted dialog prompting the user to select a dirty worktree to evict when cap is full.
 */
export function DirtyLruDialog() {
  const pending = useWorkbenchStore((s) => s.pendingDirtyLru);
  const maxWorktrees = useWorkbenchStore((s) => s.maxWorktrees);
  const dismiss = useWorkbenchStore((s) => s.dismissPendingDirtyLru);
  const resolveByEvicting = useWorkbenchStore((s) => s.resolveDirtyLruByEvicting);

  const [prevPending, setPrevPending] = useState<PendingDirtyLruPrompt | null>(pending);
  const [renderedPending, setRenderedPending] = useState<PendingDirtyLruPrompt | null>(pending);
  const [evictingWorkspaceId, setEvictingWorkspaceId] = useState<string | null>(null);

  if (pending !== prevPending) {
    setPrevPending(pending);
    if (pending) {
      setRenderedPending(pending);
    } else {
      setEvictingWorkspaceId(null);
    }
  }

  const candidates = renderedPending?.details.dirtyCandidates ?? [];
  const resolvedMaxWorktrees = renderedPending?.details.maxWorktrees ?? maxWorktrees;
  const isEvicting = evictingWorkspaceId !== null;

  const handleEvict = async (workspaceId: string) => {
    if (evictingWorkspaceId !== null) return;
    setEvictingWorkspaceId(workspaceId);
    try {
      await resolveByEvicting(workspaceId);
    } finally {
      setEvictingWorkspaceId(null);
    }
  };

  return (
    <Dialog
      open={Boolean(pending)}
      onOpenChange={(open) => {
        if (!open && !isEvicting) dismiss();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="gap-0 overflow-hidden overscroll-contain rounded-[24px] border border-border/80 bg-popover/95 p-0 text-foreground shadow-popover backdrop-blur-2xl sm:max-w-[440px]"
      >
        <div className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-32"
            style={{
              background:
                'radial-gradient(ellipse 85% 95% at 14% -10%, color-mix(in srgb, var(--ds-wf-aura-error-c1) 14%, transparent) 0%, color-mix(in srgb, var(--ds-wf-aura-waiting-c2) 6%, transparent) 46%, transparent 78%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 22%, transparent 48%)',
            }}
          />

          <div className="relative z-10 flex flex-col gap-4 px-5 pt-5 pb-5">
            <DialogHeader className="flex flex-col items-start gap-2 text-left">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-[10px] border border-destructive/15 bg-destructive-soft text-destructive"
                >
                  <AlertTriangle className="size-3.5" strokeWidth={2.2} />
                </span>
                <DialogTitle className="text-[15px] leading-snug font-semibold tracking-[-0.015em] text-foreground">
                  Worktree 已达 {resolvedMaxWorktrees} 个上限
                </DialogTitle>
              </div>
              <DialogDescription className="text-[12.5px] leading-[1.6] text-pretty text-muted-foreground">
                所有活跃 Worktree 均存在未提交改动或离头未挂载提交，请选择一个进行清理。
              </DialogDescription>
            </DialogHeader>

            {candidates.length > 0 ? (
              <div
                data-testid="dirty-lru-candidates"
                className="overflow-hidden rounded-[14px] border border-border/80 bg-background/70"
              >
                <div className="flex max-h-60 flex-col divide-y divide-border/55 overflow-y-auto overscroll-contain">
                  {candidates.map((w) => {
                    const filesCount = w.dirtyFiles.length;
                    const commitsCount = w.unreferencedCommits;
                    const isEvictingRow = evictingWorkspaceId === w.workspaceId;

                    return (
                      <Button
                        key={w.workspaceId}
                        type="button"
                        variant="ghost"
                        disabled={isEvicting}
                        aria-busy={isEvictingRow || undefined}
                        onClick={() => void handleEvict(w.workspaceId)}
                        className={cn(
                          'h-auto w-full items-center justify-between gap-3 rounded-none border-0 px-3 py-2.5 text-left font-normal transition-colors hover:bg-card/85 active:translate-y-0',
                          isEvictingRow && 'bg-card/85',
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-start gap-2.5">
                          <FolderGit2
                            className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                          />
                          <span className="flex min-w-0 flex-1 flex-col gap-1">
                            <span
                              title={w.title}
                              className="truncate text-[12.5px] leading-snug font-medium text-foreground"
                            >
                              {w.title}
                            </span>
                            {filesCount > 0 || commitsCount > 0 ? (
                              <span className="flex flex-wrap items-center gap-2.5 font-mono text-[11px] text-muted-foreground tabular-nums">
                                {filesCount > 0 ? (
                                  <span
                                    data-testid="dirty-lru-file-count"
                                    className="inline-flex items-center gap-1"
                                  >
                                    <FileDiff
                                      className="size-3 shrink-0 text-warning-text"
                                      aria-hidden="true"
                                    />
                                    <span>{filesCount} 文件</span>
                                  </span>
                                ) : null}
                                {commitsCount > 0 ? (
                                  <span
                                    data-testid="dirty-lru-commit-count"
                                    className="inline-flex items-center gap-1"
                                  >
                                    <GitCommitHorizontal
                                      className="size-3 shrink-0 text-warning-text"
                                      aria-hidden="true"
                                    />
                                    <span>{commitsCount} 提交</span>
                                  </span>
                                ) : null}
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <span className="inline-flex h-6 shrink-0 items-center gap-1 rounded-lg bg-destructive-soft px-2 text-[11.5px] font-medium text-destructive transition-colors group-hover/button:bg-destructive group-hover/button:text-destructive-foreground">
                          {isEvictingRow ? (
                            <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                          ) : null}
                          <span>强制清理</span>
                        </span>
                      </Button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <DialogFooter className="mx-0 mb-0 flex flex-row justify-end gap-2 rounded-none border-t-0 bg-transparent p-0 pt-1">
              <Button
                type="button"
                variant="secondary"
                disabled={isEvicting}
                onClick={dismiss}
                className="h-9 w-full rounded-xl px-3.5 text-[13px] sm:h-8 sm:w-auto sm:px-3 sm:text-[12.5px]"
              >
                取消
              </Button>
            </DialogFooter>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
