import type { WorkflowInspectorTarget, WorkflowRun } from '@/store/workflowStoreTypes';
import type { ComputedEdgePath, NodePosition } from './workflowGraphLayout';
import type { WorkflowNodePorts, WorkflowPortTone } from './WorkflowNodePortDots';

const PORT_TONE_RANK: Record<WorkflowPortTone, number> = {
  muted: 0,
  idle: 1,
  warning: 2,
  active: 3,
};

function mergePortTone(
  current: WorkflowPortTone | undefined,
  next: WorkflowPortTone,
): WorkflowPortTone {
  if (!current || PORT_TONE_RANK[next] > PORT_TONE_RANK[current]) return next;
  return current;
}

interface MutablePortDot {
  readonly offsetPx: number;
  tone: WorkflowPortTone;
}

interface MutableNodePorts {
  left?: WorkflowPortTone;
  right?: WorkflowPortTone;
  top?: WorkflowPortTone;
  bottom?: WorkflowPortTone;
  rightDots?: MutablePortDot[];
  topDots?: MutablePortDot[];
  bottomDots?: MutablePortDot[];
}

function upsertPortDot(list: MutablePortDot[], offsetPx: number, tone: WorkflowPortTone) {
  const existing = list.find((dot) => Math.abs(dot.offsetPx - offsetPx) < 1);
  if (existing) {
    existing.tone = mergePortTone(existing.tone, tone);
    return;
  }
  list.push({ offsetPx, tone });
}

export function computeCanvasPortMaps(params: {
  readonly edgePaths: readonly ComputedEdgePath[];
  readonly selectedTarget: WorkflowInspectorTarget;
  readonly hoveredEdgeId: string | null;
  readonly run?: WorkflowRun | null;
  readonly positions?: ReadonlyMap<string, NodePosition>;
}): {
  readonly portsByNodeId: Map<string, WorkflowNodePorts>;
  readonly exitPortToneById: Map<string, WorkflowPortTone>;
} {
  const { edgePaths, selectedTarget, hoveredEdgeId, run, positions } = params;
  const portsByNodeId = new Map<string, MutableNodePorts>();
  const exitPortToneById = new Map<string, WorkflowPortTone>();
  const getEntry = (nodeId: string): MutableNodePorts => {
    const existing = portsByNodeId.get(nodeId);
    if (existing) return existing;
    const created: MutableNodePorts = {};
    portsByNodeId.set(nodeId, created);
    return created;
  };
  const setPort = (
    nodeId: string,
    side: 'left' | 'right' | 'top' | 'bottom',
    tone: WorkflowPortTone,
  ) => {
    const entry = getEntry(nodeId);
    entry[side] = mergePortTone(entry[side], tone);
  };
  const setPortDot = (
    nodeId: string,
    field: 'rightDots' | 'topDots' | 'bottomDots',
    offsetPx: number,
    tone: WorkflowPortTone,
  ) => {
    const entry = getEntry(nodeId);
    const list = entry[field] ?? [];
    upsertPortDot(list, offsetPx, tone);
    entry[field] = list;
  };
  for (const ep of edgePaths) {
    const isSel = selectedTarget?.type === 'edge' && selectedTarget.id === ep.edge.id;
    const isHov = hoveredEdgeId === ep.edge.id;
    const traversed = Boolean(run && (run.edgeTraversals[ep.edge.id] ?? 0) > 0);
    const isActive =
      run?.status === 'running' &&
      ep.edge.to === run.currentNodeId &&
      ep.edge.id === run.lastTraversedEdgeId;
    const tone: WorkflowPortTone = isSel || isHov || traversed || isActive ? 'active' : 'idle';
    const fromPos = positions?.get(ep.edge.from);
    if (ep.kind === 'forward') {
      setPort(ep.edge.from, 'right', tone);
      if (fromPos) setPortDot(ep.edge.from, 'rightDots', ep.y1 - fromPos.y, tone);
      if (ep.edge.targetExitId) {
        exitPortToneById.set(
          ep.edge.targetExitId,
          mergePortTone(exitPortToneById.get(ep.edge.targetExitId), tone),
        );
      }
    } else if (ep.kind === 'loop') {
      setPort(ep.edge.from, 'bottom', tone);
      if (fromPos) setPortDot(ep.edge.from, 'bottomDots', ep.x1 - fromPos.x, tone);
    } else {
      setPort(ep.edge.from, 'top', tone);
      if (fromPos) setPortDot(ep.edge.from, 'topDots', ep.x1 - fromPos.x, tone);
      if (ep.edge.targetExitId) {
        exitPortToneById.set(
          ep.edge.targetExitId,
          mergePortTone(exitPortToneById.get(ep.edge.targetExitId), tone),
        );
      }
    }
  }
  return { portsByNodeId, exitPortToneById };
}

export function resolveActiveCanvasEdges(
  edgePaths: readonly ComputedEdgePath[],
  run?: WorkflowRun | null,
): ComputedEdgePath[] {
  if (run?.status !== 'running' || !run.currentNodeId) return [];
  if (run.lastTraversedEdgeId) {
    const exact = edgePaths.find(
      (ep) => ep.edge.id === run.lastTraversedEdgeId && ep.edge.to === run.currentNodeId,
    );
    if (exact) return [exact];
  }
  return edgePaths.filter(
    (ep) =>
      ep.kind !== 'loop' &&
      ep.edge.to === run.currentNodeId &&
      (run.edgeTraversals[ep.edge.id] ?? 0) > 0,
  );
}
