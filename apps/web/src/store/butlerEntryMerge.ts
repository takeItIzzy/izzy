import type {
  ButlerActivityStep,
  ButlerBubble,
  ButlerConfirmation,
  ButlerEntityRef,
  ButlerEntry,
} from '@izzy/shared';

export function isRenderableButlerEntry(entry: ButlerEntry): boolean {
  if (entry.role === 'user' || entry.status === 'running') return true;
  return (
    entry.bubbles.some((b) => b.text.trim().length > 0) ||
    entry.steps.length > 0 ||
    entry.confirmations.length > 0 ||
    entry.entityRefs.length > 0 ||
    Boolean(entry.errorMessage)
  );
}

export function countEntryPendingConfirmations(entry: ButlerEntry | undefined): number {
  if (!entry || entry.role !== 'assistant') return 0;
  let count = 0;
  for (const c of entry.confirmations) {
    if (c.status === 'pending') count += 1;
  }
  return count;
}

export function countPendingConfirmations(entriesById: Record<string, ButlerEntry>): number {
  let count = 0;
  for (const entry of Object.values(entriesById)) {
    count += countEntryPendingConfirmations(entry);
  }
  return count;
}

export function entryHasVisibleContent(entry: ButlerEntry): boolean {
  if (entry.role !== 'assistant') return false;
  return (
    entry.bubbles.some((b) => b.text.trim().length > 0) ||
    entry.confirmations.some((c) => c.status === 'pending')
  );
}

export function findFirstUnreadEntryId(
  entryOrder: readonly string[],
  entriesById: Readonly<Record<string, ButlerEntry>>,
  afterSeq: number,
): string | null {
  for (const id of entryOrder) {
    const entry = entriesById[id];
    if (!entry || entry.role !== 'assistant' || entry.seq <= afterSeq) continue;
    if (entryHasVisibleContent(entry) || Boolean(entry.errorMessage)) {
      return entry.id;
    }
  }
  return null;
}

function mergeBubbles(
  existing: readonly ButlerBubble[],
  incoming: readonly ButlerBubble[],
): ButlerBubble[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) return [...incoming];
  const incomingById = new Map(incoming.map((b) => [b.id, b]));
  const seen = new Set<string>();
  const merged: ButlerBubble[] = [];
  for (const prev of existing) {
    seen.add(prev.id);
    const next = incomingById.get(prev.id);
    merged.push(next && next.text.length > prev.text.length ? next : prev);
  }
  for (const next of incoming) {
    if (!seen.has(next.id)) merged.push(next);
  }
  return merged;
}

function mergeSteps(
  existing: readonly ButlerActivityStep[],
  incoming: readonly ButlerActivityStep[],
): ButlerActivityStep[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) return [...incoming];
  const incomingById = new Map(incoming.map((s) => [s.id, s]));
  const seen = new Set<string>();
  const merged: ButlerActivityStep[] = [];
  for (const prev of existing) {
    seen.add(prev.id);
    const next = incomingById.get(prev.id);
    if (!next) {
      merged.push(prev);
      continue;
    }
    const prevTerminal = prev.status !== 'running';
    const nextTerminal = next.status !== 'running';
    const winner = prevTerminal && !nextTerminal ? prev : next;
    const loser = winner === prev ? next : prev;
    const completedAt = winner.completedAt ?? loser.completedAt;
    merged.push({
      ...winner,
      ...(completedAt !== undefined ? { completedAt } : {}),
    });
  }
  for (const next of incoming) {
    if (!seen.has(next.id)) merged.push(next);
  }
  return merged;
}

function mergeEntityRefs(
  existing: readonly ButlerEntityRef[],
  incoming: readonly ButlerEntityRef[],
): ButlerEntityRef[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) return [...incoming];
  const incomingByKey = new Map(incoming.map((r) => [`${r.kind}:${r.id}`, r]));
  const seen = new Set<string>();
  const merged: ButlerEntityRef[] = [];
  for (const prev of existing) {
    const key = `${prev.kind}:${prev.id}`;
    seen.add(key);
    const next = incomingByKey.get(key);
    if (!next) {
      merged.push(prev);
      continue;
    }
    const workspaceId = prev.workspaceId ?? next.workspaceId;
    const artifactKind = prev.artifactKind ?? next.artifactKind;
    merged.push({
      ...prev,
      ...(workspaceId !== undefined ? { workspaceId } : {}),
      ...(artifactKind !== undefined ? { artifactKind } : {}),
    });
  }
  for (const next of incoming) {
    if (!seen.has(`${next.kind}:${next.id}`)) merged.push(next);
  }
  return merged;
}

function mergeConfirmations(
  existing: readonly ButlerConfirmation[],
  incoming: readonly ButlerConfirmation[],
): ButlerConfirmation[] {
  if (incoming.length === 0) return [...existing];
  if (existing.length === 0) return [...incoming];
  const incomingById = new Map(incoming.map((c) => [c.id, c]));
  const seen = new Set<string>();
  const merged: ButlerConfirmation[] = [];
  for (const prev of existing) {
    seen.add(prev.id);
    const next = incomingById.get(prev.id);
    if (!next) {
      merged.push(prev);
      continue;
    }
    const prevResolved = prev.status !== 'pending';
    const nextResolved = next.status !== 'pending';
    const winner = prevResolved && !nextResolved ? prev : next;
    const loser = winner === prev ? next : prev;
    const resolvedNote = winner.resolvedNote ?? loser.resolvedNote;
    const resolvedAt = winner.resolvedAt ?? loser.resolvedAt;
    merged.push({
      ...winner,
      ...(resolvedNote !== undefined ? { resolvedNote } : {}),
      ...(resolvedAt !== undefined ? { resolvedAt } : {}),
    });
  }
  for (const next of incoming) {
    if (!seen.has(next.id)) merged.push(next);
  }
  return merged;
}

export function mergeButlerEntryMonotonic(
  existing: ButlerEntry,
  incoming: ButlerEntry,
): ButlerEntry {
  if (existing.role !== 'assistant' || incoming.role !== 'assistant') {
    return incoming;
  }
  const status =
    existing.status !== 'running' && incoming.status === 'running'
      ? existing.status
      : incoming.status;
  const completedAt = existing.completedAt ?? incoming.completedAt;
  const errorMessage = incoming.errorMessage ?? existing.errorMessage;
  const liveStatus =
    status === 'running' ? (incoming.liveStatus ?? existing.liveStatus) : undefined;
  return {
    ...incoming,
    status,
    bubbles: mergeBubbles(existing.bubbles, incoming.bubbles),
    steps: mergeSteps(existing.steps, incoming.steps),
    entityRefs: mergeEntityRefs(existing.entityRefs, incoming.entityRefs),
    confirmations: mergeConfirmations(existing.confirmations, incoming.confirmations),
    ...(liveStatus !== undefined ? { liveStatus } : { liveStatus: undefined }),
    ...(completedAt !== undefined ? { completedAt } : { completedAt: undefined }),
    ...(errorMessage !== undefined ? { errorMessage } : { errorMessage: undefined }),
  };
}
