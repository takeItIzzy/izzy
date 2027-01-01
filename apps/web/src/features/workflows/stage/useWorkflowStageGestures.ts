import { useEffect, useMemo, useRef, useState } from 'react';
import { isSubworkflowNode, type WorkflowNodeDef, type WorkflowRun } from '@izzy/shared';
import { classifyCanvasWheelAction } from '@/features/workflows/workflowCanvasZoom';
import { FLIP_EASE } from '@/features/workflows/workflowFlipMotion';
import {
  computeChildStartCameraFromParent,
  computeCoupledParentCamera,
  computeFitCamera,
  computeOpticalBlend,
  computeParentChildCoupling,
  computeStageGraphModel,
  computeWingsRect,
  easeOutQuart,
  formatLayerFilter,
  formatLayerTransform,
  interpolateCamera,
  smoothstep,
  type ParentChildCoupling,
  type StageCamera,
  type StageGraphModel,
} from './workflowStageCamera';

/**
 * Pure layout geometry fingerprint so unrelated WS run updates (summaries, rounds, tokens, or
 * other runs) do not invalidate stage layout models or interrupt running depth animations.
 */
export function buildStageRunGeometrySignature(
  run: WorkflowRun,
  resolveSubNodeCount: (node: WorkflowNodeDef) => number,
  stageSize: { readonly w: number; readonly h: number },
): string {
  const nodesSig = run.graph.nodes
    .map((n) => {
      const widthBucket = isSubworkflowNode(n) ? (resolveSubNodeCount(n) >= 3 ? 'W' : 'S') : '';
      const runningFlag = run.nodeStates[n.id]?.status === 'running' ? 'R' : '';
      return `${n.id}:${n.kind}:${widthBucket}:${runningFlag}`;
    })
    .join(',');
  const edgesSig = run.graph.edges
    .map(
      (e) =>
        `${e.id}|${e.from}|${e.to ?? ''}|${e.sourceExitId ?? ''}|${e.targetExitId ?? ''}|${e.label}|${e.maxTraversals ?? ''}|${e.onLimitReached}`,
    )
    .join(',');
  const exitsSig = (run.graph.exits ?? []).map((ex) => `${ex.id}|${ex.label}`).join(',');
  return `${run.id}#${run.parentNodeId ?? ''}#${Math.round(stageSize.w)}x${Math.round(stageSize.h)}#N[${nodesSig}]#E[${edgesSig}]#X[${exitsSig}]`;
}

/**
 * Memoizes active and immediate-parent graph models by geometry signature so unrelated WS run
 * updates keep model object references and coupling stable.
 */
export function useCachedStageGraphModels(opts: {
  readonly displayedRun: WorkflowRun | undefined;
  readonly immediateParentRun: WorkflowRun | null;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly resolveSubNodeCountFor: (
    run: WorkflowRun | undefined,
  ) => (node: WorkflowNodeDef) => number;
}) {
  const { displayedRun, immediateParentRun, stageSize, resolveSubNodeCountFor } = opts;
  const displayedParentNodeId = displayedRun?.parentNodeId ?? null;
  const currentGeoSig = displayedRun
    ? buildStageRunGeometrySignature(displayedRun, resolveSubNodeCountFor(displayedRun), stageSize)
    : null;
  const parentGeoSig = immediateParentRun
    ? buildStageRunGeometrySignature(
        immediateParentRun,
        resolveSubNodeCountFor(immediateParentRun),
        stageSize,
      )
    : null;

  const [cache, setCache] = useState<{
    readonly currentSig: string | null;
    readonly currentModel: StageGraphModel | null;
    readonly parentSig: string | null;
    readonly parentModel: StageGraphModel | null;
  }>({ currentSig: null, currentModel: null, parentSig: null, parentModel: null });

  let currentModel = cache.currentModel;
  let parentModel = cache.parentModel;
  if (cache.currentSig !== currentGeoSig || cache.parentSig !== parentGeoSig) {
    currentModel =
      cache.currentSig === currentGeoSig
        ? cache.currentModel
        : displayedRun
          ? computeStageGraphModel(displayedRun, stageSize, resolveSubNodeCountFor(displayedRun))
          : null;
    parentModel =
      cache.parentSig === parentGeoSig
        ? cache.parentModel
        : immediateParentRun
          ? computeStageGraphModel(
              immediateParentRun,
              stageSize,
              resolveSubNodeCountFor(immediateParentRun),
            )
          : null;
    setCache({ currentSig: currentGeoSig, currentModel, parentSig: parentGeoSig, parentModel });
  }

  const coupling = useMemo(
    () =>
      parentModel && currentModel && displayedParentNodeId
        ? computeParentChildCoupling(parentModel, currentModel, displayedParentNodeId)
        : null,
    [currentModel, displayedParentNodeId, parentModel],
  );

  return { currentGeoSig, parentGeoSig, currentModel, parentModel, coupling };
}

