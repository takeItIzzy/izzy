import { isSubworkflowNode } from '@izzy/shared';
import type { WorkflowEdgeDef, WorkflowGraph, WorkflowNodeDef } from '@/store/workflowStoreTypes';
import {
  RAIL_BASE_OFFSET,
  RAIL_LABEL_OFFSET,
  RAIL_LANE_STEP,
  assignRailLanes,
  computeRailAnchorMap,
  computeRailExtent,
  distributePortRatio,
  type RailSpanItem,
} from './workflowGraphRails';

export const WORKFLOW_NODE_W = 216;
export const WORKFLOW_NODE_H = 108;
export const WORKFLOW_SUB_NODE_W = 336;
export const WORKFLOW_SUB_NODE_W_WIDE = 452;
export const WORKFLOW_SUB_NODE_H = 132;
export const WORKFLOW_EXIT_W = 132;
export const WORKFLOW_EXIT_H = 36;

export interface NodePosition {
  readonly x: number;
  readonly y: number;
  readonly rank: number;
}

export interface NodeSize {
  readonly w: number;
  readonly h: number;
}

export interface ExitPosition {
  readonly x: number;
  readonly y: number;
  readonly rank: number;
}

export type ComputedEdgeKind = 'forward' | 'skip' | 'loop';

export interface ComputedEdgePath {
  readonly edge: WorkflowEdgeDef;
  readonly kind: ComputedEdgeKind;
  readonly x1: number;
  readonly y1: number;
  readonly cx1: number;
  readonly cy1: number;
  readonly cx2: number;
  readonly cy2: number;
  readonly x2: number;
  readonly y2: number;
  readonly labelX: number;
  readonly labelY: number;
  readonly railY?: number;
}

export interface ComputedGraphLayout {
  readonly totalW: number;
  readonly totalH: number;
  readonly nodeW: number;
  readonly nodeH: number;
  readonly exitW: number;
  readonly exitH: number;
  readonly sizes: ReadonlyMap<string, NodeSize>;
  readonly positions: ReadonlyMap<string, NodePosition>;
  readonly exitPositions: ReadonlyMap<string, ExitPosition>;
  readonly edgePaths: readonly ComputedEdgePath[];
}

export interface ComputeWorkflowLayoutOptions {
  readonly getSubNodeCount?: (node: WorkflowNodeDef) => number;
}

const COL_GAP = 176;
const ROW_GAP = 48;
const EXIT_ROW_GAP = 18;
const PAD_X = 36;
const BASE_PAD_Y = 92;

function getNodeSize(
  node: WorkflowNodeDef,
  getSubNodeCount?: (node: WorkflowNodeDef) => number,
): NodeSize {
  if (!isSubworkflowNode(node)) return { w: WORKFLOW_NODE_W, h: WORKFLOW_NODE_H };
  return {
    w: (getSubNodeCount?.(node) ?? 0) >= 3 ? WORKFLOW_SUB_NODE_W_WIDE : WORKFLOW_SUB_NODE_W,
    h: WORKFLOW_SUB_NODE_H,
  };
}

