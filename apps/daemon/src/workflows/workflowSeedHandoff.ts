import {
  MAX_WORKFLOW_NODE_SUMMARY_CHARS,
  isAgentWorkflowNode,
  type Session,
  type Turn,
  type WorkflowGraph,
  type WorkflowNodeRunState,
  type WorkflowSeedSummarySource,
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
const SEED_FALLBACK_SUMMARY_PREFIX = '来自会话「';
const SEED_FALLBACK_SUMMARY_SUFFIX = '」的方案定稿';

export function buildSeedFallbackSummary(sessionTitle: string): string {
  return `${SEED_FALLBACK_SUMMARY_PREFIX}${sessionTitle}${SEED_FALLBACK_SUMMARY_SUFFIX}`;
}

export function isSeedFallbackSummary(summary: string): boolean {
  return (
    summary.startsWith(SEED_FALLBACK_SUMMARY_PREFIX) &&
    summary.endsWith(SEED_FALLBACK_SUMMARY_SUFFIX) &&
    summary.length > SEED_FALLBACK_SUMMARY_PREFIX.length + SEED_FALLBACK_SUMMARY_SUFFIX.length
  );
}

function findLatestAssistantSummaryEntry(
  turns: readonly Turn[],
): { readonly text: string; readonly turnSeq: number } | undefined {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    const lastText = turn.items
      .filter((item): item is Extract<typeof item, { type: 'assistant_text' }> => item.type === 'assistant_text')
      .findLast((item) => item.text.trim().length > 0);
    if (lastText) {
      return {
        text: lastText.text.trim().slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS),
        turnSeq: turn.seq,
      };
    }
  }
  return undefined;
}

export function extractLatestTurnSummary(
  turnRepo: TurnRepo,
  sessionId: string,
  lookbackLimit = DEFAULT_SUMMARY_LOOKBACK_TURNS,
): string {
  const { turns } = turnRepo.listBySessionCursor(sessionId, undefined, lookbackLimit);
  return findLatestAssistantSummaryEntry(turns)?.text ?? '';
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
  readonly summarySource: WorkflowSeedSummarySource;
  readonly summaryTurnSeq?: number;
  readonly artifactIds: string[];
  readonly latestArtifactIds: string[];
  readonly latestTurn?: Turn;
}

export function shouldRefreshDraftSeedSummary(opts: {
  readonly nodeState: Pick<
    WorkflowNodeRunState,
    'summary' | 'lastCompletedAt' | 'seedSummarySource' | 'seedSnapshotTurnSeq'
  >;
  readonly fresh: Pick<ResolvedSeedSessionHandoff, 'latestTurn' | 'summaryTurnSeq'>;
  readonly hasExplicitStartSummary: boolean;
}): boolean {
  if (opts.hasExplicitStartSummary) return true;
  if (!opts.nodeState.summary.trim()) return true;

  const isFallbackPlaceholder =
    opts.nodeState.seedSummarySource !== undefined
      ? opts.nodeState.seedSummarySource === 'fallback'
      : isSeedFallbackSummary(opts.nodeState.summary);
  if (isFallbackPlaceholder) return true;

  if (opts.nodeState.seedSnapshotTurnSeq !== undefined) {
    return (
      opts.fresh.summaryTurnSeq !== undefined &&
      opts.fresh.summaryTurnSeq > opts.nodeState.seedSnapshotTurnSeq
    );
  }

  return Boolean(
    opts.fresh.latestTurn &&
      opts.fresh.latestTurn.createdAt > (opts.nodeState.lastCompletedAt ?? 0),
  );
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
  const explicit = opts.explicitSummary?.trim();
  const latestAssistant = findLatestAssistantSummaryEntry(turns);
  const summarySource: WorkflowSeedSummarySource = explicit
    ? 'explicit'
    : latestAssistant
      ? 'turn'
      : 'fallback';
  const summary = (
    explicit ||
    latestAssistant?.text ||
    opts.fallbackSummary ||
    buildSeedFallbackSummary(opts.seedSession.title)
  ).slice(0, MAX_WORKFLOW_NODE_SUMMARY_CHARS);
  const summaryMeta = {
    summarySource,
    ...(latestAssistant ? { summaryTurnSeq: latestAssistant.turnSeq } : {}),
  };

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
    return { summary, ...summaryMeta, artifactIds, latestArtifactIds, latestTurn };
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
  return { summary, ...summaryMeta, artifactIds, latestArtifactIds, latestTurn };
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
    seedSummarySource: resolved.summarySource,
    seedSnapshotTurnSeq: resolved.latestTurn?.seq ?? 0,
  };
  return nodeStates;
}