export interface PendingPostDepthPan {
  readonly runId: string;
  readonly resolveTarget: (settledCam: StageCamera) => StageCamera;
  readonly durationMs: number;
}

export function hasCameraDelta(a: StageCamera, b: StageCamera): boolean {
  return Math.hypot(a.tx - b.tx, a.ty - b.ty) >= 1.5 || Math.abs(a.scale - b.scale) >= 0.001;
}

export function launchDepthTransition(opts: {
  readonly kind: 'dive' | 'float';
  readonly prevCam: StageCamera | null;
  readonly prevParentCam: StageCamera | null;
  readonly activeModel: StageGraphModel;
  readonly activeCoupling: ParentChildCoupling | null;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly depth: number;
  readonly theme: 'light' | 'dark';
  readonly onFrameStart: (startCam: StageCamera) => void;
  readonly setAndPaint: (cam: StageCamera, overrides?: BlendOverrides, syncZoom?: boolean) => void;
  readonly onSettled: (targetCam: StageCamera) => void;
  readonly runRafTransition: (
    durationMs: number,
    drawFrame: (rawT: number) => void,
    onComplete: () => void,
    markDepth: boolean,
  ) => void;
}): void {
  const { kind, activeModel, activeCoupling, stageSize, depth, theme } = opts;
  const startCam =
    kind === 'float'
      ? opts.prevParentCam!
      : computeChildStartCameraFromParent(opts.prevCam!, activeCoupling!);
  const targetCam = computeFitCamera(activeModel, stageSize, depth);
  opts.onFrameStart(startCam);
  opts.runRafTransition(
    kind === 'float' ? 420 : 500,
    (rawT) => {
      const p = easeOutQuart(rawT);
      const cam = interpolateCamera(startCam, targetCam, activeModel.contentRect, p);
      opts.setAndPaint(cam, resolveDepthTransitionOverrides(kind, p, smoothstep, theme));
    },
    () => {
      opts.setAndPaint(
        targetCam,
        kind === 'float' ? { childOpacity: 1, childBlurPx: 0 } : undefined,
        true,
      );
      opts.onSettled(targetCam);
    },
    true,
  );
}

export interface CameraVisualFrame {
  readonly camera: StageCamera;
  readonly childOpacity: number;
  readonly childBlurPx: number;
}

export interface BlendOverrides {
  readonly childOpacity?: number;
  readonly childBlurPx?: number;
  readonly parentOpacity?: number;
  readonly parentBlurPx?: number;
  readonly portalMiniOpacity?: number;
}

export function writeLayerDomFrame(opts: {
  readonly activeCam: StageCamera;
  readonly activeLayerEl: HTMLDivElement | null;
  readonly activeTransformEl: HTMLDivElement | null;
  readonly parentLayerEl: HTMLDivElement | null;
  readonly parentTransformEl: HTMLDivElement | null;
  readonly wingsEl: HTMLDivElement | null;
  readonly coupling: ParentChildCoupling | null;
  readonly currentModel: StageGraphModel | null;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly theme: 'light' | 'dark';
  readonly overrides?: BlendOverrides;
}): { readonly frame: CameraVisualFrame; readonly parentCam: StageCamera | null } {
  const { activeCam, coupling, currentModel, stageSize, theme, overrides } = opts;
  const blend = coupling ? computeOpticalBlend(activeCam.scale, coupling, theme) : null;
  const childOpacity = overrides?.childOpacity ?? blend?.childOpacity ?? 1;
  const childBlurPx = overrides?.childBlurPx ?? blend?.childBlurPx ?? 0;

  if (opts.activeTransformEl) {
    opts.activeTransformEl.style.transform = formatLayerTransform(activeCam);
  }
  if (opts.activeLayerEl) {
    opts.activeLayerEl.style.opacity = childOpacity.toFixed(3);
    opts.activeLayerEl.style.filter = formatLayerFilter(childBlurPx);
  }

  let parentCam: StageCamera | null = null;
  if (coupling && opts.parentTransformEl && opts.parentLayerEl) {
    parentCam = computeCoupledParentCamera(activeCam, coupling);
    opts.parentTransformEl.style.transform = formatLayerTransform(parentCam);
    opts.parentLayerEl.style.opacity = (
      overrides?.parentOpacity ??
      blend?.parentOpacity ??
      1
    ).toFixed(3);
    opts.parentLayerEl.style.filter = formatLayerFilter(
      overrides?.parentBlurPx ?? blend?.parentBlurPx ?? 0,
    );
    opts.parentLayerEl.style.setProperty(
      '--portal-mini-opacity',
      (overrides?.portalMiniOpacity ?? blend?.portalMiniOpacity ?? 0).toFixed(3),
    );
  }

  if (opts.wingsEl && currentModel) {
    const wRect = computeWingsRect(currentModel.contentRect, activeCam, stageSize);
    Object.assign(opts.wingsEl.style, {
      left: `${wRect.left.toFixed(1)}px`,
      top: `${wRect.top.toFixed(1)}px`,
      width: `${wRect.width.toFixed(1)}px`,
      opacity: childOpacity.toFixed(3),
      visibility: childOpacity < 0.08 ? 'hidden' : 'visible',
    });
  }
  return { frame: { camera: activeCam, childOpacity, childBlurPx }, parentCam };
}

