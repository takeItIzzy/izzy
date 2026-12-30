import type { WorkflowRun } from '@izzy/shared';
import type { StoredArtifact } from '../db/repos/artifactRepo';
import {
  selectNodeDisplayArtifacts,
  type WorkflowPromptArtifact,
} from '../workflows/workflowContextAssembler';
import type { CompleteWorkflowNodeOutcome } from '../workflows/workflowHandoffOps';

const MAX_COMPACT_INSPECT_ARTIFACTS = 5;

export interface CompactWorkflowArtifact {
  readonly id: string;
  readonly title: string;
  readonly kind?: 'markdown' | 'html' | 'image' | 'video';
  readonly path?: string;
}

function toCompactArtifact(art: WorkflowPromptArtifact): CompactWorkflowArtifact {
  const path = art.sourcePath?.trim() || art.snapshotPath?.trim();
  return {
    id: art.id,
    title: art.title,
    ...(art.kind ? { kind: art.kind } : {}),
    ...(path ? { path } : {}),
  };
}

function resolveNextActionHint(outcome: CompleteWorkflowNodeOutcome['outcome']): string {
  if (outcome === 'completed') {
    return 'Workflow run completed. Briefly confirm completion and end your turn.';
  }
  if (outcome === 'paused_limit') {
    return "Edge traversal limit reached (run is paused_limit). Direct the user to Izzy's workflow UI controls to add a round, choose an alternate branch, or terminate; chat replies cannot resume paused_limit and do NOT bypass the workflow via send_to_session.";
  }
  return 'Handoff dispatched to the next node. Briefly confirm completion and end your turn without mutating workspace files.';
}

export function formatCompleteWorkflowNodeReceipt(outcome: CompleteWorkflowNodeOutcome) {
  const matchedEdge = outcome.edgeId
    ? outcome.run.graph.edges.find((e) => e.id === outcome.edgeId)
    : undefined;
  const edgeUsage = matchedEdge
    ? {
        used: outcome.run.edgeTraversals[matchedEdge.id] ?? 0,
        max: matchedEdge.maxTraversals,
      }
    : undefined;
  const nextNodeTitle = outcome.nextNodeId
    ? (outcome.run.graph.nodes.find((n) => n.id === outcome.nextNodeId)?.title ?? null)
    : null;

  return {
    outcome: outcome.outcome,
    runId: outcome.run.id,
    runStatus: outcome.run.status,
    fromNodeId: outcome.fromNodeId,
    edgeId: outcome.edgeId,
    ...(edgeUsage ? { edgeUsage } : {}),
    nextNodeId: outcome.nextNodeId,
    nextNodeTitle,
    nextSessionId: outcome.nextSessionId,
    ...(outcome.autoBranchedFromEdgeId
      ? { autoBranchedFromEdgeId: outcome.autoBranchedFromEdgeId }
      : {}),
    registeredArtifacts: outcome.registeredArtifacts.map(toCompactArtifact),
    nextActionHint: resolveNextActionHint(outcome.outcome),
  };
}

export function formatCompactWorkflowRun(
  run: WorkflowRun,
  workspaceArtifacts: readonly StoredArtifact[],
) {
  const artifactById = new Map<string, WorkflowPromptArtifact>(
    workspaceArtifacts.map((a) => [a.id, a]),
  );

  return {
    id: run.id,
    workspaceId: run.workspaceId,
    templateId: run.templateId,
    parentRunId: run.parentRunId,
    parentNodeId: run.parentNodeId,
    depth: run.depth,
    name: run.name,
    goal: run.goal,
    status: run.status,
    currentNodeId: run.currentNodeId,
    lastTraversedEdgeId: run.lastTraversedEdgeId,
    limitEdgeId: run.limitEdgeId,
    errorMessage: run.errorMessage,
    pendingQuestionPrompt: run.pendingQuestionPrompt,
    recentTransitions: run.recentTransitions ?? [],
    edges: run.graph.edges.map((e) => ({
      id: e.id,
      from: e.from,
      to: e.to,
      ...(e.sourceExitId ? { sourceExitId: e.sourceExitId } : {}),
      ...(e.targetExitId ? { targetExitId: e.targetExitId } : {}),
      label: e.label,
      used: run.edgeTraversals[e.id] ?? 0,
      maxTraversals: e.maxTraversals,
      onLimitReached: e.onLimitReached,
    })),
    nodes: run.graph.nodes.map((node) => {
      const state = run.nodeStates[node.id];
      const picked = state
        ? selectNodeDisplayArtifacts(state, artifactById, MAX_COMPACT_INSPECT_ARTIFACTS)
        : { shown: [], totalCount: 0, omittedCount: 0 };
      return {
        id: node.id,
        kind: node.kind,
        title: node.title,
        reentry: node.reentry,
        ...(node.kind === 'agent' ? { mode: node.mode } : { subTemplateId: node.subTemplateId }),
        status: state?.status ?? 'pending',
        round: state?.round ?? 0,
        latestSessionId: state?.sessionIds.at(-1) ?? null,
        sessionCount: state?.sessionIds.length ?? 0,
        summary: state?.summary ?? '',
        lastCompletedAt: state?.lastCompletedAt ?? null,
        lastEdgeId: state?.lastEdgeId ?? null,
        latestArtifacts: picked.shown.map(toCompactArtifact),
        totalArtifactCount: state?.artifactIds.length ?? 0,
      };
    }),
    updatedAt: run.updatedAt,
    completedAt: run.completedAt,
  };
}

export function formatCompactWorkflowRunListItem(run: WorkflowRun) {
  return {
    id: run.id,
    workspaceId: run.workspaceId,
    templateId: run.templateId,
    parentRunId: run.parentRunId,
    depth: run.depth,
    name: run.name,
    goal: run.goal,
    status: run.status,
    currentNodeId: run.currentNodeId,
    limitEdgeId: run.limitEdgeId,
    errorMessage: run.errorMessage,
    updatedAt: run.updatedAt,
    completedAt: run.completedAt,
  };
}
