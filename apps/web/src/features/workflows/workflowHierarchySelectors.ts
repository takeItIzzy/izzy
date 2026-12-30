import {
  isSubworkflowNode,
  type ArtifactMeta,
  type Session,
  type WorkflowNodeDef,
  type WorkflowNodeRunStatus,
  type WorkflowRun,
} from '@izzy/shared';

export function parseWorkflowNodeRunLink(
  workflowNodeRunId: string | null | undefined,
): { readonly runId: string; readonly nodeId: string } | null {
  if (!workflowNodeRunId) return null;
  const sep = workflowNodeRunId.indexOf(':');
  if (sep <= 0 || sep >= workflowNodeRunId.length - 1) return null;
  return {
    runId: workflowNodeRunId.slice(0, sep),
    nodeId: workflowNodeRunId.slice(sep + 1),
  };
}

export function isSessionWaitingForSubworkflow(
  session: Pick<Session, 'id' | 'kind' | 'workflowNodeRunId'> | null | undefined,
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
): boolean {
  if (!session || session.kind !== 'workflow_node') return false;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link) return false;
  const run = workflowRunsById[link.runId];
  if (!run || run.status !== 'running') return false;
  const ns = run.nodeStates[link.nodeId];
  if (!ns || ns.status !== 'waiting_subworkflow' || !ns.waitingSubworkflowRunId) return false;
  if (ns.sessionIds[ns.sessionIds.length - 1] !== session.id) return false;
  const childRun = workflowRunsById[ns.waitingSubworkflowRunId];
  return childRun?.status !== 'completed';
}

export type SubworkflowAttentionKind =
  | 'error'
  | 'paused_limit'
  | 'waiting_input'
  | 'stopped_without_handoff';

const ATTENTION_PRIORITY: Record<SubworkflowAttentionKind, number> = {
  error: 4,
  paused_limit: 3,
  waiting_input: 2,
  stopped_without_handoff: 1,
};

export interface SubworkflowBubbledAttention {
  readonly kind: SubworkflowAttentionKind;
  readonly severity: 'destructive' | 'warning';
  readonly label: string;
  readonly message: string;
  readonly tooltip: string;
  readonly deepRunId: string;
  readonly deepRunPath: string[];
  readonly deepNodeId: string;
}

export interface SubworkflowRuntimeSummary {
  readonly activeChildRun: WorkflowRun | null;
  readonly childRuns: readonly WorkflowRun[];
  readonly status: WorkflowNodeRunStatus;
  readonly completedCount: number;
  readonly totalCount: number;
  readonly activeStepTitle: string | null;
  readonly completedExitId: string | null;
  readonly completedExitLabel: string | null;
  readonly bubbledAttention: SubworkflowBubbledAttention | null;
}

const MAX_ANCESTRY_STEPS = 8;

export function selectRunAncestryPath(
  runsById: Readonly<Record<string, WorkflowRun>>,
  runId: string,
): string[] {
  const path: string[] = [];
  const visited = new Set<string>();
  let curId: string | null = runId;
  while (curId && !visited.has(curId) && path.length < MAX_ANCESTRY_STEPS) {
    const run: WorkflowRun | undefined = runsById[curId];
    if (!run) {
      if (path.length === 0) return [runId];
      break;
    }
    visited.add(curId);
    path.push(curId);
    curId = run.parentRunId;
  }
  return path.reverse();
}

export function findRootRunId(
  runsById: Readonly<Record<string, WorkflowRun>>,
  runId: string,
): string {
  const path = selectRunAncestryPath(runsById, runId);
  return path[0] ?? runId;
}

function pickHigherAttention(
  current: SubworkflowBubbledAttention | null,
  candidate: SubworkflowBubbledAttention | null,
): SubworkflowBubbledAttention | null {
  if (!candidate) return current;
  if (!current) return candidate;
  const curRank = ATTENTION_PRIORITY[current.kind];
  const candRank = ATTENTION_PRIORITY[candidate.kind];
  if (candRank > curRank) return candidate;
  if (candRank === curRank && candidate.deepRunPath.length > current.deepRunPath.length) {
    return candidate;
  }
  return current;
}

function resolveDirectRunAttention(
  run: WorkflowRun,
  runsById: Readonly<Record<string, WorkflowRun>>,
): SubworkflowBubbledAttention | null {
  const deepRunPath = selectRunAncestryPath(runsById, run.id);

  for (const node of run.graph.nodes) {
    const ns = run.nodeStates[node.id];
    if (ns?.status === 'error') {
      const msg = run.errorMessage || 'CLI 连接中断';
      return {
        kind: 'error',
        severity: 'destructive',
        label: '报错',
        message: msg,
        tooltip: `${run.name} · ${node.title}：${msg}`,
        deepRunId: run.id,
        deepRunPath,
        deepNodeId: node.id,
      };
    }
  }

  if (!run.currentNodeId) return null;
  const currentNode = run.graph.nodes.find((n) => n.id === run.currentNodeId);
  if (!currentNode) return null;

  if (run.status === 'paused_limit') {
    const limitEdge = run.limitEdgeId
      ? run.graph.edges.find((e) => e.id === run.limitEdgeId)
      : undefined;
    const count = limitEdge ? (run.edgeTraversals[limitEdge.id] ?? 0) : 0;
    const msg = limitEdge
      ? `边「${limitEdge.label}」已触发 ${count}/${limitEdge.maxTraversals} 次，等待人工裁决。`
      : '循环已达上限，等待人工裁决。';
    return {
      kind: 'paused_limit',
      severity: 'warning',
      label: '达上限',
      message: msg,
      tooltip: `${run.name} · ${currentNode.title}：${msg}`,
      deepRunId: run.id,
      deepRunPath,
      deepNodeId: currentNode.id,
    };
  }

  if (run.status === 'waiting_input') {
    const prompt = run.pendingQuestionPrompt?.trim() || '';
    const message = prompt || '等待人工确认推进';
    return {
      kind: 'waiting_input',
      severity: 'warning',
      label: prompt ? '待输入' : '待确认',
      message,
      tooltip: `${run.name} · ${currentNode.title}：${message}`,
      deepRunId: run.id,
      deepRunPath,
      deepNodeId: currentNode.id,
    };
  }

  if (run.status === 'stopped_without_handoff') {
    const msg = `「${currentNode.title}」未调用交接工具即停止，可手动推进。`;
    return {
      kind: 'stopped_without_handoff',
      severity: 'warning',
      label: '待推进',
      message: msg,
      tooltip: `${run.name}：${msg}`,
      deepRunId: run.id,
      deepRunPath,
      deepNodeId: currentNode.id,
    };
  }

  return null;
}

