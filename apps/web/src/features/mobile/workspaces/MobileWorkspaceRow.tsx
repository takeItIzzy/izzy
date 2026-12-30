import { useEffect, useRef } from 'react';
import type { Workspace } from '@izzy/shared';
import { Archive, ChevronRight, Loader2 } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { SwipeRevealRow, type SwipeRevealRowHandle } from '@/components/patterns/SwipeRevealRow';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { getWorkspaceAttentionInfo, WorkspaceAttentionLevel } from './attentionSelector';

function StatusDot({ level }: { readonly level: WorkspaceAttentionLevel }) {
  if (level === 'waiting') {
    return <span aria-label="等待回答" className="size-1.5 shrink-0 rounded-full bg-warning" />;
  }
  if (level === 'error') {
    return <span aria-label="异常" className="size-1.5 shrink-0 rounded-full bg-destructive" />;
  }
  if (level === 'running') return <AuraOrbLoader size="xs" />;
  if (level === 'unread') {
    return <span aria-label="已完成" className="size-1.5 shrink-0 rounded-full bg-success" />;
  }
  return null;
}

export interface MobileWorkspaceRowProps {
  readonly workspace: Workspace;
  readonly summary: ReturnType<typeof getWorkspaceAttentionInfo>;
  readonly directoryLabel?: string;
  readonly showTopBorder: boolean;
  readonly canArchive: boolean;
  readonly onOpen: () => void;
}

export function MobileWorkspaceRow({
  workspace,
  summary,
  directoryLabel,
  showTopBorder,
  canArchive,
  onOpen,
}: MobileWorkspaceRowProps) {
  const swipeRowRef = useRef<SwipeRevealRowHandle>(null);
  const isArchiving = useWorkbenchStore((s) => Boolean(s.archivingWorkspaceIds[workspace.id]));
  const requestArchiveWorkspace = useWorkbenchStore((s) => s.requestArchiveWorkspace);
  const prevArchivingRef = useRef(isArchiving);

  useEffect(() => {
    if (prevArchivingRef.current && !isArchiving) {
      swipeRowRef.current?.close();
    }
    prevArchivingRef.current = isArchiving;
  }, [isArchiving]);

  const rowButton = (
    <Button
      type="button"
      variant="ghost"
      onClick={onOpen}
      className={cn(
        'flex h-11 w-full items-center justify-between gap-2 rounded-none px-3 text-left font-normal hover:bg-accent/70 active:translate-y-0 active:bg-accent',
        !canArchive && showTopBorder && 'border-t border-border/70',
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {summary.info.level !== 'idle' ? (
          <span className="flex size-3 shrink-0 items-center justify-center">
            <StatusDot level={summary.info.level} />
          </span>
        ) : null}
        <span
          className={cn(
            'truncate text-[13.5px] font-medium',
            workspace.status === 'archived' ? 'text-secondary-foreground' : 'text-foreground',
          )}
        >
          {workspace.title}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {directoryLabel ? (
          <span className="max-w-[82px] truncate text-[10.5px] text-muted-foreground">
            {directoryLabel}
          </span>
        ) : null}
        <ChevronRight className="size-3.5 text-muted-foreground/60" />
      </span>
    </Button>
  );

  if (!canArchive) {
    return rowButton;
  }

  return (
    <SwipeRevealRow
      ref={swipeRowRef}
      id={workspace.id}
      actionsLabel={`${workspace.title} 操作`}
      className={cn(showTopBorder && 'border-t border-border/70')}
      overscrollBackdropClassName="bg-destructive-soft"
      renderActions={({ revealed }) => (
        <Button
          type="button"
          variant="destructive-soft"
          tabIndex={revealed ? 0 : -1}
          disabled={isArchiving}
          aria-busy={isArchiving || undefined}
          aria-label={`归档工作区 ${workspace.title}`}
          onClick={() => void requestArchiveWorkspace(workspace.id)}
          className="h-full min-w-[76px] gap-1.5 rounded-none border-0 border-l border-destructive/15 px-3.5 text-[12.5px] font-medium active:translate-y-0 active:bg-destructive/25"
        >
          {isArchiving ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Archive className="size-3.5" aria-hidden="true" />
          )}
          <span>归档</span>
        </Button>
      )}
    >
      {rowButton}
    </SwipeRevealRow>
  );
}
