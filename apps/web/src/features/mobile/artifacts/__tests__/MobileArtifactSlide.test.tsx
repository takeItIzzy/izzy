import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { MobileArtifactSlide } from '../MobileArtifactSlide';

const SAMPLE_IMAGE_ARTIFACT: ArtifactMeta = {
  id: 'art_img_1',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  kind: 'image',
  title: 'hero.png',
  mimeType: 'image/png',
  sizeBytes: 3_984_588,
  latestVersionId: 'ver_1',
  rawUrl: '/api/artifacts/art_img_1/versions/ver_1/raw',
  createdAt: 1,
  updatedAt: 2,
};

const EMPTY_MEDIA_ADAPTER = {
  resolveMedia: () => null,
  onPreviewImage: vi.fn(),
};

describe('MobileArtifactSlide image delivery UI', () => {
  it('uses low-priority lazy loading for inactive slides and eager default priority for active slides', () => {
    const inactiveHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={SAMPLE_IMAGE_ARTIFACT}
        rawUrl={SAMPLE_IMAGE_ARTIFACT.rawUrl}
        imageDisplayUrl="/api/artifacts/art_img_1/versions/ver_1/raw?w=480&fmt=webp"
        allowLoadOriginal
        isActive={false}
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(inactiveHtml).toContain(
      'src="/api/artifacts/art_img_1/versions/ver_1/raw?w=480&amp;fmt=webp"',
    );
    expect(inactiveHtml).toContain('loading="lazy"');
    expect(inactiveHtml).toContain('fetchPriority="low"');
    expect(inactiveHtml).toContain('原图 · 3.8 MB');

    const activeHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={SAMPLE_IMAGE_ARTIFACT}
        rawUrl={SAMPLE_IMAGE_ARTIFACT.rawUrl}
        imageDisplayUrl="/api/artifacts/art_img_1/versions/ver_1/raw?w=1080&fmt=webp"
        allowLoadOriginal
        originalState="loading"
        isActive
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(activeHtml).toContain(
      'src="/api/artifacts/art_img_1/versions/ver_1/raw?w=1080&amp;fmt=webp"',
    );
    expect(activeHtml).toContain('loading="eager"');
    expect(activeHtml).not.toContain('fetchPriority=');
    expect(activeHtml).toContain('加载中…');

    const loadedHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={SAMPLE_IMAGE_ARTIFACT}
        rawUrl={SAMPLE_IMAGE_ARTIFACT.rawUrl}
        imageDisplayUrl="/api/artifacts/art_img_1/versions/ver_1/raw?w=1080&fmt=webp"
        allowLoadOriginal
        originalState="loaded"
        isActive
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(loadedHtml).toContain('src="/api/artifacts/art_img_1/versions/ver_1/raw"');
    expect(loadedHtml).not.toContain('data-original-image-button="true"');
  });

  it('renders MediaVideoPlayer without native controls for remote video slides', () => {
    const videoArtifact: ArtifactMeta = {
      ...SAMPLE_IMAGE_ARTIFACT,
      id: 'art_vid_1',
      kind: 'video',
      title: 'demo.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 13_002_342,
      rawUrl: '/api/artifacts/art_vid_1/versions/ver_1/raw',
    };

    const idleHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={videoArtifact}
        rawUrl={videoArtifact.rawUrl}
        posterUrl="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&fmt=webp"
        previewStreamUrl="/api/artifacts/art_vid_1/versions/ver_1/raw?quality=preview"
        isRemote
        durationSec={84}
        isActive
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(idleHtml).toContain('data-media-video-player="true"');
    expect(idleHtml).not.toContain('controls=""');
    expect(idleHtml).toContain('preload="none"');
    expect(idleHtml).toContain(
      'src="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&amp;fmt=webp"',
    );
    expect(idleHtml).toContain('01:24 · 12.4 MB');

    const preparingHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={videoArtifact}
        rawUrl={videoArtifact.rawUrl}
        previewStreamUrl="/api/artifacts/art_vid_1/versions/ver_1/raw?quality=preview"
        isRemote
        videoUiStateOverride={{ status: 'preparing' }}
        isActive
        theme="dark"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(preparingHtml).toContain('bg-card');
    expect(preparingHtml).toContain('data-video-loading-overlay="true"');
    expect(preparingHtml).toContain('data-loading-phase="preparing"');
    expect(preparingHtml).toContain('data-video-control-bar="true"');
    expect(preparingHtml).toContain('data-visible="true"');
    expect(preparingHtml).not.toContain('正在优化流畅版…');
    expect(preparingHtml).not.toContain('播原画');
  });

  it('renders SandboxedHtmlFrame iframe only when active and a static placeholder when inactive', () => {
    const htmlArtifact: ArtifactMeta = {
      ...SAMPLE_IMAGE_ARTIFACT,
      id: 'art_html_1',
      kind: 'html',
      title: 'journey.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 1_744_371,
      rawUrl: '/api/artifacts/art_html_1/versions/ver_1/raw',
      previewUrl: '/preview/artifacts/tok123/art_html_1/ver_1/journey.html',
    };

    const inactiveHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={htmlArtifact}
        rawUrl={htmlArtifact.rawUrl}
        previewUrl={htmlArtifact.previewUrl}
        isActive={false}
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(inactiveHtml).toContain('data-html-slide-placeholder="art_html_1"');
    expect(inactiveHtml).toContain('journey.html');
    expect(inactiveHtml).toContain('1.7 MB');
    expect(inactiveHtml).not.toContain('<iframe');

    const activeHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={htmlArtifact}
        rawUrl={htmlArtifact.rawUrl}
        previewUrl={htmlArtifact.previewUrl}
        isActive
        theme="light"
        content={undefined}
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onJumpSession={vi.fn()}
        onPreviewImage={vi.fn()}
        onCreateAnnotation={vi.fn()}
      />,
    );
    expect(activeHtml).toContain('<iframe');
    expect(activeHtml).toContain('src="/preview/artifacts/tok123/art_html_1/ver_1/journey.html"');
    expect(activeHtml).not.toContain('data-html-slide-placeholder=');
  });

  it('disables selection attributes and callout styles when annotatable is false on markdown slides', () => {
    const markdownArtifact: ArtifactMeta = {
      ...SAMPLE_IMAGE_ARTIFACT,
      id: 'art_md_1',
      kind: 'markdown',
      title: 'notes.md',
      mimeType: 'text/markdown; charset=utf-8',
      sizeBytes: 256,
      turnId: 'turn_1',
      rawUrl: '/api/artifacts/art_md_1/raw',
    };

    const annotatableHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={markdownArtifact}
        rawUrl={markdownArtifact.rawUrl}
        isActive
        theme="light"
        content="# Hello"
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onPreviewImage={vi.fn()}
      />,
    );
    expect(annotatableHtml).toContain('data-annotatable="true"');
    expect(annotatableHtml).toContain('data-turn-id="turn_1"');
    expect(annotatableHtml).toContain('data-item-id="art:art_md_1"');

    const readOnlyHtml = renderToStaticMarkup(
      <MobileArtifactSlide
        workspaceId="ws_1"
        artifact={markdownArtifact}
        rawUrl={markdownArtifact.rawUrl}
        isActive
        annotatable={false}
        theme="light"
        content="# Read only"
        mediaAdapter={EMPTY_MEDIA_ADAPTER}
        onPreviewImage={vi.fn()}
      />,
    );
    expect(readOnlyHtml).toContain('Read only');
    expect(readOnlyHtml).not.toContain('data-annotatable');
    expect(readOnlyHtml).not.toContain('data-turn-id');
    expect(readOnlyHtml).not.toContain('data-item-id');
  });
});
