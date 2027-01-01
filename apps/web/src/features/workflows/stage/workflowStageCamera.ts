import type { WorkflowNodeDef, WorkflowRun } from '@izzy/shared';
import { MIN_CANVAS_SCALE } from '@/features/workflows/workflowCanvasZoom';
import {
  computeWorkflowGraphLayout,
  type ComputedGraphLayout,
} from '@/features/workflows/workflowGraphLayout';

export const STAGE_TOP_PAD_BY_DEPTH = [176, 326, 336] as const;
export const PEEK_W = 404;
export const PEEK_MAX_H = 388;
export const PEEK_RIGHT_GAP = 24;
export const PEEK_RIGHT_OFFSET_Y = -4;

export interface StageCamera {
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
}

export interface GraphLocalRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

export interface StageLocalRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface StageGraphModel {
  readonly layout: ComputedGraphLayout;
  readonly contentRect: GraphLocalRect;
  readonly fitScale: number;
  readonly getNodeRect: (nodeId: string | null | undefined) => GraphLocalRect | null;
}

export interface ParentChildCoupling {
  readonly scaleRatio: number;
  readonly portalRect: GraphLocalRect;
  readonly portalInnerRect: GraphLocalRect;
  readonly childContentRect: GraphLocalRect;
  readonly fadeStartScale: number;
  readonly commitScale: number;
}

