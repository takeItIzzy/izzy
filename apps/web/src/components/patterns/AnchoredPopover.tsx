import {
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type PointerEventHandler,
  type ReactNode,
  type RefObject,
} from 'react';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import {
  resolveVirtualAnchor,
  toDomRect,
  type AnchorAlign,
  type AnchorPoint,
  type AnchorRect,
  type AnchorSide,
} from './virtualAnchor';

type PopoverContentProps = ComponentProps<typeof PopoverContent>;

interface Measurable {
  getBoundingClientRect(): DOMRect;
}

const SSR_VIEWPORT = { width: 1200, height: 800 };

function readViewportSize() {
  if (typeof window === 'undefined') return SSR_VIEWPORT;
  return { width: window.innerWidth, height: window.innerHeight };
}

export interface AnchoredPopoverProps {
  readonly open: boolean;
  readonly anchorRect: AnchorRect | null;
  readonly pointerPoint?: AnchorPoint | null;
  readonly side?: AnchorSide;
  readonly align?: AnchorAlign;
  readonly sideOffset?: number;
  readonly collisionPadding?: number;
  readonly role?: 'dialog' | 'tooltip';
  readonly ariaLabel?: string;
  readonly className?: string;
  readonly onOpenChange?: (open: boolean) => void;
  readonly onOpenAutoFocus?: PopoverContentProps['onOpenAutoFocus'];
  readonly onCloseAutoFocus?: PopoverContentProps['onCloseAutoFocus'];
  readonly onPointerDownOutside?: PopoverContentProps['onPointerDownOutside'];
  readonly onInteractOutside?: PopoverContentProps['onInteractOutside'];
  readonly onEscapeKeyDown?: PopoverContentProps['onEscapeKeyDown'];
  readonly onPointerEnter?: PointerEventHandler<HTMLDivElement>;
  readonly onPointerLeave?: PointerEventHandler<HTMLDivElement>;
  readonly children: ReactNode;
}

/**
 * L2 virtual-anchored popover composing L1 Radix `<Popover>` (`PopoverAnchor virtualRef` +
 * Floating UI collision handling) for targets without a host DOM trigger (nested frames,
 * webview coordinates, text selection snapshots).
 */
export function AnchoredPopover({
  open,
  anchorRect,
  pointerPoint = null,
  side = 'bottom',
  align = 'start',
  sideOffset = 8,
  collisionPadding = 12,
  role = 'dialog',
  ariaLabel,
  className,
  onOpenChange,
  onOpenAutoFocus,
  onCloseAutoFocus,
  onPointerDownOutside,
  onInteractOutside,
  onEscapeKeyDown,
  onPointerEnter,
  onPointerLeave,
  children,
}: AnchoredPopoverProps) {
  const [viewportSize, setViewportSize] = useState(readViewportSize);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const updateViewport = () => {
      const next = readViewportSize();
      setViewportSize((prev) =>
        prev.width === next.width && prev.height === next.height ? prev : next,
      );
    };
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  }, [open]);

  const resolved = useMemo(
    () =>
      anchorRect
        ? resolveVirtualAnchor(anchorRect, viewportSize, {
            preferredSide: side,
            preferredAlign: align,
            pointerPoint,
            collisionPadding,
          })
        : null,
    [align, anchorRect, collisionPadding, pointerPoint, side, viewportSize],
  );

  const rx = resolved?.rect.x;
  const ry = resolved?.rect.y;
  const rw = resolved?.rect.width;
  const rh = resolved?.rect.height;

  // Fresh ref object when geometry changes so Radix Popper's useEffect invokes onAnchorChange.
  const virtualRef = useMemo<RefObject<Measurable | null>>(
    () => ({
      current:
        rx !== undefined && ry !== undefined && rw !== undefined && rh !== undefined
          ? {
              getBoundingClientRect: () => toDomRect({ x: rx, y: ry, width: rw, height: rh }),
            }
          : null,
    }),
    [rx, ry, rw, rh],
  );

  return (
    <Popover open={open && Boolean(resolved)} modal={false} onOpenChange={onOpenChange}>
      <PopoverAnchor virtualRef={virtualRef} />
      <PopoverContent
        role={role}
        aria-label={ariaLabel}
        side={resolved?.side ?? side}
        align={resolved?.align ?? align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        sticky="always"
        onOpenAutoFocus={onOpenAutoFocus}
        onCloseAutoFocus={onCloseAutoFocus}
        onPointerDownOutside={onPointerDownOutside}
        onInteractOutside={onInteractOutside}
        onEscapeKeyDown={onEscapeKeyDown}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        className={cn('max-w-[calc(100vw-24px)] overflow-y-auto border-border-strong', className)}
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}
