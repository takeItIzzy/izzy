import { isSubworkflowNode, type WorkflowRun } from '@izzy/shared';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import { nextRunTimestamp } from './workflowStateMachine';

export interface WorkflowTreeResult {
  readonly run: WorkflowRun;
  readonly affectedRuns: WorkflowRun[];
}

export interface WorkflowCascadeOpsDeps {
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly eventBus: EventBus;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly enterSubworkflowNode: (opts: {
    readonly parentRun: WorkflowRun;
    readonly node: Extract<WorkflowRun['graph']['nodes'][number], { kind: 'subworkflow' }>;
    readonly now: number;
  }) => { readonly parentRun: WorkflowRun; readonly childRun: WorkflowRun };
  readonly onChildRunSettled: (opts: {
    readonly childRun: WorkflowRun;
    readonly outcome?: 'completed' | 'error' | 'terminated';
    readonly summary: string;
    readonly artifactIds: readonly string[];
    readonly now: number;
  }) => WorkflowRun[];
}

function extractChildSettlementPayload(child: WorkflowRun): {
  readonly summary: string;
  readonly artifactIds: readonly string[];
} {
  const fromCurrent = child.currentNodeId ? child.nodeStates[child.currentNodeId] : undefined;
  const lastEdge = child.lastTraversedEdgeId
    ? child.graph.edges.find((e) => e.id === child.lastTraversedEdgeId)
    : undefined;
  const fromLastEdge = lastEdge
    ? child.nodeStates[
        lastEdge.targetExitId !== undefined ? lastEdge.from : (lastEdge.to ?? lastEdge.from)
      ]
    : undefined;
  const fromExitEdge = child.completedExitId
    ? child.nodeStates[
        child.graph.edges.find((e) => e.targetExitId === child.completedExitId)?.from ?? ''
      ]
    : undefined;
  let fromLastSettled: WorkflowRun['nodeStates'][string] | undefined;
  for (let i = child.graph.nodes.length - 1; i >= 0; i -= 1) {
    const ns = child.nodeStates[child.graph.nodes[i]!.id];
    if (ns && (ns.status === 'done' || ns.status === 'error')) {
      fromLastSettled = ns;
      break;
    }
  }
  const picked = fromCurrent ?? fromLastEdge ?? fromExitEdge ?? fromLastSettled;
  return {
    summary: picked?.summary?.trim() || child.errorMessage || '',
    artifactIds: picked?.artifactIds ?? [],
  };
}

function collectPausedAncestors(
  workflowRunRepo: WorkflowRunRepo,
  run: WorkflowRun,
  now: number,
): WorkflowRun[] {
  const ancestors: WorkflowRun[] = [];
  let parentId = run.parentRunId;
  while (parentId) {
    const parent = workflowRunRepo.findById(parentId);
    if (!parent) break;
    if (parent.status === 'paused' || parent.status === 'error') {
      ancestors.push({
        ...parent,
        status: 'running',
        updatedAt: nextRunTimestamp(parent.updatedAt, now),
      });
    }
    parentId = parent.parentRunId;
  }
  return ancestors;
}

export async function pauseWorkflowTree(
  deps: WorkflowCascadeOpsDeps,
  runId: string,
): Promise<WorkflowTreeResult> {
  const rootRun = deps.workflowRunRepo.findById(runId);
  if (!rootRun) {
    throw new AppError(404, 'NOT_FOUND', `Workflow run not found: ${runId}`);
  }
  if (rootRun.status === 'completed' || rootRun.status === 'draft') {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', `Cannot pause workflow in "${rootRun.status}"`);
  }

  const descendants = deps.workflowRunRepo.listDescendants(runId);
  const activeRuns = [rootRun, ...descendants].filter(
    (r) => r.status !== 'completed' && r.status !== 'draft',
  );

  for (const r of activeRuns) {
    await deps.executionEngine.interruptActiveNodeSession(r);
  }

  const now = Date.now();
  const updatedRuns: WorkflowRun[] = [];
  for (const r of activeRuns) {
    const latest = deps.workflowRunRepo.findById(r.id) ?? r;
    if (latest.status === 'completed' || latest.status === 'draft') continue;
    updatedRuns.push({
      ...latest,
      status: 'paused',
      updatedAt: nextRunTimestamp(latest.updatedAt, now),
    });
  }

  if (updatedRuns.length > 0) {
    deps.workflowRunRepo.updateBatch(updatedRuns);
    deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: updatedRuns });
  }
  const updatedRoot = updatedRuns.find((r) => r.id === rootRun.id) ?? rootRun;
  return { run: updatedRoot, affectedRuns: updatedRuns };
}

