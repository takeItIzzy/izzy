import {
  isAgentWorkflowNode,
  type MessageOrigin,
  type PendingUserInputRequest,
  type Session,
  type TurnStatus,
  type WorkflowEdgeDef,
  type WorkflowNodeDef,
  type WorkflowRun,
} from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { DaemonDatabase } from '../db/database';
import type { ArtifactRepo, StoredArtifact } from '../db/repos/artifactRepo';
import { newShortId } from '../db/repos/id';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkflowRunRepo } from '../db/repos/workflowRunRepo';
import { AppError } from '../http/errors';
import type { EventBus } from '../http/wsHub';
import type { ProviderProcessPool } from '../providers/processPool';
import type { SessionOrchestrator } from '../sessions/sessionOrchestrator';
import {
  executeNodeHandoffOp,
  type CompleteWorkflowNodeOutcome,
  type ExecuteNodeHandoffInput,
} from './workflowHandoffOps';
import {
  buildWorkflowNodeKickoffMessage,
  buildWorkflowNodeSystemPrompt,
  type WorkflowPromptArtifact,
} from './workflowPromptBuilder';
import type { WorkflowHierarchyCoordinator } from './workflowHierarchyCoordinator';
import {
  applyTurnSettledToRun,
  applyTurnStartedToRun,
  applyUserInputChangedToRun,
} from './workflowRunSync';
import {
  clearExistingUnreadAndPublish,
  failWorkflowDispatchRun,
  findActiveBoundWorkflowRun,
  markSessionReadAndPublish,
} from './workflowTurnBinding';
import {
  applyEnterNode,
  applyNodeDoneAndTraverse,
  resolveNodeSessionAction,
} from './workflowStateMachine';

export type { CompleteWorkflowNodeOutcome };

const HANDOFF_UPSTREAM_SETTLE_TIMEOUT_MS = 15_000;

export interface CompleteWorkflowNodeInput {
  readonly sessionId: string;
  readonly edgeId?: string;
  readonly summary: string;
  readonly artifactPaths?: readonly string[];
  readonly artifactIds?: readonly string[];
}

export interface WorkflowExecutionEngineDeps {
  readonly db: DaemonDatabase;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService: ArtifactService;
  readonly workflowRunRepo: WorkflowRunRepo;
  readonly processPool: ProviderProcessPool;
  readonly eventBus: EventBus;
  readonly orchestrator: SessionOrchestrator;
}

export class WorkflowExecutionEngine {
  private readonly handedOffTurnIds = new Set<string>();
  private readonly traversedTurnIds = new Set<string>();
  private readonly suspendedTurnIds = new Set<string>();
  private readonly evictOnSettleSessionIds = new Set<string>();
  private hierarchyCoordinator?: WorkflowHierarchyCoordinator;

  constructor(private readonly deps: WorkflowExecutionEngineDeps) {}

  setHierarchyCoordinator(coordinator: WorkflowHierarchyCoordinator): void {
    this.hierarchyCoordinator = coordinator;
  }

  markTurnSuspendedForSubworkflow(sessionId: string): void {
    const activeTurnId = this.deps.orchestrator.getActiveTurnId(sessionId);
    if (activeTurnId) {
      this.suspendedTurnIds.add(activeTurnId);
      this.evictOnSettleSessionIds.add(sessionId);
    } else {
      void this.deps.processPool.evict(sessionId);
    }
  }

  resolveExtraSystemPrompt(session: Session): string | undefined {
    if (session.kind !== 'workflow_node' || !session.workflowNodeRunId) return undefined;
    const found = this.deps.workflowRunRepo.findBySessionId(session.id);
    const node = found?.run.graph.nodes.find((n) => n.id === found.nodeId);
    return found && node ? buildWorkflowNodeSystemPrompt(found.run, node) : undefined;
  }

