import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { ChevronLeft, ChevronRight, MessageSquarePlus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { clampSideChatWidth, MAX_SIDECHAT_WIDTH, MIN_SIDECHAT_WIDTH } from '@/store/sideChatLayout';
import { SideChatDrawer } from './SideChatDrawer';

export interface TabSideChatPanelProps {
  readonly workspaceId: string;
  readonly parentSessionId: string;
  readonly isArchived: boolean;
  readonly open: boolean;
  readonly width: number;
  readonly sideChatCount: number;
  readonly overlay: boolean;
  readonly onToggle: () => void;
  readonly onResize: (width: number) => void;
  readonly onPreviewWidth?: (width: number | null) => void;
}

interface ActiveSideChatDrag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
  readonly maxWidth: number;
  latestWidth: number;
}

/**
 * Always-mounted right-edge sliding SideChat panel scoped to a main session tab.
 */
export function TabSideChatPanel({
  workspaceId,
  parentSessionId,
  isArchived,
  open,
  width,
  sideChatCount,
  overlay,
  onToggle,
  onResize,
  onPreviewWidth,
}: TabSideChatPanelProps) {
  const asideRef = useRef<HTMLElement>(null);
  const dragRef = useRef<ActiveSideChatDrag | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [mountedParents, setMountedParents] = useState<Readonly<Record<string, true>>>(() =>
    open ? { [parentSessionId]: true } : {},
  );
  if (open && !mountedParents[parentSessionId]) {
    setMountedParents((prev) => ({ ...prev, [parentSessionId]: true }));
  }

  useEffect(
    () => () => {
      document.documentElement.style.cursor = '';
    },
    [],
  );

  const handleResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!open || e.button !== 0 || dragRef.current) return;
    e.preventDefault();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic environments without pointer capture */
    }

    const stageWidth = asideRef.current?.parentElement?.getBoundingClientRect().width ?? 1000;
    const startWidth = asideRef.current?.getBoundingClientRect().width ?? width;
    const maxWidth = Math.max(
      MIN_SIDECHAT_WIDTH,
      Math.min(MAX_SIDECHAT_WIDTH, Math.floor(stageWidth - 160)),
    );

    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth,
      maxWidth,
      latestWidth: Math.round(startWidth),
    };
    document.documentElement.style.cursor = 'col-resize';
    setIsResizing(true);
    onPreviewWidth?.(Math.round(startWidth));
  };

  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;

    const clamped = clampSideChatWidth(
      Math.min(
        drag.maxWidth,
        Math.max(MIN_SIDECHAT_WIDTH, drag.startWidth + (drag.startX - e.clientX)),
      ),
    );
    drag.latestWidth = clamped;
    if (asideRef.current) {
      asideRef.current.style.width = `${clamped}px`;
    }
    onPreviewWidth?.(clamped);
  };

  const finishResize = (pointerId: number, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag || pointerId !== drag.pointerId) return;
    dragRef.current = null;
    document.documentElement.style.cursor = '';
    setIsResizing(false);
    onPreviewWidth?.(null);

    if (commit) {
      onResize(drag.latestWidth);
    } else if (asideRef.current) {
      asideRef.current.style.width = `${drag.startWidth}px`;
    }
  };

  const hasSideSessions = sideChatCount > 0;
  const shouldMountBody = open || Boolean(mountedParents[parentSessionId]);
  const handleLabel = open ? '收起侧边聊天' : '展开侧边聊天';

  return (
    <aside
      ref={asideRef}
      data-tab-sidechat="true"
      data-state={open ? 'open' : 'closed'}
      data-overlay={overlay ? 'true' : 'false'}
      aria-label="侧边聊天"
      style={{ width: `${width}px` }}
      className={cn(
        'absolute top-0 right-0 bottom-0 z-20 flex max-w-full flex-col',
        !isResizing &&
          'motion-safe:transition-transform motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]',
        open ? 'pointer-events-auto' : 'pointer-events-none translate-x-full',
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={handleLabel}
        title={handleLabel}
        onClick={onToggle}
        className={cn(
          'group/handle pointer-events-auto absolute inset-y-0 -left-[28px] z-10 my-auto h-[56px] w-[28px] rounded-l-[10px] rounded-r-none border-0 bg-transparent p-0 shadow-none transition-none hover:bg-transparent active:not-aria-[haspopup]:translate-y-0',
        )}
      >
        <span
          className={cn(
            'relative flex h-full w-full translate-x-[21px] items-center justify-center rounded-l-[10px] border border-r-0 border-border bg-card text-muted-foreground shadow-xs transition-transform duration-200 ease-out group-hover/handle:translate-x-0 group-focus-visible/handle:translate-x-0 group-focus-visible/handle:border-ring',
            !open && hasSideSessions && 'border-l-primary/50',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'absolute left-[2px] h-6 w-[2.5px] rounded-full transition-opacity duration-150 group-hover/handle:opacity-0 group-focus-visible/handle:opacity-0',
              !open && hasSideSessions ? 'bg-primary' : 'bg-muted-foreground/35',
            )}
          />
          {open ? (
            <ChevronRight className="size-3.5 opacity-0 transition-opacity duration-150 group-hover/handle:opacity-100 group-focus-visible/handle:opacity-100" />
          ) : hasSideSessions ? (
            <ChevronLeft className="size-3.5 text-primary opacity-0 transition-opacity duration-150 group-hover/handle:opacity-100 group-focus-visible/handle:opacity-100" />
          ) : (
            <MessageSquarePlus className="size-3.5 opacity-0 transition-opacity duration-150 group-hover/handle:opacity-100 group-focus-visible/handle:opacity-100" />
          )}
        </span>
      </Button>

      {open ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整侧边聊天宽度"
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={(e) => finishResize(e.pointerId, true)}
          onPointerCancel={(e) => finishResize(e.pointerId, false)}
          onLostPointerCapture={(e) => finishResize(e.pointerId, true)}
          className="absolute inset-y-0 -left-1 z-30 w-2 touch-none select-none cursor-col-resize"
        />
      ) : null}

      <div
        inert={!open}
        className={cn(
          'relative z-20 flex h-full w-full flex-col overflow-hidden border-l border-border bg-background shadow-sidechat',
          !open && 'invisible',
          isResizing && 'select-none',
        )}
      >
        {shouldMountBody ? (
          <SideChatDrawer
            key={parentSessionId}
            workspaceId={workspaceId}
            parentSessionId={parentSessionId}
            isArchived={isArchived}
            sideChatOpen={open}
          />
        ) : null}
      </div>
    </aside>
  );
}
