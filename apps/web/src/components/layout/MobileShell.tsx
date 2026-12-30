import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RenderActiveProvider } from '@/components/patterns/RenderActiveContext';
import { cn } from '@/lib/utils';

const MOBILE_AMBIENT_STYLE = {
  backgroundColor: 'var(--surface-sidebar)',
  backgroundImage:
    'radial-gradient(ellipse 185% 92% at -6% -4% in oklab, var(--ds-shell-glow-1) 0%, var(--ds-shell-glow-2) 28%, var(--ds-shell-glow-3) 54%, var(--ds-shell-glow-4) 74%, transparent 94%), linear-gradient(150deg in oklab, transparent 34%, var(--ds-shell-shade) 100%)',
};

const MOBILE_STAGE_STYLE = {
  background:
    'radial-gradient(ellipse 68% 56% at 22% 16% in oklab, var(--ds-mobile-stage-glow-1) 0%, transparent 70%), radial-gradient(ellipse 60% 54% at 82% 84% in oklab, var(--ds-mobile-stage-glow-2) 0%, transparent 72%), var(--ds-mobile-stage-base)',
};

const MOBILE_FRAME_STYLE = {
  background:
    'linear-gradient(145deg, var(--ds-mobile-frame-1) 0%, var(--ds-mobile-frame-2) 40%, var(--ds-mobile-frame-3) 76%, var(--ds-mobile-frame-1) 100%)',
};

const POP_EXIT_MS = 260;

export interface MobileStackLayer {
  readonly key: string;
  readonly content: ReactNode;
}

interface RenderedStackLayer {
  readonly key: string;
  readonly content: ReactNode;
  readonly phase: 'entering' | 'entered' | 'exiting';
}

export interface MobileShellProps {
  readonly desktopFrame: boolean;
  readonly controlsRail?: ReactNode;
  readonly mockKeyboard?: ReactNode;
  readonly primary: ReactNode;
  readonly bottomTabBar?: ReactNode;
  readonly stackLayers: readonly MobileStackLayer[];
  readonly animateStackTransition?: boolean;
  readonly onSwipeBack?: () => void;
  readonly overlays?: ReactNode;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window.navigator as Navigator & { standalone?: boolean }).standalone === true) {
    return true;
  }
  if (typeof window.matchMedia !== 'function') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches
  );
}

/**
 * Responsive mobile PWA shell rendering a metallic iPhone 16 Pro frame on wide preview viewports
 * and full `100dvh` safe-area chrome on real mobile or fullscreen mode, with multi-level push/pop
 * stack transitions. Interactive JS edge swipe-back applies only in `desktopFrame` preview mode;
 * real mobile viewports rely on native OS/browser history swipe gestures.
 */
