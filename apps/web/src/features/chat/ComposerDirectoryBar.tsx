import { useState } from 'react';
import type { PatchWorkspaceTarget, WorkDirectory, Workspace } from '@izzy/shared';
import {
  Check,
  ChevronDown,
  Folder,
  FolderGit2,
  FolderOpen,
  TerminalSquare,
  X,
} from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { HostDirectoryBrowserDialog } from '@/features/workspaces/HostDirectoryBrowserDialog';
import { pickLocalDirectory } from '@/lib/pickDirectory';
import { cn } from '@/lib/utils';

export interface ComposerDirectoryTarget {
  readonly directoryId: string | null;
  readonly kind: Workspace['kind'];
  readonly sourcePath: string;
}

export function resolveComposerDirectoryTarget(opts: {
  readonly workspace?: Workspace;
  readonly draftDirectory?: WorkDirectory;
  readonly pendingDirectoryPath?: string;
}): ComposerDirectoryTarget {
  if (opts.workspace) {
    return {
      directoryId: opts.workspace.directoryId,
      kind: opts.workspace.kind,
      sourcePath: opts.workspace.sourcePath,
    };
  }
  if (opts.draftDirectory) {
    return {
      directoryId: opts.draftDirectory.id,
      kind: opts.draftDirectory.kind,
      sourcePath: opts.draftDirectory.path,
    };
  }
  if (opts.pendingDirectoryPath) {
    return {
      directoryId: null,
      kind: 'dir',
      sourcePath: opts.pendingDirectoryPath,
    };
  }
  return {
    directoryId: null,
    kind: 'scratch',
    sourcePath: '',
  };
}

export interface ComposerDirectoryBarProps {
  target: ComposerDirectoryTarget;
  directories: WorkDirectory[];
  onChangeTarget: (target: PatchWorkspaceTarget) => void;
}

