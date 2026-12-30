import {
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { cn } from '@/lib/utils';
import {
  getSwipeRevealGroupInternals,
  SwipeRevealGroup,
  SwipeRevealGroupContext,
  useSwipeRevealGroupController,
  type SwipeRevealGroupController,
  type SwipeRevealGroupProps,
  type SwipeRevealRowHandle,
} from './swipeRevealGroup';

export {
  SwipeRevealGroup,
  useSwipeRevealGroupController,
  type SwipeRevealGroupController,
  type SwipeRevealGroupProps,
  type SwipeRevealRowHandle,
};

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function scrollRowTo(el: HTMLElement, left: number): void {
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth';
  if (typeof el.scrollTo === 'function') {
    el.scrollTo({ left, behavior });
  } else {
    el.scrollLeft = left;
  }
}

function isRevealedPosition(el: HTMLElement, panel: HTMLElement): boolean {
  const width = panel.offsetWidth;
  return width > 0 ? el.scrollLeft >= width * 0.5 : el.scrollLeft > 2;
}

interface SnapEvent extends Event {
  readonly snapTargetInline?: Element | null;
}

export interface SwipeRevealRowProps {
  readonly ref?: Ref<SwipeRevealRowHandle>;
  readonly id: string;
  readonly actionsLabel: string;
  readonly className?: string;
  readonly overscrollBackdropClassName?: string;
  readonly children: ReactNode;
  readonly renderActions: (state: {
    readonly revealed: boolean;
    readonly close: () => void;
  }) => ReactNode;
}

/**
 * Horizontal CSS Scroll Snap swipe-to-reveal row with Safari/Firefox fallbacks
 * and coordinated single-open-row dismissal through `SwipeRevealGroup`.
 */
export function SwipeRevealRow({
  ref,
  id,
  actionsLabel,
  className,
  overscrollBackdropClassName,
  children,
  renderActions,
}: SwipeRevealRowProps) {
  const group = useContext(SwipeRevealGroupContext);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const overscrollBackdropRef = useRef<HTMLDivElement>(null);
  const closingRef = useRef(false);
  const [revealed, setRevealed] = useState(false);
  const [closeRequest, setCloseRequest] = useState(0);

  const isCurrentlyOpen = useCallback(
    () => !closingRef.current && (scrollerRef.current?.scrollLeft ?? 0) > 2,
    [],
  );

  const performDomClose = useCallback(() => {
    closingRef.current = true;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof HTMLElement && panelRef.current?.contains(activeEl)) activeEl.blur();
    const scroller = scrollerRef.current;
    if (!scroller) return;
    if (scroller.scrollLeft <= 1) {
      closingRef.current = false;
      return;
    }
    scrollRowTo(scroller, 0);
  }, []);

  const closeImpl = useCallback(() => {
    setRevealed(false);
    group?.notifyClosed(id);
    performDomClose();
  }, [group, id, performDomClose]);

  const close = useCallback(() => {
    if (group) {
      getSwipeRevealGroupInternals(group)?.handles.get(id)?.close();
      return;
    }
    setRevealed(false);
    setCloseRequest((n) => n + 1);
  }, [group, id]);

  useEffect(() => {
    if (closeRequest > 0) performDomClose();
  }, [closeRequest, performDomClose]);

  useImperativeHandle(ref, () => ({ close: closeImpl }), [closeImpl]);

  useEffect(() => {
    if (!group) return;
    return group.register(id, {
      close: closeImpl,
      isOpen: isCurrentlyOpen,
      containsNode: (node) => Boolean(node && scrollerRef.current?.contains(node)),
    });
  }, [group, id, closeImpl, isCurrentlyOpen]);

  const hasOverscrollBackdrop = Boolean(overscrollBackdropClassName);

  useEffect(() => {
    const scroller = scrollerRef.current;
    const content = contentRef.current;
    const panel = panelRef.current;
    const backdrop = overscrollBackdropRef.current;
    if (!scroller || !content || !panel) return;

    const supportsSnapEvents = 'onscrollsnapchange' in HTMLElement.prototype;
    let rafId: number | null = null;
    let settleTimer: number | null = null;

    const syncOverscrollBackdrop = () => {
      if (!backdrop) return;
      const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
      const overshoot = Math.max(0, scroller.scrollLeft - maxScroll);
      if (overshoot > 0.25) {
        backdrop.style.opacity = '1';
        backdrop.style.transform = `scaleX(${overshoot})`;
      } else if (backdrop.style.opacity !== '0') {
        backdrop.style.opacity = '0';
        backdrop.style.transform = 'scaleX(0)';
      }
    };

    const syncFromPosition = () => {
      const next = isRevealedPosition(scroller, panel);
      if (scroller.scrollLeft <= 2) {
        closingRef.current = false;
        setRevealed(false);
        group?.notifyClosed(id);
        return;
      }
      if (next) {
        setRevealed(true);
        if (!closingRef.current) {
          group?.notifyOpening(id);
        }
      } else {
        setRevealed(false);
      }
    };

    const resetClosingFlag = () => {
      closingRef.current = false;
    };

    const onScroll = () => {
      syncOverscrollBackdrop();
      if (scroller.scrollLeft <= 2) {
        closingRef.current = false;
        if (!supportsSnapEvents) {
          setRevealed(false);
          group?.notifyClosed(id);
        }
      } else if (!closingRef.current && scroller.scrollLeft > 4) {
        group?.notifyOpening(id);
      }

      if (supportsSnapEvents) return;

      if (rafId === null) {
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          setRevealed(isRevealedPosition(scroller, panel));
        });
      }
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        closingRef.current = false;
        syncFromPosition();
      }, 120);
    };

    const onScrollEnd = () => {
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
        settleTimer = null;
      }
      closingRef.current = false;
      syncOverscrollBackdrop();
      syncFromPosition();
    };

    const onScrollSnapChanging = (event: Event) => {
      if (closingRef.current) return;
      const target = (event as SnapEvent).snapTargetInline;
      if (target === panel) {
        setRevealed(true);
        group?.notifyOpening(id);
      } else if (target === content) {
        setRevealed(false);
      }
    };

    const onScrollSnapChange = (event: Event) => {
      closingRef.current = false;
      syncOverscrollBackdrop();
      const target = (event as SnapEvent).snapTargetInline;
      if (target === panel) {
        setRevealed(true);
        group?.notifyOpening(id);
      } else if (target === content) {
        setRevealed(false);
        group?.notifyClosed(id);
      } else {
        syncFromPosition();
      }
    };

    scroller.addEventListener('pointerdown', resetClosingFlag, { passive: true });
    scroller.addEventListener('touchstart', resetClosingFlag, { passive: true });
    scroller.addEventListener('wheel', resetClosingFlag, { passive: true });
    scroller.addEventListener('scroll', onScroll, { passive: true });

    if (supportsSnapEvents) {
      scroller.addEventListener('scrollsnapchanging', onScrollSnapChanging);
      scroller.addEventListener('scrollsnapchange', onScrollSnapChange);
    } else {
      scroller.addEventListener('scrollend', onScrollEnd);
    }
    syncOverscrollBackdrop();
    if (scroller.scrollLeft > 2) syncFromPosition();

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      if (backdrop) {
        backdrop.style.opacity = '0';
        backdrop.style.transform = 'scaleX(0)';
      }
      scroller.removeEventListener('pointerdown', resetClosingFlag);
      scroller.removeEventListener('touchstart', resetClosingFlag);
      scroller.removeEventListener('wheel', resetClosingFlag);
      scroller.removeEventListener('scroll', onScroll);
      if (supportsSnapEvents) {
        scroller.removeEventListener('scrollsnapchanging', onScrollSnapChanging);
        scroller.removeEventListener('scrollsnapchange', onScrollSnapChange);
      } else {
        scroller.removeEventListener('scrollend', onScrollEnd);
      }
    };
  }, [group, id, hasOverscrollBackdrop]);

  const handleContentClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    if (!isCurrentlyOpen()) return;
    e.preventDefault();
    e.stopPropagation();
    closeImpl();
  };

  const handleContentFocus = (e: FocusEvent<HTMLDivElement>) => {
    if (isCurrentlyOpen() && e.target instanceof Element && e.target.matches(':focus-visible')) {
      closeImpl();
    }
  };

  return (
    <div className={cn('relative overflow-hidden', className)}>
      {overscrollBackdropClassName ? (
        <div
          ref={overscrollBackdropRef}
          aria-hidden="true"
          data-swipe-overscroll-backdrop=""
          className={cn(
            'pointer-events-none absolute inset-y-0 right-0 w-px origin-right opacity-0',
            overscrollBackdropClassName,
          )}
          style={{ transform: 'scaleX(0)' }}
        />
      ) : null}
      <div
        ref={scrollerRef}
        data-swipe-reveal-row={id}
        data-swipe-revealed={revealed ? 'true' : 'false'}
        className="relative grid w-full grid-cols-[100%_max-content] overflow-x-auto overflow-y-hidden overscroll-x-none overscroll-y-auto supports-[overscroll-behavior:chain]:[overscroll-behavior:chain] [scroll-snap-type:x_mandatory] [scrollbar-width:none] motion-safe:scroll-smooth [&::-webkit-scrollbar]:hidden"
      >
        <div
          ref={contentRef}
          onClickCapture={handleContentClickCapture}
          onFocus={handleContentFocus}
          className="min-w-0 [scroll-snap-align:start] [scroll-snap-stop:always]"
        >
          {children}
        </div>
        <div
          ref={panelRef}
          role="group"
          aria-label={actionsLabel}
          aria-hidden={!revealed || undefined}
          className="flex items-stretch [scroll-snap-align:end] [scroll-snap-stop:always]"
        >
          {renderActions({ revealed, close })}
        </div>
      </div>
    </div>
  );
}
