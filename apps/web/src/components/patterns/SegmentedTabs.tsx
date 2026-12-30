import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export type SegmentedTabsSize = 'default' | 'sm';

export interface SegmentedThumbRect {
  left: number;
  top: number;
  width: number;
  height: number;
  borderRadius: string;
}

export interface SegmentedThumbState extends SegmentedThumbRect {
  visible: boolean;
  animatePosition: boolean;
}

function isSameRect(a: SegmentedThumbRect, b: SegmentedThumbRect): boolean {
  return (
    a.left === b.left &&
    a.top === b.top &&
    a.width === b.width &&
    a.height === b.height &&
    a.borderRadius === b.borderRadius
  );
}

export function computeNextThumbState(
  prev: SegmentedThumbState | null,
  nextRect: SegmentedThumbRect | null,
  options: { sameElement: boolean; fromResize: boolean },
): SegmentedThumbState | null {
  if (nextRect === null) {
    if (prev === null) return null;
    if (!prev.visible && !prev.animatePosition) return prev;
    return { ...prev, visible: false, animatePosition: false };
  }

  if (prev && prev.visible && options.sameElement && isSameRect(prev, nextRect)) {
    if (!options.fromResize || !prev.animatePosition) {
      return prev;
    }
    return { ...nextRect, visible: true, animatePosition: false };
  }

  const animatePosition = Boolean(prev?.visible && !options.sameElement && !options.fromResize);
  return { ...nextRect, visible: true, animatePosition };
}

export function measureRelativeToGroup(
  group: HTMLElement,
  target: HTMLElement,
): SegmentedThumbRect | null {
  if (target.offsetWidth <= 0 || target.offsetHeight <= 0) return null;

  let left = 0;
  let top = 0;
  let cur: HTMLElement | null = target;
  let reachedGroup = false;

  while (cur) {
    if (cur === group) {
      reachedGroup = true;
      break;
    }
    left += cur.offsetLeft;
    top += cur.offsetTop;
    const parent: Element | null = cur.offsetParent;
    cur = parent instanceof HTMLElement ? parent : null;
  }

  if (!reachedGroup) {
    const groupRect = group.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    left = targetRect.left - groupRect.left;
    top = targetRect.top - groupRect.top;
  }

  const borderRadius = getComputedStyle(target).borderRadius || '';
  return {
    left,
    top,
    width: target.offsetWidth,
    height: target.offsetHeight,
    borderRadius,
  };
}

interface SegmentedTabsContextValue {
  usesThumb: boolean;
  notifySync: () => void;
}

const SegmentedTabsContext = createContext<SegmentedTabsContextValue | null>(null);

export interface SegmentedTabsGroupProps extends ComponentProps<'div'> {
  size?: SegmentedTabsSize;
  activeIndex?: number;
  tabCount?: number;
}

const GROUP_SIZE_CLASS: Record<SegmentedTabsSize, string> = {
  default: 'h-8 rounded-xl',
  sm: 'h-7 rounded-lg',
};

const TAB_SIZE_CLASS: Record<SegmentedTabsSize, string> = {
  default: 'rounded-[calc(var(--radius)+2px)] text-[12px]',
  sm: 'rounded-md text-[11.5px]',
};

function computeLayoutSizeKey(groupEl: HTMLElement): string {
  const parts = [`${groupEl.offsetWidth}x${groupEl.offsetHeight}`];
  const tabs = groupEl.querySelectorAll<HTMLElement>('[data-segmented-tab]');
  for (const tab of tabs) {
    parts.push(`${tab.offsetLeft}:${tab.offsetTop}:${tab.offsetWidth}x${tab.offsetHeight}`);
  }
  return parts.join('|');
}

/**
 * Recessed segmented control track shared by header drawer tabs and toolbar toggles.
 * Automatically measures the active button and slides a single elevated pill across tabs.
 */
