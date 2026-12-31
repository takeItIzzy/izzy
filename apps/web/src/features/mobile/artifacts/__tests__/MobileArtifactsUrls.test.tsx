import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileArtifactPreviewScreen } from '../MobileArtifactPreviewScreen';
import { MobileArtifactsListScreen } from '../MobileArtifactsListScreen';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('Mobile artifact screens immutable versioned URLs', () => {
  it('uses artifact.rawUrl with thumbnail width on list screen and full immutable URL on preview screen', () => {
    const ws: Workspace = {
      id: 'ws_art',
      directoryId: null,
      primarySessionId: 'ses_art',
      activeSessionId: 'ses_art',
      title: 'Art WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: '',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    };
    const imageArtifact: ArtifactMeta = {
      id: 'art_img',
      workspaceId: 'ws_art',
      sessionId: 'ses_art',
      kind: 'image',
      title: 'screen.png',
      mimeType: 'image/png',
      sizeBytes: 200_000,
      latestVersionId: 'ver_42',
      rawUrl: '/api/artifacts/art_img/versions/ver_42/raw',
      createdAt: 1,
      updatedAt: 2,
    };
    const videoArtifact: ArtifactMeta = {
      id: 'art_vid',
      workspaceId: 'ws_art',
      sessionId: 'ses_art',
      kind: 'video',
      title: 'demo.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 4_000_000,
      latestVersionId: 'ver_7',
      rawUrl: '/api/artifacts/art_vid/versions/ver_7/raw',
      createdAt: 1,
      updatedAt: 3,
    };

    useWorkbenchStore.setState({
      workspacesById: { ws_art: ws },
      artifactsById: { art_img: imageArtifact, art_vid: videoArtifact },
      artifactIdsByWorkspace: { ws_art: ['art_img', 'art_vid'] },
    });

    const listHtml = renderToStaticMarkup(
      <MobileArtifactsListScreen
        workspaceId="ws_art"
        onBack={() => {}}
        onPreviewArtifact={() => {}}
      />,
    );
    expect(listHtml).toContain('/api/artifacts/art_img/versions/ver_42/raw?w=480');
    expect(listHtml).toContain('decoding="async"');
    expect(listHtml).not.toContain('<video');
    expect(listHtml).toContain('data-video-poster-thumbnail="true"');
    expect(listHtml).toContain('data-poster-state="placeholder"');
    expect(listHtml).toContain('bg-media-scrim');
    expect(listHtml).not.toContain('"/api/artifacts/art_img/raw"');

    const listWithPosterHtml = renderToStaticMarkup(
      <MobileArtifactsListScreen
        workspaceId="ws_art"
        onBack={() => {}}
        onPreviewArtifact={() => {}}
        resolveVideoPosterUrl={(art) =>
          art.id === 'art_vid'
            ? '/api/artifacts/art_vid/versions/ver_7/poster?w=480&fmt=webp'
            : undefined
        }
      />,
    );
    expect(listWithPosterHtml).not.toContain('<video');
    expect(listWithPosterHtml).toContain(
      'src="/api/artifacts/art_vid/versions/ver_7/poster?w=480&amp;fmt=webp"',
    );
    expect(listWithPosterHtml).toContain('loading="lazy"');
    expect(listWithPosterHtml).toContain('decoding="async"');

    const previewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_art"
        artifactId="art_img"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(previewHtml).toContain('src="/api/artifacts/art_img/versions/ver_42/raw"');
    expect(previewHtml).not.toContain('/api/artifacts/art_img/raw');
  });

  it('renders HTML artifacts via immutable previewUrl without falling back to srcDoc', () => {
    const ws: Workspace = {
      id: 'ws_html',
      directoryId: null,
      primarySessionId: 'ses_html',
      activeSessionId: 'ses_html',
      title: 'HTML WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: '',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    };
    const htmlArtifact: ArtifactMeta = {
      id: 'art_html',
      workspaceId: 'ws_html',
      sessionId: 'ses_html',
      kind: 'html',
      title: 'report.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 1024,
      latestVersionId: 'ver_9',
      rawUrl: '/api/artifacts/art_html/versions/ver_9/raw',
      previewUrl: '/preview/artifacts/tok123/art_html/ver_9/report.html',
      createdAt: 1,
      updatedAt: 2,
    };

    useWorkbenchStore.setState({
      workspacesById: { ws_html: ws },
      artifactsById: { art_html: htmlArtifact },
      artifactIdsByWorkspace: { ws_html: ['art_html'] },
    });

    const previewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_html"
        artifactId="art_html"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(previewHtml).toContain('src="/preview/artifacts/tok123/art_html/ver_9/report.html"');
    expect(previewHtml).not.toContain('srcdoc=');
  });
});
