import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  ArtifactCanvasLayout,
  ArtifactCanvasLayoutUpdateItem,
  ArtifactMeta,
} from '@izzy/shared';
import { LayoutGrid } from 'lucide-react';
import { canRevealInFinder } from '@/api/desktopBridge';
import { CanvasZoomBar } from '@/components/patterns/CanvasZoomBar';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { resolveArtifactDisplayPath, revealArtifactInFinder } from './localFileActions';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { clampScale, classifyCanvasWheelAction, computeWheelNextScale } from '@/lib/canvasZoom';
import { cn } from '@/lib/utils';
import { ArtifactCanvasCard } from './ArtifactCanvasCard';
import {
  ARTIFACT_CANVAS_GRID_SIZE,
  ARTIFACT_CANVAS_MAX_ZOOM,
  ARTIFACT_CANVAS_MIN_ZOOM,
  buildCommitLayoutUpdates,
  computeFitViewport,
  isCardVisibleInViewport,
  tidyCanvasLayouts,
  type ArtifactCanvasViewport,
} from './artifactCanvasLayout';

const viewportCacheByWorkspace = new Map<string, ArtifactCanvasViewport>();

const ZOOM_STEP = 0.2;

interface ActiveCanvasPan {
  readonly pointerId: number;
  readonly startClientX: number;
  readonly startClientY: number;
  readonly startPanX: number;
  readonly startPanY: number;
}

interface ActiveLayoutOverride {
  readonly artifactId: string;
  readonly layout: ArtifactCanvasLayout;
}

export interface ArtifactInfiniteCanvasProps {
  readonly workspaceId: string;
  readonly artifacts: readonly ArtifactMeta[];
  readonly resolvedLayouts: Readonly<Record<string, ArtifactCanvasLayout>>;
  readonly readOnly: boolean;
  readonly observeResize?: boolean;
  readonly onOpenArtifact: (artifactId: string) => void;
  readonly onCommitLayoutUpdates: (updates: readonly ArtifactCanvasLayoutUpdateItem[]) => void;
}

function getMaxZIndex(layouts: Readonly<Record<string, ArtifactCanvasLayout>>): number {
  let maxZ = 0;
  for (const layout of Object.values(layouts)) {
    if (layout.zIndex > maxZ) maxZ = layout.zIndex;
  }
  return maxZ;
}