async function resumePausedDispatchedChildren(
  deps: WorkflowCascadeOpsDeps,
  chainRunIds: readonly string[],
  visitedRunIds: Set<string>,
): Promise<WorkflowRun[]> {
  const affected: WorkflowRun[] = [];
  for (const chainRunId of chainRunIds) {
    const run = deps.workflowRunRepo.findById(chainRunId);
    if (!run || run.status === 'completed') continue;
    for (const node of run.graph.nodes) {
      if (isSubworkflowNode(node)) continue;
      for (const childId of run.nodeStates[node.id]?.dispatchedChildRunIds ?? []) {
        if (visitedRunIds.has(childId)) continue;
        const child = deps.workflowRunRepo.findById(childId);
        if (!child || child.status !== 'paused') continue;
        const childResult = await resumeWorkflowTreeInternal(deps, childId, visitedRunIds);
        affected.push(...childResult.affectedRuns);
      }
    }
  }
  return affected;
}

export async function resumeWorkflowTree(
  deps: WorkflowCascadeOpsDeps,
  runId: string,
): Promise<WorkflowTreeResult> {
  return resumeWorkflowTreeInternal(deps, runId, new Set<string>());
}

async function resumeWorkflowTreeInternal(
  deps: WorkflowCascadeOpsDeps,
  runId: string,
  visitedRunIds: Set<string>,
): Promise<WorkflowTreeResult> {
  const rootRun = deps.workflowRunRepo.findById(runId);
  if (!rootRun) {
    throw new AppError(404, 'NOT_FOUND', `Workflow run not found: ${runId}`);
  }
  if (rootRun.status !== 'paused' && rootRun.status !== 'error') {
    throw new AppError(409, 'WORKFLOW_INVALID_STATE', `Cannot resume workflow in "${rootRun.status}"`);
  }

  const now = Date.now();
  const ancestorsToRun: WorkflowRun[] = collectPausedAncestors(deps.workflowRunRepo, rootRun, now);
  const downwardChainIds: string[] = [];
  const recordChain = (id: string) => {
    if (!downwardChainIds.includes(id)) downwardChainIds.push(id);
    visitedRunIds.add(id);
  };
  const finalizeWithDispatched = async (
    mainAffected: readonly WorkflowRun[],
  ): Promise<WorkflowTreeResult> => {
    const dispatchedAffected = await resumePausedDispatchedChildren(
      deps,
      downwardChainIds,
      visitedRunIds,
    );
    const updatedRoot = deps.workflowRunRepo.findById(rootRun.id) ?? rootRun;
    return { run: updatedRoot, affectedRuns: [...mainAffected, ...dispatchedAffected] };
  };

  let cursor: WorkflowRun = rootRun;
  recordChain(cursor.id);

  while (true) {
    const currentNode = cursor.currentNodeId
      ? cursor.graph.nodes.find((n) => n.id === cursor.currentNodeId)
      : cursor.graph.nodes[0];
    if (!currentNode) {
      throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow has no node to resume');
    }
    if (!isSubworkflowNode(currentNode)) {
      const waitingChildId = cursor.nodeStates[currentNode.id]?.waitingSubworkflowRunId;
      if (waitingChildId) {
        const waitingChild = deps.workflowRunRepo.findById(waitingChildId);
        if (waitingChild && (waitingChild.status === 'completed' || waitingChild.status === 'error')) {
          const payload = extractChildSettlementPayload(waitingChild);
          ancestorsToRun.push({
            ...cursor,
            status: 'running',
            updatedAt: nextRunTimestamp(cursor.updatedAt, now),
          });
          deps.workflowRunRepo.updateBatch(ancestorsToRun);
          deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
          const reconciled = deps.onChildRunSettled({
            childRun: waitingChild,
            outcome: waitingChild.status === 'error' ? 'error' : 'completed',
            summary: payload.summary,
            artifactIds: payload.artifactIds,
            now,
          });
          return finalizeWithDispatched([...ancestorsToRun, ...reconciled]);
        }
        if (waitingChild && waitingChild.status === 'paused') {
          ancestorsToRun.push({
            ...cursor,
            status: 'running',
            updatedAt: nextRunTimestamp(cursor.updatedAt, now),
          });
          cursor = waitingChild;
          recordChain(cursor.id);
          continue;
        }
        if (waitingChild) {
          ancestorsToRun.push({
            ...cursor,
            status: 'running',
            updatedAt: nextRunTimestamp(cursor.updatedAt, now),
          });
          deps.workflowRunRepo.updateBatch(ancestorsToRun);
          deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
          return finalizeWithDispatched(ancestorsToRun);
        }
      }
      break;
    }

    const lastChildId = cursor.nodeStates[currentNode.id]?.childRunIds?.at(-1);
    const child = lastChildId ? deps.workflowRunRepo.findById(lastChildId) : null;
    if (!child) {
      if (ancestorsToRun.length > 0) {
        deps.workflowRunRepo.updateBatch(ancestorsToRun);
        deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
      }
      const entered = deps.enterSubworkflowNode({ parentRun: cursor, node: currentNode, now });
      return finalizeWithDispatched([...ancestorsToRun, entered.parentRun, entered.childRun]);
    }
    if (child.status === 'completed') {
      const payload = extractChildSettlementPayload(child);
      ancestorsToRun.push({
        ...cursor,
        status: 'running',
        updatedAt: nextRunTimestamp(cursor.updatedAt, now),
      });
      deps.workflowRunRepo.updateBatch(ancestorsToRun);
      deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
      const reconciled = deps.onChildRunSettled({
        childRun: child,
        summary: payload.summary,
        artifactIds: payload.artifactIds,
        now,
      });
      return finalizeWithDispatched([...ancestorsToRun, ...reconciled]);
    }
    if (child.status !== 'paused' && child.status !== 'error') {
      ancestorsToRun.push({
        ...cursor,
        status: 'running',
        updatedAt: nextRunTimestamp(cursor.updatedAt, now),
      });
      deps.workflowRunRepo.updateBatch(ancestorsToRun);
      deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
      return finalizeWithDispatched(ancestorsToRun);
    }
    ancestorsToRun.push({
      ...cursor,
      status: 'running',
      updatedAt: nextRunTimestamp(cursor.updatedAt, now),
    });
    cursor = child;
    recordChain(cursor.id);
  }

  if (ancestorsToRun.length > 0) {
    deps.workflowRunRepo.updateBatch(ancestorsToRun);
    deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: ancestorsToRun });
  }

  const resumedLeaf = await deps.executionEngine.resumeSingleAgentRun(cursor);
  return finalizeWithDispatched([...ancestorsToRun, resumedLeaf]);
}