  prepareNodeSession(opts: {
    readonly run: WorkflowRun; readonly node: WorkflowNodeDef; readonly openTab: boolean; readonly now: number;
  }): { readonly session: Session; readonly created: boolean } {
    const state = opts.run.nodeStates[opts.node.id];
    const action = resolveNodeSessionAction(opts.node, state);
    if (action.action === 'reuse') {
      const existing = this.deps.sessionRepo.findById(action.sessionId);
      if (existing) return { session: existing, created: false };
    }
    if (!isAgentWorkflowNode(opts.node)) {
      throw new AppError(400, 'WORKFLOW_GRAPH_INVALID', `Cannot open session for subworkflow node "${opts.node.id}"`);
    }
    const created: Session = {
      id: newShortId('ses'), workspaceId: opts.run.workspaceId, kind: 'workflow_node', title: opts.node.title,
      provider: opts.node.provider, providerLocked: false, modelId: opts.node.modelId, thinkingLevel: opts.node.thinkingLevel,
      workflowNodeRunId: `${opts.run.id}:${opts.node.id}`, status: 'idle', turnCount: 0,
      openedAt: opts.now, ...(opts.openTab ? {} : { closedAt: opts.now }), createdAt: opts.now, updatedAt: opts.now,
    };
    this.deps.sessionRepo.insert(created);
    return { session: created, created: true };
  }