export function ArtifactInfiniteCanvas({
  workspaceId,
  artifacts,
  resolvedLayouts,
  readOnly,
  observeResize = true,
  onOpenArtifact,
  onCommitLayoutUpdates,
}: ArtifactInfiniteCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const workspace = useWorkbenchStore((s) => s.workspacesById[workspaceId]);
  const revealEnabled = canRevealInFinder();
  const handleRevealArtifact = useCallback(
    (id: string) => {
      void revealArtifactInFinder(workspaceId, id);
    },
    [workspaceId],
  );
  const panRef = useRef<ActiveCanvasPan | null>(null);
  const animateTimerRef = useRef<number | null>(null);

  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });
  const [viewportState, setViewportState] = useState<ArtifactCanvasViewport | null>(
    () => viewportCacheByWorkspace.get(workspaceId) ?? null,
  );
  const [isPanning, setIsPanning] = useState(false);
  const [override, setOverride] = useState<ActiveLayoutOverride | null>(null);
  const [animateLayout, setAnimateLayout] = useState(false);

  const [prevWorkspaceId, setPrevWorkspaceId] = useState(workspaceId);
  if (workspaceId !== prevWorkspaceId) {
    setPrevWorkspaceId(workspaceId);
    setOverride(null);
    setAnimateLayout(false);
    setViewportState(viewportCacheByWorkspace.get(workspaceId) ?? null);
  }

  const viewport: ArtifactCanvasViewport = (() => {
    if (viewportState) return viewportState;
    const layouts = Object.values(resolvedLayouts);
    if (containerSize.w > 0 && containerSize.h > 0 && layouts.length > 0) {
      return computeFitViewport(layouts, containerSize.w, containerSize.h);
    }
    return { panX: 32, panY: 32, zoom: 1 };
  })();

  const viewportRef = useRef(viewport);
  const zoomRef = useRef(viewport.zoom);
  const artifactsRef = useRef(artifacts);
  const resolvedRef = useRef(resolvedLayouts);
  const overrideRef = useRef(override);
  const sizeRef = useRef(containerSize);
  const workspaceIdRef = useRef(workspaceId);

  useEffect(() => {
    viewportRef.current = viewport;
    zoomRef.current = viewport.zoom;
    artifactsRef.current = artifacts;
    resolvedRef.current = resolvedLayouts;
    overrideRef.current = override;
    sizeRef.current = containerSize;
    workspaceIdRef.current = workspaceId;
  }, [viewport, artifacts, resolvedLayouts, override, containerSize, workspaceId]);

  const setViewport = useCallback(
    (next: ArtifactCanvasViewport | ((prev: ArtifactCanvasViewport) => ArtifactCanvasViewport)) => {
      setViewportState((prev) => {
        const base = prev ?? viewportRef.current;
        const resolved = typeof next === 'function' ? next(base) : next;
        viewportRef.current = resolved;
        zoomRef.current = resolved.zoom;
        viewportCacheByWorkspace.set(workspaceIdRef.current, resolved);
        return resolved;
      });
    },
    [],
  );

  useEffect(() => {
    if (!observeResize) return;
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const commitMeasure = () => {
      rafId = 0;
      const w = el.clientWidth;
      const h = el.clientHeight;
      setContainerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(commitMeasure);
    };
    commitMeasure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(scheduleMeasure);
    obs.observe(el);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, [observeResize]);

  useEffect(
    () => () => {
      if (animateTimerRef.current !== null) {
        window.clearTimeout(animateTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      const wheelEvent = e as WheelEvent & { wheelDeltaY?: number };
      const action = classifyCanvasWheelAction(wheelEvent);
      e.preventDefault();
      if (action === 'pan') {
        setViewport((prev) => ({
          ...prev,
          panX: prev.panX - e.deltaX,
          panY: prev.panY - e.deltaY,
        }));
        return;
      }
      const rect = el.getBoundingClientRect();
      const cursorX = e.clientX - rect.left;
      const cursorY = e.clientY - rect.top;
      setViewport((prev) => {
        const nextZoom = computeWheelNextScale(
          prev.zoom,
          wheelEvent,
          ARTIFACT_CANVAS_MIN_ZOOM,
          ARTIFACT_CANVAS_MAX_ZOOM,
        );
        if (Math.abs(nextZoom - prev.zoom) < 0.0005) return prev;
        const worldX = (cursorX - prev.panX) / prev.zoom;
        const worldY = (cursorY - prev.panY) / prev.zoom;
        return {
          zoom: nextZoom,
          panX: cursorX - worldX * nextZoom,
          panY: cursorY - worldY * nextZoom,
        };
      });
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, [setViewport]);

  const zoomAroundCenter = useCallback(
    (targetZoom: number) => {
      const nextZoom = clampScale(targetZoom, ARTIFACT_CANVAS_MIN_ZOOM, ARTIFACT_CANVAS_MAX_ZOOM);
      const { w, h } = sizeRef.current;
      const cx = w > 0 ? w / 2 : 220;
      const cy = h > 0 ? h / 2 : 300;
      setViewport((prev) => {
        const worldX = (cx - prev.panX) / prev.zoom;
        const worldY = (cy - prev.panY) / prev.zoom;
        return {
          zoom: nextZoom,
          panX: cx - worldX * nextZoom,
          panY: cy - worldY * nextZoom,
        };
      });
    },
    [setViewport],
  );

  const handleFitView = useCallback(() => {
    const { w, h } = sizeRef.current;
    const layouts = Object.values(resolvedRef.current);
    if (layouts.length === 0 || w <= 0 || h <= 0) return;
    setViewport(computeFitViewport(layouts, w, h));
  }, [setViewport]);

  const handleTidy = useCallback(() => {
    if (readOnly) return;
    const updates = tidyCanvasLayouts(artifactsRef.current, resolvedRef.current);
    if (updates.length === 0) return;
    setAnimateLayout(true);
    if (animateTimerRef.current !== null) {
      window.clearTimeout(animateTimerRef.current);
    }
    animateTimerRef.current = window.setTimeout(() => {
      animateTimerRef.current = null;
      setAnimateLayout(false);
    }, 240);
    onCommitLayoutUpdates(updates);
  }, [onCommitLayoutUpdates, readOnly]);

  const handleBackdropPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.button === 1) e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    panRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startPanX: viewportRef.current.panX,
      startPanY: viewportRef.current.panY,
    };
    setIsPanning(true);
  };

  const handleBackdropPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    setViewport((prev) => ({
      ...prev,
      panX: pan.startPanX + (e.clientX - pan.startClientX),
      panY: pan.startPanY + (e.clientY - pan.startClientY),
    }));
  };

  const finishBackdropPan = (e: ReactPointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== e.pointerId) return;
    panRef.current = null;
    setIsPanning(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* ignore */
    }
  };

  const elevateOverride = useCallback((artifactId: string) => {
    const base = resolvedRef.current[artifactId];
    if (!base) return;
    setOverride({ artifactId, layout: { ...base, zIndex: getMaxZIndex(resolvedRef.current) + 1 } });
  }, []);

  const patchOverride = useCallback(
    (
      artifactId: string,
      patch: Partial<Pick<ArtifactCanvasLayout, 'x' | 'y' | 'width' | 'height'>>,
    ) => {
      setOverride((prev) => {
        if (prev && prev.artifactId === artifactId) {
          return { artifactId, layout: { ...prev.layout, ...patch } };
        }
        const base = resolvedRef.current[artifactId];
        if (!base) return prev;
        return {
          artifactId,
          layout: { ...base, ...patch, zIndex: getMaxZIndex(resolvedRef.current) + 1 },
        };
      });
    },
    [],
  );

  const commitCardPatch = useCallback(
    (
      artifactId: string,
      patch: Partial<Pick<ArtifactCanvasLayout, 'x' | 'y' | 'width' | 'height'>>,
    ) => {
      const current = overrideRef.current;
      const base = resolvedRef.current[artifactId];
      setOverride(null);
      if (!base) return;
      const nextLayout: ArtifactCanvasLayout = {
        ...base,
        ...patch,
        zIndex:
          current && current.artifactId === artifactId
            ? current.layout.zIndex
            : getMaxZIndex(resolvedRef.current) + 1,
      };
      onCommitLayoutUpdates(
        buildCommitLayoutUpdates(artifactsRef.current, resolvedRef.current, [
          { artifactId, layout: nextLayout },
        ]),
      );
    },
    [onCommitLayoutUpdates],
  );

  const clearOverride = useCallback((artifactId: string) => {
    setOverride((prev) => (prev?.artifactId === artifactId ? null : prev));
  }, []);

  const handleDragMove = useCallback(
    (artifactId: string, x: number, y: number) => patchOverride(artifactId, { x, y }),
    [patchOverride],
  );
  const handleDragEnd = useCallback(
    (artifactId: string, x: number, y: number) => commitCardPatch(artifactId, { x, y }),
    [commitCardPatch],
  );
  const handleResizeMove = useCallback(
    (artifactId: string, width: number, height: number) =>
      patchOverride(artifactId, { width, height }),
    [patchOverride],
  );
  const handleResizeEnd = useCallback(
    (artifactId: string, width: number, height: number) =>
      commitCardPatch(artifactId, { width, height }),
    [commitCardPatch],
  );

  let dotStep = ARTIFACT_CANVAS_GRID_SIZE * viewport.zoom;
  while (dotStep < 10) dotStep *= 2;
  const dotPosX = ((viewport.panX % dotStep) + dotStep) % dotStep;
  const dotPosY = ((viewport.panY % dotStep) + dotStep) % dotStep;

  const isMeasured = containerSize.w > 0 && containerSize.h > 0;
  const hasCards = artifacts.length > 0;

  return (
    <div
      ref={containerRef}
      data-artifact-canvas
      onPointerDown={handleBackdropPointerDown}
      onPointerMove={handleBackdropPointerMove}
      onPointerUp={finishBackdropPan}
      onPointerCancel={finishBackdropPan}
      onLostPointerCapture={finishBackdropPan}
      style={{
        backgroundImage: 'radial-gradient(circle, var(--ds-wf-dot) 1.25px, transparent 1.25px)',
        backgroundSize: `${dotStep}px ${dotStep}px`,
        backgroundPosition: `${dotPosX}px ${dotPosY}px`,
      }}
      className={cn(
        'relative h-full min-h-0 flex-1 overflow-hidden bg-transparent select-none touch-none',
        isPanning ? 'cursor-grabbing' : 'cursor-grab',
      )}
    >
      <CanvasZoomBar
        zoom={viewport.zoom}
        canFit={hasCards}
        onZoomOut={() => zoomAroundCenter(viewportRef.current.zoom - ZOOM_STEP)}
        onZoomIn={() => zoomAroundCenter(viewportRef.current.zoom + ZOOM_STEP)}
        onFitView={handleFitView}
        trailing={
          <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="整理对齐"
                  disabled={readOnly || !hasCards}
                  onClick={handleTidy}
                  className="size-6 rounded-full text-secondary-foreground hover:text-foreground"
                >
                  <LayoutGrid className="size-3.5" />
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={8}>
              整理对齐
            </TooltipContent>
          </Tooltip>
        }
      />

      <div
        style={
          {
            transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
            transformOrigin: '0 0',
            '--canvas-zoom': String(viewport.zoom),
          } as CSSProperties
        }
        className={cn('absolute top-0 left-0', isPanning && 'will-change-transform')}
      >
        {isMeasured
          ? artifacts.map((artifact) => {
              const baseLayout = resolvedLayouts[artifact.id] ?? {
                x: 0,
                y: 0,
                width: 264,
                height: 240,
                zIndex: 1,
              };
              const isInteracting = override?.artifactId === artifact.id;
              const layout = isInteracting ? override.layout : baseLayout;
              const pathInfo = resolveArtifactDisplayPath(artifact, workspace);
              return (
                <ArtifactCanvasCard
                  key={artifact.id}
                  artifact={artifact}
                  layout={layout}
                  zoomRef={zoomRef}
                  isVisible={isCardVisibleInViewport(
                    layout,
                    viewport,
                    containerSize.w,
                    containerSize.h,
                  )}
                  readOnly={readOnly}
                  animateLayout={animateLayout}
                  isInteracting={isInteracting}
                  displayPath={pathInfo.displayPath}
                  archivedHint={pathInfo.archivedHint}
                  onRevealInFinder={revealEnabled ? handleRevealArtifact : undefined}
                  onOpen={onOpenArtifact}
                  onDragStart={elevateOverride}
                  onDragMove={handleDragMove}
                  onDragEnd={handleDragEnd}
                  onDragCancel={clearOverride}
                  onResizeStart={elevateOverride}
                  onResizeMove={handleResizeMove}
                  onResizeEnd={handleResizeEnd}
                  onResizeCancel={clearOverride}
                />
              );
            })
          : null}
      </div>
    </div>
  );
}
