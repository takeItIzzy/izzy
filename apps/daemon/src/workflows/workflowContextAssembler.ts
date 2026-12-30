import type { WorkflowNodeDef, WorkflowNodeRunState, WorkflowRun } from '@izzy/shared';

export const MAX_NODE_SUMMARY_EXCERPT = 500;
export const MAX_NODE_CONTEXT_ARTIFACTS = 4;
export const MAX_SINGLE_NODE_BLOCK_CHARS = 1100;
export const MAX_RUN_CONTEXT_CHARS = 4800;
const MAX_TRANSITION_TRAIL_ITEMS = 6;

export interface WorkflowPromptArtifact {
  readonly id: string;
  readonly title: string;
  readonly kind?: 'markdown' | 'html' | 'image' | 'video';
  readonly sourcePath?: string;
  readonly snapshotPath?: string;
  readonly updatedAt?: number;
  readonly createdAt?: number;
}

export interface NodeDisplayArtifactsResult {
  readonly shown: WorkflowPromptArtifact[];
  readonly totalCount: number;
  readonly omittedCount: number;
}

interface ContextCandidate {
  readonly heading: string;
  readonly compactLine: string;
  readonly detailedBlock: string;
  readonly preferCompact: boolean;
}

export function formatArtifactLine(art: WorkflowPromptArtifact): string {
  const readablePath = art.sourcePath?.trim() || art.snapshotPath?.trim();
  const kindLabel = art.kind ? `, ${art.kind}` : '';
  return `- ${art.title} (${art.id}${kindLabel})${readablePath ? ` — ${readablePath}` : ''}`;
}

export function formatBoundedSummary(
  summary: string,
  sessionId?: string,
  maxChars = MAX_NODE_SUMMARY_EXCERPT,
): string {
  const trimmed = summary.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;
  const hint = sessionId ? ` (可用 read_session("${sessionId}") 查看完整记录)` : '';
  return `${trimmed.slice(0, maxChars).trimEnd()}…${hint}`;
}

function compareArtifactsNewestFirst(a: WorkflowPromptArtifact, b: WorkflowPromptArtifact): number {
  const updatedDiff = (b.updatedAt ?? 0) - (a.updatedAt ?? 0);
  if (updatedDiff !== 0) return updatedDiff;
  return (b.createdAt ?? 0) - (a.createdAt ?? 0);
}

function isDocArtifact(art: WorkflowPromptArtifact): boolean {
  return art.kind === 'markdown' || art.kind === 'html';
}

function resolveUniqueArtifacts(
  ids: readonly string[],
  artifactById: ReadonlyMap<string, WorkflowPromptArtifact>,
): WorkflowPromptArtifact[] {
  const out: WorkflowPromptArtifact[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    const art = artifactById.get(id);
    if (art) out.push(art);
  }
  return out;
}

/**
 * Resolves the bounded artifact list to display for a node. Prefers `latestArtifactIds`
 * when present; for legacy states without it, picks newest-first and prioritizes docs
 * ahead of bulk images when exceeding `maxCount`.
 */
export function selectNodeDisplayArtifacts(
  state: Pick<WorkflowNodeRunState, 'artifactIds' | 'latestArtifactIds'>,
  artifactById: ReadonlyMap<string, WorkflowPromptArtifact>,
  maxCount = MAX_NODE_CONTEXT_ARTIFACTS,
): NodeDisplayArtifactsResult {
  if (state.latestArtifactIds !== undefined) {
    const unique = resolveUniqueArtifacts(state.latestArtifactIds, artifactById);
    const shown = unique.slice(0, maxCount);
    return {
      shown,
      totalCount: unique.length,
      omittedCount: Math.max(0, unique.length - shown.length),
    };
  }

  const legacy = resolveUniqueArtifacts(state.artifactIds, artifactById).sort(
    compareArtifactsNewestFirst,
  );
  if (legacy.length <= maxCount) {
    return { shown: legacy, totalCount: legacy.length, omittedCount: 0 };
  }
  const docs = legacy.filter(isDocArtifact);
  const nonDocs = legacy.filter((a) => !isDocArtifact(a));
  const shown = [...docs, ...nonDocs].slice(0, maxCount);
  return {
    shown,
    totalCount: legacy.length,
    omittedCount: Math.max(0, legacy.length - shown.length),
  };
}

