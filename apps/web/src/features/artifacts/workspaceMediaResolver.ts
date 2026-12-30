import type {
  ArtifactMeta,
  ResolveWorkspaceMediaRef,
  ResolveWorkspaceMediaRequest,
  ResolveWorkspaceMediaResponse,
  TurnArtifactBinding,
} from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

export type UnresolvedScope = 'readonly' | 'full';

export interface WorkspaceMediaSnapshot {
  readonly aliases: ReadonlyMap<string, string>;
  readonly unresolved: ReadonlyMap<string, UnresolvedScope>;
  readonly checkedTurnTargets: ReadonlySet<string>;
}

export const EMPTY_WORKSPACE_MEDIA_SNAPSHOT: WorkspaceMediaSnapshot = {
  aliases: new Map(),
  unresolved: new Map(),
  checkedTurnTargets: new Set(),
};

const MAX_RAW_TARGET_LENGTH = 2048;
const MAX_LABEL_LENGTH = 300;
const DEFAULT_BATCH_DELAY_MS = 80;
const DEFAULT_MAX_BATCH_SIZE = 50;
const DEFAULT_MAX_NEGATIVE_ENTRIES = 500;
const DEFAULT_MAX_CHECKED_TURN_TARGETS = 1000;

interface PendingRef {
  readonly rawTarget: string;
  readonly turnId?: string;
  label?: string;
  readOnly: boolean;
}

interface WorkspaceEntry {
  readonly aliases: Map<string, string>;
  readonly unresolved: Map<string, UnresolvedScope>;
  readonly checkedTurnTargets: Set<string>;
  readonly inFlight: Map<string, boolean>;
  readonly pending: Map<string, PendingRef>;
  readonly listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  snapshot: WorkspaceMediaSnapshot;
}

export interface WorkspaceMediaResolverOptions {
  readonly fetchBatch: (
    workspaceId: string,
    input: ResolveWorkspaceMediaRequest,
  ) => Promise<ResolveWorkspaceMediaResponse>;
  readonly onResolvedBatch: (
    workspaceId: string,
    artifacts: readonly ArtifactMeta[],
    turnBindings: readonly TurnArtifactBinding[],
  ) => void;
  readonly batchDelayMs?: number;
  readonly maxBatchSize?: number;
  readonly maxNegativeEntries?: number;
  readonly maxCheckedTurnTargets?: number;
}

export function makeTurnTargetKey(turnId: string, rawTarget: string): string {
  return `${turnId}\0${rawTarget}`;
}

export function isTurnTargetChecked(
  snapshot: WorkspaceMediaSnapshot,
  turnId: string,
  rawTarget: string,
): boolean {
  return snapshot.checkedTurnTargets.has(makeTurnTargetKey(turnId, rawTarget));
}

function makeScopedPendingKey(turnId: string | undefined, rawTarget: string): string {
  return turnId ? makeTurnTargetKey(turnId, rawTarget) : `\0${rawTarget}`;
}

/**
 * Checks whether a trimmed target is cached as unresolved for the requested access mode.
 * A target that only missed under `readOnly` can be retried when writable (`readOnly=false`).
 */
export function isTargetUnresolved(
  snapshot: WorkspaceMediaSnapshot,
  rawTarget: string,
  readOnly: boolean,
): boolean {
  const scope = snapshot.unresolved.get(rawTarget);
  if (!scope) return false;
  return readOnly ? true : scope === 'full';
}

function cleanLabel(label: string | undefined): string | undefined {
  const trimmed = label?.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_LABEL_LENGTH);
}

/**
 * Debounced per-workspace media target resolver with chunking, in-flight deduplication,
 * turn-scoped binding checks, and bounded FIFO negative caching for missing/disallowed refs.
 */
export class WorkspaceMediaResolver {
  private readonly entries = new Map<string, WorkspaceEntry>();
  private readonly batchDelayMs: number;
  private readonly maxBatchSize: number;
  private readonly maxNegativeEntries: number;
  private readonly maxCheckedTurnTargets: number;

  constructor(private readonly options: WorkspaceMediaResolverOptions) {
    this.batchDelayMs = options.batchDelayMs ?? DEFAULT_BATCH_DELAY_MS;
    this.maxBatchSize = options.maxBatchSize ?? DEFAULT_MAX_BATCH_SIZE;
    this.maxNegativeEntries = options.maxNegativeEntries ?? DEFAULT_MAX_NEGATIVE_ENTRIES;
    this.maxCheckedTurnTargets = options.maxCheckedTurnTargets ?? DEFAULT_MAX_CHECKED_TURN_TARGETS;
  }

