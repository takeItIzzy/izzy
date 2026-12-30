import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { DEFAULT_SIDEBAR_WIDTH } from './rightDrawerResize';
import { RightDrawerShellContext } from './RightDrawerShellContext';
import { useRightDrawerResize } from './useRightDrawerResize';

export interface WorkbenchShellProps {
  sidebar: ReactNode;
  sidebarOpen: boolean;
  sidebarWidth?: number;
  header: ReactNode;
  main: ReactNode;
  mainCollapsed?: boolean;
  onMainCollapsedChange?: (collapsed: boolean) => void;
  isDesktop?: boolean;
  expandMainLabel?: string;
  rightDrawer?: ReactNode;
  rightDrawerOpen: boolean;
  rightDrawerKeepAlive?: boolean;
  rightDrawerVariant?: 'default' | 'stacked-stage';
  rightDrawerWidth: number;
  onResizeRightDrawer: (width: number) => void;
  onCloseRightDrawer?: () => void;
}

/**
 * Top-level 3-pane desktop workbench frame (collapsible sidebar, main surface card, resizable right drawer).
 */
export function WorkbenchShell({
  sidebar,
  sidebarOpen,
  sidebarWidth = DEFAULT_SIDEBAR_WIDTH,
  header,
  main,
  mainCollapsed = false,
  onMainCollapsedChange,
  isDesktop = false,
  expandMainLabel = '展开对话区域',
  rightDrawer,
  rightDrawerOpen,
  rightDrawerKeepAlive = false,
  rightDrawerVariant = 'default',
  rightDrawerWidth,
  onResizeRightDrawer,
  onCloseRightDrawer,
}: WorkbenchShellProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const drawerInnerRef = useRef<HTMLDivElement>(null);

  const [prevRightDrawerOpen, setPrevRightDrawerOpen] = useState(rightDrawerOpen);
  const [rightDrawerClosing, setRightDrawerClosing] = useState(false);

  if (rightDrawerOpen !== prevRightDrawerOpen) {
    setPrevRightDrawerOpen(rightDrawerOpen);
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setRightDrawerClosing(!rightDrawerOpen && !prefersReducedMotion);
  }

  useEffect(() => {
    if (!rightDrawerClosing) return;
    const el = asideRef.current;
    if (!el) return;

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      setRightDrawerClosing(false);
    };

    const handleTransitionEnd = (event: TransitionEvent) => {
      if (event.target === el && event.propertyName === 'width') {
        finish();
      }
    };

    el.addEventListener('transitionend', handleTransitionEnd);
    const timer = window.setTimeout(finish, 340);

    return () => {
      el.removeEventListener('transitionend', handleTransitionEnd);
      window.clearTimeout(timer);
    };
  }, [rightDrawerClosing]);

  const {
    effectiveRightDrawerOpen,
    effectiveMainCollapsed,
    displayedDrawerWidth,
    isResizing,
    isDirectDragging,
    isOvershooting,
    dragPreviewDrawerClosed,
    handleExpandMain,
    handleResizeStart,
    handleResizeMove,
    finishResize,
  } = useRightDrawerResize({
    shellRef,
    sidebarRef,
    mainRef,
    asideRef,
    drawerInnerRef,
    sidebarOpen,
    sidebarWidth,
    rightDrawerOpen,
    rightDrawerWidth,
    mainCollapsed,
    onMainCollapsedChange,
    onResizeRightDrawer,
    onCloseRightDrawer,
  });

  const isRightDrawerSettledClosed = !rightDrawerOpen && !rightDrawerClosing;

  const rightDrawerContextValue = useMemo(
    () => ({
      mainCollapsed: effectiveMainCollapsed,
      needsTrafficLightInset: isDesktop && !sidebarOpen && effectiveMainCollapsed,
      isDesktop,
      isResizing,
      expandMainLabel,
      onExpandMain: handleExpandMain,
    }),
    [effectiveMainCollapsed, expandMainLabel, handleExpandMain, isDesktop, isResizing, sidebarOpen],
  );

  return (
    <div
      ref={shellRef}
      className="ds-workbench-shell flex h-screen w-screen overflow-clip p-2.5 text-foreground"
    >
      <div
        ref={sidebarRef}
        data-sidebar-shell="left"
        data-state={sidebarOpen ? 'open' : 'closed'}
        inert={!sidebarOpen || undefined}
        aria-hidden={!sidebarOpen || undefined}
        style={{ width: sidebarOpen ? `${sidebarWidth}px` : '0px' }}
        className={cn(
          'relative z-10 flex h-full shrink-0 justify-end overflow-visible',
          sidebarOpen
            ? 'visible mr-2.5 motion-safe:[transition:width_var(--ds-duration-panel)_var(--ds-ease-standard),margin-right_var(--ds-duration-panel)_var(--ds-ease-standard),visibility_0ms_linear_0ms]'
            : 'pointer-events-none invisible mr-0 motion-safe:[transition:width_var(--ds-duration-panel)_var(--ds-ease-standard),margin-right_var(--ds-duration-panel)_var(--ds-ease-standard),visibility_0ms_linear_var(--ds-duration-panel)]',
        )}
      >
        <div
          style={{ width: `${sidebarWidth}px` }}
          className={cn(
            'h-full shrink-0 motion-safe:transition-[translate,opacity] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
            sidebarOpen ? 'translate-x-0 opacity-100' : '-translate-x-2.5 opacity-0',
          )}
        >
          {sidebar}
        </div>
      </div>

      <div
        data-main-shell="center"
        data-state={effectiveMainCollapsed ? 'collapsed' : 'open'}
        inert={effectiveMainCollapsed || undefined}
        aria-hidden={effectiveMainCollapsed || undefined}
        className={cn(
          'relative z-10 flex h-full min-w-0 basis-0 overflow-hidden',
          effectiveMainCollapsed
            ? 'pointer-events-none invisible shrink grow-0'
            : 'visible shrink grow',
          !isDirectDragging &&
            (effectiveMainCollapsed
              ? 'motion-safe:[transition:flex-grow_var(--ds-duration-panel)_var(--ds-ease-standard),visibility_0ms_linear_var(--ds-duration-panel)]'
              : 'motion-safe:[transition:flex-grow_var(--ds-duration-panel)_var(--ds-ease-standard),visibility_0ms_linear_0ms]'),
        )}
      >
        <main
          ref={mainRef}
          className={cn(
            'relative flex h-full flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface-panel shadow-panel',
            effectiveMainCollapsed ? 'min-w-[380px] -translate-x-2.5 opacity-0' : 'min-w-0',
            !isDirectDragging &&
              'motion-safe:transition-[translate,opacity] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
            isResizing && 'pointer-events-none select-none',
          )}
        >
          {header}
          {main}
        </main>
      </div>

      {rightDrawer ? (
        <aside
          ref={asideRef}
          data-drawer-shell="right"
          data-state={effectiveRightDrawerOpen ? 'open' : 'closed'}
          data-main-collapsed={effectiveMainCollapsed ? 'true' : undefined}
          inert={!rightDrawerOpen || undefined}
          aria-hidden={!rightDrawerOpen || undefined}
          style={{ width: effectiveRightDrawerOpen ? `${displayedDrawerWidth}px` : '0px' }}
          className={cn(
            'relative flex h-full overflow-visible',
            effectiveMainCollapsed
              ? 'ml-0 min-w-0 shrink grow'
              : cn('shrink-0 grow-0', effectiveRightDrawerOpen ? 'ml-2.5' : 'ml-0'),
            !isDirectDragging &&
              'motion-safe:transition-[width,flex-grow,margin-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
          )}
        >
          {rightDrawerOpen ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="拖拽调整右侧面板宽度"
              onPointerDown={handleResizeStart}
              onPointerMove={handleResizeMove}
              onPointerUp={(e) => finishResize(e.pointerId, true)}
              onPointerCancel={(e) => finishResize(e.pointerId, false)}
              onLostPointerCapture={(e) => finishResize(e.pointerId, true)}
              title="拖拽调整右侧面板宽度"
              className={cn(
                'group/resize absolute top-3 bottom-3 z-20 flex touch-none select-none cursor-col-resize items-center justify-center',
                dragPreviewDrawerClosed
                  ? 'left-0 w-2.5'
                  : cn('-left-2.5', effectiveMainCollapsed && !sidebarOpen ? 'w-3' : 'w-2.5'),
              )}
            >
              <span
                className={cn(
                  'w-1 rounded-full transition-[height,background-color]',
                  isOvershooting
                    ? 'h-14 bg-primary'
                    : isResizing
                      ? 'h-10 bg-primary/70'
                      : 'h-10 bg-transparent group-hover/resize:bg-primary/60',
                )}
              />
            </div>
          ) : null}

          <div
            ref={drawerInnerRef}
            inert={dragPreviewDrawerClosed || undefined}
            aria-hidden={dragPreviewDrawerClosed || undefined}
            style={
              effectiveRightDrawerOpen
                ? {
                    width: '100%',
                    ...(effectiveMainCollapsed ? {} : { minWidth: `${displayedDrawerWidth}px` }),
                  }
                : { width: `${displayedDrawerWidth}px` }
            }
            className={cn(
              'flex shrink-0 flex-col overflow-hidden',
              rightDrawerVariant === 'default' &&
                'rounded-2xl border border-border bg-surface-panel shadow-panel',
              isResizing && 'pointer-events-none select-none',
              isRightDrawerSettledClosed && rightDrawerKeepAlive
                ? 'pointer-events-none fixed top-2.5 right-2.5 bottom-2.5 -z-10 translate-x-2.5 opacity-0'
                : isRightDrawerSettledClosed
                  ? 'pointer-events-none invisible relative h-full translate-x-2.5'
                  : cn(
                      'visible relative z-10 h-full',
                      !isDirectDragging &&
                        'motion-safe:transition-[translate,opacity] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
                      !effectiveRightDrawerOpen && 'pointer-events-none translate-x-2.5 opacity-0',
                    ),
            )}
          >
            <RightDrawerShellContext.Provider value={rightDrawerContextValue}>
              {rightDrawer}
            </RightDrawerShellContext.Provider>
          </div>
        </aside>
      ) : null}
    </div>
  );
}