export function SegmentedTabsGroup({
  size = 'default',
  activeIndex,
  tabCount,
  className,
  children,
  ref,
  ...props
}: SegmentedTabsGroupProps) {
  const groupRef = useRef<HTMLDivElement | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);
  const layoutSizeKeyRef = useRef('');
  const [thumb, setThumb] = useState<SegmentedThumbState | null>(null);

  const mergedRef = useCallback(
    (node: HTMLDivElement | null) => {
      groupRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        ref.current = node;
      }
    },
    [ref],
  );

  const syncThumb = useCallback((fromResize = false) => {
    const groupEl = groupRef.current;
    if (!groupEl) return;

    layoutSizeKeyRef.current = computeLayoutSizeKey(groupEl);
    const activeEl = groupEl.querySelector<HTMLElement>('[data-segmented-active="true"]');
    if (activeEl) {
      const rect = measureRelativeToGroup(groupEl, activeEl);
      if (rect === null) return;
      const sameElement = activeEl === activeElRef.current;
      activeElRef.current = activeEl;
      setThumb((prev) => computeNextThumbState(prev, rect, { sameElement, fromResize }));
      return;
    }

    activeElRef.current = null;
    setThumb((prev) => computeNextThumbState(prev, null, { sameElement: false, fromResize }));
  }, []);

  const notifySync = useCallback(() => {
    syncThumb(false);
  }, [syncThumb]);

  useIsomorphicLayoutEffect(() => {
    syncThumb(false);
  }, [children, activeIndex, tabCount, size, syncThumb]);

  useEffect(() => {
    const groupEl = groupRef.current;
    if (!groupEl || typeof ResizeObserver === 'undefined') return;

    layoutSizeKeyRef.current = computeLayoutSizeKey(groupEl);
    const observer = new ResizeObserver(() => {
      const nextKey = computeLayoutSizeKey(groupEl);
      if (nextKey === layoutSizeKeyRef.current) return;
      syncThumb(true);
    });

    observer.observe(groupEl);
    for (const tab of groupEl.querySelectorAll<HTMLElement>('[data-segmented-tab]')) {
      observer.observe(tab);
    }

    return () => observer.disconnect();
  }, [children, activeIndex, tabCount, size, syncThumb]);

  const hasIndexedFallback = activeIndex !== undefined && tabCount !== undefined && tabCount > 1;
  const clampedIndex = hasIndexedFallback ? Math.max(0, Math.min(tabCount - 1, activeIndex)) : 0;
  const usesThumb = thumb !== null || hasIndexedFallback;

  const ctxValue = useMemo<SegmentedTabsContextValue>(
    () => ({ usesThumb, notifySync }),
    [usesThumb, notifySync],
  );

  return (
    <div
      ref={mergedRef}
      className={cn(
        'relative inline-flex items-center gap-0.5 [background:var(--ds-segmented-track-bg)] p-0.5 [box-shadow:var(--ds-segmented-track-shadow)] backdrop-blur-md',
        GROUP_SIZE_CLASS[size],
        className,
      )}
      {...props}
    >
      {thumb !== null ? (
        <div
          aria-hidden="true"
          data-segmented-slider=""
          className={cn(
            'pointer-events-none absolute top-0 left-0 z-0 [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] forced-colors:border forced-colors:border-[Highlight]',
            size === 'default' ? 'rounded-[calc(var(--radius)+2px)]' : 'rounded-md',
            thumb.animatePosition
              ? 'motion-safe:transition-[transform,width,height,border-radius,opacity] motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'
              : 'motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out',
            thumb.visible ? 'opacity-100' : 'opacity-0',
          )}
          style={{
            width: `${thumb.width}px`,
            height: `${thumb.height}px`,
            borderRadius: thumb.borderRadius || undefined,
            transform: `translate3d(${thumb.left}px, ${thumb.top}px, 0)`,
          }}
        />
      ) : hasIndexedFallback ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0.5 overflow-visible rounded-[inherit]"
        >
          <div
            data-segmented-slider=""
            className={cn(
              'h-full [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)] forced-colors:border forced-colors:border-[Highlight]',
              size === 'default' ? 'rounded-[calc(var(--radius)+2px)]' : 'rounded-md',
            )}
            style={{
              width: `${100 / tabCount}%`,
              transform: `translateX(${clampedIndex * 100}%)`,
            }}
          />
        </div>
      ) : null}
      <SegmentedTabsContext.Provider value={ctxValue}>{children}</SegmentedTabsContext.Provider>
    </div>
  );
}

export interface SegmentedTabButtonProps extends Omit<
  ComponentProps<typeof Button>,
  'variant' | 'size'
> {
  active?: boolean;
  iconOnly?: boolean;
  size?: SegmentedTabsSize;
  sliding?: boolean;
}

/**
 * Tab/toggle button inside a `SegmentedTabsGroup` with unified elevated active pill styling.
 */
export function SegmentedTabButton({
  active,
  iconOnly = false,
  size = 'default',
  sliding = false,
  className,
  role,
  ...props
}: SegmentedTabButtonProps) {
  const ctx = useContext(SegmentedTabsContext);
  const isSliding = sliding || Boolean(ctx?.usesThumb);

  useIsomorphicLayoutEffect(() => {
    ctx?.notifySync();
  }, [ctx, active]);

  const paddingClass = iconOnly
    ? 'aspect-square px-0'
    : size === 'default'
      ? 'gap-1.5 px-2.5'
      : 'gap-1.5 px-2';

  return (
    <Button
      variant="ghost"
      size="xs"
      role={role}
      data-segmented-tab=""
      data-segmented-active={active ? 'true' : undefined}
      aria-pressed={active !== undefined && role !== 'tab' ? active : undefined}
      className={cn(
        'h-full font-medium',
        TAB_SIZE_CLASS[size],
        paddingClass,
        isSliding
          ? cn(
              'relative z-1 bg-transparent shadow-none transition-colors duration-200 hover:bg-transparent active:translate-y-0',
              active
                ? 'font-semibold text-foreground hover:text-foreground'
                : 'font-medium text-muted-foreground hover:text-foreground',
            )
          : active
            ? 'relative z-1 font-semibold text-foreground [background:var(--ds-segmented-thumb-bg)] [box-shadow:var(--ds-segmented-thumb-shadow)] hover:[background:var(--ds-segmented-thumb-bg)] hover:text-foreground forced-colors:border forced-colors:border-[Highlight]'
            : 'relative z-1 font-medium text-muted-foreground hover:bg-transparent hover:text-foreground',
        className,
      )}
      {...props}
    />
  );
}
