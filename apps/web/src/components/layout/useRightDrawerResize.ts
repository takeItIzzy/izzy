import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';
import {
  computeMaxSplitDrawerWidth,
  createDrawerDragState,
  MIN_DRAWER_WIDTH,
  SHELL_PADDING_X,
  stepDrawerDrag,
  type DrawerDragState,
} from './rightDrawerResize';

export interface UseRightDrawerResizeOptions {
  readonly shellRef: RefObject<HTMLDivElement | null>;
  readonly sidebarRef: RefObject<HTMLDivElement | null>;
  readonly mainRef: RefObject<HTMLElement | null>;
  readonly asideRef: RefObject<HTMLElement | null>;
  readonly drawerInnerRef: RefObject<HTMLDivElement | null>;
  readonly sidebarOpen: boolean;
  readonly sidebarWidth: number;
  readonly rightDrawerOpen: boolean;
  readonly rightDrawerWidth: number;
  readonly mainCollapsed: boolean;
  readonly onMainCollapsedChange?: (collapsed: boolean) => void;
  readonly onResizeRightDrawer: (width: number) => void;
  readonly onCloseRightDrawer?: () => void;
}

export function useRightDrawerResize({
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
}: UseRightDrawerResizeOptions) {
  const dragRef = useRef<DrawerDragState | null>(null);
  const resizeRafRef = useRef<number | null>(null);
  const pendingClientXRef = useRef<number | null>(null);
  const snapTimerRef = useRef<number | null>(null);
  const snapAnimatingRef = useRef(false);

  const [isResizing, setIsResizing] = useState(false);
  const [isSnapAnimating, setIsSnapAnimating] = useState(false);
  const [isOvershooting, setIsOvershooting] = useState(false);
  const [dragPreviewCollapsed, setDragPreviewCollapsed] = useState<boolean | null>(null);
  const [dragPreviewDrawerClosed, setDragPreviewDrawerClosed] = useState(false);
  const [dragSnapWidth, setDragSnapWidth] = useState<number | null>(null);
  const [prevRightDrawerOpen, setPrevRightDrawerOpen] = useState(rightDrawerOpen);

  if (rightDrawerOpen !== prevRightDrawerOpen) {
    setPrevRightDrawerOpen(rightDrawerOpen);
    if (!rightDrawerOpen) {
      setIsResizing(false);
      setIsSnapAnimating(false);
      setIsOvershooting(false);
      setDragPreviewCollapsed(null);
      setDragPreviewDrawerClosed(false);
      setDragSnapWidth(null);
    }
  }

  const effectiveRightDrawerOpen = rightDrawerOpen && !dragPreviewDrawerClosed;
  const effectiveMainCollapsed =
    effectiveRightDrawerOpen && (dragPreviewCollapsed ?? mainCollapsed);
  const displayedDrawerWidth = dragSnapWidth ?? rightDrawerWidth;
  const isDirectDragging = isResizing && !isSnapAnimating;

  useEffect(() => {
    if (rightDrawerOpen) return;
    dragRef.current = null;
    document.documentElement.style.cursor = '';
    if (resizeRafRef.current !== null) {
      window.cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
    pendingClientXRef.current = null;
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    snapAnimatingRef.current = false;
    if (mainRef.current) {
      mainRef.current.style.opacity = '';
    }
    if (drawerInnerRef.current) {
      drawerInnerRef.current.style.opacity = '';
    }
  }, [drawerInnerRef, mainRef, rightDrawerOpen]);

  useEffect(() => {
    const mainEl = mainRef.current;
    const drawerInnerEl = drawerInnerRef.current;
    return () => {
      document.documentElement.style.cursor = '';
      if (resizeRafRef.current !== null) {
        window.cancelAnimationFrame(resizeRafRef.current);
        resizeRafRef.current = null;
      }
      pendingClientXRef.current = null;
      if (snapTimerRef.current !== null) {
        window.clearTimeout(snapTimerRef.current);
        snapTimerRef.current = null;
      }
      if (mainEl) {
        mainEl.style.opacity = '';
      }
      if (drawerInnerEl) {
        drawerInnerEl.style.opacity = '';
      }
    };
  }, [drawerInnerRef, mainRef]);

  const clearSnapAnimation = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
      snapTimerRef.current = null;
    }
    if (snapAnimatingRef.current) {
      snapAnimatingRef.current = false;
      setIsSnapAnimating(false);
    }
  }, []);

  const triggerSnapAnimation = useCallback(() => {
    if (snapTimerRef.current !== null) {
      window.clearTimeout(snapTimerRef.current);
    }
    snapAnimatingRef.current = true;
    setIsSnapAnimating(true);
    snapTimerRef.current = window.setTimeout(() => {
      snapTimerRef.current = null;
      snapAnimatingRef.current = false;
      setIsSnapAnimating(false);
    }, 280);
  }, []);

  const getCurrentMaxSplitWidth = useCallback(() => {
    const shellWidth = shellRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const currentSidebarWidth = sidebarOpen
      ? (sidebarRef.current?.getBoundingClientRect().width ?? sidebarWidth)
      : 0;
    return computeMaxSplitDrawerWidth({
      shellWidth,
      sidebarOpen,
      sidebarWidth: currentSidebarWidth,
    });
  }, [shellRef, sidebarOpen, sidebarRef, sidebarWidth]);

  const handleExpandMain = useCallback(() => {
    const maxWidth = getCurrentMaxSplitWidth();
    onResizeRightDrawer(maxWidth);
    onMainCollapsedChange?.(false);
  }, [getCurrentMaxSplitWidth, onMainCollapsedChange, onResizeRightDrawer]);

  const handleResizeStart = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!rightDrawerOpen || e.button !== 0 || dragRef.current) return;
    e.preventDefault();

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic environments without pointer capture */
    }

    const shellRect = shellRef.current?.getBoundingClientRect();
    const shellWidth = shellRect?.width ?? window.innerWidth;
    const currentSidebarWidth = sidebarOpen
      ? (sidebarRef.current?.getBoundingClientRect().width ?? sidebarWidth)
      : 0;
    const maxWidth = computeMaxSplitDrawerWidth({
      shellWidth,
      sidebarOpen,
      sidebarWidth: currentSidebarWidth,
    });
    const drawerRightEdge = (shellRect ? shellRect.right : shellWidth) - SHELL_PADDING_X;
    const startWidth = effectiveMainCollapsed
      ? maxWidth
      : (asideRef.current?.getBoundingClientRect().width ?? rightDrawerWidth);

    dragRef.current = createDrawerDragState({
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth,
      startCollapsed: effectiveMainCollapsed,
      drawerRightEdge,
      maxWidth,
      canCloseDrawer: Boolean(onCloseRightDrawer),
    });
    document.documentElement.style.cursor = 'col-resize';
    setIsResizing(true);
    setIsOvershooting(false);
  };

  const applyResizeClientX = useCallback(
    (clientX: number) => {
      const drag = dragRef.current;
      if (!drag) return;

      const step = stepDrawerDrag(drag, clientX);
      dragRef.current = step.nextState;

      if (step.collapsedChanged) {
        triggerSnapAnimation();
        setDragPreviewCollapsed(step.collapsed);
        setDragPreviewDrawerClosed(false);
        setDragSnapWidth(step.width);
        setIsOvershooting(false);
        if (mainRef.current) {
          mainRef.current.style.opacity = '';
        }
        if (drawerInnerRef.current) {
          drawerInnerRef.current.style.opacity = '';
          drawerInnerRef.current.style.minWidth = step.collapsed ? '' : `${step.width}px`;
        }
        if (asideRef.current) {
          asideRef.current.style.width = `${step.width}px`;
        }
        return;
      }

      if (step.drawerClosedChanged) {
        triggerSnapAnimation();
        setDragPreviewDrawerClosed(step.drawerClosed);
        setDragPreviewCollapsed(false);
        setDragSnapWidth(step.drawerClosed ? MIN_DRAWER_WIDTH : step.width);
        setIsOvershooting(false);
        if (mainRef.current) {
          mainRef.current.style.opacity = '';
        }
        if (drawerInnerRef.current) {
          drawerInnerRef.current.style.opacity = '';
          drawerInnerRef.current.style.minWidth = step.drawerClosed ? '' : `${step.width}px`;
        }
        if (asideRef.current) {
          asideRef.current.style.width = step.drawerClosed ? '0px' : `${step.width}px`;
        }
        return;
      }

      if (!step.collapsed && !step.drawerClosed) {
        if (step.isTrackingWidth && snapAnimatingRef.current) {
          clearSnapAnimation();
        }
        if (asideRef.current) {
          asideRef.current.style.width = `${step.width}px`;
        }
        if (drawerInnerRef.current) {
          drawerInnerRef.current.style.minWidth = `${step.width}px`;
          drawerInnerRef.current.style.opacity =
            step.closeResistanceProgress > 0 ? String(1 - step.closeResistanceProgress * 0.22) : '';
        }
        if (mainRef.current) {
          mainRef.current.style.opacity =
            step.resistanceProgress > 0 ? String(1 - step.resistanceProgress * 0.22) : '';
        }
        setIsOvershooting(step.resistanceProgress > 0 || step.closeResistanceProgress > 0);
      }
    },
    [asideRef, clearSnapAnimation, drawerInnerRef, mainRef, triggerSnapAnimation],
  );

  const handleResizeMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;

    pendingClientXRef.current = e.clientX;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      applyResizeClientX(e.clientX);
      return;
    }
    if (resizeRafRef.current !== null) return;
    resizeRafRef.current = window.requestAnimationFrame(() => {
      resizeRafRef.current = null;
      const nextX = pendingClientXRef.current;
      pendingClientXRef.current = null;
      if (nextX !== null) {
        applyResizeClientX(nextX);
      }
    });
  };

  const finishResize = (pointerId: number, commit: boolean) => {
    const drag = dragRef.current;
    if (!drag || pointerId !== drag.pointerId) return;
    if (resizeRafRef.current !== null) {
      window.cancelAnimationFrame(resizeRafRef.current);
      resizeRafRef.current = null;
    }
    const pendingX = pendingClientXRef.current;
    pendingClientXRef.current = null;
    let finalDrag = drag;
    if (commit && pendingX !== null) {
      finalDrag = stepDrawerDrag(drag, pendingX).nextState;
    }
    dragRef.current = null;
    document.documentElement.style.cursor = '';
    setIsResizing(false);
    setIsOvershooting(false);
    clearSnapAnimation();
    setDragPreviewCollapsed(null);
    setDragPreviewDrawerClosed(false);
    setDragSnapWidth(null);
    if (mainRef.current) {
      mainRef.current.style.opacity = '';
    }
    if (drawerInnerRef.current) {
      drawerInnerRef.current.style.opacity = '';
    }

    if (commit && finalDrag.drawerClosed && onCloseRightDrawer) {
      if (asideRef.current && rightDrawerOpen) {
        asideRef.current.style.width = '0px';
      }
      if (drawerInnerRef.current && rightDrawerOpen) {
        drawerInnerRef.current.style.minWidth = '';
      }
      onCloseRightDrawer();
      return;
    }

    if (commit) {
      if (asideRef.current && rightDrawerOpen) {
        asideRef.current.style.width = `${finalDrag.latestWidth}px`;
      }
      if (drawerInnerRef.current && rightDrawerOpen) {
        drawerInnerRef.current.style.minWidth = finalDrag.collapsed
          ? ''
          : `${finalDrag.latestWidth}px`;
      }
      onResizeRightDrawer(finalDrag.latestWidth);
      onMainCollapsedChange?.(finalDrag.collapsed);
    } else {
      if (asideRef.current && rightDrawerOpen) {
        asideRef.current.style.width = `${rightDrawerWidth}px`;
      }
      if (drawerInnerRef.current && rightDrawerOpen) {
        drawerInnerRef.current.style.minWidth = mainCollapsed ? '' : `${rightDrawerWidth}px`;
      }
    }
  };

  return {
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
  };
}