export interface OpticalBlendState {
  readonly exitProgress: number;
  readonly childOpacity: number;
  readonly childBlurPx: number;
  readonly parentOpacity: number;
  readonly parentBlurPx: number;
  readonly portalMiniOpacity: number;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function makeRect(left: number, top: number, width: number, height: number): GraphLocalRect {
  return {
    left,
    top,
    width,
    height,
    cx: left + width / 2,
    cy: top + height / 2,
  };
}

export function getStageTopPad(depth: number): number {
  return STAGE_TOP_PAD_BY_DEPTH[Math.min(Math.max(0, depth), STAGE_TOP_PAD_BY_DEPTH.length - 1)]!;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const denom = edge1 - edge0;
  if (Math.abs(denom) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp((x - edge0) / denom, 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes graph layout, resting fit scale, and full local content bounds (nodes, running/attention
 * clearance, exits, and curved loop-back edge rails) in unscaled graph-local coordinates.
 */
export function computeStageGraphModel(
  run: WorkflowRun,
  stageSize: { readonly w: number; readonly h: number },
  resolveSubNodeCount: (node: WorkflowNodeDef) => number,
): StageGraphModel {
  const layout = computeWorkflowGraphLayout(run.graph, { getSubNodeCount: resolveSubNodeCount });
  const availableCanvasW = Math.max(520, stageSize.w - 72);
  const fitScale = Math.max(
    MIN_CANVAS_SCALE,
    Math.min(
      1,
      availableCanvasW / Math.max(1, layout.totalW),
      Math.max(240, stageSize.h - 360) / Math.max(1, layout.totalH),
    ),
  );

  const getNodeRect = (nodeId: string | null | undefined): GraphLocalRect | null => {
    if (!nodeId) return null;
    const pos = layout.positions.get(nodeId);
    if (!pos) return null;
    const sz = layout.sizes.get(nodeId) ?? { w: layout.nodeW, h: layout.nodeH };
    return makeRect(pos.x, pos.y, sz.w, sz.h);
  };

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const node of run.graph.nodes) {
    const rect = getNodeRect(node.id);
    if (!rect) continue;
    const runningExtra = run.nodeStates[node.id]?.status === 'running' ? 32 : 0;
    minX = Math.min(minX, rect.left);
    minY = Math.min(minY, rect.top);
    maxX = Math.max(maxX, rect.left + rect.width);
    maxY = Math.max(maxY, rect.top + rect.height + runningExtra);
  }

  for (const exit of run.graph.exits ?? []) {
    const pos = layout.exitPositions.get(exit.id);
    if (!pos) continue;
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + layout.exitW);
    maxY = Math.max(maxY, pos.y + layout.exitH);
  }

  for (const edgePath of layout.edgePaths) {
    minX = Math.min(minX, edgePath.x1, edgePath.x2);
    maxX = Math.max(maxX, edgePath.x1, edgePath.x2);
    if (typeof edgePath.railY === 'number') {
      minY = Math.min(minY, edgePath.railY - 18);
      maxY = Math.max(maxY, edgePath.railY + 18);
    }
    minY = Math.min(minY, edgePath.labelY - 14);
    maxY = Math.max(maxY, edgePath.labelY + 14);
  }

  const contentRect =
    Number.isFinite(minX) && maxX > minX && maxY > minY
      ? makeRect(minX, minY, maxX - minX, maxY - minY)
      : makeRect(0, 0, layout.totalW, layout.totalH);

  return { layout, contentRect, fitScale, getNodeRect };
}

export function computeFitCamera(
  model: StageGraphModel,
  stageSize: { readonly w: number; readonly h: number },
  depth: number,
): StageCamera {
  const scale = model.fitScale;
  const maxTopWithoutClip = Math.max(92, stageSize.h - model.layout.totalH * scale - 84);
  return {
    scale,
    tx: (stageSize.w - model.layout.totalW * scale) / 2,
    ty: Math.min(getStageTopPad(depth), maxTopWithoutClip),
  };
}

/**
 * Computes rigid 2D containment coupling so the parent subworkflow portal card encloses the full
 * child workflow (nodes, exits, running clearance, and curved loop-back rails).
 */
export function computeParentChildCoupling(
  parentModel: StageGraphModel,
  childModel: StageGraphModel,
  parentNodeId: string | null | undefined,
): ParentChildCoupling {
  const portalRect = parentModel.getNodeRect(parentNodeId) ?? parentModel.contentRect;
  const padX = Math.max(24, portalRect.width * 0.065);
  const headerClearance = Math.min(portalRect.height * 0.3, 40);
  const bottomPad = Math.max(14, portalRect.height * 0.1);
  const portalInnerRect = makeRect(
    portalRect.left + padX,
    portalRect.top + headerClearance,
    Math.max(40, portalRect.width - 2 * padX),
    Math.max(24, portalRect.height - headerClearance - bottomPad),
  );

  const scaleRatio = Math.max(
    childModel.contentRect.width / portalInnerRect.width,
    childModel.contentRect.height / portalInnerRect.height,
  );
  const commitScale = clamp(
    Math.min(childModel.fitScale * 0.44, 1.05 / Math.max(0.001, scaleRatio)),
    0.1,
    childModel.fitScale * 0.56,
  );
  const fadeStartScale = Math.max(commitScale + 0.08, childModel.fitScale * 0.78);

  return {
    scaleRatio,
    portalRect,
    portalInnerRect,
    childContentRect: childModel.contentRect,
    fadeStartScale,
    commitScale,
  };
}

export function computeCoupledParentCamera(
  childCam: StageCamera,
  coupling: ParentChildCoupling,
): StageCamera {
  const scale = childCam.scale * coupling.scaleRatio;
  return {
    scale,
    tx:
      childCam.tx +
      coupling.childContentRect.cx * childCam.scale -
      coupling.portalInnerRect.cx * scale,
    ty:
      childCam.ty +
      coupling.childContentRect.cy * childCam.scale -
      coupling.portalInnerRect.cy * scale,
  };
}

export function computeChildStartCameraFromParent(
  parentCam: StageCamera,
  coupling: ParentChildCoupling,
): StageCamera {
  const scale = parentCam.scale / Math.max(0.001, coupling.scaleRatio);
  return {
    scale,
    tx:
      parentCam.tx +
      coupling.portalInnerRect.cx * parentCam.scale -
      coupling.childContentRect.cx * scale,
    ty:
      parentCam.ty +
      coupling.portalInnerRect.cy * parentCam.scale -
      coupling.childContentRect.cy * scale,
  };
}

export function computeOpticalBlend(
  childScale: number,
  coupling: ParentChildCoupling,
  theme: 'light' | 'dark',
): OpticalBlendState {
  const bgOpacity = theme === 'dark' ? 0.34 : 0.3;
  const bgBlur = 3.0;
  const u = clamp(
    (coupling.fadeStartScale - childScale) /
      Math.max(0.001, coupling.fadeStartScale - coupling.commitScale),
    0,
    1,
  );
  const e = smoothstep(0, 1, u);
  return {
    exitProgress: e,
    childOpacity: 1 - e,
    childBlurPx: e * 2.2,
    parentOpacity: lerp(bgOpacity, 1, e),
    parentBlurPx: lerp(bgBlur, 0, e),
    portalMiniOpacity: smoothstep(0.28, 0.9, u),
  };
}

/**
 * Exponential zoom + linear screen-space anchor translation so dive-in and float-up trajectories
 * stay straight without parabolic drift.
 */
export function interpolateCamera(
  fromCam: StageCamera,
  toCam: StageCamera,
  anchorLocal: { readonly cx: number; readonly cy: number },
  progress: number,
): StageCamera {
  const p = clamp(progress, 0, 1);
  const scale = fromCam.scale * Math.pow(toCam.scale / Math.max(0.0001, fromCam.scale), p);
  const fromScreenX = fromCam.tx + anchorLocal.cx * fromCam.scale;
  const fromScreenY = fromCam.ty + anchorLocal.cy * fromCam.scale;
  const toScreenX = toCam.tx + anchorLocal.cx * toCam.scale;
  const toScreenY = toCam.ty + anchorLocal.cy * toCam.scale;
  return {
    scale,
    tx: lerp(fromScreenX, toScreenX, p) - anchorLocal.cx * scale,
    ty: lerp(fromScreenY, toScreenY, p) - anchorLocal.cy * scale,
  };
}

export function zoomCameraAtPoint(
  cam: StageCamera,
  nextScale: number,
  stagePoint: { readonly x: number; readonly y: number },
): StageCamera {
  const localX = (stagePoint.x - cam.tx) / Math.max(0.0001, cam.scale);
  const localY = (stagePoint.y - cam.ty) / Math.max(0.0001, cam.scale);
  return {
    scale: nextScale,
    tx: stagePoint.x - localX * nextScale,
    ty: stagePoint.y - localY * nextScale,
  };
}

export function clampCameraPan(
  cam: StageCamera,
  contentRect: GraphLocalRect,
  stageSize: { readonly w: number; readonly h: number },
): StageCamera {
  const margin = 120;
  const scaledW = contentRect.width * cam.scale;
  const scaledH = contentRect.height * cam.scale;
  const minTx = margin - (contentRect.left * cam.scale + scaledW);
  const maxTx = stageSize.w - margin - contentRect.left * cam.scale;
  const minTy = margin - (contentRect.top * cam.scale + scaledH);
  const maxTy = stageSize.h - margin - contentRect.top * cam.scale;
  return {
    scale: cam.scale,
    tx: minTx <= maxTx ? clamp(cam.tx, minTx, maxTx) : cam.tx,
    ty: minTy <= maxTy ? clamp(cam.ty, minTy, maxTy) : cam.ty,
  };
}

export function getScreenRect(localRect: GraphLocalRect, cam: StageCamera): GraphLocalRect {
  return makeRect(
    cam.tx + localRect.left * cam.scale,
    cam.ty + localRect.top * cam.scale,
    localRect.width * cam.scale,
    localRect.height * cam.scale,
  );
}

export function formatLayerTransform(cam: StageCamera): string {
  return `translate3d(${cam.tx.toFixed(2)}px, ${cam.ty.toFixed(2)}px, 0) scale(${cam.scale.toFixed(4)})`;
}

export function formatLayerFilter(blurPx: number): string {
  return blurPx > 0.05 ? `blur(${blurPx.toFixed(2)}px)` : 'none';
}

export function computePeekCardHeight(stageHeight: number, measuredHeight?: number): number {
  const maxH = Math.round(Math.min(PEEK_MAX_H, stageHeight * 0.48));
  if (measuredHeight && measuredHeight > 0) return Math.min(measuredHeight, maxH);
  return maxH;
}

export function resolveRightPeekPosition(nodeRect: StageLocalRect): {
  readonly left: number;
  readonly top: number;
} {
  return {
    left: nodeRect.left + nodeRect.width + PEEK_RIGHT_GAP,
    top: nodeRect.top + PEEK_RIGHT_OFFSET_Y,
  };
}

/**
 * Computes a translation-only camera target that places the (node + right-side 404px peek card)
 * pair inside the safe frame clear of the top-left HUD, top-right Compass, and bottom zoom bar.
 */
export function computePeekFocusCamera(opts: {
  readonly localNodeRect: GraphLocalRect;
  readonly contentRect: GraphLocalRect;
  readonly currentCam: StageCamera;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly cardH: number;
  readonly compassReserveRight: number;
}): StageCamera {
  const { localNodeRect, contentRect, currentCam, stageSize, cardH, compassReserveRight } = opts;
  const scale = currentCam.scale;
  const nodeW = localNodeRect.width * scale;
  const nodeH = localNodeRect.height * scale;
  const pairW = nodeW + PEEK_RIGHT_GAP + PEEK_W;
  const pairH = Math.max(nodeH, cardH + PEEK_RIGHT_OFFSET_Y);

  const safeLeft = 32;
  const safeRight = Math.max(safeLeft + PEEK_W + 80, stageSize.w - compassReserveRight);
  const safeTop = 76;
  const safeBottom = Math.max(safeTop + 180, stageSize.h - 36);

  const idealLeft = safeLeft + Math.max(0, (safeRight - safeLeft - pairW) * 0.45);
  const idealTop = safeTop + Math.max(0, (safeBottom - safeTop - pairH) * 0.42);
  const rawTarget: StageCamera = {
    scale,
    tx: idealLeft - localNodeRect.left * scale,
    ty: idealTop - PEEK_RIGHT_OFFSET_Y - localNodeRect.top * scale,
  };
  return clampCameraPan(rawTarget, contentRect, stageSize);
}

export function resolveNodeAuraVar(status: string | undefined): string {
  if (status === 'done') return '--ds-wf-aura-success-c1';
  if (status === 'waiting_input') return '--ds-wf-aura-waiting-c1';
  if (status === 'error') return '--ds-wf-aura-error-c1';
  return '--ds-wf-aura-running-c1';
}

export function computeWingsRect(
  contentRect: GraphLocalRect,
  cam: StageCamera,
  stageSize: { readonly w: number; readonly h: number },
): { readonly left: number; readonly top: number; readonly width: number } {
  const rect = getScreenRect(contentRect, cam);
  const width = Math.max(240, Math.min(rect.width, stageSize.w - 48));
  const left = Math.max(
    24,
    Math.min(rect.left + (rect.width - width) / 2, stageSize.w - 24 - width),
  );
  const top = Math.min(stageSize.h - 48, rect.top + rect.height + 24);
  return { left, top, width };
}

export function computeFloatUpTargetChildCam(opts: {
  readonly startCam: StageCamera;
  readonly currentModel: StageGraphModel;
  readonly parentModel: StageGraphModel | null;
  readonly coupling: ParentChildCoupling;
  readonly stageSize: { readonly w: number; readonly h: number };
  readonly depth: number;
  readonly focusParentNodeId?: string;
}): { readonly targetCam: StageCamera; readonly durationMs: number } {
  const { startCam, currentModel, parentModel, coupling, stageSize, depth, focusParentNodeId } =
    opts;
  const focusRect = focusParentNodeId ? parentModel?.getNodeRect(focusParentNodeId) : null;
  if (focusRect && parentModel) {
    const scale = coupling.commitScale * coupling.scaleRatio;
    const screenX = stageSize.w * 0.48;
    const screenY = Math.max(
      getStageTopPad(Math.max(0, depth - 1)) + focusRect.height * scale * 0.5,
      stageSize.h * 0.46,
    );
    const parentCam = clampCameraPan(
      { scale, tx: screenX - focusRect.cx * scale, ty: screenY - focusRect.cy * scale },
      parentModel.contentRect,
      stageSize,
    );
    return { targetCam: computeChildStartCameraFromParent(parentCam, coupling), durationMs: 420 };
  }
  const curRect = getScreenRect(currentModel.contentRect, startCam);
  const cx = Math.max(160, Math.min(stageSize.w - 160, curRect.cx));
  const cy = Math.max(140, Math.min(stageSize.h - 140, curRect.cy));
  return {
    targetCam: {
      scale: coupling.commitScale,
      tx: cx - currentModel.contentRect.cx * coupling.commitScale,
      ty: cy - currentModel.contentRect.cy * coupling.commitScale,
    },
    durationMs: 360,
  };
}

export function easeOutQuart(t: number): number {
  return 1 - Math.pow(1 - t, 4);
}

export function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

export function wheelFactor(e: WheelEvent): number {
  const deltaY = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
  return Math.exp(-deltaY * (e.ctrlKey || e.metaKey ? 0.0085 : 0.0028));
}