export async function terminateWorkflowTree(
  deps: WorkflowCascadeOpsDeps,
  runId: string,
): Promise<WorkflowTreeResult> {
  const rootRun = deps.workflowRunRepo.findById(runId);
  if (!rootRun) {
    throw new AppError(404, 'NOT_FOUND', `Workflow run not found: ${runId}`);
  }
  const descendants = deps.workflowRunRepo.listDescendants(runId);
  const allRuns = [rootRun, ...descendants];

  for (const r of allRuns) {
    await deps.executionEngine.interruptActiveNodeSession(r);
  }

  const now = Date.now();
  const updatedRuns: WorkflowRun[] = [];
  for (const r of allRuns) {
    const latest = deps.workflowRunRepo.findById(r.id) ?? r;
    const hasStaleWait = Object.values(latest.nodeStates).some(
      (ns) => ns.status === 'waiting_subworkflow' || Boolean(ns.waitingSubworkflowRunId),
    );
    if (latest.status === 'completed' && latest.currentNodeId === null && !hasStaleWait) continue;
    const nextNodeStates = { ...latest.nodeStates };
    for (const [nodeId, ns] of Object.entries(nextNodeStates)) {
      if (ns.status === 'waiting_subworkflow' || ns.waitingSubworkflowRunId) {
        nextNodeStates[nodeId] = {
          ...ns,
          status: 'done',
          waitingSubworkflowRunId: null,
        };
      }
    }
    updatedRuns.push({
      ...latest,
      status: 'completed',
      currentNodeId: null,
      limitEdgeId: null,
      pendingQuestionPrompt: null,
      nodeStates: nextNodeStates,
      updatedAt: nextRunTimestamp(latest.updatedAt, now),
      completedAt: latest.completedAt ?? now,
    });
  }

  if (updatedRuns.length > 0) {
    deps.workflowRunRepo.updateBatch(updatedRuns);
    deps.eventBus.publish({ type: 'workflow_runs_batch_upserted', runs: updatedRuns });
    const cascadeIds = new Set(updatedRuns.map((r) => r.id));
    for (const r of updatedRuns) {
      if (r.parentSessionId && (!r.parentRunId || !cascadeIds.has(r.parentRunId))) {
        deps.onChildRunSettled({
          childRun: r,
          outcome: 'terminated',
          summary: `子工作流「${r.name}」已被终止。`,
          artifactIds: [],
          now,
        });
      }
    }
  }
  const updatedRoot = updatedRuns.find((r) => r.id === rootRun.id) ?? rootRun;
  return { run: updatedRoot, affectedRuns: updatedRuns };
}
