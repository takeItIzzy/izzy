import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { MAX_CANVAS_SCALE, MIN_CANVAS_SCALE } from '@/features/workflows/workflowCanvasZoom';
import { prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import {
  resolveDepthTransitionOverrides,
  startRafLoop,
  useWorkflowStageGestures,
  writeLayerDomFrame,
  type BlendOverrides,
  type CameraVisualFrame,
} from './useWorkflowStageGestures';
import {
  clampCameraPan,
  computeChildStartCameraFromParent,
  computeCoupledParentCamera,
  computeFitCamera,
  computeFloatUpTargetChildCam,
  computeParentChildCoupling,
  computeStageGraphModel,
  easeOutCubic,
  easeOutQuart,
  interpolateCamera,
  smoothstep,
  wheelFactor,
  zoomCameraAtPoint,
  type StageCamera,
} from './workflowStageCamera';

export type { CameraVisualFrame };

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

  const [camera, setCamera] = useState<StageCamera>({ scale: 0.56, tx: 60, ty: 176 });
  const [layerTrack, setLayerTrack] = useState<{
    readonly runId: string | null;
    readonly parentId: string | null;
    readonly fadeParent: boolean;
  }>({ runId: null, parentId: null, fadeParent: false });

  const displayedRunId = displayedRun?.id ?? null;
  const curParentId = immediateParentRun?.id ?? null;
  if (layerTrack.runId !== displayedRunId || layerTrack.parentId !== curParentId) {
    const fadeParent = Boolean(
      curParentId && layerTrack.parentId !== curParentId && layerTrack.runId !== curParentId,
    );
    setLayerTrack({ runId: displayedRunId, parentId: curParentId, fadeParent });
  }

  const currentModel = useMemo(
    () =>
      displayedRun
        ? computeStageGraphModel(displayedRun, stageSize, resolveSubNodeCountFor(displayedRun))
        : null,
    [displayedRun, resolveSubNodeCountFor, stageSize],
  );
  const parentModel = useMemo(
    () =>
      immediateParentRun
        ? computeStageGraphModel(
            immediateParentRun,
            stageSize,
            resolveSubNodeCountFor(immediateParentRun),
          )
        : null,
    [immediateParentRun, resolveSubNodeCountFor, stageSize],
  );
  const coupling = useMemo(
    () =>
      parentModel && currentModel && displayedRun?.parentNodeId
        ? computeParentChildCoupling(parentModel, currentModel, displayedRun.parentNodeId)
        : null,
    [currentModel, displayedRun, parentModel],
  );

  const stopAnim = useCallback(() => {
    if (animRafRef.current !== null) {
      window.cancelAnimationFrame(animRafRef.current);
      animRafRef.current = null;
    }
    depthAnimActiveRef.current = false;
  }, []);
  useEffect(() => stopAnim, [stopAnim]);

  const applyVisualStateToDom = useCallback(
    (activeCam: StageCamera, overrides?: BlendOverrides) => {
      const result = writeLayerDomFrame({
        activeCam,
        activeLayerEl: activeLayerRef.current,
        activeTransformEl: activeTransformRef.current,
        parentLayerEl: parentLayerRef.current,
        parentTransformEl: parentTransformRef.current,
        wingsEl: wingsRef.current,
        coupling,
        currentModel,
        stageSize,
        theme,
        overrides,
      });
      if (result.parentCam) prevCoupledParentCamRef.current = result.parentCam;
      callbacksRef.current.onCameraVisualUpdate?.(result.frame);
    },
    [
      activeLayerRef,
      activeTransformRef,
      coupling,
      currentModel,
      parentLayerRef,
      parentTransformRef,
      stageSize,
      theme,
      wingsRef,
    ],
  );

  const runRafTransition = useCallback(
    (
      durationMs: number,
      drawFrame: (rawT: number) => void,
      onComplete: () => void,
      markDepth: boolean,
    ) =>
      startRafLoop({
        durationMs,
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

  useLayoutEffect(() => {
    if (!currentModel || !displayedRun) return;
    stopAnim();
    const prevRunId = prevRunIdRef.current;
    const prevCam = prevCameraRef.current;
    const prevParentId = prevParentRunIdRef.current;
    const prevParentCam = prevCoupledParentCamRef.current;
    prevRunIdRef.current = displayedRun.id;
    prevParentRunIdRef.current = immediateParentRun?.id ?? null;

    const setAndPaint = (cam: StageCamera, overrides?: BlendOverrides, syncState = false) => {
      cameraRef.current = prevCameraRef.current = cam;
      applyVisualStateToDom(cam, overrides);
      if (syncState) setCamera(cam);
    };

    if (pendingInheritedCamRef.current?.runId === displayedRun.id) {
      const inherited = pendingInheritedCamRef.current.cam;
      pendingInheritedCamRef.current = null;
      isFitModeRef.current = false;
      setAndPaint(inherited, { childOpacity: 1, childBlurPx: 0 });
      return;
    }

    const isFloatUp =
      prevRunId !== null &&
      prevRunId !== displayedRun.id &&
      displayedRun.id === prevParentId &&
      prevParentCam !== null;
    const isDiveIn =
      prevRunId !== null &&
      prevRunId !== displayedRun.id &&
      displayedRun.parentRunId === prevRunId &&
      prevCam !== null &&
      coupling !== null;

    if ((isFloatUp && prevParentCam) || (isDiveIn && prevCam && coupling)) {
      const kind = isFloatUp ? 'float' : 'dive';
      const startCam = isFloatUp
        ? prevParentCam!
        : computeChildStartCameraFromParent(prevCam!, coupling!);
      const targetCam = computeFitCamera(currentModel, stageSize, depth);
      isFitModeRef.current = true;
      cameraRef.current = prevCameraRef.current = startCam;
      runRafTransition(
        kind === 'float' ? 420 : 500,
        (rawT) => {
          const p = easeOutQuart(rawT);
          const cam = interpolateCamera(startCam, targetCam, currentModel.contentRect, p);
          setAndPaint(cam, resolveDepthTransitionOverrides(kind, p, smoothstep, theme));
        },
        () =>
          setAndPaint(
            targetCam,
            kind === 'float' ? { childOpacity: 1, childBlurPx: 0 } : undefined,
            true,
          ),
        true,
      );
      return;
    }

    if (prevRunId !== displayedRun.id || isFitModeRef.current) {
      const fitCam = computeFitCamera(currentModel, stageSize, depth);
      isFitModeRef.current = true;
      setAndPaint(fitCam);
      const rafId = window.requestAnimationFrame(() => setCamera(fitCam));
      return () => window.cancelAnimationFrame(rafId);
    }
    applyVisualStateToDom(cameraRef.current);
  }, [
    applyVisualStateToDom,
    coupling,
    currentModel,
    depth,
    displayedRun,
    immediateParentRun,
    runRafTransition,
    stageSize,
    stopAnim,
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
      setCamera(inherited);
      callbacksRef.current.onFloatUpCommit();
    },
    [coupling, immediateParentRun, stopAnim],
  );

  const applyInteractiveZoom = useCallback(
    (nextScaleRaw: number, stagePoint: { readonly x: number; readonly y: number }) => {
      if (!currentModel) return;
      stopAnim();
      callbacksRef.current.onInteractiveCameraMove?.();
      isFitModeRef.current = false;
      const isRoot = depth === 0 || !coupling || !immediateParentRun;
      const capped = Math.min(MAX_CANVAS_SCALE, nextScaleRaw);
      if (!isRoot && capped <= coupling.commitScale) {
        commitFloatUp(zoomCameraAtPoint(cameraRef.current, coupling.commitScale, stagePoint));
        return;
      }
      const nextCam = zoomCameraAtPoint(
        cameraRef.current,
        isRoot ? Math.max(MIN_CANVAS_SCALE, capped) : capped,
        stagePoint,
      );
      cameraRef.current = prevCameraRef.current = nextCam;
      applyVisualStateToDom(nextCam);
      setCamera(nextCam);
    },
    [
      applyVisualStateToDom,
      commitFloatUp,
      coupling,
      currentModel,
      depth,
      immediateParentRun,
      stopAnim,
    ],
  );

  const requestAnimatedFloatUp = useCallback(
    (focusParentNodeId?: string) => {
      if (depth === 0 || !coupling || !currentModel || !immediateParentRun) return;
      stopAnim();
      if (hasPeekNode) callbacksRef.current.onClosePeek();
      isFitModeRef.current = false;
      const startCam = cameraRef.current;
      const { targetCam, durationMs } = computeFloatUpTargetChildCam({
        startCam,
        currentModel,
        parentModel,
        coupling,
        stageSize,
        depth,
        focusParentNodeId,
      });
      runRafTransition(
        durationMs,
        (rawT) => {
          const curCam = interpolateCamera(
            startCam,
            targetCam,
            currentModel.contentRect,
            easeOutCubic(rawT),
          );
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
      coupling,
      currentModel,
      depth,
      hasPeekNode,
      immediateParentRun,
      parentModel,
      runRafTransition,
      stageSize,
      stopAnim,
    ],
  );

  const handlePan = useCallback(
    (dx: number, dy: number) => {
      if (!currentModel) return;
      stopAnim();
      if (Math.hypot(dx, dy) > 0.5) callbacksRef.current.onInteractiveCameraMove?.();
      isFitModeRef.current = false;
      const cur = cameraRef.current;
      const nextCam = clampCameraPan(
        { scale: cur.scale, tx: cur.tx + dx, ty: cur.ty + dy },
        currentModel.contentRect,
        stageSize,
      );
      cameraRef.current = prevCameraRef.current = nextCam;
      applyVisualStateToDom(nextCam);
      setCamera(nextCam);
    },
    [applyVisualStateToDom, currentModel, stageSize, stopAnim],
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

  const animateCameraTo = useCallback(
    (
      targetCam: StageCamera,
      durationMs: number,
      easing: (t: number) => number,
      fitMode: boolean,
    ) => {
      if (!currentModel) return;
      stopAnim();
      isFitModeRef.current = fitMode;
      const startCam = cameraRef.current;
      runRafTransition(
        durationMs,
        (rawT) => {
          const curCam = interpolateCamera(
            startCam,
            targetCam,
            currentModel.contentRect,
            easing(rawT),
          );
          cameraRef.current = prevCameraRef.current = curCam;
          applyVisualStateToDom(curCam);
        },
        () => {
          cameraRef.current = prevCameraRef.current = targetCam;
          applyVisualStateToDom(targetCam);
          setCamera(targetCam);
        },
        false,
      );
    },
    [applyVisualStateToDom, currentModel, runRafTransition, stopAnim],
  );

  const panToCamera = useCallback(
    (targetCam: StageCamera, durationMs = 420) => {
      if (!currentModel || depthAnimActiveRef.current) return;
      const s = cameraRef.current;
      if (
        Math.hypot(targetCam.tx - s.tx, targetCam.ty - s.ty) < 1.5 &&
        Math.abs(targetCam.scale - s.scale) < 0.001
      ) {
        return;
      }
      animateCameraTo(targetCam, durationMs, easeOutQuart, false);
    },
    [animateCameraTo, currentModel],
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
    camera,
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
