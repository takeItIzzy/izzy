import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const SHEET_EXIT_MS = 230;

export interface MobileBottomSheetProps {
  readonly open: boolean;
  readonly title: string;
  readonly detent?: 'auto' | 'sidechat';
  readonly full?: boolean;
  readonly onFullChange?: (full: boolean) => void;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Reusable mobile bottom sheet with smooth enter/exit transitions, swipe-down-to-dismiss on auto
 * detent sheets, and two-detent drag handle (`62%` <-> `95%`) on sidechat sheets.
 */
export function MobileBottomSheet({
  open,
  title,
  detent = 'auto',
  full = false,
  onFullChange,
  onClose,
  children,
}: MobileBottomSheetProps) {
  const panelRef = useRef<HTMLElement>(null);
  const dragRef = useRef<{ active: boolean; startY: number; startH: number; dy: number }>({
    active: false,
    startY: 0,
    startH: 0,
    dy: 0,
  });
  const [dragging, setDragging] = useState(false);
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);
  const [snapshot, setSnapshot] = useState({ title, detent, children });

  if (
    open &&
    (snapshot.title !== title || snapshot.detent !== detent || snapshot.children !== children)
  ) {
    setSnapshot({ title, detent, children });
  }
  if (open && !mounted) {
    setMounted(true);
    if (prefersReducedMotion()) {
      setVisible(true);
    }
  }
  if (!open && visible) {
    setVisible(false);
  }

  useEffect(() => {
    if (open) {
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    if (!mounted) return;
    const delay = prefersReducedMotion() ? 0 : SHEET_EXIT_MS;
    const timer = window.setTimeout(() => setMounted(false), delay);
    return () => window.clearTimeout(timer);
  }, [open, mounted]);

  if (!mounted) return null;

  const activeTitle = open ? title : snapshot.title;
  const activeDetent = open ? detent : snapshot.detent;
  const activeChildren = open ? children : snapshot.children;
  const isSideChat = activeDetent === 'sidechat';

  const handleGrabDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!panelRef.current) return;
    dragRef.current = {
      active: true,
      startY: e.clientY,
      startH: panelRef.current.getBoundingClientRect().height,
      dy: 0,
    };
    setDragging(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic environments */
    }
  };

  const handleGrabMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || !panelRef.current) return;
    const rawDy = e.clientY - dragRef.current.startY;
    dragRef.current.dy = rawDy;
    if (isSideChat) {
      const parentH = panelRef.current.parentElement?.getBoundingClientRect().height || 760;
      const nextH = Math.max(180, Math.min(parentH * 0.96, dragRef.current.startH - rawDy));
      panelRef.current.style.height = `${nextH}px`;
    } else {
      const resisted = rawDy >= 0 ? rawDy : rawDy * 0.14;
      panelRef.current.style.transform = `translateY(${resisted}px)`;
    }
  };

  const handleGrabEnd = () => {
    if (!dragRef.current.active || !panelRef.current) return;
    const dy = dragRef.current.dy;
    dragRef.current.active = false;
    setDragging(false);
    const panel = panelRef.current;
    if (isSideChat) {
      const parentH = panel.parentElement?.getBoundingClientRect().height || 760;
      const ratio = panel.getBoundingClientRect().height / parentH;
      panel.style.height = '';
      if (ratio < 0.36) {
        onClose();
      } else if (ratio > 0.78) {
        onFullChange?.(true);
      } else {
        onFullChange?.(false);
      }
    } else {
      panel.style.transform = '';
      if (dy > 72) {
        onClose();
      }
    }
  };

  return (
    <div
      role="presentation"
      aria-hidden={!visible || undefined}
      inert={!visible || undefined}
      className={cn(
        'absolute inset-0 z-40 flex items-end motion-safe:transition-opacity motion-safe:duration-[220ms] motion-safe:ease-out',
        visible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <div
        aria-hidden="true"
        data-sheet-scrim="true"
        onClick={() => {
          if (visible) onClose();
        }}
        className="absolute inset-0 z-0 bg-media-scrim/32 backdrop-blur-[1.5px]"
      />
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={activeTitle}
        data-sheet-state={visible ? 'open' : 'closing'}
        style={visible ? undefined : { transform: 'translateY(100%)' }}
        className={cn(
          'relative z-10 flex w-full flex-col overflow-hidden rounded-t-[28px] border-t border-border/80 pb-[max(24px,env(safe-area-inset-bottom,0px))] text-foreground [box-shadow:var(--ds-mobile-sheet-shadow)]',
          !dragging &&
            (isSideChat
              ? 'motion-safe:transition-[transform,height] motion-safe:duration-[300ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'
              : 'motion-safe:transition-transform motion-safe:duration-[300ms] motion-safe:ease-[cubic-bezier(0.32,0.72,0,1)]'),
          isSideChat ? cn('max-h-[95%]', full ? 'h-[95%]' : 'h-[62%]') : 'max-h-[86%]',
        )}
      >
        <div
          aria-hidden="true"
          data-sheet-backdrop-surface="true"
          className="pointer-events-none absolute inset-0 z-0 rounded-t-[28px] bg-background/95 backdrop-blur-2xl"
        />
        <div
          onPointerDown={handleGrabDown}
          onPointerMove={handleGrabMove}
          onPointerUp={handleGrabEnd}
          onPointerCancel={handleGrabEnd}
          className="relative z-10 flex shrink-0 cursor-grab touch-none justify-center pt-2.5 pb-1.5"
        >
          <span className="h-1 w-9 rounded-full bg-border-strong" />
        </div>

        <div className="relative z-10 flex shrink-0 items-center justify-between gap-2 px-4 pt-0.5 pb-2">
          <h3 className="truncate text-[15px] font-semibold tracking-tight text-foreground">
            {activeTitle}
          </h3>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="关闭"
            onClick={onClose}
            className="size-7 rounded-full bg-secondary/85 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </Button>
        </div>

        <div className="relative z-10 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-y-contain px-4 pt-1 pb-2">
          {activeChildren}
        </div>
      </section>
    </div>
  );
}
