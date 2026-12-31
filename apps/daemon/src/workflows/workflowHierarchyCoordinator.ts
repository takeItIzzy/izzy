import {
  MAX_WORKFLOW_NESTING_DEPTH,
  isSubworkflowNode,
  type SubworkflowNodeDef,
  type WorkflowEdgeDef,
  type WorkflowNodeDef,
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
import {
  pauseWorkflowTree,
  resumeWorkflowTree,
  terminateWorkflowTree,
  type WorkflowCascadeOpsDeps,
  type WorkflowTreeResult,
} from './workflowCascadeOps';
import {
  dispatchDynamicSubworkflowOp,
  handleFormAChildSettledOp,
  type DispatchDynamicSubworkflowInput,
  type DispatchDynamicSubworkflowResult,
} from './workflowDynamicDispatchOps';
import type { WorkflowExecutionEngine } from './workflowExecutionEngine';
import { collectVerifiedArtifacts } from './workflowHandoffArtifacts';
import { buildParentToChildKickoffMessage, type WorkflowPromptArtifact } from './workflowPromptBuilder';
import {
  applyCompleteRun,
  applyCompleteRunWithExit,
  applyNodeDoneAndTraverse,
  applyPauseLimit,
  applySubworkflowReentryReset,
  createInitialEdgeTraversals,
  createInitialNodeStates,
  mergeUniqueIds,
  nextRunTimestamp,
  resolveOutgoingTransition,
} from './workflowStateMachine';
import { cloneWorkflowGraph } from './workflowTemplateService';

export type { WorkflowTreeResult };

export interface WorkflowHierarchyCoordinatorDeps {
  readonly db: DaemonDatabase;
  readonly artifactRepo: ArtifactRepo;
  readonly workflowTemplateRepo: WorkflowTemplateRepo;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly eventBus: EventBus;
  readonly executionEngine: WorkflowExecutionEngine;
  readonly orchestrator?: SessionOrchestrator;
}

export interface EnterSubworkflowNodeInput {
  readonly parentRun: WorkflowRun;
  readonly node: SubworkflowNodeDef;
  readonly fromNode?: WorkflowNodeDef;
  readonly fromSessionId?: string;
  readonly edge?: WorkflowEdgeDef;
  readonly handoffSummary?: string;
  readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
  readonly now?: number;
}

export class WorkflowHierarchyCoordinator {
  private readonly settledWakeupChildRunIds = new Set<string>();
  constructor(private readonly deps: WorkflowHierarchyCoordinatorDeps) {}
  clearSettledWakeup(runId: string): void {
    this.settledWakeupChildRunIds.delete(runId);
  }

  enterSubworkflowNode(opts: EnterSubworkflowNodeInput): {
    readonly parentRun: WorkflowRun;
    readonly childRun: WorkflowRun;
  } {
    const nextDepth = opts.parentRun.depth + 1;
    if (nextDepth >= MAX_WORKFLOW_NESTING_DEPTH) {
      throw new AppError(
        400,
        'WORKFLOW_MAX_DEPTH_EXCEEDED',
        `Workflow nesting depth cannot exceed ${MAX_WORKFLOW_NESTING_DEPTH} levels`,
      );
    }

    const template = this.deps.workflowTemplateRepo.findById(opts.node.subTemplateId);
    if (!template) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', `Subworkflow node "${opts.node.title}" references missing template "${opts.node.subTemplateId}"`);
    }

    const now = opts.now ?? Date.now();
    const resolvedGoal = opts.node.goalOverride?.trim() || opts.parentRun.goal;

    const tx = this.deps.db.runInTransaction(() => {
      const latestParent = this.deps.workflowRunRepo.findById(opts.parentRun.id) ?? opts.parentRun;
      const prevParentState = latestParent.nodeStates[opts.node.id] ?? {
        status: 'pending' as const,
        round: 0,
        summary: '',
        artifactIds: [],
        sessionIds: [],
      };
      const prevChildIds = prevParentState.childRunIds ?? [];
      const lastChildId = prevChildIds.at(-1);
      const existingChild =
        opts.node.reentry === 'reuse' && lastChildId
          ? this.deps.workflowRunRepo.findById(lastChildId)
          : null;

      let childRun: WorkflowRun;
      if (existingChild) {
        childRun = applySubworkflowReentryReset(existingChild, resolvedGoal, now);
        this.deps.workflowRunRepo.update(childRun);
      } else {
        const snapshotGraph = cloneWorkflowGraph(template.graph);
        childRun = this.deps.workflowRunRepo.insert({
          id: newShortId('wfr'),
          workspaceId: latestParent.workspaceId,
          templateId: template.id,
          seedSessionId: null,
          parentRunId: latestParent.id,
          parentNodeId: opts.node.id,
          parentSessionId: null,
          depth: nextDepth,
          roundInParent: prevChildIds.length + 1,
          completedExitId: null,
          name: (opts.node.title.trim() || template.name).slice(0, 100),
          goal: resolvedGoal,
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
      }

      const updatedParent: WorkflowRun = {
        ...latestParent,
        status: 'running',
        currentNodeId: opts.node.id,
        limitEdgeId: null,
        errorMessage: null,
        pendingQuestionPrompt: null,
        nodeStates: {
          ...latestParent.nodeStates,
          [opts.node.id]: {
            ...prevParentState,
            status: 'running',
            round: prevParentState.round + 1,
            childRunIds: mergeUniqueIds(prevChildIds, [childRun.id]),
            completedExitId: null,
          },
        },
        updatedAt: nextRunTimestamp(latestParent.updatedAt, now),
      };
      this.deps.workflowRunRepo.update(updatedParent);
      return { parentRun: updatedParent, childRun };
    });

    this.deps.eventBus.publish({
      type: 'workflow_runs_batch_upserted',
      runs: [tx.parentRun, tx.childRun],
    });

    const entryNode = tx.childRun.graph.nodes[0];
    if (!entryNode) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', `Subworkflow "${tx.childRun.name}" has no nodes`);
    }

    if (isSubworkflowNode(entryNode)) {
      this.enterSubworkflowNode({
        parentRun: tx.childRun,
        node: entryNode,
        fromNode: opts.fromNode,
        fromSessionId: opts.fromSessionId,
        edge: opts.edge,
        handoffSummary: opts.handoffSummary,
        handoffArtifacts: opts.handoffArtifacts,
        now,
      });
    } else {
      const kickoffMessage = buildParentToChildKickoffMessage({
        childRun: tx.childRun,
        entryNode,
        parentRun: tx.parentRun,
        fromNode: opts.fromNode,
        fromSessionId: opts.fromSessionId,
        edge: opts.edge,
        handoffSummary: opts.handoffSummary,
        handoffArtifacts: opts.handoffArtifacts,
      });
      this.deps.executionEngine.enterNode({
        run: tx.childRun,
        node: entryNode,
        openTab: false,
        dispatchKickoff: true,
        kickoffMessageOverride: kickoffMessage,
        waitForSourceSessionId: opts.fromSessionId,
        kickoffOrigin: opts.fromNode
          ? {
              kind: 'workflow_handoff',
              label: opts.fromNode.title.slice(0, 80),
              sourceRunId: tx.parentRun.id,
              sourceNodeId: opts.fromNode.id,
              ...(opts.fromSessionId ? { sourceSessionId: opts.fromSessionId } : {}),
              ...(opts.edge ? { edgeId: opts.edge.id } : {}),
            }
          : undefined,
      });
    }

    const latestParent = this.deps.workflowRunRepo.findById(tx.parentRun.id) ?? tx.parentRun;
    const latestChild = this.deps.workflowRunRepo.findById(tx.childRun.id) ?? tx.childRun;
    return { parentRun: latestParent, childRun: latestChild };
  }

  dispatchDynamicSubworkflow(
    input: DispatchDynamicSubworkflowInput,
  ): DispatchDynamicSubworkflowResult {
    if (!this.deps.orchestrator) {
      throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Session orchestrator unavailable');
    }
    return dispatchDynamicSubworkflowOp(
      {
        db: this.deps.db,
        artifactRepo: this.deps.artifactRepo,
        workflowTemplateRepo: this.deps.workflowTemplateRepo,
        workflowRunRepo: this.deps.workflowRunRepo,
        eventBus: this.deps.eventBus,
        executionEngine: this.deps.executionEngine,
        orchestrator: this.deps.orchestrator,
      },
      input,
      (opts) => this.enterSubworkflowNode(opts),
    );
  }

  onChildRunSettled(opts: {
    readonly childRun: WorkflowRun;
    readonly outcome?: 'completed' | 'error' | 'terminated';
    readonly summary: string;
    readonly artifactIds: readonly string[];
    readonly now?: number;
  }): WorkflowRun[] {
    const { childRun } = opts;
    if (childRun.parentSessionId !== null && this.deps.orchestrator) {
      return handleFormAChildSettledOp(
        {
          db: this.deps.db,
          artifactRepo: this.deps.artifactRepo,
          workflowTemplateRepo: this.deps.workflowTemplateRepo,
          workflowRunRepo: this.deps.workflowRunRepo,
          eventBus: this.deps.eventBus,
          executionEngine: this.deps.executionEngine,
          orchestrator: this.deps.orchestrator,
          settledWakeupChildRunIds: this.settledWakeupChildRunIds,
        },
        {
          childRun,
          outcome: opts.outcome ?? 'completed',
          summary: opts.summary,
          artifactIds: opts.artifactIds,
          now: opts.now ?? Date.now(),
        },
      );
    }
    if (!childRun.parentRunId || !childRun.parentNodeId) return [];
    if (opts.outcome && opts.outcome !== 'completed') return [];

    const parentRun = this.deps.workflowRunRepo.findById(childRun.parentRunId);
    if (!parentRun || parentRun.status === 'completed') return [];
    if (parentRun.currentNodeId !== childRun.parentNodeId) return [];

    const parentNodeId = childRun.parentNodeId;
    const parentNode = parentRun.graph.nodes.find((n) => n.id === parentNodeId);
    if (!parentNode) return [];

    const outgoing = parentRun.graph.edges.filter((e) => e.from === parentNodeId);
    let matchedEdgeId: string | undefined;
    if (outgoing.length > 0) {
      if (childRun.completedExitId !== null) {
        const exact = outgoing.find((e) => e.sourceExitId === childRun.completedExitId);
        if (exact) {
          matchedEdgeId = exact.id;
        } else if (outgoing.length === 1 && outgoing[0]!.sourceExitId === undefined) {
          matchedEdgeId = outgoing[0]!.id;
        } else {
          throw new AppError(
            409,
            'WORKFLOW_GRAPH_INVALID',
            `Parent node "${parentNode.title}" has no outgoing edge bound to exit "${childRun.completedExitId}"`,
          );
        }
      } else {
        const fallback = outgoing.find((e) => e.sourceExitId === undefined) ?? outgoing[0];
        matchedEdgeId = fallback?.id;
      }
    }

    const now = opts.now ?? Date.now();
    const prevParentState = parentRun.nodeStates[parentNodeId] ?? {
      status: 'running' as const,
      round: 1,
      summary: '',
      artifactIds: [],
      sessionIds: [],
    };
    const parentWithExit: WorkflowRun = {
      ...parentRun,
      nodeStates: {
        ...parentRun.nodeStates,
        [parentNodeId]: {
          ...prevParentState,
          completedExitId: childRun.completedExitId,
          summary: opts.summary.trim() || prevParentState.summary,
          artifactIds: mergeUniqueIds(prevParentState.artifactIds, opts.artifactIds),
        },
      },
    };

    const transition = resolveOutgoingTransition(parentWithExit, parentNodeId, matchedEdgeId);
    if (transition.kind === 'invalid') {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', transition.message);
    }

    if (transition.kind === 'complete_run' || transition.kind === 'complete_exit') {
      const completedParent =
        transition.kind === 'complete_exit'
          ? applyCompleteRunWithExit(
              parentWithExit,
              parentNodeId,
              transition.edge,
              transition.exitId,
              transition.nextCount,
              opts.summary,
              opts.artifactIds,
              now,
            )
          : applyCompleteRun(parentWithExit, parentNodeId, opts.summary, opts.artifactIds, now);
      this.deps.workflowRunRepo.update(completedParent);
      this.deps.eventBus.publish({
        type: 'workflow_runs_batch_upserted',
        runs: [childRun, completedParent],
      });
      const grandAffected = this.onChildRunSettled({
        childRun: completedParent,
        summary: opts.summary,
        artifactIds: opts.artifactIds,
        now,
      });
      return [completedParent, ...grandAffected];
    }

    if (transition.kind === 'pause_limit') {
      const pausedParent = applyPauseLimit(
        parentWithExit,
        parentNodeId,
        transition.edge,
        opts.summary,
        opts.artifactIds,
        now,
      );
      this.deps.workflowRunRepo.update(pausedParent);
      this.deps.eventBus.publish({
        type: 'workflow_runs_batch_upserted',
        runs: [childRun, pausedParent],
      });
      return [pausedParent];
    }

    const targetNode = parentWithExit.graph.nodes.find((n) => n.id === transition.edge.to);
    if (!targetNode) {
      throw new AppError(
        409,
        'WORKFLOW_INVALID_STATE',
        `Target node "${transition.edge.to}" not found in parent workflow "${parentRun.id}"`,
      );
    }

    const verifiedArtifacts = collectVerifiedArtifacts(
      this.deps.artifactRepo,
      parentRun.workspaceId,
      undefined,
      opts.artifactIds,
    );

    if (isSubworkflowNode(targetNode)) {
      const traversedParent = this.deps.db.runInTransaction(() => {
        const next = applyNodeDoneAndTraverse(
          parentWithExit,
          parentNodeId,
          transition.edge,
          transition.nextCount,
          opts.summary,
          opts.artifactIds,
          now,
        );
        return this.deps.workflowRunRepo.update(next);
      });
      this.deps.eventBus.publish({
        type: 'workflow_runs_batch_upserted',
        runs: [childRun, traversedParent],
      });
      const entered = this.enterSubworkflowNode({
        parentRun: traversedParent,
        node: targetNode,
        fromNode: parentNode,
        edge: transition.edge,
        handoffSummary: opts.summary,
        handoffArtifacts: verifiedArtifacts,
        now,
      });
      return [entered.parentRun, entered.childRun];
    }

    const tx = this.deps.executionEngine.dispatchTraverseTransaction({
      run: parentWithExit,
      fromNodeId: parentNodeId,
      targetNode,
      edge: transition.edge,
      nextCount: transition.nextCount,
      summary: opts.summary,
      artifactIds: opts.artifactIds,
      now,
    });
    if (tx.created) {
      this.deps.eventBus.publish({ type: 'session_updated', session: tx.session });
    }
    this.deps.eventBus.publish({
      type: 'workflow_runs_batch_upserted',
      runs: [childRun, tx.run],
    });
    this.deps.executionEngine.dispatchAgentKickoffForTraverse({
      run: tx.run,
      targetNode,
      targetSessionId: tx.session.id,
      fromNode: parentNode,
      edge: transition.edge,
      handoffSummary: tx.run.nodeStates[parentNodeId]?.summary,
      handoffArtifacts: verifiedArtifacts,
    });
    return [tx.run];
  }

  private cascadeDeps(): WorkflowCascadeOpsDeps {
    return {
      workflowRunRepo: this.deps.workflowRunRepo,
      eventBus: this.deps.eventBus,
      executionEngine: this.deps.executionEngine,
      enterSubworkflowNode: (opts) => this.enterSubworkflowNode(opts),
      onChildRunSettled: (opts) => this.onChildRunSettled(opts),
    };
  }

  pauseTree(runId: string): Promise<WorkflowTreeResult> {
    return pauseWorkflowTree(this.cascadeDeps(), runId);
  }

  async resumeTree(runId: string): Promise<WorkflowTreeResult> {
    const existing = this.deps.workflowRunRepo.findById(runId);
    const clearedIds: string[] = [];
    if (existing && (existing.status === 'paused' || existing.status === 'error')) {
      for (const r of [existing, ...this.deps.workflowRunRepo.listDescendants(runId)]) {
        if (this.settledWakeupChildRunIds.delete(r.id)) clearedIds.push(r.id);
      }
    }
    try {
      const result = await resumeWorkflowTree(this.cascadeDeps(), runId);
      for (const r of [result.run, ...result.affectedRuns]) {
        if (r.status !== 'completed' && r.status !== 'error') {
          this.settledWakeupChildRunIds.delete(r.id);
        }
      }
      return result;
    } catch (err) {
      for (const id of clearedIds) this.settledWakeupChildRunIds.add(id);
      throw err;
    }
  }

  terminateTree(runId: string): Promise<WorkflowTreeResult> {
    return terminateWorkflowTree(this.cascadeDeps(), runId);
  }
}
