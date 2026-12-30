import { useState } from 'react';
import type { DirtyArchiveConflictDetails, DirtyFileStatus } from '@izzy/shared';
import { AlertTriangle, FolderGit2, GitCommitHorizontal, Loader2 } from 'lucide-react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

const DIRTY_STATUS_META: Record<
  DirtyFileStatus,
  { readonly code: string; readonly badgeClass: string }
> = {
  modified: { code: 'M', badgeClass: 'bg-warning-soft text-warning-text' },
  added: { code: 'A', badgeClass: 'bg-success-soft text-success' },
  deleted: { code: 'D', badgeClass: 'bg-destructive-soft text-destructive' },
  renamed: { code: 'R', badgeClass: 'bg-info-soft text-info' },
  untracked: { code: 'U', badgeClass: 'bg-secondary text-secondary-foreground' },
};

function splitFilePath(filePath: string): { fileName: string; dirPath: string } {
  const idx = filePath.lastIndexOf('/');
  if (idx <= 0) {
    return { fileName: filePath, dirPath: '' };
  }
  return {
    fileName: filePath.slice(idx + 1),
    dirPath: filePath.slice(0, idx),
  };
}

/**
 * Always-mounted confirmation dialog when archiving a dirty git worktree.
 */
export function DirtyArchiveDialog() {
  const conflict = useWorkbenchStore((s) => s.dirtyArchiveConflict);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const archivingWorkspaceIds = useWorkbenchStore((s) => s.archivingWorkspaceIds);
  const cancelDirtyArchive = useWorkbenchStore((s) => s.cancelDirtyArchive);
  const requestArchiveWorkspace = useWorkbenchStore((s) => s.requestArchiveWorkspace);

  const [prevConflict, setPrevConflict] = useState<DirtyArchiveConflictDetails | null>(conflict);
  const [renderedConflict, setRenderedConflict] = useState<DirtyArchiveConflictDetails | null>(
    conflict,
  );

  if (conflict !== prevConflict) {
    setPrevConflict(conflict);
    if (conflict) {
      setRenderedConflict(conflict);
    }
  }

  const targetWs = renderedConflict ? workspacesById[renderedConflict.workspaceId] : undefined;
  const isArchiving = renderedConflict
    ? Boolean(archivingWorkspaceIds[renderedConflict.workspaceId])
    : false;
  const workspaceTitle = targetWs?.title ?? '工作区';
  const dirtyFiles = renderedConflict?.dirtyFiles ?? [];
  const unreferencedCommits = renderedConflict?.unreferencedCommits ?? 0;
  const hasDirtyFiles = dirtyFiles.length > 0;
  const hasUnreferencedCommits = unreferencedCommits > 0;
  const hasChanges = hasDirtyFiles || hasUnreferencedCommits;

  return (
    <AlertDialog
      open={Boolean(conflict)}
      onOpenChange={(open) => {
        if (!open) cancelDirtyArchive();
      }}
    >
      <AlertDialogContent className="gap-0 overflow-hidden overscroll-contain rounded-[24px] border border-border/80 bg-popover/95 p-0 text-foreground shadow-popover backdrop-blur-2xl data-[size=default]:max-w-[calc(100vw-2rem)] data-[size=default]:sm:max-w-[420px]">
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
            <AlertDialogHeader className="flex flex-col items-start gap-2 text-left sm:place-items-start">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex size-7 shrink-0 items-center justify-center rounded-[10px] border border-destructive/15 bg-destructive-soft text-destructive"
                >
                  <AlertTriangle className="size-3.5" strokeWidth={2.2} />
                </span>
                <AlertDialogTitle className="text-[15px] leading-snug font-semibold tracking-[-0.015em] text-foreground">
                  Worktree 存在未提交改动
                </AlertDialogTitle>
              </div>
              <AlertDialogDescription className="text-[12.5px] leading-[1.6] text-pretty text-muted-foreground">
                归档将清理 Worktree 并丢弃以下改动，历史消息与产物会保留。
              </AlertDialogDescription>
            </AlertDialogHeader>

            {renderedConflict ? (
              <div
                data-testid="dirty-archive-summary"
                className="overflow-hidden rounded-[14px] border border-border/80 bg-background/70"
              >
                <div
                  className={cn(
                    'flex items-center gap-2 bg-card/70 px-3 py-2',
                    hasChanges && 'border-b border-border/65',
                  )}
                >
                  <FolderGit2
                    className="size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span
                    title={workspaceTitle}
                    className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground"
                  >
                    {workspaceTitle}
                  </span>
                </div>

                {hasUnreferencedCommits ? (
                  <div
                    data-testid="dirty-archive-commits"
                    className={cn(
                      'flex items-center gap-2 px-3 py-2 text-[12px]',
                      hasDirtyFiles && 'border-b border-border/65',
                    )}
                  >
                    <GitCommitHorizontal
                      className="size-3.5 shrink-0 text-warning-text"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 text-foreground">
                      包含{' '}
                      <span className="font-mono font-semibold text-warning-text tabular-nums">
                        {unreferencedCommits}
                      </span>{' '}
                      个离头未挂载提交
                    </span>
                  </div>
                ) : null}

                {hasDirtyFiles ? (
                  <div
                    data-testid="dirty-archive-files"
                    className="flex max-h-40 flex-col divide-y divide-border/45 overflow-y-auto overscroll-contain font-mono text-[11.5px]"
                  >
                    {dirtyFiles.map((f) => {
                      const meta = DIRTY_STATUS_META[f.status];
                      const { fileName, dirPath } = splitFilePath(f.path);
                      return (
                        <div
                          key={f.path}
                          title={f.path}
                          className="flex items-center gap-2 px-3 py-1.5"
                        >
                          <span
                            aria-label={f.status}
                            title={f.status}
                            className={cn(
                              'inline-flex size-4 shrink-0 items-center justify-center rounded-[5px] text-[10px] font-semibold',
                              meta.badgeClass,
                            )}
                          >
                            {meta.code}
                          </span>
                          <span
                            className={cn(
                              'min-w-0 truncate font-medium text-foreground',
                              dirPath ? 'max-w-[68%]' : 'flex-1',
                            )}
                          >
                            {fileName}
                          </span>
                          {dirPath ? (
                            <span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground">
                              {dirPath}
                            </span>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            <AlertDialogFooter className="mx-0 mb-0 grid grid-cols-2 gap-2 rounded-none border-t-0 bg-transparent p-0 pt-1 sm:flex sm:flex-row sm:justify-end">
              <AlertDialogCancel
                variant="secondary"
                disabled={isArchiving}
                onClick={cancelDirtyArchive}
                className="h-9 rounded-xl px-3.5 text-[13px] sm:h-8 sm:px-3 sm:text-[12.5px]"
              >
                取消
              </AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                disabled={isArchiving}
                aria-busy={isArchiving || undefined}
                onClick={() => {
                  if (renderedConflict) {
                    void requestArchiveWorkspace(renderedConflict.workspaceId, true);
                  }
                }}
                className="h-9 rounded-xl px-3.5 text-[13px] shadow-xs sm:h-8 sm:px-3 sm:text-[12.5px]"
              >
                {isArchiving ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                ) : null}
                <span>丢弃并归档</span>
              </AlertDialogAction>
            </AlertDialogFooter>
          </div>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
