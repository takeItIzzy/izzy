import {
  Check,
  ChevronRight,
  Folder,
  FolderGit2,
  FolderOpen,
  Search,
  TerminalSquare,
} from 'lucide-react';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  clearDirectoryBrowseCache,
  resolveHostDirectoryBrowseState,
  useHostDirectoryBrowser,
} from '@/features/workspaces/useHostDirectoryBrowser';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export { clearDirectoryBrowseCache };
export const resolveMobileDirectoryBrowseState = resolveHostDirectoryBrowseState;

export interface MobileDirectoryBrowserSheetProps {
  readonly open: boolean;
  readonly prefetch?: boolean;
  readonly selectedDirectoryId?: string | null;
  readonly hasPendingPath?: boolean;
  readonly onClose: () => void;
  readonly onSelectExistingDirectory: (directoryId: string) => void;
  readonly onSelectScratch: () => void;
  readonly onSelectHostPath: (absPath: string) => void;
}

export function MobileDirectoryBrowserSheet({
  open,
  prefetch = false,
  selectedDirectoryId,
  hasPendingPath = false,
  onClose,
  onSelectExistingDirectory,
  onSelectScratch,
  onSelectHostPath,
}: MobileDirectoryBrowserSheetProps) {
  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const { query, setQuery, displayResult, confirmPath, navigateTo } = useHostDirectoryBrowser({
    open,
    prefetch,
  });

  return (
    <MobileBottomSheet open={open} title="选择宿主机目录" onClose={onClose}>
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
        <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <Button
            type="button"
            variant={selectedDirectoryId === null && !hasPendingPath ? 'soft' : 'surface'}
            size="xs"
            onClick={() => {
              onSelectScratch();
              onClose();
            }}
            className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[12px]"
          >
            <TerminalSquare className="size-3.5 text-muted-foreground" />
            <span>临时项目</span>
          </Button>
          {directoryOrder.map((id) => {
            const dir = directoriesById[id];
            if (!dir) return null;
            return (
              <Button
                key={dir.id}
                type="button"
                variant={selectedDirectoryId === dir.id && !hasPendingPath ? 'soft' : 'surface'}
                size="xs"
                onClick={() => {
                  onSelectExistingDirectory(dir.id);
                  onClose();
                }}
                className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[12px]"
              >
                {dir.kind === 'git' ? (
                  <FolderGit2 className="size-3.5 text-muted-foreground" />
                ) : (
                  <Folder className="size-3.5 text-muted-foreground" />
                )}
                <span>{dir.name}</span>
              </Button>
            );
          })}
        </div>

        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="筛选目录"
            aria-label="筛选目录"
            className="h-10 rounded-xl bg-card pl-9 text-[16px]"
          />
        </div>

        <div className="flex h-6 shrink-0 items-center gap-1 overflow-x-auto text-[11.5px] text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {displayResult?.breadcrumbs.map((crumb, idx) => (
            <div key={crumb.path} className="flex shrink-0 items-center gap-1">
              {idx > 0 ? <ChevronRight className="size-3 text-muted-foreground/60" /> : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => navigateTo(crumb.path)}
                className="h-6 rounded-lg px-1.5 text-[11.5px] text-secondary-foreground"
              >
                {crumb.name}
              </Button>
            </div>
          ))}
        </div>

        <div className="h-[44dvh] min-h-[240px] overflow-y-auto overscroll-y-contain rounded-2xl border border-border/70 bg-card/80">
          {!displayResult ? (
            <div className="py-10 text-center text-[12px] text-muted-foreground">读取中...</div>
          ) : displayResult.entries.length > 0 ? (
            <div className="flex flex-col">
              {displayResult.entries.map((entry, idx) => (
                <Button
                  key={entry.path}
                  type="button"
                  variant="ghost"
                  onClick={() => navigateTo(entry.path)}
                  className={`flex h-11 w-full items-center justify-between gap-2 rounded-none px-3 text-left font-normal ${idx > 0 ? 'border-t border-border/60' : ''}`}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {entry.isGitRepo ? (
                      <FolderGit2 className="size-4 shrink-0 text-primary-text" />
                    ) : (
                      <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate text-[13.5px] text-foreground">{entry.name}</span>
                    {entry.alreadyAdded ? (
                      <Check className="size-3.5 shrink-0 text-success" />
                    ) : null}
                  </span>
                  {entry.hasChildren ? (
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground/60" />
                  ) : null}
                </Button>
              ))}
              {displayResult.truncated ? (
                <div className="border-t border-border/60 py-2 text-center text-[11px] text-muted-foreground">
                  结果已截断
                </div>
              ) : null}
            </div>
          ) : (
            <div className="py-10 text-center text-[12px] text-muted-foreground">无子目录</div>
          )}
        </div>

        <Button
          type="button"
          disabled={!confirmPath}
          onClick={() => {
            if (!confirmPath) return;
            onSelectHostPath(confirmPath);
            onClose();
          }}
          className="h-11 shrink-0 rounded-xl text-[14px] font-semibold"
        >
          选择当前目录
        </Button>
      </div>
    </MobileBottomSheet>
  );
}