export function resolveDepthTransitionOverrides(
  kind: 'dive' | 'float',
  p: number,
  smoothstepFn: (edge0: number, edge1: number, x: number) => number,
  theme: 'light' | 'dark',
): BlendOverrides {
  const bgOpacity = theme === 'dark' ? 0.34 : 0.3;
  if (kind === 'float') {
    const s = smoothstepFn(0, 0.72, p);
    return {
      childOpacity: bgOpacity + (1 - bgOpacity) * s,
      childBlurPx: 3.0 * (1 - s),
    };
  }
  return {
    childOpacity: smoothstepFn(0.1, 0.68, p),
    childBlurPx: (1 - smoothstepFn(0.05, 0.65, p)) * 3.0,
    parentOpacity: 1 + (bgOpacity - 1) * smoothstepFn(0, 0.85, p),
    parentBlurPx: 3.0 * smoothstepFn(0, 0.85, p),
    portalMiniOpacity: 1 - smoothstepFn(0, 0.45, p),
  };
}

export function startRafLoop(opts: {
  readonly durationMs: number;
  readonly reducedMotion: boolean;
  readonly drawFrame: (rawT: number) => void;
  readonly onComplete: () => void;
  readonly rafRef: React.RefObject<number | null>;
  readonly onDepthActiveChange: (active: boolean) => void;
  readonly markDepth: boolean;
}): void {
  if (opts.reducedMotion) {
    opts.drawFrame(1);
    opts.onComplete();
    return;
  }
  opts.drawFrame(0);
  opts.onDepthActiveChange(opts.markDepth);
  const startTs = performance.now();
  const tick = (now: number) => {
    const rawT = Math.min(1, (now - startTs) / opts.durationMs);
    opts.drawFrame(rawT);
    if (rawT < 1) {
      opts.rafRef.current = window.requestAnimationFrame(tick);
    } else {
      opts.rafRef.current = null;
      opts.onDepthActiveChange(false);
      opts.onComplete();
    }
  };
  opts.rafRef.current = window.requestAnimationFrame(tick);
}

/**
 * Pure WAAPI open (240ms) or close (185ms) transform/opacity transition for the peek card
 * anchored from `left center` without any node-to-card metaball bridge.
 */
