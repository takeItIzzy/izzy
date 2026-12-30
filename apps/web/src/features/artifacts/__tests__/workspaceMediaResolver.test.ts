import type {
  ArtifactMeta,
  ResolveWorkspaceMediaRequest,
  ResolveWorkspaceMediaResponse,
} from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTargetUnresolved, WorkspaceMediaResolver } from '../workspaceMediaResolver';

function makeArtifact(id: string, title: string): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    kind: 'image',
    title,
    mimeType: 'image/png',
    sizeBytes: 256,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 1000,
    updatedAt: 1000,
  };
}

describe('WorkspaceMediaResolver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('batches concurrent enqueues within 80ms into one request and notifies subscribers', async () => {
    const fetchBatch = vi.fn(
      async (
        _wsId: string,
        _input: ResolveWorkspaceMediaRequest,
      ): Promise<ResolveWorkspaceMediaResponse> => ({
        resolved: {
          'file:///tmp/a.png': makeArtifact('art_a', 'A'),
          'file:///tmp/b.png': makeArtifact('art_b', 'B'),
        },
        unresolved: [],
      }),
    );
    const onResolvedBatch = vi.fn();

    const resolver = new WorkspaceMediaResolver({ fetchBatch, onResolvedBatch });
    const listener = vi.fn();
    const unsub = resolver.subscribe('ws_1', listener);

    resolver.enqueue('ws_1', 'file:///tmp/a.png', 'A', false);
    resolver.enqueue('ws_1', 'file:///tmp/b.png', 'B', false);
    resolver.enqueue('ws_1', 'file:///tmp/a.png', 'A', false);

    expect(fetchBatch).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(80);

    expect(fetchBatch).toHaveBeenCalledTimes(1);
    expect(fetchBatch).toHaveBeenCalledWith('ws_1', {
      refs: [
        { rawTarget: 'file:///tmp/a.png', label: 'A' },
        { rawTarget: 'file:///tmp/b.png', label: 'B' },
      ],
    });
    expect(onResolvedBatch).toHaveBeenCalledTimes(1);
    expect(onResolvedBatch.mock.calls[0]?.[1]).toHaveLength(2);
    expect(listener).toHaveBeenCalledTimes(1);

    const snapshot = resolver.getSnapshot('ws_1');
    expect(snapshot.aliases.get('file:///tmp/a.png')).toBe('art_a');
    expect(snapshot.aliases.get('file:///tmp/b.png')).toBe('art_b');

    // Re-enqueuing resolved targets does not trigger additional fetches.
    resolver.enqueue('ws_1', 'file:///tmp/a.png', 'A', false);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(1);

    unsub();
  });

  it('splits batches larger than maxBatchSize into <= 50-item chunks', async () => {
    const fetchBatch = vi.fn(
      async (
        _wsId: string,
        input: ResolveWorkspaceMediaRequest,
      ): Promise<ResolveWorkspaceMediaResponse> => {
        const resolved: Record<string, ArtifactMeta> = {};
        for (const ref of input.refs) {
          resolved[ref.rawTarget] = makeArtifact(`art_${ref.rawTarget}`, ref.rawTarget);
        }
        return { resolved, unresolved: [] };
      },
    );
    const onResolvedBatch = vi.fn();
    const resolver = new WorkspaceMediaResolver({ fetchBatch, onResolvedBatch });

    for (let i = 0; i < 65; i++) {
      resolver.enqueue('ws_1', `/tmp/shot-${i}.png`, undefined, false);
    }

    await vi.advanceTimersByTimeAsync(80);

    expect(fetchBatch).toHaveBeenCalledTimes(2);
    expect(fetchBatch.mock.calls[0]?.[1].refs).toHaveLength(50);
    expect(fetchBatch.mock.calls[1]?.[1].refs).toHaveLength(15);
  });

  it('caches unresolved misses with FIFO eviction and separates readOnly misses from writable retries', async () => {
    let callIdx = 0;
    const fetchBatch = vi.fn(
      async (
        _wsId: string,
        input: ResolveWorkspaceMediaRequest,
      ): Promise<ResolveWorkspaceMediaResponse> => {
        callIdx += 1;
        if (callIdx === 2 && !input.readOnly) {
          return {
            resolved: { '/tmp/m1.png': makeArtifact('art_m1', 'm1.png') },
            unresolved: [],
          };
        }
        return {
          resolved: {},
          unresolved: input.refs.map((r) => r.rawTarget),
        };
      },
    );
    const resolver = new WorkspaceMediaResolver({
      fetchBatch,
      onResolvedBatch: vi.fn(),
      maxNegativeEntries: 3,
    });

    // 1. readOnly miss populates unresolved('readonly')
    resolver.enqueue('ws_1', '/tmp/m1.png', undefined, true);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(1);
    expect(isTargetUnresolved(resolver.getSnapshot('ws_1'), '/tmp/m1.png', true)).toBe(true);
    expect(isTargetUnresolved(resolver.getSnapshot('ws_1'), '/tmp/m1.png', false)).toBe(false);

    // Repeating in readOnly is skipped
    resolver.enqueue('ws_1', '/tmp/m1.png', undefined, true);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(1);

    // Upgrading to writable retries and succeeds
    resolver.enqueue('ws_1', '/tmp/m1.png', undefined, false);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(2);
    expect(resolver.getSnapshot('ws_1').aliases.get('/tmp/m1.png')).toBe('art_m1');

    // 2. Bounded FIFO negative cache evicts oldest when exceeding maxNegativeEntries=3
    resolver.enqueue('ws_1', '/tmp/miss1.png', undefined, false);
    resolver.enqueue('ws_1', '/tmp/miss2.png', undefined, false);
    resolver.enqueue('ws_1', '/tmp/miss3.png', undefined, false);
    resolver.enqueue('ws_1', '/tmp/miss4.png', undefined, false);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(3);

    const snapshot = resolver.getSnapshot('ws_1');
    expect(snapshot.unresolved.size).toBe(3);
    expect(snapshot.unresolved.has('/tmp/miss1.png')).toBe(false);
    expect(snapshot.unresolved.has('/tmp/miss4.png')).toBe(true);
  });

  it('records failed network requests as unresolved instead of looping indefinitely', async () => {
    const fetchBatch = vi.fn(async () => {
      throw new Error('daemon unavailable');
    });
    const listener = vi.fn();
    const resolver = new WorkspaceMediaResolver({ fetchBatch, onResolvedBatch: vi.fn() });
    resolver.subscribe('ws_1', listener);

    resolver.enqueue('ws_1', '/tmp/broken.png', undefined, false);
    await vi.advanceTimersByTimeAsync(80);

    expect(fetchBatch).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isTargetUnresolved(resolver.getSnapshot('ws_1'), '/tmp/broken.png', false)).toBe(true);

    // Subsequent enqueue is suppressed by negative cache.
    resolver.enqueue('ws_1', '/tmp/broken.png', undefined, false);
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(1);
  });

  it('re-resolves the same target for a new turnId, forwards turnBindings, and deduplicates within a turnId', async () => {
    let call = 0;
    const fetchBatch = vi.fn(
      async (
        _wsId: string,
        input: ResolveWorkspaceMediaRequest,
      ): Promise<ResolveWorkspaceMediaResponse> => {
        call += 1;
        const art = makeArtifact('art_shared', 'shot.png');
        const versionId = `av_${call}`;
        const version = {
          id: versionId,
          artifactId: art.id,
          versionNum: call,
          mimeType: 'image/png',
          sizeBytes: 256 * call,
          rawUrl: `/api/artifacts/${art.id}/versions/${versionId}/raw`,
          createdAt: 1000 * call,
        };
        return {
          resolved: {
            'file:///tmp/shot.png': { ...art, rawUrl: version.rawUrl, latestVersionId: versionId },
          },
          unresolved: [],
          turnBindings: input.turnId ? [{ turnId: input.turnId, artifactId: art.id, version }] : [],
        };
      },
    );
    const onResolvedBatch = vi.fn();
    const resolver = new WorkspaceMediaResolver({ fetchBatch, onResolvedBatch });

    resolver.enqueue('ws_1', 'file:///tmp/shot.png', 'Shot', false, 'trn_1');
    resolver.enqueue('ws_1', 'file:///tmp/shot.png', 'Shot', false, 'trn_1');
    await vi.advanceTimersByTimeAsync(80);

    expect(fetchBatch).toHaveBeenCalledTimes(1);
    expect(fetchBatch).toHaveBeenCalledWith('ws_1', {
      refs: [{ rawTarget: 'file:///tmp/shot.png', label: 'Shot' }],
      turnId: 'trn_1',
    });
    expect(onResolvedBatch.mock.calls[0]?.[2]?.[0]?.version.id).toBe('av_1');

    // Repeating for the same turnId is deduplicated.
    resolver.enqueue('ws_1', 'file:///tmp/shot.png', 'Shot', false, 'trn_1');
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(1);

    // Enqueuing the same rawTarget under a new turnId re-resolves and forwards turnId + turnBindings.
    resolver.enqueue('ws_1', 'file:///tmp/shot.png', 'Shot', false, 'trn_2');
    await vi.advanceTimersByTimeAsync(80);
    expect(fetchBatch).toHaveBeenCalledTimes(2);
    expect(fetchBatch.mock.calls[1]?.[1]).toEqual({
      refs: [{ rawTarget: 'file:///tmp/shot.png', label: 'Shot' }],
      turnId: 'trn_2',
    });
    expect(onResolvedBatch.mock.calls[1]?.[2]?.[0]?.turnId).toBe('trn_2');
    expect(onResolvedBatch.mock.calls[1]?.[2]?.[0]?.version.id).toBe('av_2');
  });
});