export function formatTransitionTrail(
  run: Pick<WorkflowRun, 'recentTransitions'> & {
    readonly nodeStates?: WorkflowRun['nodeStates'];
  },
): string | null {
  const trail = run.recentTransitions;
  if (!trail || trail.length === 0) return null;
  const slice = trail.slice(-MAX_TRANSITION_TRAIL_ITEMS);
  const formatTarget = (toNodeId: string | null, nextFromRound?: number): string => {
    if (!toNodeId) return 'exit';
    const round = nextFromRound ?? run.nodeStates?.[toNodeId]?.round;
    return round && round > 0 ? `${toNodeId}(R${round})` : toNodeId;
  };
  let chain = '';
  let prevTarget: string | null | undefined;
  for (let i = 0; i < slice.length; i += 1) {
    const t = slice[i]!;
    const label = t.edgeLabel.trim() || t.edgeId;
    const next = slice[i + 1];
    const chainsToNext = next && next.fromNodeId === t.toNodeId;
    const target = formatTarget(t.toNodeId, chainsToNext ? next.fromRound : undefined);
    if (!chain) {
      chain = `${t.fromNodeId}(R${t.fromRound}) --[${label}]--> ${target}`;
    } else if (prevTarget === t.fromNodeId) {
      chain += ` --[${label}]--> ${target}`;
    } else {
      chain += ` → ${t.fromNodeId}(R${t.fromRound}) --[${label}]--> ${target}`;
    }
    prevTarget = t.toNodeId;
  }
  return `最近流转: ${chain}`;
}

function buildCompactLine(
  heading: string,
  artifactCount: number,
  reason: 'unchanged' | 'folded',
): string {
  const note =
    reason === 'unchanged'
      ? '无新增更新，可用 workflow_inspect / read_session 按需查看'
      : '已折叠，可用 workflow_inspect / read_session 按需查看';
  const artPart = artifactCount > 0 ? `, artifacts=${artifactCount}` : '';
  return `- ${heading}${artPart} [${note}]`;
}

