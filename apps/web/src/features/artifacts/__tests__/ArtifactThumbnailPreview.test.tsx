import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta } from '@izzy/shared';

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
import { ArtifactThumbnailPreview, buildHtmlThumbnailPath } from '../ArtifactThumbnailPreview';

const initialStoreState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialStoreState, true);
});

const VERSIONED_HTML_ARTIFACT: ArtifactMeta = {
  id: 'art_html_1',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  turnId: 'turn_1',
  kind: 'html',
  title: 'report.html',
  sourcePath: 'report.html',
  mimeType: 'text/html',
  sizeBytes: 1024,
  latestVersionId: 'ver_1',
  rawUrl: '/api/artifacts/art_html_1/versions/ver_1/raw',
  createdAt: 100,
  updatedAt: 200,
};

const UNVERSIONED_HTML_ARTIFACT: ArtifactMeta = {
  ...VERSIONED_HTML_ARTIFACT,
  id: 'art_html_2',
  latestVersionId: undefined,
  rawUrl: '/api/artifacts/art_html_2/raw',
  updatedAt: 456,
};

describe('ArtifactThumbnailPreview HTML snapshot rendering', () => {
  it('builds versioned and unversioned thumbnail paths for light and dark themes', () => {
    expect(buildHtmlThumbnailPath(VERSIONED_HTML_ARTIFACT, 'light')).toBe(
      '/api/artifacts/art_html_1/versions/ver_1/thumbnail?theme=light',
    );
    expect(buildHtmlThumbnailPath(VERSIONED_HTML_ARTIFACT, 'dark')).toBe(
      '/api/artifacts/art_html_1/versions/ver_1/thumbnail?theme=dark',
    );
    expect(buildHtmlThumbnailPath(UNVERSIONED_HTML_ARTIFACT, 'light')).toBe(
      '/api/artifacts/art_html_2/thumbnail?theme=light&v=456',
    );
    expect(
      buildHtmlThumbnailPath(
        {
          id: 'art_custom',
          rawUrl: '/api/artifacts/art_custom/custom',
          latestVersionId: 'ver_9',
          updatedAt: 99,
        },
        'dark',
      ),
    ).toBe('/api/artifacts/art_custom/versions/ver_9/thumbnail?theme=dark');
  });

  it('renders a static thumbnail image instead of an iframe when visible', () => {
    const html = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_HTML_ARTIFACT} isVisible />,
    );

    expect(html).toContain('<img ');
    expect(html).toContain('/api/artifacts/art_html_1/versions/ver_1/thumbnail?theme=');
    expect(html).not.toContain('<iframe');
  });

  it('renders only a skeleton when not visible', () => {
    const html = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_HTML_ARTIFACT} isVisible={false} />,
    );

    expect(html).not.toContain('<img ');
    expect(html).not.toContain('<iframe');
  });
});

const VERSIONED_VIDEO_ARTIFACT: ArtifactMeta = {
  ...VERSIONED_HTML_ARTIFACT,
  id: 'art_vid_1',
  kind: 'video',
  title: 'demo.mp4',
  mimeType: 'video/mp4',
  rawUrl: '/api/artifacts/art_vid_1/versions/ver_1/raw',
};

const VERSIONED_IMAGE_ARTIFACT: ArtifactMeta = {
  ...VERSIONED_HTML_ARTIFACT,
  id: 'art_img_1',
  kind: 'image',
  title: 'shot.png',
  mimeType: 'image/png',
  rawUrl: '/api/artifacts/art_img_1/versions/ver_1/raw',
};

describe('ArtifactThumbnailPreview image WebP rendering', () => {
  it('requests w=480&fmt=webp for image thumbnails', () => {
    const html = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_IMAGE_ARTIFACT} isVisible />,
    );
    expect(html).toContain('src="/api/artifacts/art_img_1/versions/ver_1/raw?w=480&amp;fmt=webp"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });
});

describe('ArtifactThumbnailPreview video poster rendering', () => {
  it('derives static WebP poster URL automatically when visible and capabilities allow or are unknown', () => {
    const html = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_VIDEO_ARTIFACT} isVisible />,
    );
    expect(html).not.toContain('<video');
    expect(html).toContain(
      'src="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&amp;fmt=webp"',
    );
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');

    useWorkbenchStore.setState({
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });
    const capableHtml = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_VIDEO_ARTIFACT} isVisible />,
    );
    expect(capableHtml).not.toContain('<video');
    expect(capableHtml).toContain(
      'src="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&amp;fmt=webp"',
    );
  });

  it('removes <video> and shows placeholder when disabled by capability, explicit empty posterUrl, or not visible', () => {
    useWorkbenchStore.setState({
      mediaCapabilities: { imageWebp: true, videoPoster: false, videoPreview: false },
    });
    const disabledHtml = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_VIDEO_ARTIFACT} isVisible />,
    );
    expect(disabledHtml).not.toContain('<video');
    expect(disabledHtml).not.toContain('<img ');
    expect(disabledHtml).toContain('data-video-poster-thumbnail="true"');
    expect(disabledHtml).toContain('data-poster-state="placeholder"');

    useWorkbenchStore.setState({ mediaCapabilities: null });
    const explicitEmptyHtml = renderToStaticMarkup(
      <ArtifactThumbnailPreview artifact={VERSIONED_VIDEO_ARTIFACT} isVisible posterUrl="" />,
    );
    expect(explicitEmptyHtml).not.toContain('<video');
    expect(explicitEmptyHtml).not.toContain('<img ');
    expect(explicitEmptyHtml).toContain('data-poster-state="placeholder"');

    const hiddenHtml = renderToStaticMarkup(
      <ArtifactThumbnailPreview
        artifact={VERSIONED_VIDEO_ARTIFACT}
        isVisible={false}
        posterUrl="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&fmt=webp"
      />,
    );
    expect(hiddenHtml).not.toContain('<video');
    expect(hiddenHtml).not.toContain('<img ');
    expect(hiddenHtml).toContain('data-poster-state="placeholder"');
  });

  it('renders a static lazy poster image without <video> when visible and posterUrl is provided', () => {
    const html = renderToStaticMarkup(
      <ArtifactThumbnailPreview
        artifact={VERSIONED_VIDEO_ARTIFACT}
        isVisible
        posterUrl="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&fmt=webp"
      />,
    );
    expect(html).not.toContain('<video');
    expect(html).toContain(
      'src="/api/artifacts/art_vid_1/versions/ver_1/poster?w=480&amp;fmt=webp"',
    );
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });
});