export function resolveDeepAttention(
  run: WorkflowRun,
  runsById: Readonly<Record<string, WorkflowRun>>,
  visited: Set<string> = new Set(),
): SubworkflowBubbledAttention | null {
  if (visited.has(run.id)) return null;
  visited.add(run.id);

  let best = resolveDirectRunAttention(run, runsById);
  for (const node of run.graph.nodes) {
    const ns = run.nodeStates[node.id];
    if (!ns || ns.status === 'done') continue;
    const isSub = isSubworkflowNode(node);
    const childId = isSub
      ? ns.childRunIds?.[ns.childRunIds.length - 1]
      : (ns.waitingSubworkflowRunId ??
        ns.dispatchedChildRunIds?.[ns.dispatchedChildRunIds.length - 1]);
    if (!childId) continue;
    const childRun = runsById[childId];
    if (!childRun || childRun.status === 'completed') continue;
    if (!isSub && !ns.waitingSubworkflowRunId && childRun.status === 'error') continue;
    best = pickHigherAttention(best, resolveDeepAttention(childRun, runsById, visited));
  }
  return best;
}

export function selectSubworkflowRuntimeSummary(
  parentRun: WorkflowRun,
  node: WorkflowNodeDef,
  runsById: Readonly<Record<string, WorkflowRun>>,
): SubworkflowRuntimeSummary | null {
  const ns = parentRun.nodeStates[node.id];
  const isSub = isSubworkflowNode(node);

  const rawIds = isSub ? (ns?.childRunIds ?? []) : (ns?.dispatchedChildRunIds ?? []);
  const childRuns = rawIds.map((id) => runsById[id]).filter((r): r is WorkflowRun => Boolean(r));
  const waitingChild =
    !isSub && ns?.waitingSubworkflowRunId ? runsById[ns.waitingSubworkflowRunId] : undefined;
  const activeChildRun = waitingChild ?? childRuns[childRuns.length - 1] ?? null;

  if (!isSub && !activeChildRun) return null;

  const totalCount = activeChildRun?.graph.nodes.length ?? 0;
  const completedCount = activeChildRun
    ? activeChildRun.graph.nodes.filter((n) => activeChildRun.nodeStates[n.id]?.status === 'done')
        .length
    : 0;
  const activeStepTitle =
    activeChildRun?.currentNodeId != null
      ? (activeChildRun.graph.nodes.find((n) => n.id === activeChildRun.currentNodeId)?.title ??
        null)
      : null;

  const completedExitId = ns?.completedExitId ?? activeChildRun?.completedExitId ?? null;
  const completedExitLabel = completedExitId
    ? (activeChildRun?.graph.exits?.find((ex) => ex.id === completedExitId)?.label ??
      completedExitId)
    : null;

  const shouldBubble = Boolean(
    activeChildRun &&
    activeChildRun.status !== 'completed' &&
    ns?.status !== 'done' &&
    (isSub || Boolean(ns?.waitingSubworkflowRunId) || activeChildRun.status !== 'error'),
  );
  const bubbledAttention = shouldBubble
    ? resolveDeepAttention(activeChildRun!, runsById, new Set([parentRun.id]))
    : null;

  let status: WorkflowNodeRunStatus = ns?.status ?? 'pending';
  if (isSub && activeChildRun) {
    if (ns?.status === 'done' || activeChildRun.status === 'completed') {
      status = 'done';
    } else if (bubbledAttention?.kind === 'error') {
      status = 'error';
    } else if (bubbledAttention) {
      status = 'waiting_input';
    } else if (activeChildRun.status === 'running') {
      status = 'running';
    } else {
      status = ns?.status ?? 'pending';
    }
  }

  return {
    activeChildRun,
    childRuns,
    status,
    completedCount,
    totalCount,
    activeStepTitle,
    completedExitId,
    completedExitLabel,
    bubbledAttention,
  };
}

export function selectNodeArtifactsNewestFirst(
  artifactIds: readonly string[] | undefined,
  artifactsById: Readonly<Record<string, ArtifactMeta>>,
): ArtifactMeta[] {
  if (!artifactIds || artifactIds.length === 0) return [];
  const list: ArtifactMeta[] = [];
  const seen = new Set<string>();
  for (const id of artifactIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const art = artifactsById[id];
    if (art) list.push(art);
  }
  return list.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}
