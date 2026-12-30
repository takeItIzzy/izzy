import type { ArtifactService } from '../artifacts/artifactService';
import type { ArtifactRepo, StoredArtifact } from '../db/repos/artifactRepo';
import { AppError } from '../http/errors';
import { mergeUniqueIds } from './workflowStateMachine';

export interface ResolveHandoffArtifactsOpts {
  readonly artifactRepo: ArtifactRepo;
  readonly artifactService: ArtifactService;
  readonly workspaceId: string;
  readonly sessionId?: string;
  readonly turnId?: string;
  readonly artifactPaths?: readonly string[];
  readonly artifactIds?: readonly string[];
}

function sortByNewest(items: readonly StoredArtifact[]): StoredArtifact[] {
  return [...items].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt);
}

/** Returns only verified workspace artifacts matching explicit IDs, preserving order. */
export function collectExplicitVerifiedArtifacts(
  artifactRepo: ArtifactRepo,
  workspaceId: string,
  explicitIds: readonly string[],
  wsArtifacts?: readonly StoredArtifact[],
): StoredArtifact[] {
  if (explicitIds.length === 0) return [];
  const all = wsArtifacts ?? artifactRepo.listByWorkspace(workspaceId);
  const byId = new Map(all.map((a) => [a.id, a]));
  const orderedIds = mergeUniqueIds([], explicitIds);
  return orderedIds
    .map((id) => byId.get(id))
    .filter((a): a is StoredArtifact => Boolean(a));
}

/** Returns artifacts created or version-bound inside a specific session turn, newest first. */
export function selectTurnScopedArtifacts(
  artifactRepo: ArtifactRepo,
  workspaceId: string,
  sessionId: string,
  turnId: string,
  wsArtifacts?: readonly StoredArtifact[],
): StoredArtifact[] {
  const all = wsArtifacts ?? artifactRepo.listByWorkspace(workspaceId);
  const boundIds = new Set(
    artifactRepo
      .listTurnBindingsByWorkspace(workspaceId)
      .filter((b) => b.turnId === turnId)
      .map((b) => b.artifactId),
  );
  return sortByNewest(
    all.filter((a) => a.sessionId === sessionId && (a.turnId === turnId || boundIds.has(a.id))),
  );
}

/** Selects high-signal deliverables when adopting a primary session into a workflow node. */
export function selectSeedSessionDeliverableArtifactIds(opts: {
  readonly artifactRepo: ArtifactRepo;
  readonly workspaceId: string;
  readonly sessionId: string;
  readonly latestTurnId?: string;
  readonly wsArtifacts?: readonly StoredArtifact[];
}): string[] {
  const all = opts.wsArtifacts ?? opts.artifactRepo.listByWorkspace(opts.workspaceId);
  if (opts.latestTurnId) {
    const turnScoped = selectTurnScopedArtifacts(
      opts.artifactRepo,
      opts.workspaceId,
      opts.sessionId,
      opts.latestTurnId,
      all,
    );
    if (turnScoped.length > 0) {
      return turnScoped.slice(0, 8).map((a) => a.id);
    }
  }
  const sessionArtifacts = all.filter((a) => a.sessionId === opts.sessionId);
  const docs = sortByNewest(
    sessionArtifacts.filter((a) => a.kind === 'markdown' || a.kind === 'html'),
  );
  if (docs.length > 0) {
    return docs.slice(0, 5).map((a) => a.id);
  }
  return sortByNewest(sessionArtifacts).slice(0, 3).map((a) => a.id);
}

export function collectVerifiedArtifacts(
  artifactRepo: ArtifactRepo,
  workspaceId: string,
  sessionId: string | undefined,
  explicitIds: readonly string[],
  wsArtifacts?: readonly StoredArtifact[],
): StoredArtifact[] {
  if (!sessionId || explicitIds.length > 0) {
    return collectExplicitVerifiedArtifacts(artifactRepo, workspaceId, explicitIds, wsArtifacts);
  }
  return [];
}

export async function resolveHandoffArtifacts(
  opts: ResolveHandoffArtifactsOpts,
): Promise<StoredArtifact[]> {
  const seenPaths = new Set<string>();
  const uniquePaths: string[] = [];
  for (const raw of opts.artifactPaths ?? []) {
    const trimmed = raw.trim();
    if (!trimmed || seenPaths.has(trimmed)) continue;
    seenPaths.add(trimmed);
    uniquePaths.push(trimmed);
  }

  const registeredIds: string[] = [];
  for (const filePath of uniquePaths) {
    if (!opts.sessionId) {
      throw new AppError(
        409,
        'WORKFLOW_INVALID_STATE',
        'Cannot register handoff artifactPaths without an active node session',
      );
    }
    const meta = await opts.artifactService.registerFromFile({
      workspaceId: opts.workspaceId,
      sessionId: opts.sessionId,
      turnId: opts.turnId,
      filePath,
    });
    registeredIds.push(meta.id);
  }

  const wsArtifacts = opts.artifactRepo.listByWorkspace(opts.workspaceId);
  const explicitIds = mergeUniqueIds(registeredIds, opts.artifactIds ?? []);
  if (explicitIds.length > 0) {
    return collectExplicitVerifiedArtifacts(
      opts.artifactRepo,
      opts.workspaceId,
      explicitIds,
      wsArtifacts,
    );
  }
  if (opts.sessionId && opts.turnId) {
    return selectTurnScopedArtifacts(
      opts.artifactRepo,
      opts.workspaceId,
      opts.sessionId,
      opts.turnId,
      wsArtifacts,
    );
  }
  return [];
}