export function ComposerDirectoryBar({
  target,
  directories,
  onChangeTarget,
}: ComposerDirectoryBarProps) {
  const [open, setOpen] = useState(false);
  const [hostBrowserOpen, setHostBrowserOpen] = useState(false);
  const [customPath, setCustomPath] = useState('');
  const isDesktop = getDesktopBridge() !== null;

  const boundDir = target.directoryId
    ? directories.find((d) => d.id === target.directoryId)
    : undefined;
  const dirTriggerLabel =
    boundDir?.name ??
    (target.kind === 'scratch'
      ? '临时项目'
      : target.sourcePath.replace(/\/+$/, '').split('/').filter(Boolean).pop() || '目录');

  const applyCustomPath = () => {
    const trimmed = customPath.trim();
    if (!trimmed) return;
    onChangeTarget({ kind: 'path', path: trimmed });
    setCustomPath('');
    setOpen(false);
  };

  const handlePickDirectory = async () => {
    setOpen(false);
    if (!isDesktop) {
      setHostBrowserOpen(true);
      return;
    }
    const picked = await pickLocalDirectory();
    if (!picked) return;
    onChangeTarget({ kind: 'path', path: picked.path });
  };

  const isBound = target.kind !== 'scratch';
  const showPathTooltip = isBound && Boolean(target.sourcePath);

  const triggerContent = (
    <>
      {target.kind === 'scratch' ? (
        <TerminalSquare className="size-3.5 shrink-0 text-muted-foreground" />
      ) : target.kind === 'dir' ? (
        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="max-w-[180px] truncate">{dirTriggerLabel}</span>
      <ChevronDown
        className={cn(
          'size-3 shrink-0 text-muted-foreground/75 transition-transform duration-150',
          open && 'rotate-180',
        )}
      />
    </>
  );

  const boundTriggerButton = (
    <Button
      type="button"
      variant="ghost"
      size="xs"
      className="h-full gap-1.5 rounded-none border-0 bg-transparent pr-1.5 pl-2.5 text-xs leading-none font-medium text-foreground hover:bg-transparent focus-visible:border-transparent active:translate-y-0"
    >
      {triggerContent}
    </Button>
  );

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        {isBound ? (
          <div
            className={cn(
              'inline-flex h-7 shrink-0 items-center rounded-md border border-border bg-card text-foreground transition-colors hover:border-border-strong hover:bg-muted focus-within:border-ring',
              open && 'border-border-strong bg-muted',
            )}
          >
            {showPathTooltip ? (
              <Tooltip open={open ? false : undefined} disableHoverableContent>
                <TooltipTrigger asChild>
                  <PopoverTrigger asChild>{boundTriggerButton}</PopoverTrigger>
                </TooltipTrigger>
                <TooltipContent
                  side="top"
                  sideOffset={6}
                  className="max-w-xs truncate font-mono text-[11px]"
                >
                  {target.sourcePath}
                </TooltipContent>
              </Tooltip>
            ) : (
              <PopoverTrigger asChild>{boundTriggerButton}</PopoverTrigger>
            )}

            <span aria-hidden="true" className="h-3 w-px shrink-0 bg-border" />
            <Tooltip disableHoverableContent>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="移除目录"
                  onClick={() => {
                    setOpen(false);
                    onChangeTarget({ kind: 'scratch' });
                  }}
                  className="mr-1 ml-0.5 size-5 rounded-sm text-muted-foreground hover:bg-accent hover:text-foreground active:translate-y-0"
                >
                  <X className="size-3" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={6}>
                移除目录
              </TooltipContent>
            </Tooltip>
          </div>
        ) : (
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="surface"
              size="sm"
              className="shrink-0 gap-1.5 rounded-md px-2.5 text-xs font-medium shadow-none active:translate-y-0"
            >
              {triggerContent}
            </Button>
          </PopoverTrigger>
        )}

        <PopoverContent side="bottom" align="start" sideOffset={6} className="w-72 gap-1 p-1.5">
          <div className="flex max-h-44 flex-col gap-0.5 overflow-y-auto">
            {directories.map((dir) => {
              const selected = target.kind !== 'scratch' && target.directoryId === dir.id;
              return (
                <Button
                  key={dir.id}
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onChangeTarget({ kind: 'directory', directoryId: dir.id });
                    setOpen(false);
                  }}
                  className={cn(
                    'h-auto w-full justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left font-normal',
                    selected ? 'bg-surface-active text-foreground' : 'text-secondary-foreground',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {dir.kind === 'git' ? (
                      <FolderGit2 className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-foreground">
                        {dir.name}
                      </div>
                      <div className="truncate font-mono text-[10.5px] text-muted-foreground">
                        {dir.path}
                      </div>
                    </div>
                  </div>
                  {selected ? <Check className="size-3.5 shrink-0 text-primary" /> : null}
                </Button>
              );
            })}
          </div>

          <div className="border-t border-border pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onChangeTarget({ kind: 'scratch' });
                setOpen(false);
              }}
              className={cn(
                'h-auto w-full justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] font-normal',
                target.kind === 'scratch'
                  ? 'bg-surface-active text-foreground'
                  : 'text-secondary-foreground',
              )}
            >
              <span className="flex items-center gap-2">
                <TerminalSquare className="size-3.5 text-muted-foreground" />
                临时项目
              </span>
              {target.kind === 'scratch' ? <Check className="size-3.5 text-primary" /> : null}
            </Button>

            <Button
              variant="ghost"
              size="sm"
              onClick={() => void handlePickDirectory()}
              className="h-auto w-full justify-start gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] font-normal text-secondary-foreground hover:text-foreground"
            >
              <FolderOpen className="size-3.5 text-muted-foreground" />
              {isDesktop ? '选择本地目录...' : '选择宿主机目录'}
            </Button>
          </div>

          <div className="border-t border-border p-1.5">
            <Input
              type="text"
              size="sm"
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  applyCustomPath();
                }
              }}
              placeholder="/path/to/dir"
              className="rounded-lg font-mono"
            />
          </div>
        </PopoverContent>
      </Popover>
      <HostDirectoryBrowserDialog
        open={hostBrowserOpen}
        prefetch={!isDesktop && open}
        onClose={() => setHostBrowserOpen(false)}
        onSelectPath={(absPath) => onChangeTarget({ kind: 'path', path: absPath })}
      />
    </>
  );
}
