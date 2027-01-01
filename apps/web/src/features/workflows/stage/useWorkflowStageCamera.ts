import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { MAX_CANVAS_SCALE, MIN_CANVAS_SCALE } from '@/features/workflows/workflowCanvasZoom';
import { prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import {
  hasCameraDelta,
  launchDepthTransition,
  startRafLoop,
  useCachedStageGraphModels,
  useWorkflowStageGestures,
  writeLayerDomFrame,
  type BlendOverrides,
  type CameraVisualFrame,
  type PendingPostDepthPan,
} from './useWorkflowStageGestures';
import {
  clampCameraPan,
  computeCoupledParentCamera,
  computeFitCamera,
  computeFloatUpTargetChildCam,
  easeOutCubic,
  easeOutQuart,
  interpolateCamera,
  wheelFactor,
  zoomCameraAtPoint,
  type StageCamera,
} from './workflowStageCamera';

export type { CameraVisualFrame };
export type PanCameraTarget = StageCamera | ((settledCam: StageCamera) => StageCamera);

export interface UseWorkflowStageCameraOptions {
  readonly stageRef: React.RefObject<HTMLDivElement | null>;
  readonly activeLayerRef: React.RefObject<HTMLDivElement | null>;
  readonly activeTransformRef: React.RefObject<HTMLDivElement | null>;
  readonly parentLayerRef: React.RefObject<HTMLDivElement | null>;
  readonly parentTransformRef: React.RefObject<HTMLDivElement | null>;
  readonly wingsRef: React.RefObject<HTMLDivElement | null>;
  readonly wasDragRef: React.RefObject<boolean>;
  readonly displayedRun: WorkflowRun | undefined;
  readonly immediateParentRun: WorkflowRun | null;
  readonly depth: number;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly theme: 'light' | 'dark';
  readonly hasPeekNode: boolean;
  readonly resolveSubNodeCountFor: (
    run: WorkflowRun | undefined,
  ) => (node: WorkflowNodeDef) => number;
  readonly onClosePeek: () => void;
  readonly onFloatUpCommit: () => void;
  readonly onCameraVisualUpdate?: (frame: CameraVisualFrame) => void;
  readonly onInteractiveCameraMove?: () => void;
}

/**
 * Single-clock rAF stage camera state machine writing directly to layer transforms, optical blur,
 * opacity, portal mini-canvas opacity, and wing positions with zero per-frame React re-renders.
 */
export function useWorkflowStageCamera(opts: UseWorkflowStageCameraOptions) {
  const {
    stageRef,
    activeLayerRef,
    activeTransformRef,
    parentLayerRef,
    parentTransformRef,
    wingsRef,
    wasDragRef,
    displayedRun,
    immediateParentRun,
    depth,
    stageSize,
    theme,
    hasPeekNode,
    resolveSubNodeCountFor,
    onClosePeek,
    onFloatUpCommit,
    onCameraVisualUpdate,
    onInteractiveCameraMove,
  } = opts;

  const callbacksRef = useRef({
    onClosePeek,
    onFloatUpCommit,
    onCameraVisualUpdate,
    onInteractiveCameraMove,
  });
  useLayoutEffect(() => {
    callbacksRef.current = {
      onClosePeek,
      onFloatUpCommit,
      onCameraVisualUpdate,
      onInteractiveCameraMove,
    };
  });

  const animRafRef = useRef<number | null>(null);
  const depthAnimActiveRef = useRef(false);
  const cameraRef = useRef<StageCamera>({ scale: 0.56, tx: 60, ty: 176 });
  const isFitModeRef = useRef(true);
  const prevRunIdRef = useRef<string | null>(null);
  const prevCameraRef = useRef<StageCamera | null>(null);
  const prevParentRunIdRef = useRef<string | null>(null);
  const prevCoupledParentCamRef = useRef<StageCamera | null>(null);
  const pendingInheritedCamRef = useRef<{
    readonly runId: string;
    readonly cam: StageCamera;
  } | null>(null);
  const pendingPostDepthPanRef = useRef<PendingPostDepthPan | null>(null);

  const [zoomScale, setZoomScale] = useState(0.56);
  const syncZoomScale = useCallback((scale: number) => {
    setZoomScale((prev) => (Math.round(prev * 100) === Math.round(scale * 100) ? prev : scale));
  }, []);

  const [layerTrack, setLayerTrack] = useState<{
    readonly runId: string | null;
    readonly parentId: string | null;
    readonly fadeParent: boolean;
  }>({ runId: null, parentId: null, fadeParent: false });

  const displayedRunId = displayedRun?.id ?? null;
  const displayedParentRunId = displayedRun?.parentRunId ?? null;
  const curParentId = immediateParentRun?.id ?? null;
  if (layerTrack.runId !== displayedRunId || layerTrack.parentId !== curParentId) {
    const fadeParent = Boolean(
      curParentId && layerTrack.parentId !== curParentId && layerTrack.runId !== curParentId,
    );
    setLayerTrack({ runId: displayedRunId, parentId: curParentId, fadeParent });
  }

  const { currentGeoSig, parentGeoSig, currentModel, parentModel, coupling } =
    useCachedStageGraphModels({
      displayedRun,
      immediateParentRun,
      stageSize,
      resolveSubNodeCountFor,
    });

  const liveStateRef = useRef({ currentModel, parentModel, coupling, stageSize, theme });
  useLayoutEffect(() => {
    liveStateRef.current = { currentModel, parentModel, coupling, stageSize, theme };
  });

  const stopAnim = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    depthAnimActiveRef.current = false;
    pendingPostDepthPanRef.current = null;
  }, []);
  useEffect(() => stopAnim, [stopAnim]);
  useEffect(() => {
    if (!hasPeekNode) pendingPostDepthPanRef.current = null;
  }, [hasPeekNode]);

  const applyVisualStateToDom = useCallback(
    (activeCam: StageCamera, overrides?: BlendOverrides) => {
      const live = liveStateRef.current;
      const result = writeLayerDomFrame({
        activeCam,
        activeLayerEl: activeLayerRef.current,
        activeTransformEl: activeTransformRef.current,
        parentLayerEl: parentLayerRef.current,
        parentTransformEl: parentTransformRef.current,
        wingsEl: wingsRef.current,
        coupling: live.coupling,
        currentModel: live.currentModel,
        stageSize: live.stageSize,
        theme: live.theme,
        overrides,
      });
      if (result.parentCam) prevCoupledParentCamRef.current = result.parentCam;
      callbacksRef.current.onCameraVisualUpdate?.(result.frame);
    },
    [activeLayerRef, activeTransformRef, parentLayerRef, parentTransformRef, wingsRef],
  );

  const runRafTransition = useCallback(
    (ms: number, drawFrame: (t: number) => void, onComplete: () => void, markDepth: boolean) =>
      startRafLoop({
        durationMs: ms,
        reducedMotion: prefersReducedMotion(),
        drawFrame,
        onComplete,
        rafRef: animRafRef,
        onDepthActiveChange: (active) => {
          depthAnimActiveRef.current = active;
        },
        markDepth,
      }),
    [],
  );

  const animateCameraTo = useCallback(
    (
      targetCam: StageCamera,
      durationMs: number,
      easing: (t: number) => number,
      fitMode: boolean,
    ) => {
      const activeModel = liveStateRef.current.currentModel;
      if (!activeModel) return;
      stopAnim();
      isFitModeRef.current = fitMode;
      const startCam = cameraRef.current;
      runRafTransition(
        durationMs,
        (rawT) => {
          const curCam = interpolateCamera(
            startCam,
            targetCam,
            activeModel.contentRect,
            easing(rawT),
          );
          cameraRef.current = prevCameraRef.current = curCam;
          applyVisualStateToDom(curCam);
        },
        () => {
          cameraRef.current = prevCameraRef.current = targetCam;
          applyVisualStateToDom(targetCam);
          syncZoomScale(targetCam.scale);
        },
        false,
      );
    },
    [applyVisualStateToDom, runRafTransition, stopAnim, syncZoomScale],
  );

  useLayoutEffect(() => {
    const live = liveStateRef.current;
    if (!live.currentModel || !displayedRunId || !currentGeoSig) return;
    const sameLayerPair =
      prevRunIdRef.current === displayedRunId && prevParentRunIdRef.current === curParentId;
    if (sameLayerPair && animRafRef.current !== null) return;

    stopAnim();
    const prevRunId = prevRunIdRef.current;
    const prevCam = prevCameraRef.current;
    const prevParentId = prevParentRunIdRef.current;
    const prevParentCam = prevCoupledParentCamRef.current;
    prevRunIdRef.current = displayedRunId;
    prevParentRunIdRef.current = curParentId;

    const setAndPaint = (cam: StageCamera, overrides?: BlendOverrides, syncZoom = false) => {
      cameraRef.current = prevCameraRef.current = cam;
      applyVisualStateToDom(cam, overrides);
      if (syncZoom) syncZoomScale(cam.scale);
    };

    if (pendingInheritedCamRef.current?.runId === displayedRunId) {
      const inherited = pendingInheritedCamRef.current.cam;
      pendingInheritedCamRef.current = null;
      isFitModeRef.current = false;
      setAndPaint(inherited, { childOpacity: 1, childBlurPx: 0 }, true);
      return;
    }

    const activeModel = live.currentModel;
    const activeCoupling = live.coupling;
    const curStageSize = live.stageSize;
    const curTheme = live.theme;
    const isFloatUp =
      prevRunId !== null &&
      prevRunId !== displayedRunId &&
      displayedRunId === prevParentId &&
      prevParentCam !== null;
    const isDiveIn =
      prevRunId !== null &&
      prevRunId !== displayedRunId &&
      displayedParentRunId === prevRunId &&
      prevCam !== null &&
      activeCoupling !== null;

    if ((isFloatUp && prevParentCam) || (isDiveIn && prevCam && activeCoupling)) {
      isFitModeRef.current = true;
      launchDepthTransition({
        kind: isFloatUp ? 'float' : 'dive',
        prevCam,
        prevParentCam,
        activeModel,
        activeCoupling,
        stageSize: curStageSize,
        depth,
        theme: curTheme,
        onFrameStart: (startCam) => {
          cameraRef.current = prevCameraRef.current = startCam;
        },
        setAndPaint,
        onSettled: (targetCam) => {
          const pending = pendingPostDepthPanRef.current;
          pendingPostDepthPanRef.current = null;
          if (!pending || pending.runId !== displayedRunId) return;
          const focusCam = pending.resolveTarget(targetCam);
          if (hasCameraDelta(focusCam, targetCam)) {
            animateCameraTo(focusCam, pending.durationMs, easeOutQuart, false);
          }
        },
        runRafTransition,
      });
      return;
    }

    if (prevRunId !== displayedRunId || isFitModeRef.current) {
      const fitCam = computeFitCamera(activeModel, curStageSize, depth);
      isFitModeRef.current = true;
      setAndPaint(fitCam);
      const rafId = window.requestAnimationFrame(() => syncZoomScale(fitCam.scale));
      return () => window.cancelAnimationFrame(rafId);
    }
    applyVisualStateToDom(cameraRef.current);
  }, [
    animateCameraTo,
    applyVisualStateToDom,
    curParentId,
    currentGeoSig,
    depth,
    displayedParentRunId,
    displayedRunId,
    parentGeoSig,
    runRafTransition,
    stageSize.h,
    stageSize.w,
    stopAnim,
    syncZoomScale,
    theme,
  ]);

  const commitFloatUp = useCallback(
    (finalChildCam: StageCamera) => {
      if (!coupling || !immediateParentRun) return;
      stopAnim();
      const inherited = computeCoupledParentCamera(finalChildCam, coupling);
      pendingInheritedCamRef.current = { runId: immediateParentRun.id, cam: inherited };
      isFitModeRef.current = false;
      cameraRef.current = prevCameraRef.current = inherited;
      syncZoomScale(inherited.scale);
      callbacksRef.current.onFloatUpCommit();
    },
    [coupling, immediateParentRun, stopAnim, syncZoomScale],
  );

  const applyInteractiveZoom = useCallback(
    (nextScaleRaw: number, stagePoint: { readonly x: number; readonly y: number }) => {
      const { currentModel: model, coupling: cpl } = liveStateRef.current;
      if (!model) return;
      stopAnim();
      callbacksRef.current.onInteractiveCameraMove?.();
      isFitModeRef.current = false;
      const isRoot = depth === 0 || !cpl || !immediateParentRun;
      const capped = Math.min(MAX_CANVAS_SCALE, nextScaleRaw);
      if (!isRoot && capped <= cpl.commitScale) {
        commitFloatUp(zoomCameraAtPoint(cameraRef.current, cpl.commitScale, stagePoint));
        return;
      }
      const nextCam = zoomCameraAtPoint(
        cameraRef.current,
        isRoot ? Math.max(MIN_CANVAS_SCALE, capped) : capped,
        stagePoint,
      );
      cameraRef.current = prevCameraRef.current = nextCam;
      applyVisualStateToDom(nextCam);
      syncZoomScale(nextCam.scale);
    },
    [applyVisualStateToDom, commitFloatUp, depth, immediateParentRun, stopAnim, syncZoomScale],
  );

  const requestAnimatedFloatUp = useCallback(
    (focusParentNodeId?: string) => {
      const live = liveStateRef.current;
      if (depth === 0 || !live.coupling || !live.currentModel || !immediateParentRun) return;
      stopAnim();
      if (hasPeekNode) callbacksRef.current.onClosePeek();
      isFitModeRef.current = false;
      const startCam = cameraRef.current;
      const { targetCam, durationMs } = computeFloatUpTargetChildCam({
        startCam,
        currentModel: live.currentModel,
        parentModel: live.parentModel,
        coupling: live.coupling,
        stageSize: live.stageSize,
        depth,
        focusParentNodeId,
      });
      const anchor = live.currentModel.contentRect;
      runRafTransition(
        durationMs,
        (rawT) => {
          const curCam = interpolateCamera(startCam, targetCam, anchor, easeOutCubic(rawT));
          cameraRef.current = prevCameraRef.current = curCam;
          applyVisualStateToDom(curCam);
        },
        () => commitFloatUp(targetCam),
        true,
      );
    },
    [
      applyVisualStateToDom,
      commitFloatUp,
      depth,
      hasPeekNode,
      immediateParentRun,
      runRafTransition,
      stopAnim,
    ],
  );

  const handlePan = useCallback(
    (dx: number, dy: number) => {
      const { currentModel: model, stageSize: sz } = liveStateRef.current;
      if (!model) return;
      stopAnim();
      if (Math.hypot(dx, dy) > 0.5) callbacksRef.current.onInteractiveCameraMove?.();
      isFitModeRef.current = false;
      const cur = cameraRef.current;
      const nextCam = clampCameraPan(
        { scale: cur.scale, tx: cur.tx + dx, ty: cur.ty + dy },
        model.contentRect,
        sz,
      );
      cameraRef.current = prevCameraRef.current = nextCam;
      applyVisualStateToDom(nextCam);
    },
    [applyVisualStateToDom, stopAnim],
  );

  const handleWheelZoom = useCallback(
    (e: WheelEvent, stagePoint: { readonly x: number; readonly y: number }) => {
      applyInteractiveZoom(cameraRef.current.scale * wheelFactor(e), stagePoint);
    },
    [applyInteractiveZoom],
  );
  useWorkflowStageGestures({
    stageRef,
    wasDragRef,
    onPan: handlePan,
    onWheelZoom: handleWheelZoom,
  });

  const panToCamera = useCallback(
    (target: PanCameraTarget, durationMs = 420) => {
      if (!liveStateRef.current.currentModel) return;
      const resolveTarget = typeof target === 'function' ? target : () => target;
      if (depthAnimActiveRef.current) {
        pendingPostDepthPanRef.current = {
          runId: displayedRunId ?? '',
          resolveTarget,
          durationMs,
        };
        return;
      }
      const s = cameraRef.current;
      const targetCam = resolveTarget(s);
      if (!hasCameraDelta(targetCam, s)) return;
      animateCameraTo(targetCam, durationMs, easeOutQuart, false);
    },
    [animateCameraTo, displayedRunId],
  );

  const handleFitView = useCallback(() => {
    if (!currentModel) return;
    callbacksRef.current.onInteractiveCameraMove?.();
    animateCameraTo(computeFitCamera(currentModel, stageSize, depth), 300, easeOutCubic, true);
  }, [animateCameraTo, currentModel, depth, stageSize]);

  const zoomByFactor = useCallback(
    (factor: number, stagePoint: { readonly x: number; readonly y: number }) => {
      applyInteractiveZoom(cameraRef.current.scale * factor, stagePoint);
    },
    [applyInteractiveZoom],
  );

  const getCamera = useCallback(() => cameraRef.current, []);

  return {
    zoomScale,
    currentModel,
    parentModel,
    coupling,
    fadeParentOnMount: layerTrack.fadeParent,
    zoomByFactor,
    requestAnimatedFloatUp,
    handleFitView,
    panToCamera,
    getCamera,
  };
}
