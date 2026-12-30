import type {
  ArtifactCanvasLayoutUpdateItem,
  ArtifactMeta,
  ArtifactVersionMeta,
  ServerWsEvent,
  TurnArtifactBinding,
} from '@izzy/shared';
import { cacheArtifactContentWithLru } from './turnLruCache';

export interface NormalizedArtifactState {
  artifactsById: Record<string, ArtifactMeta>;
  artifactIdsByWorkspace: Record<string, string[]>;
  artifactContentById: Record<string, string>;
  artifactContentOrder: string[];
  turnArtifactVersionsByTurn: Record<string, Record<string, ArtifactVersionMeta>>;
}

export const INITIAL_ARTIFACT_STATE: NormalizedArtifactState = {
  artifactsById: {},
  artifactIdsByWorkspace: {},
  artifactContentById: {},
  artifactContentOrder: [],
  turnArtifactVersionsByTurn: {},
};

function isArtifactContentStale(prev: ArtifactMeta | undefined, next: ArtifactMeta): boolean {
  if (!prev) return false;
  return prev.updatedAt !== next.updatedAt || prev.latestVersionId !== next.latestVersionId;
}

function evictStaleArtifactContent<T extends NormalizedArtifactState>(
  state: T,
  staleIds: readonly string[],
): Pick<NormalizedArtifactState, 'artifactContentById' | 'artifactContentOrder'> {
  if (staleIds.length === 0) {
    return {
      artifactContentById: state.artifactContentById,
      artifactContentOrder: state.artifactContentOrder,
    };
  }
  const staleSet = new Set<string>();
  for (const id of staleIds) {
    if (id in state.artifactContentById) {
      staleSet.add(id);
    }
  }
  if (staleSet.size === 0) {
    return {
      artifactContentById: state.artifactContentById,
      artifactContentOrder: state.artifactContentOrder,
    };
  }
  const nextContent = { ...state.artifactContentById };
  for (const id of staleSet) {
    delete nextContent[id];
  }
  return {
    artifactContentById: nextContent,
    artifactContentOrder: state.artifactContentOrder.filter((id) => !staleSet.has(id)),
  };
}

function applyTurnBindings(
  prev: Record<string, Record<string, ArtifactVersionMeta>>,
  bindings: readonly TurnArtifactBinding[] | undefined,
): Record<string, Record<string, ArtifactVersionMeta>> {
  if (!bindings || bindings.length === 0) return prev;
  let next = prev;
  for (const binding of bindings) {
    const existingVer = next[binding.turnId]?.[binding.artifactId];
    if (
      existingVer &&
      existingVer.id === binding.version.id &&
      existingVer.rawUrl === binding.version.rawUrl &&
      existingVer.sizeBytes === binding.version.sizeBytes
    ) {
      continue;
    }
    if (next === prev) {
      next = { ...prev };
    }
    next[binding.turnId] = {
      ...next[binding.turnId],
      [binding.artifactId]: binding.version,
    };
  }
  return next;
}

export function reduceBootstrapArtifacts(
  prev: NormalizedArtifactState,
  workspaceIds: readonly string[],
  artifacts: readonly ArtifactMeta[],
): Pick<
  NormalizedArtifactState,
  'artifactsById' | 'artifactIdsByWorkspace' | 'artifactContentById' | 'artifactContentOrder'
> {
  const artifactsById: Record<string, ArtifactMeta> = {};
  const artifactIdsByWorkspace: Record<string, string[]> = {};
  for (const wsId of workspaceIds) {
    artifactIdsByWorkspace[wsId] = [];
  }
  const staleIds: string[] = [];
  for (const art of artifacts) {
    if (isArtifactContentStale(prev.artifactsById[art.id], art)) {
      staleIds.push(art.id);
    }
    artifactsById[art.id] = art;
    const bucket = artifactIdsByWorkspace[art.workspaceId];
    if (bucket) {
      bucket.push(art.id);
    } else {
      artifactIdsByWorkspace[art.workspaceId] = [art.id];
    }
  }
  for (const prevId of Object.keys(prev.artifactsById)) {
    if (!(prevId in artifactsById)) {
      staleIds.push(prevId);
    }
  }
  if (staleIds.length === 0) {
    return {
      artifactsById,
      artifactIdsByWorkspace,
      artifactContentById: prev.artifactContentById,
      artifactContentOrder: prev.artifactContentOrder,
    };
  }
  const staleIdSet = new Set(staleIds);
  let nextContentById = prev.artifactContentById;
  let changed = false;
  for (const key of Object.keys(prev.artifactContentById)) {
    const colonIdx = key.indexOf(':');
    const baseArtId = colonIdx === -1 ? key : key.slice(0, colonIdx);
    if (staleIdSet.has(baseArtId)) {
      if (!changed) {
        nextContentById = { ...prev.artifactContentById };
        changed = true;
      }
      delete nextContentById[key];
    }
  }
  return {
    artifactsById,
    artifactIdsByWorkspace,
    artifactContentById: nextContentById,
    artifactContentOrder: changed
      ? prev.artifactContentOrder.filter((key) => key in nextContentById)
      : prev.artifactContentOrder,
  };
}

