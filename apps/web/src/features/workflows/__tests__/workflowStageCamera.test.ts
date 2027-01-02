import type {
  SubworkflowNodeDef,
  WorkflowEdgeDef,
  WorkflowNodeDef,
  WorkflowRun,
} from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { buildStageRunGeometrySignature } from '../stage/useWorkflowStageGestures';
import {
  clampCameraPan,
  computeChildStartCameraFromParent,
  computeCoupledParentCamera,
  computeFitCamera,
  computeFloatUpTargetChildCam,
  computeOpticalBlend,
  computeParentChildCoupling,
  computePeekCardHeight,
  computePeekFocusCamera,
  computeStageGraphModel,
  computeWingsRect,
  formatLayerFilter,
  formatLayerTransform,
  getScreenRect,
  interpolateCamera,
  PEEK_MAX_H,
  PEEK_RIGHT_GAP,
  PEEK_RIGHT_OFFSET_Y,
  PEEK_W,
  resolveRightPeekPosition,
  STAGE_TOP_PAD_BY_DEPTH,
  zoomCameraAtPoint,
} from '../stage/workflowStageCamera';

function makeAgent(id: string, title: string): WorkflowNodeDef {
  return {
    id,
    kind: 'agent',
    title,
    mode: 'auto',
    reentry: 'reuse',
    provider: 'codex',
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    sop: '',
  };
}

function makeSub(id: string, title: string, subTemplateId: string): SubworkflowNodeDef {
  return {
    id,
    kind: 'subworkflow',
    title,
    reentry: 'new',
    subTemplateId,
  };
}

function makeEdge(
  id: string,
  from: string,
  to: string | null,
  overrides: Partial<WorkflowEdgeDef> = {},
): WorkflowEdgeDef {
  return {
    id,
    from,
    to,
    label: id,
    maxTraversals: null,
    onLimitReached: 'pause',
    ...overrides,
  };
}

function makeRun(overrides: Partial<WorkflowRun> & Pick<WorkflowRun, 'id' | 'graph'>): WorkflowRun {
  return {
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: overrides.id,
    goal: '',
    status: 'running',
    currentNodeId: null,
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
    ...overrides,
  };
}

const STAGE = { w: 1440, h: 900 };

function makeParentAndChildRuns() {
  const parent = makeRun({
    id: 'wfr_parent',
    graph: {
      nodes: [makeAgent('p_start', '规划'), makeSub('p_sub', '执行子流', 'tpl_child')],
      edges: [makeEdge('ep1', 'p_start', 'p_sub')],
    },
    nodeStates: {
      p_start: { status: 'done', round: 1, sessionIds: [], artifactIds: [], summary: '' },
      p_sub: {
        status: 'waiting_subworkflow',
        round: 1,
        sessionIds: [],
        artifactIds: [],
        summary: '',
        childRunIds: ['wfr_child'],
      },
    },
  });

  const child = makeRun({
    id: 'wfr_child',
    parentRunId: 'wfr_parent',
    parentNodeId: 'p_sub',
    depth: 1,
    graph: {
      nodes: [makeAgent('c1', '实现'), makeAgent('c2', '审查')],
      edges: [
        makeEdge('ec1', 'c1', 'c2'),
        makeEdge('ec_loop', 'c2', 'c1', { label: '退回修改', maxTraversals: 2 }),
        makeEdge('ec_exit', 'c2', null, { label: '通过', targetExitId: 'exit_ok' }),
      ],
      exits: [{ id: 'exit_ok', label: '通过' }],
    },
    nodeStates: {
      c1: { status: 'done', round: 1, sessionIds: [], artifactIds: [], summary: '' },
      c2: { status: 'running', round: 1, sessionIds: [], artifactIds: [], summary: '' },
    },
  });

  return { parent, child };
}

