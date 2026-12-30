import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ArtifactMeta } from '@izzy/shared';
import { ArtifactThumbnailPreview, buildHtmlThumbnailPath } from '../ArtifactThumbnailPreview';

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
