import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('radix-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('radix-ui')>();
  const PassthroughPortal = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    Dialog: { ...actual.Dialog, Portal: PassthroughPortal },
  };
});

import { MediaLightbox } from '../MediaLightbox';
import { formatOriginalImageLabel, OriginalImageButton } from '../OriginalImageButton';
import { VideoPosterThumbnail } from '../VideoPosterThumbnail';

describe('OriginalImageButton', () => {
  it('formats locked copy for idle, unsized fallback, and loading states', () => {
    expect(formatOriginalImageLabel(2_516_582, false)).toBe('原图 · 2.4 MB');
    expect(formatOriginalImageLabel(undefined, false)).toBe('原图');
    expect(formatOriginalImageLabel(2_516_582, true)).toBe('加载中…');
  });

  it('renders idle and loading button attributes properly', () => {
    const idleHtml = renderToStaticMarkup(
      <OriginalImageButton sizeBytes={2_516_582} onClick={vi.fn()} />,
    );
    expect(idleHtml).toContain('data-original-image-button="true"');
    expect(idleHtml).toContain('data-state="idle"');
    expect(idleHtml).toContain('原图 · 2.4 MB');
    expect(idleHtml).not.toContain('disabled=""');
    expect(idleHtml).not.toContain('shadow-card');

    const loadingHtml = renderToStaticMarkup(
      <OriginalImageButton sizeBytes={2_516_582} loading onClick={vi.fn()} />,
    );
    expect(loadingHtml).toContain('data-state="loading"');
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('disabled=""');
    expect(loadingHtml).toContain('加载中…');
  });
});

describe('VideoPosterThumbnail', () => {
  it('renders placeholder with zero <video> tags when posterUrl is missing or not visible', () => {
    const missingHtml = renderToStaticMarkup(<VideoPosterThumbnail title="demo.mp4" />);
    expect(missingHtml).not.toContain('<video');
    expect(missingHtml).not.toContain('<img ');
    expect(missingHtml).toContain('data-video-poster-thumbnail="true"');
    expect(missingHtml).toContain('data-poster-state="placeholder"');
    expect(missingHtml).toContain('[background-image:var(--ds-player-thumb-bg)]');

    const hiddenHtml = renderToStaticMarkup(
      <VideoPosterThumbnail
        title="demo.mp4"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        isVisible={false}
      />,
    );
    expect(hiddenHtml).not.toContain('<video');
    expect(hiddenHtml).not.toContain('<img ');
    expect(hiddenHtml).toContain('data-poster-state="placeholder"');
  });

  it('renders static lazy poster image without <video> when visible', () => {
    const html = renderToStaticMarkup(
      <VideoPosterThumbnail
        title="demo.mp4"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        playButtonSize="sm"
      />,
    );
    expect(html).not.toContain('<video');
    expect(html).toContain('src="/api/artifacts/v1/poster?w=480&amp;fmt=webp"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('data-poster-state="loading"');
  });
});

describe('MediaLightbox', () => {
  it('prefers previewUrl with original button and switches cleanly across states', () => {
    const previewHtml = renderToStaticMarkup(
      <MediaLightbox
        item={{
          title: 'shot.png',
          url: '/api/artifacts/a1/versions/v1/raw',
          previewUrl: '/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp',
          sizeBytes: 2_516_582,
        }}
        onClose={vi.fn()}
      />,
    );
    expect(previewHtml).toContain('src="/api/artifacts/a1/versions/v1/raw?w=1080&amp;fmt=webp"');
    expect(previewHtml).toContain('data-original-image-button="true"');
    expect(previewHtml).toContain('原图 · 2.4 MB');

    const loadingHtml = renderToStaticMarkup(
      <MediaLightbox
        item={{
          title: 'shot.png',
          url: '/api/artifacts/a1/versions/v1/raw',
          previewUrl: '/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp',
          sizeBytes: 2_516_582,
        }}
        originalState="loading"
        onClose={vi.fn()}
      />,
    );
    expect(loadingHtml).toContain('加载中…');
    expect(loadingHtml).toContain('aria-busy="true"');

    const loadedHtml = renderToStaticMarkup(
      <MediaLightbox
        item={{
          title: 'shot.png',
          url: '/api/artifacts/a1/versions/v1/raw',
          previewUrl: '/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp',
          sizeBytes: 2_516_582,
        }}
        originalState="loaded"
        onClose={vi.fn()}
      />,
    );
    expect(loadedHtml).toContain('src="/api/artifacts/a1/versions/v1/raw"');
    expect(loadedHtml).not.toContain('data-original-image-button="true"');

    const directHtml = renderToStaticMarkup(
      <MediaLightbox
        item={{
          title: 'shot.png',
          url: '/api/artifacts/a1/versions/v1/raw',
        }}
        onClose={vi.fn()}
      />,
    );
    expect(directHtml).toContain('src="/api/artifacts/a1/versions/v1/raw"');
    expect(directHtml).not.toContain('data-original-image-button="true"');
  });
});