  enterNode(opts: {
    readonly run: WorkflowRun;
    readonly node: WorkflowNodeDef;
    readonly openTab: boolean;
    readonly attachmentIds?: readonly string[];
    readonly dispatchKickoff: boolean;
    readonly kickoffMessageOverride?: string;
    readonly kickoffOrigin?: MessageOrigin;
    readonly waitForSourceSessionId?: string;
  }): { readonly run: WorkflowRun; readonly session: Session } {
    const now = Date.now();
    const shouldStartWaiting =
      isAgentWorkflowNode(opts.node) &&
      opts.node.mode === 'manual' &&
      !opts.dispatchKickoff &&
      !opts.run.goal.trim() &&
      (opts.attachmentIds?.length ?? 0) === 0;

    const tx = this.deps.db.runInTransaction(() => {
      const { session, created } = this.prepareNodeSession({
        run: opts.run,
        node: opts.node,
        openTab: opts.openTab,
        now,
      });
      const updatedRun = applyEnterNode(
        opts.run,
        opts.node.id,
        session.id,
        now,
        shouldStartWaiting ? 'waiting_input' : 'running',
      );
      this.deps.workflowRunRepo.update(updatedRun);
      return { run: updatedRun, session, created };
    });

    if (tx.created) this.deps.eventBus.publish({ type: 'session_updated', session: tx.session });
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: tx.run });

    if (!shouldStartWaiting) {
      this.dispatchTurnAsync(
        tx.session.id,
        opts.kickoffMessageOverride ?? buildWorkflowNodeKickoffMessage({ run: tx.run, node: opts.node }),
        opts.attachmentIds ?? [],
        opts.kickoffOrigin,
        opts.waitForSourceSessionId,
      );
    }

    return { run: tx.run, session: tx.session };
  }

  async handleCompleteWorkflowNode(input: CompleteWorkflowNodeInput): Promise<CompleteWorkflowNodeOutcome> {
    const found = this.deps.workflowRunRepo.findBySessionId(input.sessionId);
    if (!found) {
      throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Session is not bound to a workflow run');
    }
    const { run, nodeId } = found;
    return this.executeNodeHandoff({
      run,
      fromNodeId: nodeId,
      sourceSessionId: input.sessionId,
      edgeId: input.edgeId,
      summary: input.summary,
      artifactPaths: input.artifactPaths ?? [],
      artifactIds: input.artifactIds ?? [],
    });
  }

  executeNodeHandoff(opts: ExecuteNodeHandoffInput): Promise<CompleteWorkflowNodeOutcome> {
    return executeNodeHandoffOp(
      {
        db: this.deps.db,
        artifactRepo: this.deps.artifactRepo,
        artifactService: this.deps.artifactService,
        workflowRunRepo: this.deps.workflowRunRepo,
        eventBus: this.deps.eventBus,
        orchestrator: this.deps.orchestrator,
        hierarchyCoordinator: this.hierarchyCoordinator,
        markHandoffTurnSettlement: (sid, node, turnId, hOpts) =>
          this.markHandoffTurnSettlement(sid, node, turnId, hOpts),
        dispatchTraverseTransaction: (tOpts) => this.dispatchTraverseTransaction(tOpts),
        dispatchAgentKickoffForTraverse: (kOpts) => this.dispatchAgentKickoffForTraverse(kOpts),
      },
      opts,
    );
  }

  dispatchAgentKickoffForTraverse(opts: {
    readonly run: WorkflowRun;
    readonly targetNode: WorkflowNodeDef;
    readonly targetSessionId: string;
    readonly fromNode?: WorkflowNodeDef;
    readonly fromSessionId?: string;
    readonly edge?: WorkflowEdgeDef;
    readonly handoffSummary?: string;
    readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
  }): void {
    const origin: MessageOrigin | undefined = opts.fromNode
      ? {
          kind: 'workflow_handoff',
          label: opts.fromNode.title.slice(0, 80),
          sourceRunId: opts.run.id,
          sourceNodeId: opts.fromNode.id,
          ...(opts.fromSessionId ? { sourceSessionId: opts.fromSessionId } : {}),
          ...(opts.edge ? { edgeId: opts.edge.id } : {}),
        }
      : undefined;
    this.dispatchTurnAsync(
      opts.targetSessionId,
      buildWorkflowNodeKickoffMessage({
        run: opts.run,
        node: opts.targetNode,
        fromNode: opts.fromNode,
        fromSessionId: opts.fromSessionId,
        edge: opts.edge,
        handoffSummary: opts.handoffSummary,
        handoffArtifacts: opts.handoffArtifacts,
        workspaceArtifacts: this.listWorkspaceArtifacts(opts.run.workspaceId),
      }),
      [],
      origin,
      opts.fromSessionId,
    );
  }

  dispatchTraverseTransaction(opts: {
    readonly run: WorkflowRun;
    readonly fromNodeId: string;
    readonly targetNode: WorkflowNodeDef;
    readonly edge: WorkflowEdgeDef;
    readonly nextCount: number;
    readonly summary: string;
    readonly artifactIds: readonly string[];
    readonly openTargetTab?: boolean;
    readonly now: number;
  }): { readonly run: WorkflowRun; readonly session: Session; readonly created: boolean } {
    return this.deps.db.runInTransaction(() => {
      const traversed = applyNodeDoneAndTraverse(
        opts.run,
        opts.fromNodeId,
        opts.edge,
        opts.nextCount,
        opts.summary,
        opts.artifactIds,
        opts.now,
      );
      const { session, created } = this.prepareNodeSession({
        run: traversed,
        node: opts.targetNode,
        openTab: Boolean(opts.openTargetTab),
        now: opts.now,
      });
      const entered = applyEnterNode(traversed, opts.targetNode.id, session.id, opts.now);
      this.deps.workflowRunRepo.update(entered);
      return { run: entered, session, created };
    });
  }

  dispatchTurnAsync(
    sessionId: string,
    text: string,
    attachmentIds: readonly string[],
    origin?: MessageOrigin,
    waitForSourceSessionId?: string,
  ): void {
    setImmediate(() => {
      const waitUpstream =
        waitForSourceSessionId && waitForSourceSessionId !== sessionId
          ? new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, HANDOFF_UPSTREAM_SETTLE_TIMEOUT_MS);
              timer.unref();
              void this.deps.orchestrator
                .waitForIdle(waitForSourceSessionId)
                .catch(() => {})
                .finally(() => {
                  clearTimeout(timer);
                  resolve();
                });
            })
          : Promise.resolve();
      void waitUpstream
        .then(() => this.deps.orchestrator.waitForIdle(sessionId))
        .then(() =>
          this.deps.orchestrator.sendTurn(
            sessionId,
            { text, attachmentIds: [...attachmentIds] },
            origin ? { origin } : undefined,
          ),
        )
        .catch((err) => {
          failWorkflowDispatchRun({
            workflowRunRepo: this.deps.workflowRunRepo,
            eventBus: this.deps.eventBus,
            sessionId,
            err,
            onChildError: this.hierarchyCoordinator
              ? (failedRun, message, now) =>
                  this.hierarchyCoordinator!.onChildRunSettled({
                    childRun: failedRun,
                    outcome: 'error',
                    summary: message,
                    artifactIds: [],
                    now,
                  })
              : undefined,
          });
        });
    });
  }

  onTurnStarted(opts: { readonly sessionId: string }): void {
    const found = findActiveBoundWorkflowRun(this.deps.workflowRunRepo, opts.sessionId);
    if (!found) return;
    const nextRun = applyTurnStartedToRun(found.run, found.nodeId, Date.now());
    if (!nextRun) return;
    this.deps.workflowRunRepo.update(nextRun);
    this.hierarchyCoordinator?.clearSettledWakeup(nextRun.id);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: nextRun });
  }

  onTurnSettled(opts: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly turnSeq?: number;
    readonly finalStatus: TurnStatus;
    readonly replySummary: string;
    readonly artifactIds: readonly string[];
    readonly errorMessage?: string;
  }): void {
    if (this.evictOnSettleSessionIds.delete(opts.sessionId)) {
      void this.deps.processPool.evict(opts.sessionId);
    }
    if (this.handedOffTurnIds.delete(opts.turnId)) {
      const clearUnread = this.traversedTurnIds.delete(opts.turnId);
      if (clearUnread && opts.finalStatus === 'completed' && opts.turnSeq !== undefined) {
        markSessionReadAndPublish(this.deps.sessionRepo, this.deps.eventBus, opts.sessionId, opts.turnSeq);
      }
      this.suspendedTurnIds.delete(opts.turnId);
      return;
    }
    this.traversedTurnIds.delete(opts.turnId);
    const wasSuspended = this.suspendedTurnIds.delete(opts.turnId);
    const found = findActiveBoundWorkflowRun(this.deps.workflowRunRepo, opts.sessionId);
    if (!found) return;
    const prevNodeState = found.run.nodeStates[found.nodeId];
    const updated = applyTurnSettledToRun({
      run: found.run,
      nodeId: found.nodeId,
      finalStatus: opts.finalStatus,
      replySummary: opts.replySummary,
      artifactIds: opts.artifactIds,
      errorMessage: opts.errorMessage,
      hasPendingUserInput: this.deps.orchestrator.hasPendingUserInput(opts.sessionId),
      keepWaitingSubworkflow: wasSuspended || Boolean(prevNodeState?.waitingSubworkflowRunId),
      now: Date.now(),
    });
    if (!updated) return;
    this.deps.workflowRunRepo.update(updated);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: updated });
    if (
      opts.finalStatus === 'failed' &&
      (updated.parentRunId || updated.parentSessionId) &&
      this.hierarchyCoordinator
    ) {
      this.hierarchyCoordinator.onChildRunSettled({
        childRun: updated,
        outcome: 'error',
        summary: opts.errorMessage ?? opts.replySummary,
        artifactIds: opts.artifactIds,
      });
    }
  }

  onUserInputChanged(opts: {
    readonly sessionId: string;
    readonly pending: PendingUserInputRequest | null;
  }): void {
    const found = findActiveBoundWorkflowRun(this.deps.workflowRunRepo, opts.sessionId);
    if (!found) return;
    const updated = applyUserInputChangedToRun({
      run: found.run,
      nodeId: found.nodeId,
      pending: opts.pending,
      isSessionRunning: this.deps.orchestrator.isSessionRunning(opts.sessionId),
      now: Date.now(),
    });
    if (!updated) return;
    this.deps.workflowRunRepo.update(updated);
    this.deps.eventBus.publish({ type: 'workflow_run_upserted', run: updated });
  }

  async interruptActiveNodeSession(run: WorkflowRun): Promise<void> {
    const activeSid = this.getActiveNodeSessionId(run);
    if (activeSid) {
      await this.deps.orchestrator.interruptSession(activeSid);
    }
  }

  async resumeSingleAgentRun(run: WorkflowRun): Promise<WorkflowRun> {
    const activeSid = this.getActiveNodeSessionId(run);
    if (activeSid) {
      await this.deps.orchestrator.resumeSession(activeSid);
      return this.deps.workflowRunRepo.findById(run.id) ?? run;
    }
    const node = run.currentNodeId
      ? run.graph.nodes.find((n) => n.id === run.currentNodeId)
      : run.graph.nodes[0];
    if (!node) {
      throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow has no node to resume');
    }
    return this.enterNode({ run, node, openTab: false, dispatchKickoff: true }).run;
  }

  async pauseRun(run: WorkflowRun): Promise<WorkflowRun> {
    if (!this.hierarchyCoordinator) throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow hierarchy coordinator unavailable');
    return (await this.hierarchyCoordinator.pauseTree(run.id)).run;
  }

  async resumeRun(run: WorkflowRun): Promise<WorkflowRun> {
    if (!this.hierarchyCoordinator) throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow hierarchy coordinator unavailable');
    return (await this.hierarchyCoordinator.resumeTree(run.id)).run;
  }

  async terminateRun(run: WorkflowRun): Promise<WorkflowRun> {
    if (!this.hierarchyCoordinator) throw new AppError(409, 'WORKFLOW_INVALID_STATE', 'Workflow hierarchy coordinator unavailable');
    return (await this.hierarchyCoordinator.terminateTree(run.id)).run;
  }

  markSeedSessionHandedOff(sessionId: string | null | undefined, fromNode: WorkflowNodeDef): void {
    if (!sessionId) return;
    this.markHandoffTurnSettlement(
      sessionId,
      fromNode,
      this.deps.orchestrator.getActiveTurnId(sessionId),
      { clearUnreadOnSettle: true },
    );
  }

  listWorkspaceArtifacts(workspaceId: string): StoredArtifact[] { return this.deps.artifactRepo.listByWorkspace(workspaceId); }

  evictSession(sessionId: string): Promise<void> { return this.deps.processPool.evict(sessionId); }

  getActiveNodeSessionId(run: WorkflowRun): string | undefined {
    if (!run.currentNodeId) return undefined;
    const ids = run.nodeStates[run.currentNodeId]?.sessionIds ?? [];
    return ids.length > 0 ? ids[ids.length - 1] : undefined;
  }

  private markHandoffTurnSettlement(
    sessionId: string | undefined,
    fromNode: WorkflowNodeDef,
    activeTurnId: string | undefined,
    opts?: { readonly clearUnreadOnSettle?: boolean },
  ): void {
    if (!sessionId) return;
    if (opts?.clearUnreadOnSettle) {
      if (activeTurnId) {
        this.traversedTurnIds.add(activeTurnId);
      } else {
        clearExistingUnreadAndPublish(this.deps.sessionRepo, this.deps.eventBus, sessionId);
      }
    }
    if (activeTurnId) {
      this.handedOffTurnIds.add(activeTurnId);
      if (fromNode.reentry === 'new') this.evictOnSettleSessionIds.add(sessionId);
    } else if (fromNode.reentry === 'new') {
      void this.deps.processPool.evict(sessionId);
    }
  }
}