export function computeWorkflowGraphLayout(
  graph: WorkflowGraph,
  options?: ComputeWorkflowLayoutOptions,
): ComputedGraphLayout {
  const nodes = graph.nodes;
  const edges = graph.edges;
  const exits = graph.exits ?? [];
  const getSubNodeCount = options?.getSubNodeCount;

  const adj = new Map<string, WorkflowEdgeDef[]>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of edges) {
    if (e.to !== null && !e.targetExitId && adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from)!.push(e);
    }
  }

  const visited = new Set<string>();
  const inStack = new Set<string>();
  const backEdgeIds = new Set<string>();

  const dfs = (id: string) => {
    visited.add(id);
    inStack.add(id);
    for (const e of adj.get(id) ?? []) {
      if (e.to === null) continue;
      if (!visited.has(e.to)) dfs(e.to);
      else if (inStack.has(e.to)) backEdgeIds.add(e.id);
    }
    inStack.delete(id);
  };
  for (const n of nodes) {
    if (!visited.has(n.id)) dfs(n.id);
  }

  const rank = new Map<string, number>();
  for (const n of nodes) rank.set(n.id, 0);
  for (let pass = 0; pass < nodes.length; pass += 1) {
    let changed = false;
    for (const e of edges) {
      if (
        backEdgeIds.has(e.id) ||
        e.to === null ||
        e.targetExitId ||
        !rank.has(e.from) ||
        !rank.has(e.to)
      ) {
        continue;
      }
      const fromR = rank.get(e.from)!;
      if (rank.get(e.to)! < fromR + 1) {
        rank.set(e.to, fromR + 1);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const layers = new Map<number, WorkflowNodeDef[]>();
  for (const n of nodes) {
    const r = rank.get(n.id) ?? 0;
    const bucket = layers.get(r) ?? [];
    bucket.push(n);
    layers.set(r, bucket);
  }

  const sizes = new Map<string, NodeSize>();
  for (const n of nodes) sizes.set(n.id, getNodeSize(n, getSubNodeCount));

  const sortedRanks = [...layers.keys()].sort((a, b) => a - b);
  const maxNodeRank = sortedRanks.length > 0 ? sortedRanks[sortedRanks.length - 1]! : 0;
  const exitRank = maxNodeRank + 1;

  const colWidths = sortedRanks.map((r) =>
    Math.max(WORKFLOW_NODE_W, ...layers.get(r)!.map((n) => sizes.get(n.id)!.w)),
  );
  const colHeights = sortedRanks.map((r) => {
    const colNodes = layers.get(r)!;
    const sumH = colNodes.reduce((acc, n) => acc + sizes.get(n.id)!.h, 0);
    return sumH + (colNodes.length - 1) * ROW_GAP;
  });
  const exitInnerH =
    exits.length > 0 ? exits.length * WORKFLOW_EXIT_H + (exits.length - 1) * EXIT_ROW_GAP : 0;
  const innerH = Math.max(WORKFLOW_NODE_H, exitInnerH, ...colHeights);

  const loopItems: RailSpanItem[] = [];
  const skipItems: RailSpanItem[] = [];
  for (const e of edges) {
    const fromR = rank.get(e.from);
    const toR = e.targetExitId ? exitRank : e.to !== null ? rank.get(e.to) : undefined;
    if (fromR === undefined || toR === undefined) continue;
    const delta = toR - fromR;
    const item: RailSpanItem = {
      id: e.id,
      minRank: Math.min(fromR, toR),
      maxRank: Math.max(fromR, toR),
    };
    if (delta <= 0) loopItems.push(item);
    else if (delta > 1) skipItems.push(item);
  }
  const loopLanes = assignRailLanes(loopItems);
  const skipLanes = assignRailLanes(skipItems);
  const topPad = Math.max(BASE_PAD_Y, computeRailExtent(skipLanes.laneCount));
  const bottomPad = Math.max(BASE_PAD_Y, computeRailExtent(loopLanes.laneCount));

  const positions = new Map<string, NodePosition>();
  let curX = PAD_X;
  sortedRanks.forEach((r, colIdx) => {
    const colNodes = layers.get(r)!;
    const colW = colWidths[colIdx]!;
    const colH = colHeights[colIdx]!;
    let curY = topPad + (innerH - colH) / 2;
    colNodes.forEach((n) => {
      const sz = sizes.get(n.id)!;
      positions.set(n.id, { x: curX + (colW - sz.w) / 2, y: curY, rank: r });
      curY += sz.h + ROW_GAP;
    });
    curX += colW + (colIdx < sortedRanks.length - 1 ? COL_GAP : 0);
  });

  const exitPositions = new Map<string, ExitPosition>();
  if (exits.length > 0) {
    const exitX = curX + (sortedRanks.length > 0 ? COL_GAP : 0);
    const startY = topPad + (innerH - exitInnerH) / 2;
    exits.forEach((ex, idx) => {
      exitPositions.set(ex.id, {
        x: exitX,
        y: startY + idx * (WORKFLOW_EXIT_H + EXIT_ROW_GAP),
        rank: exitRank,
      });
    });
    curX = exitX + WORKFLOW_EXIT_W;
  }

  const totalW = Math.max(580, curX + PAD_X);
  const totalH = Math.max(330, topPad + innerH + bottomPad);

  const forwardBySource = new Map<string, WorkflowEdgeDef[]>();
  for (const e of edges) {
    const s = positions.get(e.from);
    if (!s) continue;
    const targetRank = e.targetExitId
      ? exitPositions.get(e.targetExitId)?.rank
      : e.to !== null
        ? positions.get(e.to)?.rank
        : undefined;
    if (targetRank === undefined) continue;
    if (targetRank - s.rank === 1) {
      const bucket = forwardBySource.get(e.from) ?? [];
      bucket.push(e);
      forwardBySource.set(e.from, bucket);
    }
  }
  for (const group of forwardBySource.values()) {
    if (group.length <= 1) continue;
    group.sort((a, b) => {
      const ay = a.targetExitId
        ? (exitPositions.get(a.targetExitId)?.y ?? 0)
        : a.to !== null
          ? (positions.get(a.to)?.y ?? 0)
          : 0;
      const by = b.targetExitId
        ? (exitPositions.get(b.targetExitId)?.y ?? 0)
        : b.to !== null
          ? (positions.get(b.to)?.y ?? 0)
          : 0;
      return ay - by;
    });
  }

  const railAnchors = computeRailAnchorMap({
    edges,
    positions,
    sizes,
    exitPositions,
    exitW: WORKFLOW_EXIT_W,
    loopLanes,
    skipLanes,
  });

  const edgePaths: ComputedEdgePath[] = [];

  for (const e of edges) {
    const s = positions.get(e.from);
    if (!s) continue;
    const sSize = sizes.get(e.from) ?? { w: WORKFLOW_NODE_W, h: WORKFLOW_NODE_H };
    const exitTarget = e.targetExitId ? exitPositions.get(e.targetExitId) : undefined;
    const nodeTarget = !e.targetExitId && e.to !== null ? positions.get(e.to) : undefined;
    if (!exitTarget && !nodeTarget) continue;

    if (exitTarget) {
      if (exitTarget.rank - s.rank > 1) {
        const lane = skipLanes.laneById.get(e.id) ?? 0;
        const lift = RAIL_BASE_OFFSET + lane * RAIL_LANE_STEP;
        const x1 = railAnchors.get(`${e.id}:from`) ?? s.x + sSize.w * 0.5;
        const y1 = s.y;
        const x2 = exitTarget.x + WORKFLOW_EXIT_W * 0.5;
        const y2 = exitTarget.y;
        const railY = Math.min(y1, y2) - lift;
        edgePaths.push({
          edge: e,
          kind: 'skip',
          x1,
          y1,
          cx1: x1,
          cy1: railY,
          cx2: x2,
          cy2: railY,
          x2,
          y2,
          railY,
          labelX: (x1 + x2) / 2,
          labelY: railY - RAIL_LABEL_OFFSET,
        });
        continue;
      }
      const group = forwardBySource.get(e.from) ?? [e];
      const idx = Math.max(
        0,
        group.findIndex((item) => item.id === e.id),
      );
      const y1 = s.y + sSize.h * distributePortRatio(idx, group.length);
      const x1 = s.x + sSize.w;
      const x2 = exitTarget.x;
      const y2 = exitTarget.y + WORKFLOW_EXIT_H * 0.5;
      const dx = Math.max(38, (x2 - x1) * 0.5);
      const labelBias = group.length > 1 ? (idx === 0 ? -16 : 16) : -18;
      edgePaths.push({
        edge: e,
        kind: 'forward',
        x1,
        y1,
        cx1: x1 + dx,
        cy1: y1,
        cx2: x2 - dx,
        cy2: y2,
        x2,
        y2,
        labelX: (x1 + x2) / 2,
        labelY: (y1 + y2) / 2 + labelBias,
      });
      continue;
    }

    const t = nodeTarget!;
    const tSize = (e.to !== null ? sizes.get(e.to) : undefined) ?? {
      w: WORKFLOW_NODE_W,
      h: WORKFLOW_NODE_H,
    };
    const delta = t.rank - s.rank;
    if (delta <= 0) {
      const lane = loopLanes.laneById.get(e.id) ?? 0;
      const depth = RAIL_BASE_OFFSET + lane * RAIL_LANE_STEP;
      const x1 = railAnchors.get(`${e.id}:from`) ?? s.x + sSize.w * 0.5;
      const y1 = s.y + sSize.h;
      const x2 = railAnchors.get(`${e.id}:to`) ?? t.x + tSize.w * 0.5;
      const y2 = t.y + tSize.h;
      const railY = Math.max(y1, y2) + depth;
      edgePaths.push({
        edge: e,
        kind: 'loop',
        x1,
        y1,
        cx1: x1,
        cy1: railY,
        cx2: x2,
        cy2: railY,
        x2,
        y2,
        railY,
        labelX: (x1 + x2) / 2,
        labelY: railY + RAIL_LABEL_OFFSET,
      });
    } else if (delta > 1) {
      const lane = skipLanes.laneById.get(e.id) ?? 0;
      const lift = RAIL_BASE_OFFSET + lane * RAIL_LANE_STEP;
      const x1 = railAnchors.get(`${e.id}:from`) ?? s.x + sSize.w * 0.5;
      const y1 = s.y;
      const x2 = railAnchors.get(`${e.id}:to`) ?? t.x + tSize.w * 0.5;
      const y2 = t.y;
      const railY = Math.min(y1, y2) - lift;
      edgePaths.push({
        edge: e,
        kind: 'skip',
        x1,
        y1,
        cx1: x1,
        cy1: railY,
        cx2: x2,
        cy2: railY,
        x2,
        y2,
        railY,
        labelX: (x1 + x2) / 2,
        labelY: railY - RAIL_LABEL_OFFSET,
      });
    } else {
      const group = forwardBySource.get(e.from) ?? [e];
      const idx = Math.max(
        0,
        group.findIndex((item) => item.id === e.id),
      );
      const y1 = s.y + sSize.h * distributePortRatio(idx, group.length);
      const x1 = s.x + sSize.w;
      const x2 = t.x;
      const y2 = t.y + tSize.h * 0.5;
      const dx = Math.max(36, (x2 - x1) * 0.52);
      edgePaths.push({
        edge: e,
        kind: 'forward',
        x1,
        y1,
        cx1: x1 + dx,
        cy1: y1,
        cx2: x2 - dx,
        cy2: y2,
        x2,
        y2,
        labelX: (x1 + x2) / 2,
        labelY: Math.abs(y1 - y2) < 1 ? y1 - 18 : (y1 + y2) / 2 - 16,
      });
    }
  }

  return {
    totalW,
    totalH,
    nodeW: WORKFLOW_NODE_W,
    nodeH: WORKFLOW_NODE_H,
    exitW: WORKFLOW_EXIT_W,
    exitH: WORKFLOW_EXIT_H,
    sizes,
    positions,
    exitPositions,
    edgePaths,
  };
}
