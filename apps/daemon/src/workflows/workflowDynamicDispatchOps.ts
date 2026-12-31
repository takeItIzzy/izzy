import {
  MAX_WORKFLOW_NESTING_DEPTH,
  isSessionActivelyBoundToWorkflow,
  isSubworkflowNode,
  type MessageOrigin,
  type SessionKind,
  type WorkflowGraph,
  type WorkflowRun,
} from '@izzy/shared';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import { newShortId } from '../db/repos/id';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import type { WorkflowTemplateRepo } from '../db/repos/workflowTemplateRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import { validateWorkflowGraph } from './workflowGraphValidator';
import { buildSubworkflowWakeupMessage } from './workflowPromptBuilder';
import {
  applyClearSubworkflowWait,
  applySuspendForSubworkflow,
  createInitialEdgeTraversals,
  createInitialNodeStates,
  mergeUniqueIds,
  nextRunTimestamp,
} from './workflowStateMachine';
import { validateTemplateHierarchy } from './workflowTemplateRefValidator';
import { cloneWorkflowGraph } from './workflowTemplateService';

export interface WorkflowDynamicDispatchDeps {
  readonly db: DaemonDatabase;
  readonly artifactRepo: ArtifactRepo;
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly eventBus: EventBus;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly orchestrator: SessionOrchestrator;
  readonly settledWakeupChildRunIds?: Set<string>;
}

export interface DispatchDynamicSubworkflowInput {
  readonly callerSessionId: string;
  readonly workspaceId: string;
  readonly sessionKind: SessionKind;
  readonly templateId?: string;
  readonly graph?: WorkflowGraph;
  readonly name?: string;
  readonly goal: string;
  readonly suspendParent: boolean;
}

export interface DispatchDynamicSubworkflowResult {
  readonly childRun: WorkflowRun;
  readonly parentSuspended: boolean;
  readonly depth: number;
}