function clampBlockLength(lines: readonly string[], maxChars: number): string {
  const joined = lines.join('\n');
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function buildDetailedNodeBlock(opts: {
  readonly runId: string;
  readonly heading: string;
  readonly state: WorkflowNodeRunState;
  readonly latestSid?: string;
  readonly artifactById: ReadonlyMap<string, WorkflowPromptArtifact>;
}): { readonly detailedBlock: string; readonly totalArtifacts: number } {
  const lines: string[] = [`- ${opts.heading}`];
  const excerpt = formatBoundedSummary(opts.state.summary, opts.latestSid);
  if (excerpt) lines.push(`  摘要: ${excerpt}`);

  const picked = selectNodeDisplayArtifacts(opts.state, opts.artifactById);
  if (picked.shown.length > 0) {
    for (const art of picked.shown) {
      lines.push(`  ${formatArtifactLine(art)}`);
    }
    if (picked.omittedCount > 0) {
      lines.push(
        `  … (+${picked.omittedCount} more artifacts; call workflow_inspect(target="run", id="${opts.runId}"))`,
      );
    }
  } else if (opts.state.latestArtifactIds === undefined && opts.state.artifactIds.length > 0) {
    const shownIds = opts.state.artifactIds.slice(-MAX_NODE_CONTEXT_ARTIFACTS);
    for (const artId of shownIds) {
      lines.push(`  - (${artId})`);
    }
    const omitted = opts.state.artifactIds.length - shownIds.length;
    if (omitted > 0) {
      lines.push(
        `  … (+${omitted} more artifacts; call workflow_inspect(target="run", id="${opts.runId}"))`,
      );
    }
  }

  return {
    detailedBlock: clampBlockLength(lines, MAX_SINGLE_NODE_BLOCK_CHARS),
    totalArtifacts:
      picked.totalCount > 0
        ? picked.totalCount
        : (opts.state.latestArtifactIds?.length ?? opts.state.artifactIds.length),
  };
}

function buildHeading(
  title: string,
  nodeId: string,
  round: number,
  sessionId: string | undefined,
): string {
  const metaParts = [`id=${nodeId}`];
  if (round > 0) metaParts.push(`round=${round}`);
  if (sessionId) metaParts.push(`session=${sessionId}`);
  return `${title} (${metaParts.join(', ')})`;
}

export function buildRunContextBlock(opts: {
  readonly run: WorkflowRun;
  readonly node: WorkflowNodeDef;
  readonly fromNode?: WorkflowNodeDef;
  readonly handoffArtifacts?: readonly WorkflowPromptArtifact[];
  readonly workspaceArtifacts?: readonly WorkflowPromptArtifact[];
}): string[] {
  const { run, node, fromNode, handoffArtifacts, workspaceArtifacts } = opts;
  const artifactById = new Map<string, WorkflowPromptArtifact>();
  for (const art of workspaceArtifacts ?? []) artifactById.set(art.id, art);
  for (const art of handoffArtifacts ?? []) artifactById.set(art.id, art);

  const candidates: ContextCandidate[] = [];

  // Priority #1: Own prior round for reentry="new" nodes
  if (node.reentry === 'new') {
    const selfState = run.nodeStates[node.id];
    const priorSid = selfState ? selfState.sessionIds.slice(0, -1).at(-1) : undefined;
    const hasContent = Boolean(
      selfState && (selfState.summary.trim() || selfState.artifactIds.length > 0),
    );
    if (selfState && priorSid && hasContent) {
      const heading = `本节点上一轮记录 (id=${node.id}, session=${priorSid})`;
      const { detailedBlock, totalArtifacts } = buildDetailedNodeBlock({
        runId: run.id,
        heading,
        state: selfState,
        latestSid: priorSid,
        artifactById,
      });
      candidates.push({
        heading,
        compactLine: buildCompactLine(heading, totalArtifacts, 'folded'),
        detailedBlock,
        preferCompact: false,
      });
    }
  }

  // Other visited nodes ordered by recency with anchor node (graph.nodes[0]) promoted
  const graphIndexById = new Map(run.graph.nodes.map((n, idx) => [n.id, idx]));
  const otherVisited = run.graph.nodes.filter((candidate) => {
    if (candidate.id === node.id || candidate.id === fromNode?.id) return false;
    const state = run.nodeStates[candidate.id];
    if (!state) return false;
    return (
      state.status === 'done' ||
      Boolean(state.summary.trim()) ||
      state.artifactIds.length > 0
    );
  });

  otherVisited.sort((a, b) => {
    const stateA = run.nodeStates[a.id]!;
    const stateB = run.nodeStates[b.id]!;
    const timeDiff = (stateB.lastCompletedAt ?? 0) - (stateA.lastCompletedAt ?? 0);
    if (timeDiff !== 0) return timeDiff;
    return (graphIndexById.get(b.id) ?? 0) - (graphIndexById.get(a.id) ?? 0);
  });

  const anchorId = run.graph.nodes[0]?.id;
  const anchorPos = anchorId ? otherVisited.findIndex((n) => n.id === anchorId) : -1;
  if (anchorPos > 2) {
    const [anchor] = otherVisited.splice(anchorPos, 1);
    otherVisited.splice(2, 0, anchor!);
  }

  const selfState = run.nodeStates[node.id];
  const isReuseDelta =
    node.reentry === 'reuse' &&
    (selfState?.round ?? 0) >= 2 &&
    selfState?.lastCompletedAt !== undefined;

  for (const candidate of otherVisited) {
    const state = run.nodeStates[candidate.id]!;
    const latestSid = state.sessionIds.at(-1);
    const heading = buildHeading(candidate.title, candidate.id, state.round, latestSid);
    const { detailedBlock, totalArtifacts } = buildDetailedNodeBlock({
      runId: run.id,
      heading,
      state,
      latestSid,
      artifactById,
    });
    const unchangedSinceSelf =
      isReuseDelta &&
      state.lastCompletedAt !== undefined &&
      state.lastCompletedAt <= selfState!.lastCompletedAt!;
    candidates.push({
      heading,
      compactLine: buildCompactLine(
        heading,
        totalArtifacts,
        unchangedSinceSelf ? 'unchanged' : 'folded',
      ),
      detailedBlock,
      preferCompact: unchangedSinceSelf,
    });
  }

  const trailLine = formatTransitionTrail(run);
  if (candidates.length === 0 && !trailLine) return [];

  const selected: string[] = [];
  let used = 0;
  if (trailLine) {
    selected.push(trailLine);
    used += trailLine.length + 1;
  }

  // Reserve compact-line budget for tail candidates so no visited node is silently dropped.
  const compactSizes = candidates.map((c) => c.compactLine.length + 1);
  let remainingCompactReserve = compactSizes.reduce((sum, n) => sum + n, 0);

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    remainingCompactReserve -= compactSizes[i]!;
    if (candidate.preferCompact) {
      selected.push(candidate.compactLine);
      used += compactSizes[i]!;
      continue;
    }
    const detailedCost = candidate.detailedBlock.length + 1;
    if (used + detailedCost + remainingCompactReserve <= MAX_RUN_CONTEXT_CHARS) {
      selected.push(candidate.detailedBlock);
      used += detailedCost;
    } else {
      selected.push(candidate.compactLine);
      used += compactSizes[i]!;
    }
  }

  return ['', '[Workflow Run Context]', ...selected];
}
