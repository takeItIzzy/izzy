import type {
  ArtifactMeta,
  BootstrapResponse,
  MediaCapabilities,
  PairedDevice,
  Workspace,
} from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_ENTITIES_STATE, reduceBootstrap } from '../entitiesSlice';

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeWorkspace(id: string): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `WS ${id}`,
    kind: 'scratch',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeArtifact(
  overrides: Partial<ArtifactMeta> & { id: string; workspaceId: string },
): ArtifactMeta {
  return {
    sessionId: `ses_${overrides.workspaceId}`,
    kind: 'markdown',
    title: `${overrides.id}.md`,
    mimeType: 'text/markdown',
    sizeBytes: 120,
    rawUrl: `/api/artifacts/${overrides.id}/raw`,
    contentUrl: `/api/artifacts/${overrides.id}/content`,
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  };
}

function makeBaseBootstrap(overrides: Partial<BootstrapResponse> = {}): BootstrapResponse {
  return {
    directories: [],
    workspaces: [makeWorkspace('ws_1'), makeWorkspace('ws_2')],
    sessions: [],
    providers: [],
    models: [],
    activeWorktreeCount: 0,
    maxWorktrees: 15,
    tasks: [],
    workflowTemplates: [],
    workflowRuns: [],
    ...overrides,
  };
}

describe('reduceBootstrap global metadata hydration', () => {
  it('hydrates artifacts across workspaces, seeds empty lists, and evicts stale cached contents', () => {
    const art1 = makeArtifact({
      id: 'art_1',
      workspaceId: 'ws_1',
      latestVersionId: 'ver_1',
      updatedAt: 100,
    });
    const artRemoved = makeArtifact({
      id: 'art_removed',
      workspaceId: 'ws_1',
      updatedAt: 100,
    });
    const prev = {
      ...INITIAL_ENTITIES_STATE,
      artifactsById: { art_1: art1, art_removed: artRemoved },
      artifactIdsByWorkspace: { ws_1: ['art_1', 'art_removed'] },
      artifactContentById: {
        art_1: 'stale v1',
        'art_1:ver_1': 'stale pinned',
        art_removed: 'removed body',
      },
      artifactContentOrder: ['art_1', 'art_1:ver_1', 'art_removed'],
    };

    const next = reduceBootstrap(
      prev,
      makeBaseBootstrap({
        artifacts: [
          makeArtifact({
            id: 'art_1',
            workspaceId: 'ws_1',
            latestVersionId: 'ver_2',
            updatedAt: 200,
          }),
        ],
      }),
    );

    expect(next.artifactIdsByWorkspace.ws_1).toEqual(['art_1']);
    expect(next.artifactIdsByWorkspace.ws_2).toEqual([]);
    expect(next.artifactsById.art_1?.latestVersionId).toBe('ver_2');
    expect(next.artifactsById.art_removed).toBeUndefined();
    expect(next.artifactContentById).toEqual({});
    expect(next.artifactContentOrder).toEqual([]);
  });

  it('keeps existing artifact state when bootstrap omits artifacts', () => {
    const art1 = makeArtifact({ id: 'art_1', workspaceId: 'ws_1' });
    const prev = {
      ...INITIAL_ENTITIES_STATE,
      artifactsById: { art_1: art1 },
      artifactIdsByWorkspace: { ws_1: ['art_1'] },
    };

    const next = reduceBootstrap(prev, makeBaseBootstrap());
    expect(next.artifactsById.art_1).toBe(art1);
    expect(next.artifactIdsByWorkspace.ws_1).toEqual(['art_1']);
  });

  it('hydrates pairedDevices for host bearer and clears to null when absent', () => {
    const device: PairedDevice = {
      id: 'dev_1',
      label: 'iPhone Safari',
      userAgent: 'Mozilla/5.0 (iPhone)',
      createdAt: 100,
      lastSeenAt: 200,
      pushEnabled: true,
    };

    const hostState = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBaseBootstrap({ pairedDevices: [device] }),
    );
    expect(hostState.pairedDevices).toEqual([device]);

    const cleared = reduceBootstrap(hostState, makeBaseBootstrap());
    expect(cleared.pairedDevices).toBeNull();
  });

  it('hydrates read-only mediaCapabilities in memory without writing to localStorage', () => {
    expect(INITIAL_ENTITIES_STATE.mediaCapabilities).toBeNull();
    const setItem = vi.fn();
    vi.stubGlobal('localStorage', { setItem });

    const caps: MediaCapabilities = {
      imageWebp: true,
      videoPoster: true,
      videoPreview: false,
    };
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBaseBootstrap({ mediaCapabilities: caps }),
    );
    expect(hydrated.mediaCapabilities).toEqual(caps);

    const cleared = reduceBootstrap(hydrated, makeBaseBootstrap());
    expect(cleared.mediaCapabilities).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });
});
