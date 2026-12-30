import type { WorkflowEdgeDef } from '@/store/workflowStoreTypes';
import type { ExitPosition, NodePosition, NodeSize } from './workflowGraphLayout';

export const RAIL_BASE_OFFSET = 48;
export const RAIL_LANE_STEP = 42;
export const RAIL_LABEL_OFFSET = 16;
export const RAIL_OUTER_CLEARANCE = 24;

export interface RailSpanItem {
  readonly id: string;
  readonly minRank: number;
  readonly maxRank: number;
}

export function assignRailLanes(items: readonly RailSpanItem[]): {
  readonly laneById: ReadonlyMap<string, number>;
  readonly laneCount: number;
} {
  const sorted = [...items].sort((a, b) => a.maxRank - a.minRank - (b.maxRank - b.minRank));
  const lanes: Array<Array<{ minRank: number; maxRank: number }>> = [];
  const laneById = new Map<string, number>();

  for (const item of sorted) {
    let assigned = -1;
    for (let i = 0; i < lanes.length; i += 1) {
      const hasOverlap = lanes[i]!.some(
        (existing) => item.minRank <= existing.maxRank && existing.minRank <= item.maxRank,
      );
      if (!hasOverlap) {
        assigned = i;
        break;
      }
    }
    if (assigned === -1) {
      assigned = lanes.length;
      lanes.push([]);
    }
    lanes[assigned]!.push({ minRank: item.minRank, maxRank: item.maxRank });
    laneById.set(item.id, assigned);
  }

  return { laneById, laneCount: lanes.length };
}

export function computeRailExtent(laneCount: number): number {
  if (laneCount <= 0) return 0;
  return (
    RAIL_BASE_OFFSET + (laneCount - 1) * RAIL_LANE_STEP + RAIL_LABEL_OFFSET + RAIL_OUTER_CLEARANCE
  );
}

export function distributePortRatio(index: number, total: number): number {
  if (total <= 1) return 0.5;
  if (total === 2) return index === 0 ? 0.34 : 0.66;
  const start = 0.28;
  const end = 0.72;
  return start + ((end - start) * index) / (total - 1);
}

interface RailAttachment {
  readonly key: string;
  readonly edgeId: string;
  readonly role: 'from' | 'to';
  readonly sideDir: -1 | 1;
  readonly lane: number;
  readonly otherCenterX: number;
}

export function computeRailAnchorMap(params: {
  readonly edges: readonly WorkflowEdgeDef[];
  readonly positions: ReadonlyMap<string, NodePosition>;
  readonly sizes: ReadonlyMap<string, NodeSize>;
  readonly exitPositions: ReadonlyMap<string, ExitPosition>;
  readonly exitW: number;
  readonly loopLanes: { readonly laneById: ReadonlyMap<string, number> };
  readonly skipLanes: { readonly laneById: ReadonlyMap<string, number> };
}): Map<string, number> {
  const { edges, positions, sizes, exitPositions, exitW, loopLanes, skipLanes } = params;
  const buckets = new Map<string, RailAttachment[]>();
  const push = (nodeId: string, side: 'top' | 'bottom', item: RailAttachment) => {
    const bucketKey = `${nodeId}:${side}`;
    const list = buckets.get(bucketKey) ?? [];
    list.push(item);
    buckets.set(bucketKey, list);
  };

  for (const e of edges) {
    const s = positions.get(e.from);
    const sSize = sizes.get(e.from);
    if (!s || !sSize) continue;
    const sCenterX = s.x + sSize.w * 0.5;

    if (e.targetExitId) {
      const exitTarget = exitPositions.get(e.targetExitId);
      if (!exitTarget) continue;
      if (exitTarget.rank - s.rank > 1) {
        const otherCenterX = exitTarget.x + exitW * 0.5;
        const lane = skipLanes.laneById.get(e.id) ?? 0;
        push(e.from, 'top', {
          key: `${e.id}:from`,
          edgeId: e.id,
          role: 'from',
          sideDir: otherCenterX < sCenterX ? -1 : 1,
          lane,
          otherCenterX,
        });
      }
      continue;
    }

    if (e.to === null) continue;
    const t = positions.get(e.to);
    const tSize = sizes.get(e.to);
    if (!t || !tSize) continue;
    const tCenterX = t.x + tSize.w * 0.5;
    const delta = t.rank - s.rank;

    if (delta <= 0) {
      const lane = loopLanes.laneById.get(e.id) ?? 0;
      if (e.from === e.to) {
        push(e.from, 'bottom', {
          key: `${e.id}:to`,
          edgeId: e.id,
          role: 'to',
          sideDir: -1,
          lane,
          otherCenterX: tCenterX,
        });
        push(e.from, 'bottom', {
          key: `${e.id}:from`,
          edgeId: e.id,
          role: 'from',
          sideDir: 1,
          lane,
          otherCenterX: sCenterX,
        });
      } else {
        push(e.from, 'bottom', {
          key: `${e.id}:from`,
          edgeId: e.id,
          role: 'from',
          sideDir: tCenterX < sCenterX ? -1 : 1,
          lane,
          otherCenterX: tCenterX,
        });
        push(e.to, 'bottom', {
          key: `${e.id}:to`,
          edgeId: e.id,
          role: 'to',
          sideDir: sCenterX < tCenterX ? -1 : 1,
          lane,
          otherCenterX: sCenterX,
        });
      }
    } else if (delta > 1) {
      const lane = skipLanes.laneById.get(e.id) ?? 0;
      push(e.from, 'top', {
        key: `${e.id}:from`,
        edgeId: e.id,
        role: 'from',
        sideDir: tCenterX < sCenterX ? -1 : 1,
        lane,
        otherCenterX: tCenterX,
      });
      push(e.to, 'top', {
        key: `${e.id}:to`,
        edgeId: e.id,
        role: 'to',
        sideDir: sCenterX < tCenterX ? -1 : 1,
        lane,
        otherCenterX: sCenterX,
      });
    }
  }

  const anchors = new Map<string, number>();
  for (const [bucketKey, items] of buckets) {
    const nodeId = bucketKey.slice(0, bucketKey.lastIndexOf(':'));
    const pos = positions.get(nodeId);
    const size = sizes.get(nodeId);
    if (!pos || !size || items.length === 0) continue;

    items.sort((a, b) => {
      if (a.sideDir !== b.sideDir) return a.sideDir - b.sideDir;
      if (a.sideDir === -1) {
        if (a.lane !== b.lane) return a.lane - b.lane;
        if (a.otherCenterX !== b.otherCenterX) return b.otherCenterX - a.otherCenterX;
      } else {
        if (a.lane !== b.lane) return b.lane - a.lane;
        if (a.otherCenterX !== b.otherCenterX) return a.otherCenterX - b.otherCenterX;
      }
      if (a.edgeId !== b.edgeId) return a.edgeId.localeCompare(b.edgeId);
      return a.role.localeCompare(b.role);
    });

    const centerX = pos.x + size.w * 0.5;
    const k = items.length;
    if (k <= 1) {
      anchors.set(items[0]!.key, centerX);
    } else {
      const span = Math.min(size.w * 0.44, (k - 1) * 40);
      items.forEach((item, idx) => {
        anchors.set(item.key, centerX - span / 2 + (span * idx) / (k - 1));
      });
    }
  }

  return anchors;
}
