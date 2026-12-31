import type { ArtifactMeta, FileAttachment, WebAnnotationGroupRef } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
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

import { TooltipProvider } from '@/components/ui/tooltip';
import type { MarkdownMediaAdapter } from '@/components/patterns/markdown/markdownMediaTypes';
import { UserMessageBubble } from '@/features/chat/UserMessageBubble';
import { WebAnnotationBubbleList } from '@/features/web-annotations/WebAnnotationBubbleList';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ArtifactPreviewPane } from '../ArtifactPreviewPane';
import { InlineArtifactCard } from '../InlineArtifactCard';
import { useWorkspaceMediaAdapter } from '../useWorkspaceMediaAdapter';

const initialStoreState = useWorkbenchStore.getState();

afterEach(() => {
  vi.unstubAllGlobals();
  useWorkbenchStore.setState(initialStoreState, true);
});

const IMAGE_ARTIFACT: ArtifactMeta = {
  id: 'art_img_wire',
  workspaceId: 'ws_wire',
  sessionId: 'ses_wire',
  kind: 'image',
  title: 'wire.png',
  sourcePath: 'wire.png',
  mimeType: 'image/png',
  sizeBytes: 2_097_152,
  latestVersionId: 'ver_wire',
  rawUrl: '/api/artifacts/art_img_wire/versions/ver_wire/raw',
  createdAt: 1,
  updatedAt: 2,
};

const SVG_ARTIFACT: ArtifactMeta = {
  ...IMAGE_ARTIFACT,
  id: 'art_svg_wire',
  title: 'diagram.svg',
  mimeType: 'image/svg+xml',
  rawUrl: '/api/artifacts/art_svg_wire/raw',
};

const VIDEO_ARTIFACT: ArtifactMeta = {
  ...IMAGE_ARTIFACT,
  id: 'art_vid_wire',
  kind: 'video',
  title: 'demo.mp4',
  sourcePath: 'demo.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 12_582_912,
  latestVersionId: 'ver_vid',
  rawUrl: '/api/artifacts/art_vid_wire/versions/ver_vid/raw',
};

const IMAGE_ATTACHMENT: FileAttachment = {
  id: 'att_1',
  workspaceId: 'ws_wire',
  name: 'capture.png',
  kind: 'image',
  mimeType: 'image/png',
  sizeBytes: 1_048_576,
  localPath: '/tmp/capture.png',
  assetUrl: '/api/attachments/att_1/raw',
};