  subscribe = (workspaceId: string, listener: () => void): (() => void) => {
    const entry = this.getOrCreateEntry(workspaceId);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
    };
  };

  getSnapshot = (workspaceId: string): WorkspaceMediaSnapshot => {
    return this.entries.get(workspaceId)?.snapshot ?? EMPTY_WORKSPACE_MEDIA_SNAPSHOT;
  };

  enqueue = (
    workspaceId: string,
    rawTarget: string,
    label: string | undefined,
    readOnly: boolean,
    turnId?: string,
  ): void => {
    const key = rawTarget.trim();
    if (!workspaceId || !key) return;

    const entry = this.getOrCreateEntry(workspaceId);
    if (turnId) {
      if (entry.checkedTurnTargets.has(makeTurnTargetKey(turnId, key))) return;
      if (readOnly && (entry.aliases.has(key) || isTargetUnresolved(entry.snapshot, key, true))) {
        return;
      }
    } else {
      if (entry.aliases.has(key)) return;
      if (isTargetUnresolved(entry.snapshot, key, readOnly)) return;
    }

    if (key.length > MAX_RAW_TARGET_LENGTH) {
      let dirty = this.recordUnresolved(entry, key, readOnly ? 'readonly' : 'full');
      if (turnId && this.recordCheckedTurnTarget(entry, turnId, key)) {
        dirty = true;
      }
      if (dirty) {
        this.rebuildSnapshot(entry);
        queueMicrotask(() => {
          if (this.entries.get(workspaceId) === entry) {
            this.notifyListeners(entry);
          }
        });
      }
      return;
    }

    const entryKey = makeScopedPendingKey(turnId, key);
    const activeInFlight = entry.inFlight.get(entryKey);
    if (activeInFlight === false || (activeInFlight === true && readOnly)) {
      return;
    }

    const normalizedLabel = cleanLabel(label);
    const existingPending = entry.pending.get(entryKey);
    if (existingPending) {
      if (!readOnly) existingPending.readOnly = false;
      if (normalizedLabel && !existingPending.label) existingPending.label = normalizedLabel;
    } else {
      entry.pending.set(entryKey, { rawTarget: key, turnId, label: normalizedLabel, readOnly });
    }

    if (entry.timer === null) {
      entry.timer = setTimeout(() => {
        void this.flushWorkspace(workspaceId);
      }, this.batchDelayMs);
    }
  };

  clearWorkspace = (workspaceId: string): void => {
    const entry = this.entries.get(workspaceId);
    if (!entry) return;
    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    entry.pending.clear();
    entry.listeners.clear();
    this.entries.delete(workspaceId);
  };

  private getOrCreateEntry(workspaceId: string): WorkspaceEntry {
    let entry = this.entries.get(workspaceId);
    if (!entry) {
      entry = {
        aliases: new Map(),
        unresolved: new Map(),
        checkedTurnTargets: new Set(),
        inFlight: new Map(),
        pending: new Map(),
        listeners: new Set(),
        timer: null,
        snapshot: EMPTY_WORKSPACE_MEDIA_SNAPSHOT,
      };
      this.entries.set(workspaceId, entry);
    }
    return entry;
  }

  private async flushWorkspace(workspaceId: string): Promise<void> {
    const entry = this.entries.get(workspaceId);
    if (!entry) return;

    if (entry.timer !== null) {
      clearTimeout(entry.timer);
      entry.timer = null;
    }
    if (entry.pending.size === 0) return;

    const groups = new Map<
      string,
      {
        readonly readOnly: boolean;
        readonly turnId?: string;
        readonly refs: ResolveWorkspaceMediaRef[];
      }
    >();
    for (const item of entry.pending.values()) {
      const groupKey = `${item.readOnly ? 'ro' : 'rw'}\0${item.turnId ?? ''}`;
      let group = groups.get(groupKey);
      if (!group) {
        group = { readOnly: item.readOnly, turnId: item.turnId, refs: [] };
        groups.set(groupKey, group);
      }
      group.refs.push(
        item.label
          ? { rawTarget: item.rawTarget, label: item.label }
          : { rawTarget: item.rawTarget },
      );
    }
    entry.pending.clear();

    const tasks: Array<Promise<void>> = [];
    for (const group of groups.values()) {
      for (let i = 0; i < group.refs.length; i += this.maxBatchSize) {
        const chunk = group.refs.slice(i, i + this.maxBatchSize);
        tasks.push(this.flushChunk(workspaceId, entry, chunk, group.readOnly, group.turnId));
      }
    }
    await Promise.all(tasks);
  }

  private async flushChunk(
    workspaceId: string,
    entry: WorkspaceEntry,
    refs: readonly ResolveWorkspaceMediaRef[],
    readOnly: boolean,
    turnId?: string,
  ): Promise<void> {
    for (const ref of refs) {
      const entryKey = makeScopedPendingKey(turnId, ref.rawTarget);
      const cur = entry.inFlight.get(entryKey);
      if (cur !== false) {
        entry.inFlight.set(entryKey, readOnly);
      }
    }

    let snapshotDirty = false;
    try {
      const res = await this.options.fetchBatch(workspaceId, {
        refs: [...refs],
        ...(readOnly ? { readOnly: true } : {}),
        ...(turnId ? { turnId } : {}),
      });
      if (this.entries.get(workspaceId) !== entry) return;

      const uniqueArtifacts = new Map<string, ArtifactMeta>();
      for (const [rawTarget, art] of Object.entries(res.resolved)) {
        uniqueArtifacts.set(art.id, art);
        if (entry.aliases.get(rawTarget) !== art.id) {
          entry.aliases.set(rawTarget, art.id);
          snapshotDirty = true;
        }
        if (entry.unresolved.delete(rawTarget)) {
          snapshotDirty = true;
        }
      }

      const scope: UnresolvedScope = readOnly ? 'readonly' : 'full';
      const unresolvedTargets = new Set(res.unresolved);
      for (const ref of refs) {
        if (!(ref.rawTarget in res.resolved)) {
          unresolvedTargets.add(ref.rawTarget);
        }
      }
      for (const target of unresolvedTargets) {
        if (entry.aliases.has(target)) continue;
        if (this.recordUnresolved(entry, target, scope)) {
          snapshotDirty = true;
        }
      }

      if (turnId) {
        for (const ref of refs) {
          if (this.recordCheckedTurnTarget(entry, turnId, ref.rawTarget)) {
            snapshotDirty = true;
          }
        }
      }

      const turnBindings = res.turnBindings ?? [];
      if (uniqueArtifacts.size > 0 || turnBindings.length > 0) {
        this.options.onResolvedBatch(
          workspaceId,
          Array.from(uniqueArtifacts.values()),
          turnBindings,
        );
      }
    } catch {
      if (this.entries.get(workspaceId) !== entry) return;
      const scope: UnresolvedScope = readOnly ? 'readonly' : 'full';
      for (const ref of refs) {
        if (
          !entry.aliases.has(ref.rawTarget) &&
          this.recordUnresolved(entry, ref.rawTarget, scope)
        ) {
          snapshotDirty = true;
        }
        if (turnId && this.recordCheckedTurnTarget(entry, turnId, ref.rawTarget)) {
          snapshotDirty = true;
        }
      }
    } finally {
      for (const ref of refs) {
        const entryKey = makeScopedPendingKey(turnId, ref.rawTarget);
        if (entry.inFlight.get(entryKey) === readOnly) {
          entry.inFlight.delete(entryKey);
        }
      }
      if (this.entries.get(workspaceId) === entry && snapshotDirty) {
        this.rebuildSnapshot(entry);
        this.notifyListeners(entry);
      }
    }
  }

  private recordUnresolved(
    entry: WorkspaceEntry,
    rawTarget: string,
    scope: UnresolvedScope,
  ): boolean {
    const existing = entry.unresolved.get(rawTarget);
    if (existing === 'full' || existing === scope) {
      return false;
    }
    if (existing !== undefined) {
      entry.unresolved.delete(rawTarget);
    }
    entry.unresolved.set(rawTarget, scope);
    while (entry.unresolved.size > this.maxNegativeEntries) {
      const oldest = entry.unresolved.keys().next().value;
      if (oldest === undefined) break;
      entry.unresolved.delete(oldest);
    }
    return true;
  }

  private recordCheckedTurnTarget(
    entry: WorkspaceEntry,
    turnId: string,
    rawTarget: string,
  ): boolean {
    const scopedKey = makeTurnTargetKey(turnId, rawTarget);
    if (entry.checkedTurnTargets.has(scopedKey)) {
      return false;
    }
    entry.checkedTurnTargets.add(scopedKey);
    while (entry.checkedTurnTargets.size > this.maxCheckedTurnTargets) {
      const oldest = entry.checkedTurnTargets.values().next().value;
      if (oldest === undefined) break;
      entry.checkedTurnTargets.delete(oldest);
    }
    return true;
  }

  private rebuildSnapshot(entry: WorkspaceEntry): void {
    entry.snapshot = {
      aliases: new Map(entry.aliases),
      unresolved: new Map(entry.unresolved),
      checkedTurnTargets: new Set(entry.checkedTurnTargets),
    };
  }

  private notifyListeners(entry: WorkspaceEntry): void {
    for (const listener of entry.listeners) {
      listener();
    }
  }
}

export const workspaceMediaResolver = new WorkspaceMediaResolver({
  fetchBatch: (workspaceId, input) => daemonClient.resolveWorkspaceMedia(workspaceId, input),
  onResolvedBatch: (workspaceId, artifacts, turnBindings) => {
    useWorkbenchStore.getState().upsertArtifactsBatch(workspaceId, artifacts, turnBindings);
  },
});
