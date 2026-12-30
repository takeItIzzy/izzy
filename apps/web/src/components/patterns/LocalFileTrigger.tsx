import type { ReactNode } from 'react';
import { FolderOpen } from 'lucide-react';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface LocalPathTooltipProps {
  readonly displayPath?: string;
  readonly statusHint?: string;
  readonly disabled?: boolean;
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
  readonly children: ReactNode;
}

export interface LocalFileContextMenuProps {
  readonly onRevealInFinder?: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

export interface LocalFileTriggerProps {
  readonly displayPath?: string;
  readonly statusHint?: string;
  readonly side?: 'top' | 'bottom' | 'left' | 'right';
  readonly onRevealInFinder?: () => void;
  readonly disabled?: boolean;
  readonly children: ReactNode;
}

function renderPathTooltipContent(displayPath: string, statusHint?: string) {
  return (
    <>
      <span>{displayPath}</span>
      {statusHint ? (
        <span className="font-sans text-[10.5px] font-normal text-muted-foreground">
          {statusHint}
        </span>
      ) : null}
    </>
  );
}

function renderRevealMenuContent(onRevealInFinder: () => void) {
  return (
    <ContextMenuContent
      className="min-w-[11rem]"
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
    >
      <ContextMenuItem onSelect={onRevealInFinder}>
        <FolderOpen className="text-muted-foreground" />
        <span>在 Finder 中显示</span>
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

export function LocalPathTooltip({
  displayPath,
  statusHint,
  disabled = false,
  side = 'top',
  children,
}: LocalPathTooltipProps) {
  if (!displayPath || disabled) {
    return <>{children}</>;
  }
  return (
    <Tooltip disableHoverableContent>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        sideOffset={8}
        className="max-w-md flex-col items-start gap-0.5 break-all py-1.5 font-mono text-[11px] leading-snug"
      >
        {renderPathTooltipContent(displayPath, statusHint)}
      </TooltipContent>
    </Tooltip>
  );
}

export function LocalFileContextMenu({
  onRevealInFinder,
  disabled = false,
  children,
}: LocalFileContextMenuProps) {
  if (!onRevealInFinder || disabled) {
    return <>{children}</>;
  }
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      {renderRevealMenuContent(onRevealInFinder)}
    </ContextMenu>
  );
}

/**
 * Attaches both local-path hover tooltip and Finder context menu onto a single DOM trigger
 * via stacked Radix `asChild` forwarding without introducing extra wrapper elements.
 */
export function LocalFileTrigger({
  displayPath,
  statusHint,
  side = 'top',
  onRevealInFinder,
  disabled = false,
  children,
}: LocalFileTriggerProps) {
  const showTooltip = Boolean(displayPath) && !disabled;
  const showMenu = Boolean(onRevealInFinder) && !disabled;

  if (!showTooltip && !showMenu) {
    return <>{children}</>;
  }
  if (showTooltip && !showMenu) {
    return (
      <LocalPathTooltip displayPath={displayPath} statusHint={statusHint} side={side}>
        {children}
      </LocalPathTooltip>
    );
  }
  if (!showTooltip && showMenu) {
    return (
      <LocalFileContextMenu onRevealInFinder={onRevealInFinder}>{children}</LocalFileContextMenu>
    );
  }

  return (
    <ContextMenu>
      <Tooltip disableHoverableContent>
        <ContextMenuTrigger asChild>
          <TooltipTrigger asChild>{children}</TooltipTrigger>
        </ContextMenuTrigger>
        <TooltipContent
          side={side}
          sideOffset={8}
          className="max-w-md flex-col items-start gap-0.5 break-all py-1.5 font-mono text-[11px] leading-snug"
        >
          {renderPathTooltipContent(displayPath!, statusHint)}
        </TooltipContent>
      </Tooltip>
      {renderRevealMenuContent(onRevealInFinder!)}
    </ContextMenu>
  );
}
