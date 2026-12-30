import type { Turn } from '@izzy/shared';

export const MAX_CACHED_SESSIONS = 16;
export const MAX_CACHED_ARTIFACT_CONTENTS = 20;

export function touchLruKey(order: readonly string[], key: string): string[] {
  return [...order.filter((k) => k !== key), key];
}

export function enforceTurnLru(
  turnsBySession: Record<string, Turn[]>,
  hasMoreBySession: Record<string, boolean>,
  lruOrder: readonly string[],
  pinnedSessionIds: ReadonlySet<string>,
  maxSessions = MAX_CACHED_SESSIONS,
): {
  turnsBySession: Record<string, Turn[]>;
  hasMoreBySession: Record<string, boolean>;
  lruOrder: string[];
} {
  if (lruOrder.length <= maxSessions) {
    return {
      turnsBySession,
      hasMoreBySession,
      lruOrder: [...lruOrder],
    };
  }

  const nextTurns = { ...turnsBySession };
  const nextHasMore = { ...hasMoreBySession };
  const remaining: string[] = [];
  let toDrop = lruOrder.length - maxSessions;

  for (const sessionId of lruOrder) {
    if (toDrop > 0 && !pinnedSessionIds.has(sessionId)) {
      delete nextTurns[sessionId];
      delete nextHasMore[sessionId];
      toDrop--;
    } else {
      remaining.push(sessionId);
    }
  }

  return {
    turnsBySession: nextTurns,
    hasMoreBySession: nextHasMore,
    lruOrder: remaining,
  };
}

export function cacheArtifactContentWithLru(
  contentById: Record<string, string>,
  order: readonly string[],
  artifactId: string,
  content: string,
  maxEntries = MAX_CACHED_ARTIFACT_CONTENTS,
): { contentById: Record<string, string>; order: string[] } {
  const nextMap = { ...contentById, [artifactId]: content };
  const nextOrder = touchLruKey(order, artifactId);
  while (nextOrder.length > maxEntries) {
    const oldest = nextOrder.shift();
    if (oldest !== undefined) {
      delete nextMap[oldest];
    }
  }
  return { contentById: nextMap, order: nextOrder };
}