export function dispatchDynamicSubworkflowOp(
  deps: WorkflowDynamicDispatchDeps,
  input: DispatchDynamicSubworkflowInput,
  enterChildSubworkflowNode: (opts: {
    readonly parentRun: WorkflowRun;
    readonly node: Extract<WorkflowRun['graph']['nodes'][number], { kind: 'subworkflow' }>;
    readonly now: number;
  }) => void,
): DispatchDynamicSubworkflowResult {
  if (input.sessionKind === 'side') {
    throw new AppError(
      403,
      'SIDE_SESSION_NOT_ALLOWED',
      'dispatch_subworkflow is not permitted in read-only side sessions',
    );
  }

  const isWorkflowNode = input.sessionKind === 'workflow_node';
  const rawParentMatch = isWorkflowNode
    ? deps.workflowRunRepo.findBySessionId(input.callerSessionId)
    : null;
  const rawParentRun = rawParentMatch
    ? (deps.workflowRunRepo.findById(rawParentMatch.run.id) ?? rawParentMatch.run)
    : null;
  const isActivelyBoundParent = Boolean(
    rawParentMatch &&
      isSessionActivelyBoundToWorkflow(
        {
          id: input.callerSessionId,
          kind: input.sessionKind,
          workflowNodeRunId: `${rawParentMatch.run.id}:${rawParentMatch.nodeId}`,
        },
        rawParentRun,
      ),
  );
  const parentMatch = isActivelyBoundParent ? rawParentMatch : null;
  const parentBeforeCheck = isActivelyBoundParent ? rawParentRun : null;
  const targetDepth = parentBeforeCheck ? parentBeforeCheck.depth + 1 : 0;
  if (targetDepth >= MAX_WORKFLOW_NESTING_DEPTH) {
    throw new AppError(
      400,
      'WORKFLOW_MAX_DEPTH_EXCEEDED',
      `Workflow nesting depth cannot exceed ${MAX_WORKFLOW_NESTING_DEPTH} levels`,
    );
  }

  let resolvedTemplateId: string | null = null;
  let resolvedName: string;
  let snapshotGraph: WorkflowGraph;
  const allTemplates = deps.workflowTemplateRepo.listAll();

  if (input.templateId) {
    const tpl = deps.workflowTemplateRepo.findById(input.templateId);
    if (!tpl) {
      throw new AppError(404, 'NOT_FOUND', `Workflow template not found: ${input.templateId}`);
    }
    const hierarchy = validateTemplateHierarchy(allTemplates, tpl.graph, undefined, targetDepth);
    if (!hierarchy.ok) {
      throw new AppError(400, hierarchy.code, hierarchy.message);
    }
    resolvedTemplateId = tpl.id;
    resolvedName = (input.name?.trim() || tpl.name).slice(0, 100);
    snapshotGraph = cloneWorkflowGraph(tpl.graph);
  } else if (input.graph) {
    const validation = validateWorkflowGraph(input.graph);
    if (!validation.ok) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', validation.message);
    }
    const hierarchy = validateTemplateHierarchy(allTemplates, input.graph, undefined, targetDepth);
    if (!hierarchy.ok) {
      throw new AppError(400, hierarchy.code, hierarchy.message);
    }
    resolvedName = (input.name?.trim() || '动态子工作流').slice(0, 100);
    snapshotGraph = cloneWorkflowGraph(input.graph);
  } else {
    throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', 'Either templateId or graph must be provided');
  }

  const now = Date.now();

  let parentRunId: string | null = null;
  let parentNodeId: string | null = null;
  let depth = 0;
  let roundInParent: number | null = null;

  const tx = deps.db.runInTransaction(() => {
    let updatedParent: WorkflowRun | null = null;

    let activeParentMatch: { readonly run: WorkflowRun; readonly nodeId: string } | null = null;
    if (parentMatch) {
      const latestParent =
        deps.workflowRunRepo.findById(parentMatch.run.id) ?? parentMatch.run;
      const stillBound = isSessionActivelyBoundToWorkflow(
        {
          id: input.callerSessionId,
          kind: input.sessionKind,
          workflowNodeRunId: `${parentMatch.run.id}:${parentMatch.nodeId}`,
        },
        latestParent,
      );
      if (stillBound) {
        const pNodeState = latestParent.nodeStates[parentMatch.nodeId];
        if (!pNodeState) {
          throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Parent workflow node state missing');
        }
        const activeIds = mergeUniqueIds(
          pNodeState.waitingSubworkflowRunId ? [pNodeState.waitingSubworkflowRunId] : [],
          pNodeState.dispatchedChildRunIds ?? [],
        );
        for (const activeId of activeIds) {
          const activeChild = deps.workflowRunRepo.findById(activeId);
          const isBlocking =
            activeId === pNodeState.waitingSubworkflowRunId
              ? activeChild && activeChild.status !== 'completed'
              : activeChild && activeChild.status !== 'completed' && activeChild.status !== 'error';
          if (activeChild && isBlocking) {
            throw new AppError(
              409,
              'WORKFLOW_SUBFLOW_ALREADY_ACTIVE',
              `Node "${parentMatch.nodeId}" already has active subworkflow "${activeChild.id}"`,
            );
          }
        }
        depth = latestParent.depth + 1;
        if (depth >= MAX_WORKFLOW_NESTING_DEPTH) {
          throw new AppError(
            400,
            'WORKFLOW_MAX_DEPTH_EXCEEDED',
            `Workflow nesting depth cannot exceed ${MAX_WORKFLOW_NESTING_DEPTH} levels`,
          );
        }
        parentRunId = latestParent.id;
        parentNodeId = parentMatch.nodeId;
        roundInParent = (pNodeState.dispatchedChildRunIds?.length ?? 0) + 1;
        activeParentMatch = { run: latestParent, nodeId: parentMatch.nodeId };
      }
    }
    if (!activeParentMatch) {
      const activePrimaryChild = deps.workflowRunRepo
        .listByParentSessionId(input.callerSessionId)
        .find((c) => c.status !== 'completed' && c.status !== 'error');
      if (activePrimaryChild) {
        throw new AppError(
          409,
          'WORKFLOW_SUBFLOW_ALREADY_ACTIVE',
          `Session "${input.callerSessionId}" already has active subworkflow "${activePrimaryChild.id}"`,
        );
      }
    }

    const childRun = deps.workflowRunRepo.insert({
      id: newShortId('wfr'),
      workspaceId: activeParentMatch ? activeParentMatch.run.workspaceId : input.workspaceId,
      templateId: resolvedTemplateId,
      seedSessionId: null,
      parentRunId,
      parentNodeId,
      parentSessionId: input.callerSessionId,
      depth,
      roundInParent,
      completedExitId: null,
      name: resolvedName,
      goal: input.goal.trim(),
      status: 'running',
      currentNodeId: null,
      graph: snapshotGraph,
      edgeTraversals: createInitialEdgeTraversals(snapshotGraph),
      lastTraversedEdgeId: null,
      nodeStates: createInitialNodeStates(snapshotGraph),
      limitEdgeId: null,
      errorMessage: null,
      pendingQuestionPrompt: null,
      tabOpen: false,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });

    if (activeParentMatch) {
      const latestParent =
        deps.workflowRunRepo.findById(activeParentMatch.run.id) ?? activeParentMatch.run;
      const pNodeState = latestParent.nodeStates[activeParentMatch.nodeId]!;
      if (input.suspendParent) {
        updatedParent = applySuspendForSubworkflow(
          latestParent,
          activeParentMatch.nodeId,
          childRun.id,
          now,
        );
      } else {
        updatedParent = {
          ...latestParent,
          nodeStates: {
            ...latestParent.nodeStates,
            [activeParentMatch.nodeId]: {
              ...pNodeState,
              dispatchedChildRunIds: mergeUniqueIds(pNodeState.dispatchedChildRunIds ?? [], [
                childRun.id,
              ]),
            },
          },
          updatedAt: nextRunTimestamp(latestParent.updatedAt, now),
        };
      }
      deps.workflowRunRepo.update(updatedParent);
    }

    return { childRun, updatedParent };
  });

  if (tx.updatedParent && input.suspendParent) {
    deps.executionEngine.markTurnSuspendedForSubworkflow(input.callerSessionId);
  }
  deps.orchestrator.appendTurnWorkflowRunRef(input.callerSessionId, tx.childRun.id);

  if (tx.updatedParent) {
    deps.eventBus.publish({
      type: 'workflow_runs_batch_upserted',
      runs: [tx.updatedParent, tx.childRun],
    });
  } else {
    deps.eventBus.publish({ type: 'workflow_run_upserted', run: tx.childRun });
  }

  const entryNode = tx.childRun.graph.nodes[0];
  if (!entryNode) {
    throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', 'Dispatched subworkflow has no nodes');
  }
  if (isSubworkflowNode(entryNode)) {
    enterChildSubworkflowNode({ parentRun: tx.childRun, node: entryNode, now });
  } else {
    deps.executionEngine.enterNode({
      run: tx.childRun,
      node: entryNode,
      openTab: false,
      dispatchKickoff: true,
    });
  }

  return {
    childRun: deps.workflowRunRepo.findById(tx.childRun.id) ?? tx.childRun,
    parentSuspended: Boolean(tx.updatedParent && input.suspendParent),
    depth: tx.childRun.depth,
  };
}

