import { Check, ChevronRight, FolderGit2, FolderOpen, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useHostDirectoryBrowser } from './useHostDirectoryBrowser';

export interface HostDirectoryBrowserDialogProps {
  readonly open: boolean;
  readonly prefetch?: boolean;
  readonly onClose: () => void;
  readonly onSelectPath: (absPath: string) => void;
}

export function HostDirectoryBrowserDialog({
  open,
  prefetch = false,
  onClose,
  onSelectPath,
}: HostDirectoryBrowserDialogProps) {
  const { query, setQuery, displayResult, confirmPath, navigateTo } = useHostDirectoryBrowser({
    open,
    prefetch,
  });

  const handleClose = () => {
    setQuery('');
    onClose();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) handleClose();
      }}
    >
      <DialogContent className="flex max-h-[min(600px,82vh)] w-[calc(100vw-2rem)] max-w-[520px] flex-col gap-3 rounded-2xl border border-border bg-popover p-5 text-foreground shadow-popover sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-[15px] leading-6 font-semibold">
            <FolderOpen className="size-4 shrink-0 text-primary" />
            <span>选择宿主机目录</span>
          </DialogTitle>
        </DialogHeader>

        <div className="relative shrink-0">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            size="sm"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation();
                setQuery('');
              }
            }}
            placeholder="筛选目录"
            aria-label="筛选目录"
            className="h-9 rounded-xl bg-card pl-8.5 text-[13px]"
          />
        </div>

        <div className="flex h-7 shrink-0 items-center gap-1 overflow-x-auto text-[12px] text-muted-foreground [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {displayResult?.breadcrumbs.map((crumb, idx) => (
            <div key={crumb.path} className="flex shrink-0 items-center gap-1">
              {idx > 0 ? <ChevronRight className="size-3 text-muted-foreground/60" /> : null}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => navigateTo(crumb.path)}
                className="h-6 rounded-lg px-1.5 text-[12px] text-secondary-foreground"
              >
                {crumb.name}
              </Button>
            </div>
          ))}
        </div>

        <div className="flex h-[300px] min-h-[220px] flex-col overflow-y-auto overscroll-y-contain rounded-xl border border-border/75 bg-card/80">
          {!displayResult ? (
            <div className="py-12 text-center text-[12.5px] text-muted-foreground">读取中...</div>
          ) : displayResult.entries.length > 0 ? (
            <>
              {displayResult.entries.map((entry, idx) => (
                <Button
                  key={entry.path}
                  type="button"
                  variant="ghost"
                  onClick={() => navigateTo(entry.path)}
                  className={cn(
                    'flex h-10 w-full shrink-0 items-center justify-between gap-2 rounded-none px-3 text-left font-normal active:translate-y-0',
                    idx > 0 && 'border-t border-border/60',
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {entry.isGitRepo ? (
                      <FolderGit2 className="size-4 shrink-0 text-primary-text" />
                    ) : (
                      <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate text-[13px] text-foreground">{entry.name}</span>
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
            </>
          ) : (
            <div className="py-12 text-center text-[12.5px] text-muted-foreground">无子目录</div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-3 pt-1">
          <span
            title={confirmPath ?? undefined}
            className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-muted-foreground"
          >
            {confirmPath ?? ''}
          </span>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={handleClose}>
              取消
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={!confirmPath}
              onClick={() => {
                if (!confirmPath) return;
                onSelectPath(confirmPath);
                handleClose();
              }}
            >
              选择当前目录
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