export function startPeekCardWaapiMotion(
  cardEl: HTMLDivElement,
  closing: boolean,
  onSettle: () => void,
): () => void {
  const prevOrigin = cardEl.style.transformOrigin;
  cardEl.style.transformOrigin = 'left center';
  const anim = closing
    ? cardEl.animate(
        [
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
          { opacity: 0, transform: 'translate3d(-10px, 0, 0) scale(0.96)' },
        ],
        { duration: 185, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' },
      )
    : cardEl.animate(
        [
          { opacity: 0, transform: 'translate3d(-12px, 0, 0) scale(0.96)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
        ],
        { duration: 240, easing: FLIP_EASE },
      );

  let finished = false;
  const settle = () => {
    if (finished) return;
    finished = true;
    cardEl.style.transformOrigin = prevOrigin;
    onSettle();
  };
  const cancel = () => {
    anim.cancel();
    settle();
  };
  anim.addEventListener('finish', settle, { once: true });
  anim.addEventListener('cancel', settle, { once: true });
  return cancel;
}

const FIXED_CHROME_SELECTOR =
  '[data-stage-hud], [data-workflow-compass-card], [data-workflow-compass-capsule], [data-canvas-zoom-bar], [data-node-attention-anchor], [data-edge-popover], [data-node-attention-popover]';
const NO_DRAG_INPUT_SELECTOR = 'input, textarea, [contenteditable="true"]';

export interface UseWorkflowStageGesturesOptions {
  readonly stageRef: React.RefObject<HTMLDivElement | null>;
  readonly wasDragRef: React.RefObject<boolean>;
  readonly onPan: (dx: number, dy: number) => void;
  readonly onWheelZoom: (
    e: WheelEvent,
    stagePoint: { readonly x: number; readonly y: number },
  ) => void;
}

/**
 * Attaches canvas wheel zoom/pan and left-button drag gestures to the runtime workflow stage.
 * Only fixed Chrome, input controls, and vertically scrollable `[data-peek-scroll]` regions retain
 * native interaction; the rest of the peek card and wing capsules let gestures pass through.
 */
export function useWorkflowStageGestures({
  stageRef,
  wasDragRef,
  onPan,
  onWheelZoom,
}: UseWorkflowStageGesturesOptions): void {
  const panRef = useRef(onPan);
  const zoomRef = useRef(onWheelZoom);

  useEffect(() => {
    panRef.current = onPan;
    zoomRef.current = onWheelZoom;
  }, [onPan, onWheelZoom]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const handleWheel = (e: WheelEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      const wheelEvent = e as WheelEvent & { wheelDeltaY?: number };
      const action = classifyCanvasWheelAction(wheelEvent);
      const isPinchOrModZoom = action === 'pinch-zoom' || e.ctrlKey || e.metaKey;

      if (!isPinchOrModZoom) {
        if (target?.closest(FIXED_CHROME_SELECTOR)) return;
        const peekScroll = target?.closest<HTMLElement>('[data-peek-scroll]');
        if (peekScroll) {
          const canScrollY = peekScroll.scrollHeight > peekScroll.clientHeight + 1;
          const isHorizontalPan = action === 'pan' && Math.abs(e.deltaX) > Math.abs(e.deltaY);
          if (canScrollY && !isHorizontalPan) return;
        }
      }

      if (action === 'pan' && !isPinchOrModZoom) {
        if (e.deltaX === 0 && e.deltaY === 0) return;
        e.preventDefault();
        panRef.current(-e.deltaX, -e.deltaY);
        return;
      }

      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomRef.current(e, { x: e.clientX - rect.left, y: e.clientY - rect.top });
    };

    let dragState: {
      pointerId: number;
      lastX: number;
      lastY: number;
      startX: number;
      startY: number;
    } | null = null;
    let resetDragTimer: number | null = null;

    const clearResetTimer = () => {
      if (resetDragTimer !== null) {
        window.clearTimeout(resetDragTimer);
        resetDragTimer = null;
      }
    };

    const handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest(FIXED_CHROME_SELECTOR) || target?.closest(NO_DRAG_INPUT_SELECTOR)) return;
      clearResetTimer();
      wasDragRef.current = false;
      dragState = {
        pointerId: e.pointerId,
        lastX: e.clientX,
        lastY: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
      };
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const totalDist = Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY);
      if (!wasDragRef.current && totalDist <= 4) return;
      wasDragRef.current = true;
      const dx = e.clientX - dragState.lastX;
      const dy = e.clientY - dragState.lastY;
      dragState.lastX = e.clientX;
      dragState.lastY = e.clientY;
      if (dx !== 0 || dy !== 0) panRef.current(dx, dy);
    };

    const handlePointerEnd = (e: PointerEvent) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      dragState = null;
      if (wasDragRef.current) {
        clearResetTimer();
        resetDragTimer = window.setTimeout(() => {
          resetDragTimer = null;
          wasDragRef.current = false;
        }, 0);
      }
    };

    const handleClickCapture = (e: MouseEvent) => {
      if (!wasDragRef.current) return;
      clearResetTimer();
      wasDragRef.current = false;
      e.stopPropagation();
      e.preventDefault();
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    el.addEventListener('pointerdown', handlePointerDown);
    el.addEventListener('click', handleClickCapture, true);
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    return () => {
      clearResetTimer();
      el.removeEventListener('wheel', handleWheel);
      el.removeEventListener('pointerdown', handlePointerDown);
      el.removeEventListener('click', handleClickCapture, true);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [stageRef, wasDragRef]);
}
