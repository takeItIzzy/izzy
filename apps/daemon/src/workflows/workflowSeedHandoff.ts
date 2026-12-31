import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  isAgentWorkflowNode,
  type Session,
  type Turn,
  type WorkflowGraph,
  type WorkflowNodeRunState,
} from '@izzy/shared';
import type { ArtifactService } from '../artifacts/artifactService';
import type { ArtifactRepo } from '../db/repos/artifactRepo';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { TurnRepo } from '../db/repos/turnRepo';
import {
  resolveHandoffArtifacts,
  selectSeedSessionDeliverableArtifactIds,
} from './workflowHandoffArtifacts';
import { createInitialNodeStates, mergeUniqueIds } from './workflowStateMachine';

const DEFAULT_SUMMARY_LOOKBACK_TURNS = 5;

export function buildSeedFallbackSummary(sessionTitle: string): string {
  return `来自会话「${sessionTitle}」的方案定稿`;
}

function findLatestAssistantSummary(turns: readonly Turn[]): string {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    const lastText = turn.items
      .filter((item): item is Extract<typeof item, { type: 'assistant_text' }> => item.type === 'assistant_text')
      .findLast((item) => item.text.trim().length > 0);
    if (lastText) {
      return lastText.text.trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);
    }
  }
  return '';
}

export function extractLatestTurnSummary(
  turnRepo: TurnRepo,
  sessionId: string,
  lookbackLimit = DEFAULT_SUMMARY_LOOKBACK_TURNS,
): string {
  const { turns } = turnRepo.listBySessionCursor(sessionId, undefined, lookbackLimit);
  return findLatestAssistantSummary(turns);
}

export interface ResolveSeedSessionHandoffOpts {
  readonly workspaceId: string;
  readonly seedSession: Session;
  readonly turnRepo: TurnRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService?: ArtifactService;
  readonly activeTurnId?: string;
  readonly explicitSummary?: string;
  readonly explicitArtifactPaths?: readonly string[];
  readonly explicitArtifactIds?: readonly string[];
  readonly fallbackSummary?: string;
  readonly lookbackLimit?: number;
}

export interface ResolvedSeedSessionHandoff {
  readonly summary: string;
  readonly artifactIds: string[];
  readonly latestArtifactIds: string[];
  readonly latestTurn?: Turn;
}

export async function resolveSeedSessionHandoff(
  opts: ResolveSeedSessionHandoffOpts,
): Promise<ResolvedSeedSessionHandoff> {
  const { turns } = opts.turnRepo.listBySessionCursor(
    opts.seedSession.id,
    undefined,
    opts.lookbackLimit ?? DEFAULT_SUMMARY_LOOKBACK_TURNS,
  );
  const latestTurn = turns.at(-1);
  const summary = (
    opts.explicitSummary?.trim() ||
    findLatestAssistantSummary(turns) ||
    opts.fallbackSummary ||
    buildSeedFallbackSummary(opts.seedSession.title)
  ).slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);

  const hasExplicitArtifacts =
    (opts.explicitArtifactPaths?.length ?? 0) > 0 || (opts.explicitArtifactIds?.length ?? 0) > 0;
  if (hasExplicitArtifacts && opts.artifactService) {
    const verified = await resolveHandoffArtifacts({
      artifactRepo: opts.artifactRepo,
      artifactService: opts.artifactService,
      workspaceId: opts.workspaceId,
      sessionId: opts.seedSession.id,
      turnId: opts.activeTurnId ?? latestTurn?.id,
      artifactPaths: opts.explicitArtifactPaths,
      artifactIds: opts.explicitArtifactIds,
    });
    const latestArtifactIds = verified.map((a) => a.id);
    const wsArtifactsAfter = opts.artifactRepo.listByWorkspace(opts.workspaceId);
    const artifactIds = mergeUniqueIds(
      wsArtifactsAfter.filter((a) => a.sessionId === opts.seedSession.id).map((a) => a.id),
      latestArtifactIds,
    );
    return { summary, artifactIds, latestArtifactIds, latestTurn };
  }

  const wsArtifacts = opts.artifactRepo.listByWorkspace(opts.workspaceId);
  const artifactIds = wsArtifacts
    .filter((a) => a.sessionId === opts.seedSession.id)
    .map((a) => a.id);
  const latestArtifactIds = selectSeedSessionDeliverableArtifactIds({
    artifactRepo: opts.artifactRepo,
    workspaceId: opts.workspaceId,
    sessionId: opts.seedSession.id,
    latestTurnId: latestTurn?.id,
    wsArtifacts,
  });
  return { summary, artifactIds, latestArtifactIds, latestTurn };
}

export async function buildDraftInitialNodeStates(opts: {
  readonly graph: WorkflowGraph;
  readonly workspaceId: string;
  readonly seedSessionId?: string;
  readonly sessionRepo: SessionRepo;
  readonly artifactRepo: ArtifactRepo;
  readonly turnRepo: TurnRepo;
  readonly artifactService?: ArtifactService;
  readonly activeTurnId?: string;
  readonly explicitSummary?: string;
  readonly explicitArtifactPaths?: readonly string[];
  readonly explicitArtifactIds?: readonly string[];
}): Promise<Record<string, WorkflowNodeRunState>> {
  const nodeStates = createInitialNodeStates(opts.graph);
  const firstNode = opts.graph.nodes[0];
  if (
    !opts.seedSessionId ||
    !firstNode ||
    !isAgentWorkflowNode(firstNode) ||
    firstNode.mode !== 'manual' ||
    opts.graph.nodes.length < 2
  ) {
    return nodeStates;
  }
  const seed = opts.sessionRepo.findById(opts.seedSessionId);
  if (!seed || seed.workspaceId !== opts.workspaceId || seed.kind !== 'primary') {
    return nodeStates;
  }
  const resolved = await resolveSeedSessionHandoff({
    workspaceId: opts.workspaceId,
    seedSession: seed,
    turnRepo: opts.turnRepo,
    artifactRepo: opts.artifactRepo,
    artifactService: opts.artifactService,
    activeTurnId: opts.activeTurnId,
    explicitSummary: opts.explicitSummary,
    explicitArtifactPaths: opts.explicitArtifactPaths,
    explicitArtifactIds: opts.explicitArtifactIds,
  });
  nodeStates[firstNode.id] = {
    status: 'done',
    round: 1,
    summary: resolved.summary,
    artifactIds: resolved.artifactIds,
    latestArtifactIds: resolved.latestArtifactIds,
    lastCompletedAt: Date.now(),
    sessionIds: [seed.id],
  };
  return nodeStates;
}
