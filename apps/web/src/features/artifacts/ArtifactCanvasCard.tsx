import {
  memo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { ArtifactCanvasLayout, ArtifactMeta } from '@izzy/shared';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { LocalFileContextMenu, LocalPathTooltip } from '@/components/patterns/LocalFileTrigger';
import { cn } from '@/lib/utils';
import { selectArtifactUnreadShareComments } from '@/store/shareStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { clampCardSize } from './artifactCanvasLayout';
import { ArtifactThumbnailPreview } from './ArtifactThumbnailPreview';

const CARD_HEADER_HEIGHT = 32;
const DRAG_THRESHOLD_PX = 4;
const CARD_CORNER_RADIUS_PX = 20;
const CORNER_HANDLE_GAP_PX = 3;
const CORNER_HANDLE_STROKE_PX = 6;
const CORNER_HANDLE_HALF_STROKE_PX = CORNER_HANDLE_STROKE_PX / 2;
const CORNER_HANDLE_MID_OFFSET_PX = CORNER_HANDLE_GAP_PX + CORNER_HANDLE_HALF_STROKE_PX;
const CORNER_HANDLE_HALF_ARC_LEN_PX = 14;
const CORNER_HANDLE_HIT_PAD_PX = 4;
const CORNER_HANDLE_HIT_OFFSET_PX = CORNER_HANDLE_HALF_STROKE_PX + CORNER_HANDLE_HIT_PAD_PX;

const CORNER_HANDLE_ANCHOR_STYLE = {
  right: 'var(--radius-2xl)',
  bottom: 'var(--radius-2xl)',
  scale: 'calc(1 / var(--canvas-zoom, 1))',
  '--ch-z': 'var(--canvas-zoom, 1)',
  '--ch-r-mid-n': `calc(${CARD_CORNER_RADIUS_PX} * var(--ch-z) + ${CORNER_HANDLE_MID_OFFSET_PX})`,
  '--ch-r-mid': 'calc(var(--ch-r-mid-n) * 1px)',
  '--ch-r-out': `calc((var(--ch-r-mid-n) + ${CORNER_HANDLE_HALF_STROKE_PX}) * 1px)`,
  '--ch-half-angle': `min(45deg, calc((${CORNER_HANDLE_HALF_ARC_LEN_PX} / var(--ch-r-mid-n)) * 1rad))`,
  '--ch-a1': 'calc(45deg - var(--ch-half-angle))',
  '--ch-a2': 'calc(45deg + var(--ch-half-angle))',
  '--ch-hit-min': `calc(var(--ch-r-mid) * sin(var(--ch-a1)) - ${CORNER_HANDLE_HIT_OFFSET_PX}px)`,
  '--ch-hit-max': `calc(var(--ch-r-mid) * cos(var(--ch-a1)) + ${CORNER_HANDLE_HIT_OFFSET_PX}px)`,
} as CSSProperties;

const CORNER_HANDLE_HITBOX_STYLE: CSSProperties = {
  left: 'var(--ch-hit-min)',
  top: 'var(--ch-hit-min)',
  width: 'calc(var(--ch-hit-max) - var(--ch-hit-min))',
  height: 'calc(var(--ch-hit-max) - var(--ch-hit-min))',
};

const CORNER_HANDLE_ARC_STYLE: CSSProperties = {
  left: 'calc(var(--ch-r-out) * -1)',
  top: 'calc(var(--ch-r-out) * -1)',
  width: 'calc(var(--ch-r-out) * 2)',
  height: 'calc(var(--ch-r-out) * 2)',
  clipPath:
    'polygon(50% 50%, calc(50% + 100% * cos(var(--ch-a1))) calc(50% + 100% * sin(var(--ch-a1))), 150% 150%, calc(50% + 100% * cos(var(--ch-a2))) calc(50% + 100% * sin(var(--ch-a2))))',
};

const CORNER_HANDLE_CAP_START_STYLE: CSSProperties = {
  left: `calc(var(--ch-r-mid) * cos(var(--ch-a1)) - ${CORNER_HANDLE_HALF_STROKE_PX}px)`,
  top: `calc(var(--ch-r-mid) * sin(var(--ch-a1)) - ${CORNER_HANDLE_HALF_STROKE_PX}px)`,
};

const CORNER_HANDLE_CAP_END_STYLE: CSSProperties = {
  left: `calc(var(--ch-r-mid) * cos(var(--ch-a2)) - ${CORNER_HANDLE_HALF_STROKE_PX}px)`,
  top: `calc(var(--ch-r-mid) * sin(var(--ch-a2)) - ${CORNER_HANDLE_HALF_STROKE_PX}px)`,
};

type ResizeMode = 'right' | 'bottom' | 'corner';

interface ActiveCardDrag {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startX: number;
  readonly startY: number;
  latestX: number;
  latestY: number;
  moved: boolean;
}

interface ActiveCardResize {
  readonly pointerId: number;
  readonly mode: ResizeMode;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startWidth: number;
  readonly startHeight: number;
  latestWidth: number;
  latestHeight: number;
}

export interface ArtifactCanvasCardProps {
  readonly artifact: ArtifactMeta;
  readonly layout: ArtifactCanvasLayout;
  readonly zoomRef: Readonly<{ current: number }>;
  readonly isVisible: boolean;
  readonly readOnly: boolean;
  readonly animateLayout: boolean;
  readonly isInteracting: boolean;
  readonly displayPath?: string;
  readonly archivedHint?: string;
  readonly onRevealInFinder?: (artifactId: string) => void;
  readonly onOpen: (artifactId: string) => void;
  readonly onDragStart: (artifactId: string) => void;
  readonly onDragMove: (artifactId: string, x: number, y: number) => void;
  readonly onDragEnd: (artifactId: string, x: number, y: number) => void;
  readonly onDragCancel: (artifactId: string) => void;
  readonly onResizeStart: (artifactId: string) => void;
  readonly onResizeMove: (artifactId: string, width: number, height: number) => void;
  readonly onResizeEnd: (artifactId: string, width: number, height: number) => void;
  readonly onResizeCancel: (artifactId: string) => void;
}

export const ArtifactCanvasCard = memo(function ArtifactCanvasCard({
  artifact,
  layout,
  zoomRef,
  isVisible,
  readOnly,
  animateLayout,
  isInteracting,
  displayPath,
  archivedHint,
  onRevealInFinder,
  onOpen,
  onDragStart,
  onDragMove,
  onDragEnd,
  onDragCancel,
  onResizeStart,
  onResizeMove,
  onResizeEnd,
  onResizeCancel,
}: ArtifactCanvasCardProps) {
  const dragRef = useRef<ActiveCardDrag | null>(null);
  const resizeRef = useRef<ActiveCardResize | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const unreadShareComments = useWorkbenchStore((s) =>
    artifact.kind === 'html'
      ? selectArtifactUnreadShareComments(s, artifact.workspaceId, artifact.id)
      : 0,
  );

  const innerW = Math.max(120, layout.width - 2);
  const innerH = Math.max(80, layout.height - CARD_HEADER_HEIGHT - 2);

  const handleCardPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || resizeRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture failure */
    }
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: layout.x,
      startY: layout.y,
      latestX: layout.x,
      latestY: layout.y,
      moved: false,
    };
  };

  const handleCardPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || readOnly) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return;
      drag.moved = true;
      setIsDragging(true);
      onDragStart(artifact.id);
    }
    const zoom = zoomRef.current || 1;
    const nextX = Math.round(drag.startX + dx / zoom);
    const nextY = Math.round(drag.startY + dy / zoom);
    drag.latestX = nextX;
    drag.latestY = nextY;
    onDragMove(artifact.id, nextX, nextY);
  };

  const finishCardPointer = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setIsDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (cancelled) {
      if (drag.moved) onDragCancel(artifact.id);
      return;
    }
    if (drag.moved) {
      onDragEnd(artifact.id, drag.latestX, drag.latestY);
    } else {
      onOpen(artifact.id);
    }
  };

  const handleCardKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onOpen(artifact.id);
    }
  };

  const startResize = (mode: ResizeMode, e: ReactPointerEvent<HTMLDivElement>) => {
    if (readOnly || e.button !== 0 || dragRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    resizeRef.current = {
      pointerId: e.pointerId,
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWidth: layout.width,
      startHeight: layout.height,
      latestWidth: layout.width,
      latestHeight: layout.height,
    };
    onResizeStart(artifact.id);
  };

  const moveResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const zoom = zoomRef.current || 1;
    const dx = (e.clientX - resize.startClientX) / zoom;
    const dy = (e.clientY - resize.startClientY) / zoom;
    const rawW = resize.mode === 'bottom' ? resize.startWidth : resize.startWidth + dx;
    const rawH = resize.mode === 'right' ? resize.startHeight : resize.startHeight + dy;
    const next = clampCardSize(rawW, rawH);
    resize.latestWidth = next.width;
    resize.latestHeight = next.height;
    onResizeMove(artifact.id, next.width, next.height);
  };

  const finishResize = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const resize = resizeRef.current;
    if (!resize || resize.pointerId !== e.pointerId) return;
    e.stopPropagation();
    resizeRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
    if (cancelled) {
      onResizeCancel(artifact.id);
    } else {
      onResizeEnd(artifact.id, resize.latestWidth, resize.latestHeight);
    }
  };

  return (
    <LocalFileContextMenu
      onRevealInFinder={onRevealInFinder ? () => onRevealInFinder(artifact.id) : undefined}
    >
      <div
        role="button"
        tabIndex={0}
        aria-label={artifact.title}
        data-artifact-card={artifact.id}
        onPointerDown={handleCardPointerDown}
        onPointerMove={handleCardPointerMove}
        onPointerUp={(e) => finishCardPointer(e, false)}
        onPointerCancel={(e) => finishCardPointer(e, true)}
        onLostPointerCapture={(e) => finishCardPointer(e, true)}
        onKeyDown={handleCardKeyDown}
        style={{
          transform: `translate3d(${layout.x}px, ${layout.y}px, 0)`,
          width: `${layout.width}px`,
          height: `${layout.height}px`,
          zIndex: layout.zIndex,
        }}
        className={cn(
          'group absolute top-0 left-0 overflow-visible rounded-2xl select-none touch-none focus-visible:outline-2 focus-visible:outline-ring',
          isDragging ? 'cursor-grabbing' : 'cursor-pointer',
          animateLayout &&
            !isInteracting &&
            'motion-safe:transition-[transform,box-shadow,border-color] motion-safe:duration-200 motion-safe:ease-[var(--ds-ease-standard)]',
        )}
      >
        <div
          className={cn(
            'flex h-full w-full flex-col overflow-hidden rounded-2xl border bg-card shadow-card transition-colors',
            isInteracting
              ? 'border-primary/60 shadow-popover ring-2 ring-primary/20'
              : 'border-border group-hover:border-border-strong',
          )}
        >
          <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border/70 bg-background/60 px-2.5">
            <ArtifactTypeIcon kind={artifact.kind} />
            <LocalPathTooltip
              displayPath={displayPath}
              statusHint={archivedHint}
              disabled={isInteracting}
            >
              <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
                {artifact.title}
              </span>
            </LocalPathTooltip>
            {unreadShareComments > 0 ? (
              <span
                aria-label={`${unreadShareComments} 条未读评论`}
                className="flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-primary px-1 font-mono text-[10px] font-semibold text-primary-foreground tabular-nums"
              >
                {unreadShareComments}
              </span>
            ) : null}
          </div>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <ArtifactThumbnailPreview
              artifact={artifact}
              isVisible={isVisible}
              previewSize={{ width: innerW, height: innerH }}
            />
          </div>
        </div>

        {!readOnly ? (
          <>
            <div
              aria-hidden="true"
              onPointerDown={(e) => startResize('right', e)}
              onPointerMove={moveResize}
              onPointerUp={(e) => finishResize(e, false)}
              onPointerCancel={(e) => finishResize(e, true)}
              onLostPointerCapture={(e) => finishResize(e, true)}
              className="absolute inset-y-2 -right-1 z-20 w-2.5 cursor-ew-resize touch-none"
            />
            <div
              aria-hidden="true"
              onPointerDown={(e) => startResize('bottom', e)}
              onPointerMove={moveResize}
              onPointerUp={(e) => finishResize(e, false)}
              onPointerCancel={(e) => finishResize(e, true)}
              onLostPointerCapture={(e) => finishResize(e, true)}
              className="absolute inset-x-2 -bottom-1 z-20 h-2.5 cursor-ns-resize touch-none"
            />
            <div
              data-artifact-resize-anchor="corner"
              style={CORNER_HANDLE_ANCHOR_STYLE}
              className={cn(
                'pointer-events-none absolute z-30 size-0 origin-top-left transition-opacity',
                isInteracting
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
              )}
            >
              <div
                role="presentation"
                data-artifact-resize-handle="corner"
                title="调整卡片大小"
                aria-label="调整卡片大小"
                onPointerDown={(e) => startResize('corner', e)}
                onPointerMove={moveResize}
                onPointerUp={(e) => finishResize(e, false)}
                onPointerCancel={(e) => finishResize(e, true)}
                onLostPointerCapture={(e) => finishResize(e, true)}
                style={CORNER_HANDLE_HITBOX_STYLE}
                className="pointer-events-auto absolute cursor-nwse-resize touch-none"
              />
              <span
                aria-hidden="true"
                data-artifact-resize-arc="corner"
                style={CORNER_HANDLE_ARC_STYLE}
                className="pointer-events-none absolute rounded-full border-[6px] border-primary"
              />
              <span
                aria-hidden="true"
                data-artifact-resize-cap="start"
                style={CORNER_HANDLE_CAP_START_STYLE}
                className="pointer-events-none absolute size-[6px] rounded-full bg-primary"
              />
              <span
                aria-hidden="true"
                data-artifact-resize-cap="end"
                style={CORNER_HANDLE_CAP_END_STYLE}
                className="pointer-events-none absolute size-[6px] rounded-full bg-primary"
              />
            </div>
          </>
        ) : null}
      </div>
    </LocalFileContextMenu>
  );
});