export function handleFormAChildSettledOp(
  deps: WorkflowDynamicDispatchDeps,
  opts: {
    readonly childRun: WorkflowRun;
    readonly outcome: 'completed' | 'error' | 'terminated';
    readonly summary: string;
    readonly artifactIds: readonly string[];
    readonly now: number;
  },
): WorkflowRun[] {
  const { childRun, outcome } = opts;
  if (!childRun.parentSessionId) return [];

  const affected: WorkflowRun[] = [];
  if (childRun.parentRunId && childRun.parentNodeId) {
    const updatedParent = deps.db.runInTransaction(() => {
      const parentRun = deps.workflowRunRepo.findById(childRun.parentRunId!);
      if (!parentRun || parentRun.status === 'completed') return null;
      const pNodeState = parentRun.nodeStates[childRun.parentNodeId!];
      if (!pNodeState || pNodeState.waitingSubworkflowRunId !== childRun.id) return null;
      const cleared = applyClearSubworkflowWait(parentRun, childRun.parentNodeId!, opts.now);
      return deps.workflowRunRepo.update(cleared);
    });
    if (!updatedParent) return [];
    affected.push(updatedParent);
    deps.eventBus.publish({
      type: 'workflow_runs_batch_upserted',
      runs: [childRun, updatedParent],
    });
  } else {
    if (deps.settledWakeupChildRunIds?.has(childRun.id)) return [];
    deps.settledWakeupChildRunIds?.add(childRun.id);
  }

  const completedExitLabel = childRun.completedExitId
    ? (childRun.graph.exits?.find((ex) => ex.id === childRun.completedExitId)?.label ??
      childRun.completedExitId)
    : null;
  const artifacts = opts.artifactIds
    .map((id) => deps.artifactRepo.findById(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  const wakeupText = buildSubworkflowWakeupMessage({
    childRun,
    outcome,
    completedExitLabel,
    summary: opts.summary,
    artifacts,
  });
  const outcomeShort =
    outcome === 'completed'
      ? completedExitLabel
        ? `已完成 · ${completedExitLabel}`
        : '已完成'
      : outcome === 'error'
        ? '执行报错'
        : '已终止';
  const wakeupOrigin: MessageOrigin = {
    kind: 'subworkflow_wakeup',
    label: `${childRun.name} · ${outcomeShort}`.slice(0, 80),
    childRunId: childRun.id,
    childRunName: childRun.name,
    completedExitId: childRun.completedExitId,
    outcome,
  };

  void deps.orchestrator
    .enqueueMessage(
      childRun.parentSessionId,
      { text: wakeupText, attachmentIds: [] },
      { origin: wakeupOrigin },
    )
    .catch((err) => {
      console.error('[workflow] failed to enqueue subworkflow wakeup:', err);
    });

  return affected;
}
