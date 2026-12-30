import type { ArtifactMeta, TurnArtifactBinding } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import {
  INITIAL_ENTITIES_STATE,
  reduceArtifactContent,
  reduceServerWsEvent,
  removeWorkspaceEntities,
  upsertWorkspaceAndSession,
  type NormalizedEntitiesState,
} from '../entitiesSlice';

function makeDocArtifact(versionId: string, updatedAt: number): ArtifactMeta {
  return {
    id: 'art_doc',
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    kind: 'markdown',
    title: 'report.md',
    sourcePath: 'report.md',
    mimeType: 'text/markdown; charset=utf-8',
    sizeBytes: 100,
    rawUrl: `/api/artifacts/art_doc/versions/${versionId}/raw`,
    contentUrl: `/api/artifacts/art_doc/versions/${versionId}/content`,
    latestVersionId: versionId,
    createdAt: 1000,
    updatedAt,
  };
}

function makeBinding(turnId: string, versionId: string, versionNum: number): TurnArtifactBinding {
  return {
    turnId,
    artifactId: 'art_doc',
    version: {
      id: versionId,
      artifactId: 'art_doc',
      versionNum,
      mimeType: 'text/markdown; charset=utf-8',
      sizeBytes: 100 * versionNum,
      rawUrl: `/api/artifacts/art_doc/versions/${versionId}/raw`,
      contentUrl: `/api/artifacts/art_doc/versions/${versionId}/content`,
      createdAt: 1000 * versionNum,
    },
  };
}

function seedState(): NormalizedEntitiesState {
  return upsertWorkspaceAndSession(
    INITIAL_ENTITIES_STATE,
    {
      id: 'ws_1',
      directoryId: null,
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: '/tmp/ws_1',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1000,
      createdAt: 1000,
    },
    {
      id: 'ses_1',
      workspaceId: 'ws_1',
      kind: 'primary',
      title: 'Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'default',
      status: 'idle',
      turnCount: 1,
      openedAt: 1000,
      createdAt: 1000,
      updatedAt: 1000,
    },
  );
}

describe('artifact versioning store reducers', () => {
  it('evicts stale unversioned content on artifact_upserted while preserving versioned caches and storing turnBinding', () => {
    let state = seedState();
    const v1Art = makeDocArtifact('av_1', 1000);
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 1,
        type: 'artifact_upserted',
        artifact: v1Art,
        turnBinding: makeBinding('trn_1', 'av_1', 1),
      },
      'ses_1',
    );
    state = reduceArtifactContent(state, 'art_doc', '# v1 latest');
    state = reduceArtifactContent(state, 'art_doc:av_1', '# v1 pinned');

    const v2Art = makeDocArtifact('av_2', 2000);
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 2,
        type: 'artifact_upserted',
        artifact: v2Art,
        turnBinding: makeBinding('trn_2', 'av_2', 2),
      },
      'ses_1',
    );

    expect(state.artifactsById.art_doc?.latestVersionId).toBe('av_2');
    expect(state.artifactContentById.art_doc).toBeUndefined();
    expect(state.artifactContentById['art_doc:av_1']).toBe('# v1 pinned');
    expect(state.turnArtifactVersionsByTurn.trn_1?.art_doc?.id).toBe('av_1');
    expect(state.turnArtifactVersionsByTurn.trn_2?.art_doc?.id).toBe('av_2');
  });

  it('handles artifact_turn_bound without overwriting artifactsById', () => {
    let state = seedState();
    const v1Art = makeDocArtifact('av_1', 1000);
    state = reduceServerWsEvent(
      state,
      { eventSeq: 1, type: 'artifact_upserted', artifact: v1Art },
      'ses_1',
    );
    const prevArtRef = state.artifactsById;
    const binding = makeBinding('trn_2', 'av_1', 1);

    state = reduceServerWsEvent(
      state,
      { eventSeq: 2, type: 'artifact_turn_bound', workspaceId: 'ws_1', binding },
      'ses_1',
    );

    expect(state.artifactsById).toBe(prevArtRef);
    expect(state.turnArtifactVersionsByTurn.trn_2?.art_doc?.id).toBe('av_1');
  });

  it('cleans up artifactContentById and turnArtifactVersionsByTurn when removing a workspace', () => {
    let state = seedState();
    const v1Art = makeDocArtifact('av_1', 1000);
    state = reduceServerWsEvent(
      state,
      {
        eventSeq: 1,
        type: 'artifact_upserted',
        artifact: v1Art,
        turnBinding: makeBinding('trn_1', 'av_1', 1),
      },
      'ses_1',
    );
    state = reduceArtifactContent(state, 'art_doc', '# v1');
    state = reduceArtifactContent(state, 'art_doc:av_1', '# v1 immutable');

    state = removeWorkspaceEntities(state, 'ws_1');

    expect(state.artifactsById.art_doc).toBeUndefined();
    expect(state.artifactContentById.art_doc).toBeUndefined();
    expect(state.artifactContentById['art_doc:av_1']).toBeUndefined();
    expect(state.turnArtifactVersionsByTurn.trn_1).toBeUndefined();
  });
});