export function upsertWorkspaceArtifacts<T extends NormalizedArtifactState>(
  state: T,
  workspaceId: string,
  artifacts: readonly ArtifactMeta[],
  turnBindings?: readonly TurnArtifactBinding[],
): T {
  const nextMap = { ...state.artifactsById };
  const ids: string[] = [];
  const staleIds: string[] = [];
  for (const art of artifacts) {
    if (isArtifactContentStale(state.artifactsById[art.id], art)) {
      staleIds.push(art.id);
    }
    nextMap[art.id] = art;
    ids.push(art.id);
  }
  const contentState = evictStaleArtifactContent(state, staleIds);
  const turnArtifactVersionsByTurn = applyTurnBindings(
    state.turnArtifactVersionsByTurn,
    turnBindings,
  );
  return {
    ...state,
    artifactsById: nextMap,
    artifactIdsByWorkspace: {
      ...state.artifactIdsByWorkspace,
      [workspaceId]: ids,
    },
    ...contentState,
    turnArtifactVersionsByTurn,
  };
}

export function reduceUpsertArtifactsBatch<T extends NormalizedArtifactState>(
  state: T,
  workspaceId: string,
  artifacts: readonly ArtifactMeta[],
  turnBindings?: readonly TurnArtifactBinding[],
): T {
  if (artifacts.length === 0 && (!turnBindings || turnBindings.length === 0)) {
    return state;
  }

  const nextMap = artifacts.length > 0 ? { ...state.artifactsById } : state.artifactsById;
  const prevIds = state.artifactIdsByWorkspace[workspaceId] ?? [];
  const existingIds = new Set(prevIds);
  const appendedNewIds: string[] = [];
  const staleIds: string[] = [];

  for (const art of artifacts) {
    if (isArtifactContentStale(state.artifactsById[art.id], art)) {
      staleIds.push(art.id);
    }
    nextMap[art.id] = art;
    if (!existingIds.has(art.id)) {
      existingIds.add(art.id);
      appendedNewIds.push(art.id);
    }
  }

  const nextIds = appendedNewIds.length > 0 ? [...appendedNewIds, ...prevIds] : prevIds;
  const contentState = evictStaleArtifactContent(state, staleIds);
  const turnArtifactVersionsByTurn = applyTurnBindings(
    state.turnArtifactVersionsByTurn,
    turnBindings,
  );
  return {
    ...state,
    artifactsById: nextMap,
    artifactIdsByWorkspace:
      artifacts.length > 0
        ? { ...state.artifactIdsByWorkspace, [workspaceId]: nextIds }
        : state.artifactIdsByWorkspace,
    ...contentState,
    turnArtifactVersionsByTurn,
  };
}

export function reduceArtifactContent<T extends NormalizedArtifactState>(
  state: T,
  cacheKey: string,
  content: string,
): T {
  const cached = cacheArtifactContentWithLru(
    state.artifactContentById,
    state.artifactContentOrder,
    cacheKey,
    content,
  );
  return {
    ...state,
    artifactContentById: cached.contentById,
    artifactContentOrder: cached.order,
  };
}

export function reduceArtifactUpsertedEvent<T extends NormalizedArtifactState>(
  state: T,
  event: Extract<ServerWsEvent, { type: 'artifact_upserted' }>,
): T {
  const art = event.artifact;
  const prevIds = state.artifactIdsByWorkspace[art.workspaceId] ?? [];
  const nextIds = prevIds.includes(art.id) ? prevIds : [art.id, ...prevIds];
  const staleIds = isArtifactContentStale(state.artifactsById[art.id], art) ? [art.id] : [];
  const contentState = evictStaleArtifactContent(state, staleIds);
  const turnArtifactVersionsByTurn = applyTurnBindings(
    state.turnArtifactVersionsByTurn,
    event.turnBinding ? [event.turnBinding] : undefined,
  );
  return {
    ...state,
    artifactsById: { ...state.artifactsById, [art.id]: art },
    artifactIdsByWorkspace: { ...state.artifactIdsByWorkspace, [art.workspaceId]: nextIds },
    ...contentState,
    turnArtifactVersionsByTurn,
  };
}