describe('workflowStageCamera', () => {
  it('computes bounded stage graph model including running clearance, exits, and loop rails', () => {
    const { child } = makeParentAndChildRuns();
    const model = computeStageGraphModel(child, STAGE, () => 0);

    expect(model.fitScale).toBeGreaterThan(0);
    expect(model.fitScale).toBeLessThanOrEqual(1);
    expect(model.getNodeRect(null)).toBeNull();
    expect(model.getNodeRect('missing')).toBeNull();

    const c2Rect = model.getNodeRect('c2')!;
    expect(c2Rect).not.toBeNull();
    // Running node includes +32px clearance below its box
    expect(model.contentRect.top + model.contentRect.height).toBeGreaterThanOrEqual(
      c2Rect.top + c2Rect.height + 32,
    );

    const exitPos = model.layout.exitPositions.get('exit_ok')!;
    expect(model.contentRect.left + model.contentRect.width).toBeGreaterThanOrEqual(
      exitPos.x + model.layout.exitW,
    );

    const loopEdge = model.layout.edgePaths.find((ep) => ep.edge.id === 'ec_loop')!;
    expect(typeof loopEdge.railY).toBe('number');
    expect(model.contentRect.top).toBeLessThanOrEqual(loopEdge.railY! - 18);
    expect(model.contentRect.top + model.contentRect.height).toBeGreaterThanOrEqual(
      loopEdge.railY! + 18,
    );
  });

  it('centers fit camera horizontally and applies depth top pads with bottom-clip protection', () => {
    const { child } = makeParentAndChildRuns();
    const model = computeStageGraphModel(child, STAGE, () => 0);

    for (const depth of [0, 1, 2]) {
      const cam = computeFitCamera(model, STAGE, depth);
      expect(cam.scale).toBe(model.fitScale);
      expect(cam.tx).toBeCloseTo((STAGE.w - model.layout.totalW * cam.scale) / 2, 4);
      const maxTopWithoutClip = Math.max(92, STAGE.h - model.layout.totalH * cam.scale - 84);
      expect(cam.ty).toBeCloseTo(Math.min(STAGE_TOP_PAD_BY_DEPTH[depth]!, maxTopWithoutClip), 4);
    }

    const shortStage = { w: 1200, h: 420 };
    const shortModel = computeStageGraphModel(child, shortStage, () => 0);
    const shortCam = computeFitCamera(shortModel, shortStage, 2);
    expect(shortCam.ty).toBeLessThan(STAGE_TOP_PAD_BY_DEPTH[2]);
    expect(shortCam.ty).toBeGreaterThanOrEqual(92);
  });

  it('computes rigid parent-child containment coupling with invertible camera mapping', () => {
    const { parent, child } = makeParentAndChildRuns();
    const parentModel = computeStageGraphModel(parent, STAGE, (n) =>
      n.id === 'p_sub' ? child.graph.nodes.length : 0,
    );
    const childModel = computeStageGraphModel(child, STAGE, () => 0);
    const coupling = computeParentChildCoupling(parentModel, childModel, 'p_sub');

    const expectedRatio = Math.max(
      childModel.contentRect.width / coupling.portalInnerRect.width,
      childModel.contentRect.height / coupling.portalInnerRect.height,
    );
    expect(coupling.scaleRatio).toBeCloseTo(expectedRatio, 6);
    expect(coupling.commitScale).toBeGreaterThanOrEqual(0.1);
    expect(coupling.commitScale).toBeLessThan(coupling.fadeStartScale);

    const parentFit = computeFitCamera(parentModel, STAGE, 0);
    const childStart = computeChildStartCameraFromParent(parentFit, coupling);
    const roundTripParent = computeCoupledParentCamera(childStart, coupling);

    expect(roundTripParent.scale).toBeCloseTo(parentFit.scale, 6);
    expect(roundTripParent.tx).toBeCloseTo(parentFit.tx, 4);
    expect(roundTripParent.ty).toBeCloseTo(parentFit.ty, 4);

    // Full child content (nodes, exits, loop rails) fits strictly inside parent portal inner rect
    const childScreen = getScreenRect(childModel.contentRect, childStart);
    const innerScreen = getScreenRect(coupling.portalInnerRect, parentFit);
    expect(childScreen.cx).toBeCloseTo(innerScreen.cx, 4);
    expect(childScreen.cy).toBeCloseTo(innerScreen.cy, 4);
    expect(childScreen.width).toBeLessThanOrEqual(innerScreen.width + 1e-3);
    expect(childScreen.height).toBeLessThanOrEqual(innerScreen.height + 1e-3);
    const wFit = Math.abs(childScreen.width - innerScreen.width) < 1e-2;
    const hFit = Math.abs(childScreen.height - innerScreen.height) < 1e-2;
    expect(wFit || hFit).toBe(true);
  });

  it('blends parent and child optical states across light/dark thresholds monotonically', () => {
    const { parent, child } = makeParentAndChildRuns();
    const parentModel = computeStageGraphModel(parent, STAGE, () => 2);
    const childModel = computeStageGraphModel(child, STAGE, () => 0);
    const coupling = computeParentChildCoupling(parentModel, childModel, 'p_sub');

    const lightRest = computeOpticalBlend(coupling.fadeStartScale + 0.2, coupling, 'light');
    expect(lightRest.exitProgress).toBe(0);
    expect(lightRest.childOpacity).toBe(1);
    expect(lightRest.childBlurPx).toBe(0);
    expect(lightRest.parentOpacity).toBeCloseTo(0.3, 5);
    expect(lightRest.parentBlurPx).toBeCloseTo(3.0, 5);
    expect(lightRest.portalMiniOpacity).toBe(0);

    const darkRest = computeOpticalBlend(coupling.fadeStartScale, coupling, 'dark');
    expect(darkRest.parentOpacity).toBeCloseTo(0.34, 5);
    expect(darkRest.parentBlurPx).toBeCloseTo(3.0, 5);

    const committed = computeOpticalBlend(coupling.commitScale - 0.05, coupling, 'dark');
    expect(committed.exitProgress).toBe(1);
    expect(committed.childOpacity).toBe(0);
    expect(committed.parentOpacity).toBe(1);
    expect(committed.parentBlurPx).toBe(0);
    expect(committed.portalMiniOpacity).toBe(1);

    const midScale = (coupling.fadeStartScale + coupling.commitScale) / 2;
    const mid = computeOpticalBlend(midScale, coupling, 'light');
    expect(mid.childOpacity).toBeGreaterThan(0);
    expect(mid.childOpacity).toBeLessThan(1);
    expect(mid.parentOpacity).toBeGreaterThan(0.3);
    expect(mid.parentOpacity).toBeLessThan(1);
    expect(mid.parentBlurPx).toBeGreaterThan(0);
    expect(mid.parentBlurPx).toBeLessThan(3.0);
  });

  it('interpolates exponentially in scale with linear screen-space anchor and preserves zoom focus', () => {
    const fromCam = { scale: 0.25, tx: 100, ty: 200 };
    const toCam = { scale: 1.0, tx: 300, ty: 80 };
    const anchor = { cx: 240, cy: 120 };

    expect(interpolateCamera(fromCam, toCam, anchor, 0)).toEqual(fromCam);
    expect(interpolateCamera(fromCam, toCam, anchor, 1)).toEqual(toCam);

    const mid = interpolateCamera(fromCam, toCam, anchor, 0.5);
    expect(mid.scale).toBeCloseTo(Math.sqrt(0.25 * 1.0), 6);
    const fromSx = fromCam.tx + anchor.cx * fromCam.scale;
    const toSx = toCam.tx + anchor.cx * toCam.scale;
    expect(mid.tx + anchor.cx * mid.scale).toBeCloseTo((fromSx + toSx) / 2, 4);

    const point = { x: 512, y: 340 };
    const localBeforeX = (point.x - fromCam.tx) / fromCam.scale;
    const localBeforeY = (point.y - fromCam.ty) / fromCam.scale;
    const zoomed = zoomCameraAtPoint(fromCam, 1.35, point);
    expect((point.x - zoomed.tx) / zoomed.scale).toBeCloseTo(localBeforeX, 5);
    expect((point.y - zoomed.ty) / zoomed.scale).toBeCloseTo(localBeforeY, 5);
  });

  it('clamps pan margins, formats transforms/filters, and positions right-locked peek card in safe frame', () => {
    const rect = { left: 40, top: 60, width: 400, height: 200, cx: 240, cy: 160 };
    const clampedFarLeft = clampCameraPan({ scale: 1, tx: -9999, ty: -9999 }, rect, STAGE);
    const leftScreen = getScreenRect(rect, clampedFarLeft);
    expect(leftScreen.left + leftScreen.width).toBeCloseTo(120, 4);
    expect(leftScreen.top + leftScreen.height).toBeCloseTo(120, 4);

    const clampedFarRight = clampCameraPan({ scale: 1, tx: 9999, ty: 9999 }, rect, STAGE);
    const rightScreen = getScreenRect(rect, clampedFarRight);
    expect(rightScreen.left).toBeCloseTo(STAGE.w - 120, 4);
    expect(rightScreen.top).toBeCloseTo(STAGE.h - 120, 4);

    expect(formatLayerTransform({ scale: 0.75, tx: 12.345, ty: -6.789 })).toBe(
      'translate3d(12.35px, -6.79px, 0) scale(0.7500)',
    );
    expect(formatLayerFilter(0)).toBe('none');
    expect(formatLayerFilter(0.04)).toBe('none');
    expect(formatLayerFilter(3)).toBe('blur(3.00px)');

    const pos = resolveRightPeekPosition({ left: 300, top: 200, width: 206, height: 108 });
    expect(pos).toEqual({ left: 300 + 206 + PEEK_RIGHT_GAP, top: 200 + PEEK_RIGHT_OFFSET_Y });

    expect(computePeekCardHeight(1000)).toBe(PEEK_MAX_H);
    expect(computePeekCardHeight(600)).toBe(Math.round(600 * 0.48));
    expect(computePeekCardHeight(1000, 250)).toBe(250);
    expect(computePeekCardHeight(600, 350)).toBe(Math.round(600 * 0.48));

    const currentCam = { scale: 0.85, tx: 900, ty: 600 };
    const focused = computePeekFocusCamera({
      localNodeRect: { left: 100, top: 120, width: 206, height: 108, cx: 203, cy: 174 },
      contentRect: { left: 100, top: 120, width: 520, height: 220, cx: 360, cy: 230 },
      currentCam,
      stageSize: STAGE,
      cardH: 388,
      compassReserveRight: 264,
    });
    expect(focused.scale).toBe(currentCam.scale);
    const nodeScreen = getScreenRect(
      { left: 100, top: 120, width: 206, height: 108, cx: 203, cy: 174 },
      focused,
    );
    const peekPos = resolveRightPeekPosition(nodeScreen);
    expect(nodeScreen.left).toBeGreaterThanOrEqual(32);
    expect(peekPos.left + PEEK_W).toBeLessThanOrEqual(STAGE.w - 264 + 1);
    expect(peekPos.top).toBeGreaterThanOrEqual(72);
  });

  it('computes wing bounds and float-up camera targets with and without sibling node focus', () => {
    const { parent, child } = makeParentAndChildRuns();
    const parentModel = computeStageGraphModel(parent, STAGE, () => 2);
    const childModel = computeStageGraphModel(child, STAGE, () => 0);
    const coupling = computeParentChildCoupling(parentModel, childModel, 'p_sub');
    const startCam = computeFitCamera(childModel, STAGE, 1);

    const wRect = computeWingsRect(childModel.contentRect, startCam, STAGE);
    expect(wRect.width).toBeGreaterThanOrEqual(240);
    expect(wRect.left).toBeGreaterThanOrEqual(24);
    expect(wRect.top).toBeLessThanOrEqual(STAGE.h - 48);

    const defaultFloat = computeFloatUpTargetChildCam({
      startCam,
      currentModel: childModel,
      parentModel,
      coupling,
      stageSize: STAGE,
      depth: 1,
    });
    expect(defaultFloat.targetCam.scale).toBeCloseTo(coupling.commitScale, 6);
    expect(defaultFloat.durationMs).toBe(360);

    const siblingFloat = computeFloatUpTargetChildCam({
      startCam,
      currentModel: childModel,
      parentModel,
      coupling,
      stageSize: STAGE,
      depth: 1,
      focusParentNodeId: 'p_start',
    });
    expect(siblingFloat.targetCam.scale).toBeCloseTo(coupling.commitScale, 6);
    expect(siblingFloat.durationMs).toBe(420);
    const parentTargetCam = computeCoupledParentCamera(siblingFloat.targetCam, coupling);
    const siblingScreen = getScreenRect(parentModel.getNodeRect('p_start')!, parentTargetCam);
    expect(siblingScreen.cx).toBeGreaterThan(0);
    expect(siblingScreen.cx).toBeLessThan(STAGE.w);
  });

  it('builds geometry signatures invariant to non-layout run updates and sensitive to layout changes', () => {
    const { parent } = makeParentAndChildRuns();
    const baseSig = buildStageRunGeometrySignature(parent, () => 2, STAGE);

    const summaryUpdated: WorkflowRun = {
      ...parent,
      updatedAt: 9999,
      goal: 'new goal text',
      nodeStates: {
        ...parent.nodeStates,
        p_start: { ...parent.nodeStates.p_start!, summary: 'streaming...', round: 3 },
      },
    };
    expect(buildStageRunGeometrySignature(summaryUpdated, () => 2, STAGE)).toBe(baseSig);

    const runningChanged: WorkflowRun = {
      ...parent,
      nodeStates: {
        ...parent.nodeStates,
        p_start: { ...parent.nodeStates.p_start!, status: 'running' },
      },
    };
    expect(buildStageRunGeometrySignature(runningChanged, () => 2, STAGE)).not.toBe(baseSig);

    expect(buildStageRunGeometrySignature(parent, () => 3, STAGE)).not.toBe(baseSig);
    expect(buildStageRunGeometrySignature(parent, () => 2, { w: 1200, h: 900 })).not.toBe(baseSig);

    const edgeChanged: WorkflowRun = {
      ...parent,
      graph: {
        ...parent.graph,
        edges: [makeEdge('ep1', 'p_start', 'p_sub', { label: 'renamed' })],
      },
    };
    expect(buildStageRunGeometrySignature(edgeChanged, () => 2, STAGE)).not.toBe(baseSig);
  });
});
