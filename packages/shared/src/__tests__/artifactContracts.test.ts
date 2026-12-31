import { describe, expect, it } from 'vitest';
import {
  ArtifactCanvasLayoutSchema,
  ArtifactContentResponseSchema,
  ArtifactMediaMetaResponseSchema,
  ArtifactMediaPreviewStatusSchema,
  ArtifactMetaSchema,
  ArtifactVersionMetaSchema,
  BootstrapResponseSchema,
  ListArtifactsResponseSchema,
  MediaCapabilitiesSchema,
  PatchArtifactsCanvasLayoutRequestSchema,
  ResolveWorkspaceMediaRequestSchema,
  ResolveWorkspaceMediaResponseSchema,
  ServerWsEventSchema,
  TurnArtifactBindingSchema,
} from '../index';

describe('@izzy/shared artifact versioning contracts', () => {
  const sampleVersion = {
    id: 'av_00000001',
    artifactId: 'art_12345678',
    versionNum: 2,
    mimeType: 'image/png',
    sizeBytes: 2048,
    rawUrl: '/api/artifacts/art_12345678/versions/av_00000001/raw',
    createdAt: 1_760_000_000_000,
  };

  const sampleBinding = {
    turnId: 'trn_12345678',
    artifactId: 'art_12345678',
    version: sampleVersion,
  };

  const sampleArtifact = {
    id: 'art_12345678',
    workspaceId: 'ws_12345678',
    sessionId: 'ses_12345678',
    kind: 'image' as const,
    title: 'shot.png',
    sourcePath: 'shot.png',
    mimeType: 'image/png',
    sizeBytes: 2048,
    rawUrl: sampleVersion.rawUrl,
    latestVersionId: sampleVersion.id,
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_000_000_000,
  };

  it('validates ArtifactVersionMeta, TurnArtifactBinding, and versioned ArtifactContentResponse', () => {
    expect(ArtifactVersionMetaSchema.parse(sampleVersion)).toEqual(sampleVersion);
    expect(TurnArtifactBindingSchema.parse(sampleBinding)).toEqual(sampleBinding);
    expect(
      ArtifactVersionMetaSchema.safeParse({ ...sampleVersion, versionNum: 0 }).success,
    ).toBe(false);

    const content = ArtifactContentResponseSchema.parse({
      id: 'art_doc',
      versionId: 'av_doc_1',
      kind: 'markdown',
      content: '# hello',
      updatedAt: 1000,
    });
    expect(content.versionId).toBe('av_doc_1');
  });

  it('validates ListArtifactsResponse, ResolveWorkspaceMedia contracts, and WS events with bindings', () => {
    const listRes = ListArtifactsResponseSchema.parse({
      artifacts: [sampleArtifact],
      turnBindings: [sampleBinding],
    });
    expect(listRes.turnBindings).toEqual([sampleBinding]);

    const req = ResolveWorkspaceMediaRequestSchema.parse({
      refs: [{ rawTarget: 'shot.png' }],
      turnId: 'trn_12345678',
    });
    expect(req.turnId).toBe('trn_12345678');

    const res = ResolveWorkspaceMediaResponseSchema.parse({
      resolved: { 'shot.png': sampleArtifact },
      unresolved: [],
      turnBindings: [sampleBinding],
    });
    expect(res.turnBindings).toEqual([sampleBinding]);

    const upsertedEvt = ServerWsEventSchema.parse({
      eventSeq: 1,
      type: 'artifact_upserted',
      artifact: sampleArtifact,
      turnBinding: sampleBinding,
    });
    expect(upsertedEvt.type).toBe('artifact_upserted');
    if (upsertedEvt.type === 'artifact_upserted') {
      expect(upsertedEvt.turnBinding?.version.id).toBe('av_00000001');
    }

    const boundEvt = ServerWsEventSchema.parse({
      eventSeq: 2,
      type: 'artifact_turn_bound',
      workspaceId: 'ws_12345678',
      binding: sampleBinding,
    });
    expect(boundEvt.type).toBe('artifact_turn_bound');
    if (boundEvt.type === 'artifact_turn_bound') {
      expect(boundEvt.binding).toEqual(sampleBinding);
    }
  });

  it('validates ArtifactCanvasLayout, layout PATCH requests, and layout update WS events', () => {
    const layout = { x: 48, y: -24, width: 312, height: 240, zIndex: 3 };
    expect(ArtifactCanvasLayoutSchema.parse(layout)).toEqual(layout);
    expect(ArtifactCanvasLayoutSchema.safeParse({ ...layout, width: 80 }).success).toBe(false);
    expect(ArtifactCanvasLayoutSchema.safeParse({ ...layout, height: 2000 }).success).toBe(false);
    expect(ArtifactCanvasLayoutSchema.safeParse({ ...layout, zIndex: -1 }).success).toBe(false);

    expect(ArtifactMetaSchema.parse(sampleArtifact).canvasLayout).toBeUndefined();
    const withLayout = ArtifactMetaSchema.parse({ ...sampleArtifact, canvasLayout: layout });
    expect(withLayout.canvasLayout).toEqual(layout);

    const patchReq = PatchArtifactsCanvasLayoutRequestSchema.parse({
      updates: [{ artifactId: sampleArtifact.id, layout }],
    });
    expect(patchReq.updates).toHaveLength(1);
    expect(PatchArtifactsCanvasLayoutRequestSchema.safeParse({ updates: [] }).success).toBe(false);

    const layoutEvt = ServerWsEventSchema.parse({
      eventSeq: 3,
      type: 'artifacts_layout_updated',
      workspaceId: 'ws_12345678',
      artifacts: [withLayout],
    });
    expect(layoutEvt.type).toBe('artifacts_layout_updated');
    if (layoutEvt.type === 'artifacts_layout_updated') {
      expect(layoutEvt.artifacts[0]?.canvasLayout).toEqual(layout);
    }
  });

  it('validates MediaCapabilities, ArtifactMediaMetaResponse, and BootstrapResponse.mediaCapabilities', () => {
    const caps = { imageWebp: true, videoPoster: true, videoPreview: false };
    expect(MediaCapabilitiesSchema.parse(caps)).toEqual(caps);
    expect(MediaCapabilitiesSchema.safeParse({ imageWebp: 'yes', videoPoster: true, videoPreview: false }).success).toBe(false);

    for (const status of ['ready', 'available', 'processing', 'passthrough', 'unavailable'] as const) {
      expect(ArtifactMediaPreviewStatusSchema.parse(status)).toBe(status);
    }
    expect(ArtifactMediaPreviewStatusSchema.safeParse('pending').success).toBe(false);

    const meta = {
      durationSec: 12.5,
      width: 1280,
      height: 720,
      sizeBytes: 4_096_000,
      previewStatus: 'ready' as const,
      previewSizeBytes: 1_024_000,
    };
    expect(ArtifactMediaMetaResponseSchema.parse(meta)).toEqual(meta);
    expect(
      ArtifactMediaMetaResponseSchema.parse({
        durationSec: null,
        width: null,
        height: null,
        sizeBytes: 0,
        previewStatus: 'unavailable',
        previewSizeBytes: null,
      }).previewStatus,
    ).toBe('unavailable');
    expect(ArtifactMediaMetaResponseSchema.safeParse({ ...meta, durationSec: -1 }).success).toBe(false);
    expect(ArtifactMediaMetaResponseSchema.safeParse({ ...meta, durationSec: Number.POSITIVE_INFINITY }).success).toBe(false);
    expect(ArtifactMediaMetaResponseSchema.safeParse({ ...meta, width: 0 }).success).toBe(false);
    expect(ArtifactMediaMetaResponseSchema.safeParse({ ...meta, sizeBytes: -10 }).success).toBe(false);
    expect(ArtifactMediaMetaResponseSchema.safeParse({ ...meta, previewSizeBytes: 1.5 }).success).toBe(false);

    const baseBootstrap = {
      directories: [],
      workspaces: [],
      sessions: [],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [],
      workflowTemplates: [],
      workflowRuns: [],
    };
    expect(BootstrapResponseSchema.parse(baseBootstrap).mediaCapabilities).toBeUndefined();
    expect(
      BootstrapResponseSchema.parse({ ...baseBootstrap, mediaCapabilities: caps }).mediaCapabilities,
    ).toEqual(caps);
  });
});