describe('PR 4 media delivery wiring', () => {
  it('routes ArtifactPreviewPane images to adapted WebP remotely, raw on Electron, and passthrough for SVG', () => {
    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    const remoteHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={IMAGE_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(remoteHtml).toContain(
      'src="/api/artifacts/art_img_wire/versions/ver_wire/raw?w=1600&amp;fmt=webp"',
    );
    expect(remoteHtml).toContain('原图 · 2.0 MB');

    vi.stubGlobal('window', { innerWidth: 1000, devicePixelRatio: 1 });
    const compactRemoteHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={IMAGE_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(compactRemoteHtml).toContain(
      'src="/api/artifacts/art_img_wire/versions/ver_wire/raw?w=1080&amp;fmt=webp"',
    );

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    const svgHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={SVG_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(svgHtml).toContain('src="/api/artifacts/art_svg_wire/raw"');
    expect(svgHtml).not.toContain('fmt=webp');
    expect(svgHtml).not.toContain('data-original-image-button="true"');

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2, izzyDesktop: {} });
    const localHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={IMAGE_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(localHtml).toContain('src="/api/artifacts/art_img_wire/versions/ver_wire/raw"');
    expect(localHtml).not.toContain('fmt=webp');
    expect(localHtml).not.toContain('data-original-image-button="true"');
  });

  it('requests WebP thumbnails across InlineArtifactCard, UserMessageBubble, and WebAnnotationBubbleList', () => {
    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });

    const inlineHtml = renderToStaticMarkup(
      <TooltipProvider>
        <InlineArtifactCard artifact={IMAGE_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(inlineHtml).toContain(
      'src="/api/artifacts/art_img_wire/versions/ver_wire/raw?w=720&amp;fmt=webp"',
    );

    const bubbleHtml = renderToStaticMarkup(
      <UserMessageBubble
        messages={[
          {
            text: 'check this',
            attachments: [IMAGE_ATTACHMENT],
          },
        ]}
        sessionsById={{}}
        onPreviewAttachment={vi.fn()}
      />,
    );
    expect(bubbleHtml).toContain('src="/api/attachments/att_1/raw?w=240&amp;fmt=webp"');

    const group: WebAnnotationGroupRef = {
      id: 'grp_1',
      source: {
        kind: 'artifact_html',
        sourceKey: 'artifact:a1',
        artifactId: 'a1',
        title: 'page.html',
      },
      anchor: {
        elementKey: 'el_1',
        selector: '#btn',
        tagName: 'button',
        textExcerpt: 'Go',
        htmlSnippet: 'button#btn',
        rect: { x: 0, y: 0, width: 80, height: 32 },
        viewport: { width: 1280, height: 800 },
        pinAnchorRatio: { rx: 0.5, ry: 0.5 },
      },
      screenshotAttachmentId: IMAGE_ATTACHMENT.id,
      comments: [{ id: 'c1', text: 'align', createdAt: 1 }],
    };
    const annotationHtml = renderToStaticMarkup(
      <WebAnnotationBubbleList
        groups={[group]}
        attachments={[IMAGE_ATTACHMENT]}
        onPreviewAttachment={vi.fn()}
      />,
    );
    expect(annotationHtml).toContain('src="/api/attachments/att_1/raw?w=240&amp;fmt=webp"');
  });

  it('populates lightboxPreviewUrl in useWorkspaceMediaAdapter only in remote mode and keeps w=720&fmt=webp previewUrl', () => {
    useWorkbenchStore.setState({
      artifactsById: { [IMAGE_ARTIFACT.id]: IMAGE_ARTIFACT },
      artifactIdsByWorkspace: { [IMAGE_ARTIFACT.workspaceId]: [IMAGE_ARTIFACT.id] },
    });

    let capturedAdapter: MarkdownMediaAdapter | undefined;
    function Probe() {
      capturedAdapter = useWorkspaceMediaAdapter({ workspaceId: IMAGE_ARTIFACT.workspaceId });
      return null;
    }

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    renderToStaticMarkup(<Probe />);
    const remoteResolved = capturedAdapter?.resolveMedia('wire.png');
    expect(remoteResolved?.previewUrl).toBe(
      '/api/artifacts/art_img_wire/versions/ver_wire/raw?w=720&fmt=webp',
    );
    expect(remoteResolved?.lightboxPreviewUrl).toBe(
      '/api/artifacts/art_img_wire/versions/ver_wire/raw?w=1600&fmt=webp',
    );

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2, izzyDesktop: {} });
    renderToStaticMarkup(<Probe />);
    const localResolved = capturedAdapter?.resolveMedia('wire.png');
    expect(localResolved?.previewUrl).toBe(
      '/api/artifacts/art_img_wire/versions/ver_wire/raw?w=720&fmt=webp',
    );
    expect(localResolved?.lightboxPreviewUrl).toBeUndefined();
  });

  it('wires remote video delivery across ArtifactPreviewPane, InlineArtifactCard, and useWorkspaceMediaAdapter', () => {
    useWorkbenchStore.setState({
      artifactsById: { [VIDEO_ARTIFACT.id]: VIDEO_ARTIFACT },
      artifactIdsByWorkspace: { [VIDEO_ARTIFACT.workspaceId]: [VIDEO_ARTIFACT.id] },
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    const remotePaneHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={VIDEO_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(remotePaneHtml).toContain('data-media-video-player="true"');
    expect(remotePaneHtml).toContain('data-player-quality="preview"');
    expect(remotePaneHtml).toContain('preload="none"');
    expect(remotePaneHtml).not.toContain('autoPlay');
    expect(remotePaneHtml).toContain(
      'src="/api/artifacts/art_vid_wire/versions/ver_vid/poster?w=480&amp;fmt=webp"',
    );

    const remoteInlineHtml = renderToStaticMarkup(
      <TooltipProvider>
        <InlineArtifactCard artifact={VIDEO_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(remoteInlineHtml).toContain('data-media-video-player="true"');
    expect(remoteInlineHtml).toContain('data-player-quality="preview"');
    expect(remoteInlineHtml).toContain('preload="none"');
    expect(remoteInlineHtml).not.toContain('autoPlay');
    expect(remoteInlineHtml).toContain(
      'src="/api/artifacts/art_vid_wire/versions/ver_vid/poster?w=480&amp;fmt=webp"',
    );

    let capturedAdapter: MarkdownMediaAdapter | undefined;
    function VideoProbe() {
      capturedAdapter = useWorkspaceMediaAdapter({
        workspaceId: VIDEO_ARTIFACT.workspaceId,
        turnId: 'turn_1',
      });
      return null;
    }

    renderToStaticMarkup(<VideoProbe />);
    const latestRemote = capturedAdapter?.resolveMedia('demo.mp4');
    expect(latestRemote?.isRemote).toBe(true);
    expect(latestRemote?.posterUrl).toBe(
      '/api/artifacts/art_vid_wire/versions/ver_vid/poster?w=480&fmt=webp',
    );
    expect(latestRemote?.previewStreamUrl).toBe(
      '/api/artifacts/art_vid_wire/versions/ver_vid/raw?quality=preview',
    );
    expect(latestRemote?.fetchMediaMeta).toBeTypeOf('function');

    const externalRemote = capturedAdapter?.resolveMedia('https://cdn.example/clip.mp4');
    expect(externalRemote?.isRemote).toBe(true);

    useWorkbenchStore.setState({
      turnArtifactVersionsByTurn: {
        turn_1: {
          [VIDEO_ARTIFACT.id]: {
            id: 'ver_pinned',
            artifactId: VIDEO_ARTIFACT.id,
            versionNum: 1,
            mimeType: 'video/mp4',
            rawUrl: '/api/artifacts/art_vid_wire/versions/ver_pinned/raw',
            sizeBytes: 9_000_000,
            createdAt: 1,
          },
        },
      },
      mediaCapabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
    });
    renderToStaticMarkup(<VideoProbe />);
    const pinnedDegraded = capturedAdapter?.resolveMedia('demo.mp4');
    expect(pinnedDegraded?.posterUrl).toBeUndefined();
    expect(pinnedDegraded?.previewStreamUrl).toBeUndefined();
    expect(pinnedDegraded?.fetchMediaMeta).toBeTypeOf('function');

    const degradedPaneHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={VIDEO_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(degradedPaneHtml).toContain('data-player-quality="original"');
    expect(degradedPaneHtml).not.toContain('<img ');

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2, izzyDesktop: {} });
    useWorkbenchStore.setState({
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });
    const localPaneHtml = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactPreviewPane artifact={VIDEO_ARTIFACT} />
      </TooltipProvider>,
    );
    expect(localPaneHtml).toContain('data-player-quality="original"');
    expect(localPaneHtml).toContain('autoPlay=""');
    expect(localPaneHtml).toContain('preload="auto"');

    renderToStaticMarkup(<VideoProbe />);
    const localPinned = capturedAdapter?.resolveMedia('demo.mp4');
    expect(localPinned?.isRemote).toBe(false);
    expect(localPinned?.previewStreamUrl).toBeUndefined();
    expect(localPinned?.fetchMediaMeta).toBeUndefined();
  });
});