export function reduceArtifactTurnBoundEvent<T extends NormalizedArtifactState>(
  state: T,
  event: Extract<ServerWsEvent, { type: 'artifact_turn_bound' }>,
): T {
  const nextBindings = applyTurnBindings(state.turnArtifactVersionsByTurn, [event.binding]);
  if (nextBindings === state.turnArtifactVersionsByTurn) {
    return state;
  }
  return {
    ...state,
    turnArtifactVersionsByTurn: nextBindings,
  };
}

export function reduceArtifactsLayoutUpdated<T extends NormalizedArtifactState>(
  state: T,
  artifacts: readonly ArtifactMeta[],
): T {
  if (artifacts.length === 0) return state;
  let nextMap: Record<string, ArtifactMeta> | null = null;
  for (const art of artifacts) {
    if (!state.artifactsById[art.id]) continue;
    if (!nextMap) nextMap = { ...state.artifactsById };
    nextMap[art.id] = art;
  }
  return nextMap ? { ...state, artifactsById: nextMap } : state;
}

export function reduceOptimisticArtifactsCanvasLayout<T extends NormalizedArtifactState>(
  state: T,
  updates: readonly ArtifactCanvasLayoutUpdateItem[],
): T {
  if (updates.length === 0) return state;
  let nextMap: Record<string, ArtifactMeta> | null = null;
  for (const { artifactId, layout } of updates) {
    const existing = state.artifactsById[artifactId];
    if (!existing) continue;
    if (!nextMap) nextMap = { ...state.artifactsById };
    nextMap[artifactId] = { ...existing, canvasLayout: layout };
  }
  return nextMap ? { ...state, artifactsById: nextMap } : state;
}

export function pruneWorkspaceArtifactState(
  state: NormalizedArtifactState,
  workspaceId: string,
  removedTurnIds: ReadonlySet<string>,
): NormalizedArtifactState {
  const nextArtifactIdsByWs = { ...state.artifactIdsByWorkspace };
  const removedArtifactIds = nextArtifactIdsByWs[workspaceId] ?? [];
  delete nextArtifactIdsByWs[workspaceId];
  const removedArtifactIdSet = new Set(removedArtifactIds);

  const nextArtifactsById = { ...state.artifactsById };
  for (const artId of removedArtifactIds) {
    delete nextArtifactsById[artId];
  }

  let nextContentById = state.artifactContentById;
  let contentChanged = false;
  for (const key of Object.keys(state.artifactContentById)) {
    const colonIdx = key.indexOf(':');
    const baseArtId = colonIdx === -1 ? key : key.slice(0, colonIdx);
    if (removedArtifactIdSet.has(baseArtId)) {
      if (!contentChanged) {
        nextContentById = { ...state.artifactContentById };
        contentChanged = true;
      }
      delete nextContentById[key];
    }
  }
  const nextContentOrder = contentChanged
    ? state.artifactContentOrder.filter((key) => key in nextContentById)
    : state.artifactContentOrder;

  let nextBindings = state.turnArtifactVersionsByTurn;
  let bindingsChanged = false;
  for (const [turnId, byArt] of Object.entries(state.turnArtifactVersionsByTurn)) {
    if (removedTurnIds.has(turnId)) {
      if (!bindingsChanged) {
        nextBindings = { ...state.turnArtifactVersionsByTurn };
        bindingsChanged = true;
      }
      delete nextBindings[turnId];
      continue;
    }
    if (removedArtifactIdSet.size === 0) continue;
    let nextByArt: Record<string, ArtifactVersionMeta> | null = null;
    for (const artId of Object.keys(byArt)) {
      if (removedArtifactIdSet.has(artId)) {
        if (!nextByArt) nextByArt = { ...byArt };
        delete nextByArt[artId];
      }
    }
    if (nextByArt) {
      if (!bindingsChanged) {
        nextBindings = { ...state.turnArtifactVersionsByTurn };
        bindingsChanged = true;
      }
      if (Object.keys(nextByArt).length > 0) {
        nextBindings[turnId] = nextByArt;
      } else {
        delete nextBindings[turnId];
      }
    }
  }

  return {
    artifactsById: nextArtifactsById,
    artifactIdsByWorkspace: nextArtifactIdsByWs,
    artifactContentById: nextContentById,
    artifactContentOrder: nextContentOrder,
    turnArtifactVersionsByTurn: nextBindings,
  };
}