export function MobileShell({
  desktopFrame,
  controlsRail,
  mockKeyboard,
  primary,
  bottomTabBar,
  stackLayers,
  animateStackTransition = true,
  onSwipeBack,
  overlays,
}: MobileShellProps) {
  const [renderedLayers, setRenderedLayers] = useState<RenderedStackLayer[]>(() =>
    stackLayers.map((l) => ({ key: l.key, content: l.content, phase: 'entered' as const })),
  );
  const [prevInput, setPrevInput] = useState(stackLayers);
  const primaryRef = useRef<HTMLDivElement>(null);
  const layerRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const dragRef = useRef<{ active: boolean; startX: number; dx: number; topKey: string | null }>({
    active: false,
    startX: 0,
    dx: 0,
    topKey: null,
  });
  const [draggingKey, setDraggingKey] = useState<string | null>(null);

  if (stackLayers !== prevInput) {
    setPrevInput(stackLayers);
    const skipAnimation = prefersReducedMotion() || !animateStackTransition;
    const nextKeys = new Set(stackLayers.map((l) => l.key));

    setRenderedLayers((prev) => {
      const prevByKey = new Map(prev.map((l) => [l.key, l]));
      const merged: RenderedStackLayer[] = [];

      for (const incoming of stackLayers) {
        const existing = prevByKey.get(incoming.key);
        if (existing && existing.phase !== 'exiting') {
          merged.push({ key: incoming.key, content: incoming.content, phase: existing.phase });
        } else {
          merged.push({
            key: incoming.key,
            content: incoming.content,
            phase: skipAnimation ? 'entered' : 'entering',
          });
        }
      }

      if (!skipAnimation) {
        for (const existing of prev) {
          if (!nextKeys.has(existing.key)) {
            merged.push({ ...existing, phase: 'exiting' });
          }
        }
      }

      return merged;
    });
  }

  const hasEntering = renderedLayers.some((l) => l.phase === 'entering');
  const hasExiting = renderedLayers.some((l) => l.phase === 'exiting');

  useEffect(() => {
    if (!hasEntering) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setRenderedLayers((prev) =>
          prev.some((l) => l.phase === 'entering')
            ? prev.map((l) => (l.phase === 'entering' ? { ...l, phase: 'entered' } : l))
            : prev,
        );
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [hasEntering]);

  useEffect(() => {
    if (!hasExiting) return;
    const timer = window.setTimeout(() => {
      setRenderedLayers((prev) => prev.filter((l) => l.phase !== 'exiting'));
    }, POP_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [hasExiting]);

  const activeLayers = renderedLayers.filter((l) => l.phase === 'entered');
  const hasActiveLayer = renderedLayers.some((l) => l.phase !== 'exiting');
  const topActiveKey = stackLayers.length > 0 ? stackLayers[stackLayers.length - 1]!.key : null;
  const underActiveKey = stackLayers.length > 1 ? stackLayers[stackLayers.length - 2]!.key : null;

  const getUnderElement = () =>
    underActiveKey ? (layerRefs.current[underActiveKey] ?? null) : primaryRef.current;

  const handleEdgeDown = (e: React.PointerEvent<HTMLDivElement>, key: string) => {
    if (!desktopFrame || !onSwipeBack || key !== topActiveKey) return;
    dragRef.current = { active: true, startX: e.clientX, dx: 0, topKey: key };
    setDraggingKey(key);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore synthetic pointer capture failure */
    }
  };

  const handleEdgeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current.active || !dragRef.current.topKey) return;
    const topEl = layerRefs.current[dragRef.current.topKey];
    const width = topEl?.getBoundingClientRect().width || 393;
    const dx = Math.max(0, e.clientX - dragRef.current.startX);
    dragRef.current.dx = dx;
    const progress = Math.min(1, dx / width);

    if (topEl) {
      topEl.style.transform = `translateX(${dx}px)`;
    }
    const underEl = getUnderElement();
    if (underEl) {
      underEl.style.transition = 'none';
      underEl.style.transform = `translateX(${-10 * (1 - progress)}%)`;
      const underScrim = underEl.querySelector<HTMLElement>('[data-stack-scrim="true"]');
      if (underScrim) {
        underScrim.style.transition = 'none';
        underScrim.style.opacity = String(1 - progress);
      }
    }
  };

  const handleEdgeEnd = () => {
    if (!dragRef.current.active) return;
    const { dx, topKey } = dragRef.current;
    dragRef.current.active = false;
    dragRef.current.topKey = null;
    setDraggingKey(null);
    const topEl = topKey ? layerRefs.current[topKey] : null;
    const underEl = getUnderElement();
    if (underEl) {
      underEl.style.transition = '';
      underEl.style.transform = '';
      const underScrim = underEl.querySelector<HTMLElement>('[data-stack-scrim="true"]');
      if (underScrim) {
        underScrim.style.transition = '';
        underScrim.style.opacity = '';
      }
    }
    if (dx > 96 && onSwipeBack) {
      if (topEl) topEl.style.transform = '';
      onSwipeBack();
    } else if (topEl) {
      topEl.style.transform = '';
    }
  };

  const topSafeClass = desktopFrame ? 'pt-11' : 'pt-[env(safe-area-inset-top,0px)]';
  const primaryCovered = hasActiveLayer && (activeLayers.length > 0 || hasEntering);
  const primaryFullyCovered = activeLayers.length > 0 && !hasEntering;

  const screenContent = (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-clip bg-transparent">
      <div
        ref={primaryRef}
        inert={primaryCovered || undefined}
        style={primaryCovered ? { transform: 'translateX(-10%)' } : undefined}
        className={cn(
          'absolute inset-0 flex flex-col overflow-hidden',
          animateStackTransition &&
            'motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.2,0.8,0.2,1)]',
          topSafeClass,
        )}
      >
        <RenderActiveProvider active={!primaryFullyCovered}>
          {primary}
          {bottomTabBar}
        </RenderActiveProvider>
        <div
          aria-hidden="true"
          data-stack-scrim="true"
          style={{ opacity: primaryCovered ? 1 : 0 }}
          className={cn(
            'pointer-events-none absolute inset-0 z-20 bg-media-scrim/12',
            animateStackTransition &&
              'motion-safe:transition-opacity motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.2,0.8,0.2,1)]',
          )}
        />
      </div>

      {renderedLayers.map((layer) => {
        const isExiting = layer.phase === 'exiting';
        const isEntering = layer.phase === 'entering';
        const isTopActive = layer.key === topActiveKey && !isExiting;
        const isCovered = !isExiting && !isTopActive && Boolean(topActiveKey);
        const stackIndex = Math.max(
          0,
          stackLayers.findIndex((s) => s.key === layer.key),
        );
        const zIndex = isExiting ? 25 + stackIndex : 20 + stackIndex;
        const isDraggingThis = draggingKey === layer.key;
        const layerTransform =
          isEntering || isExiting ? 'translateX(100%)' : isCovered ? 'translateX(-10%)' : undefined;

        return (
          <div
            key={layer.key}
            ref={(el) => {
              layerRefs.current[layer.key] = el;
            }}
            data-stack-layer={layer.key}
            data-stack-phase={layer.phase}
            aria-hidden={isExiting || isCovered || undefined}
            inert={isExiting || isCovered || undefined}
            style={{
              ...MOBILE_AMBIENT_STYLE,
              zIndex,
              ...(layerTransform ? { transform: layerTransform } : {}),
            }}
            className={cn(
              'absolute inset-0 flex flex-col overflow-hidden shadow-sidechat',
              animateStackTransition &&
                !isDraggingThis &&
                'motion-safe:transition-transform motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.2,0.8,0.2,1)]',
              isExiting && 'pointer-events-none',
            )}
          >
            {desktopFrame && isTopActive && onSwipeBack ? (
              <div
                aria-hidden="true"
                data-mobile-edge-swipe="true"
                onPointerDown={(e) => handleEdgeDown(e, layer.key)}
                onPointerMove={handleEdgeMove}
                onPointerUp={handleEdgeEnd}
                onPointerCancel={handleEdgeEnd}
                className="absolute top-14 bottom-20 left-0 z-30 w-5 touch-pan-y"
              />
            ) : null}
            <div
              className={cn(
                'flex min-h-0 flex-1 flex-col bg-surface-panel',
                topSafeClass,
                desktopFrame && 'pb-[14px]',
              )}
            >
              <RenderActiveProvider active={!(isCovered && !hasEntering)}>
                {layer.content}
              </RenderActiveProvider>
            </div>
            <div
              aria-hidden="true"
              data-stack-scrim="true"
              style={{ opacity: isCovered ? 1 : 0 }}
              className={cn(
                'pointer-events-none absolute inset-0 z-20 bg-media-scrim/12',
                animateStackTransition &&
                  !isDraggingThis &&
                  'motion-safe:transition-opacity motion-safe:duration-[260ms] motion-safe:ease-[cubic-bezier(0.2,0.8,0.2,1)]',
              )}
            />
          </div>
        );
      })}

      <div className="pointer-events-none absolute inset-0 z-40">{overlays}</div>
    </div>
  );

  const standalone = !desktopFrame && isStandalonePwa();

  useEffect(() => {
    if (desktopFrame) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlHeight = html.style.height;
    const prevBodyHeight = body.style.height;
    const prevHtmlBgColor = html.style.backgroundColor;
    const prevHtmlBgImage = html.style.backgroundImage;
    const prevHtmlBgSize = html.style.backgroundSize;
    const prevHtmlBgRepeat = html.style.backgroundRepeat;
    const prevBodyBgColor = body.style.backgroundColor;

    html.style.backgroundColor = 'var(--surface-sidebar)';
    html.style.backgroundImage = MOBILE_AMBIENT_STYLE.backgroundImage;
    html.style.backgroundSize = '100% 100vh';
    html.style.backgroundSize = '100% 100lvh';
    html.style.backgroundRepeat = 'no-repeat';
    body.style.backgroundColor = 'transparent';
    if (standalone) {
      html.style.height = '100vh';
      body.style.height = '100vh';
    }

    return () => {
      html.style.height = prevHtmlHeight;
      body.style.height = prevBodyHeight;
      html.style.backgroundColor = prevHtmlBgColor;
      html.style.backgroundImage = prevHtmlBgImage;
      html.style.backgroundSize = prevHtmlBgSize;
      html.style.backgroundRepeat = prevHtmlBgRepeat;
      body.style.backgroundColor = prevBodyBgColor;
    };
  }, [desktopFrame, standalone]);

  if (!desktopFrame) {
    return (
      <div
        className={cn(
          'flex w-full flex-col overflow-hidden bg-transparent text-foreground',
          standalone ? 'h-screen' : 'h-dvh',
        )}
      >
        {screenContent}
      </div>
    );
  }

  return (
    <div
      style={MOBILE_STAGE_STYLE}
      className="flex h-dvh w-screen items-center justify-center gap-12 overflow-hidden p-5 text-foreground"
    >
      {controlsRail}

      <div
        style={MOBILE_FRAME_STYLE}
        className="relative flex h-[min(852px,calc(100dvh-36px))] w-[399px] shrink-0 flex-col overflow-hidden rounded-[50px] p-[5px] shadow-[0_0_0_1px_var(--ds-shell-glow-2),0_32px_76px_-18px_var(--ds-shell-shade)]"
      >
        <div
          style={MOBILE_AMBIENT_STYLE}
          className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-[44px]"
        >
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 z-50 flex h-11 items-center justify-between px-6 text-[13px] font-semibold tracking-tight text-foreground"
          >
            <span>19:20</span>
            <span className="absolute top-2.5 left-1/2 h-7 w-[108px] -translate-x-1/2 rounded-full bg-foreground/95 dark:bg-card" />
            <span className="flex items-center gap-1.5 text-[10.5px]">
              <span>5G</span>
              <span className="inline-flex h-2.5 w-5 items-center rounded-[3px] border border-foreground/70 p-[1.5px]">
                <span className="h-full w-4/5 rounded-[1px] bg-foreground/85" />
              </span>
            </span>
          </div>

          {screenContent}
          {mockKeyboard}

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 z-50 flex h-[18px] items-center justify-center bg-transparent"
          >
            <span className="h-1 w-[124px] rounded-full bg-foreground/25" />
          </div>
        </div>
      </div>
    </div>
  );
}
