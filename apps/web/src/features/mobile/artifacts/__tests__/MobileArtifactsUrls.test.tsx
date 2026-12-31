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
  vi.unstubAllGlobals();
  useWorkbenchStore.setState(initialState, true);
});

describe('Mobile artifact screens immutable versioned URLs', () => {
  it('uses WebP thumbnails and static video posters on list screen and adapts detail image loading on preview screen', () => {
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
      updatedAt: 3,
    };
    const neighborImageArtifact: ArtifactMeta = {
      ...imageArtifact,
      id: 'art_img_2',
      title: 'neighbor.png',
      latestVersionId: 'ver_43',
      rawUrl: '/api/artifacts/art_img_2/versions/ver_43/raw',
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
      updatedAt: 1,
    };

    useWorkbenchStore.setState({
      workspacesById: { ws_art: ws },
      artifactsById: {
        art_img: imageArtifact,
        art_img_2: neighborImageArtifact,
        art_vid: videoArtifact,
      },
      artifactIdsByWorkspace: { ws_art: ['art_img', 'art_img_2', 'art_vid'] },
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });

    const listHtml = renderToStaticMarkup(
      <MobileArtifactsListScreen
        workspaceId="ws_art"
        onBack={() => {}}
        onPreviewArtifact={() => {}}
      />,
    );
    expect(listHtml).toContain('/api/artifacts/art_img/versions/ver_42/raw?w=480&amp;fmt=webp');
    expect(listHtml).toContain('decoding="async"');
    expect(listHtml).not.toContain('<video');
    expect(listHtml).toContain('data-video-poster-thumbnail="true"');
    expect(listHtml).toContain(
      'src="/api/artifacts/art_vid/versions/ver_7/poster?w=480&amp;fmt=webp"',
    );
    expect(listHtml).not.toContain('"/api/artifacts/art_img/raw"');

    useWorkbenchStore.setState({
      mediaCapabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
    });
    const listNoPosterHtml = renderToStaticMarkup(
      <MobileArtifactsListScreen
        workspaceId="ws_art"
        onBack={() => {}}
        onPreviewArtifact={() => {}}
      />,
    );
    expect(listNoPosterHtml).not.toContain('<video');
    expect(listNoPosterHtml).not.toContain('/poster?w=480');
    expect(listNoPosterHtml).toContain('data-poster-state="placeholder"');
    expect(listNoPosterHtml).toContain('[background-image:var(--ds-player-thumb-bg)]');

    useWorkbenchStore.setState({
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });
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

    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2 });
    const remotePreviewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_art"
        artifactId="art_img"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(remotePreviewHtml).toContain(
      'src="/api/artifacts/art_img/versions/ver_42/raw?w=1080&amp;fmt=webp"',
    );
    expect(remotePreviewHtml).toContain(
      'src="/api/artifacts/art_img_2/versions/ver_43/raw?w=480&amp;fmt=webp"',
    );
    expect(remotePreviewHtml).toContain('fetchPriority="low"');
    expect(remotePreviewHtml).toContain('data-original-image-button="true"');
    expect(remotePreviewHtml).not.toContain('/api/artifacts/art_img/raw');

    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2, izzyDesktop: {} });
    const localPreviewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_art"
        artifactId="art_img"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(localPreviewHtml).toContain('src="/api/artifacts/art_img/versions/ver_42/raw"');
    expect(localPreviewHtml).not.toContain('fmt=webp');
    expect(localPreviewHtml).not.toContain('data-original-image-button="true"');

    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2 });
    const remoteVideoPreviewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_art"
        artifactId="art_vid"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(remoteVideoPreviewHtml).toContain('data-media-video-player="true"');
    expect(remoteVideoPreviewHtml).not.toContain('controls=""');
    expect(remoteVideoPreviewHtml).toContain('preload="none"');
    expect(remoteVideoPreviewHtml).toContain('data-player-quality="preview"');
    expect(remoteVideoPreviewHtml).toContain(
      'src="/api/artifacts/art_vid/versions/ver_7/poster?w=480&amp;fmt=webp"',
    );

    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2, izzyDesktop: {} });
    const localVideoPreviewHtml = renderToStaticMarkup(
      <MobileArtifactPreviewScreen
        workspaceId="ws_art"
        artifactId="art_vid"
        onBack={() => {}}
        onSelectArtifact={() => {}}
        onJumpSession={() => {}}
      />,
    );
    expect(localVideoPreviewHtml).toContain('data-media-video-player="true"');
    expect(localVideoPreviewHtml).toContain('data-player-quality="original"');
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
