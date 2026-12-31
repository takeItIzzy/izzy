import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ImageArtifactView, VideoArtifactView } from '../MediaArtifactViews';

describe('VideoArtifactView', () => {
  it('sets autoPlay and preload="auto" when active and autoPlay are true', () => {
    const html = renderToStaticMarkup(
      <VideoArtifactView artifact={{ rawUrl: '/api/artifacts/v1/raw' }} active autoPlay />,
    );
    expect(html).toContain('autoPlay=""');
    expect(html).toContain('preload="auto"');
  });

  it('omits autoPlay and uses preload="metadata" when inactive or autoPlay is omitted', () => {
    const inactiveHtml = renderToStaticMarkup(
      <VideoArtifactView artifact={{ rawUrl: '/api/artifacts/v1/raw' }} active={false} autoPlay />,
    );
    expect(inactiveHtml).not.toContain('autoPlay');
    expect(inactiveHtml).toContain('preload="metadata"');

    const defaultHtml = renderToStaticMarkup(
      <VideoArtifactView artifact={{ rawUrl: '/api/artifacts/v1/raw' }} />,
    );
    expect(defaultHtml).not.toContain('autoPlay');
    expect(defaultHtml).toContain('preload="metadata"');
  });

  it('uses preload="none" and explicit dimensions for compact inline videos', () => {
    const html = renderToStaticMarkup(
      <VideoArtifactView artifact={{ rawUrl: '/api/artifacts/v1/raw' }} compact />,
    );
    expect(html).toContain('preload="none"');
    expect(html).toContain('width="640"');
    expect(html).toContain('height="360"');
  });

  it('omits native controls and forces preload="none" without autoPlay in remote mode', () => {
    const html = renderToStaticMarkup(
      <VideoArtifactView
        artifact={{ rawUrl: '/api/artifacts/v1/raw', title: 'demo.mp4', sizeBytes: 4_096 }}
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        isRemote
        active
        autoPlay
      />,
    );
    expect(html).not.toContain('controls=""');
    expect(html).not.toContain('autoPlay');
    expect(html).toContain('preload="none"');
    expect(html).toContain('data-media-video-player="true"');
    expect(html).toContain('data-player-status="idle"');
    expect(html).toContain('src="/api/artifacts/v1/poster?w=480&amp;fmt=webp"');
  });

  it('renders previewUrl thumbnail with lazy async decoding in ImageArtifactView', () => {
    const html = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{ title: 'shot.png', rawUrl: '/api/artifacts/a1/versions/v1/raw' }}
        previewUrl="/api/artifacts/a1/versions/v1/raw?w=720"
        compact
      />,
    );
    expect(html).toContain('src="/api/artifacts/a1/versions/v1/raw?w=720"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
  });

  it('renders fillHeight cardless viewport-adaptive classes for images and videos', () => {
    const imgHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{ title: 'shot.png', rawUrl: '/api/artifacts/a1/versions/v1/raw' }}
        fillHeight
        framed={false}
      />,
    );
    expect(imgHtml).toContain('flex min-h-0 flex-1 items-center justify-center overflow-clip p-4');
    expect(imgHtml).toContain('max-h-full');
    expect(imgHtml).toContain('max-w-full');
    expect(imgHtml).toContain('object-contain');
    expect(imgHtml).not.toContain('rounded-xl border border-border');
    expect(imgHtml).not.toContain('shadow-card');
    expect(imgHtml).not.toContain('max-h-[540px]');

    const videoHtml = renderToStaticMarkup(
      <VideoArtifactView
        artifact={{ rawUrl: '/api/artifacts/v1/raw' }}
        fillHeight
        framed={false}
      />,
    );
    expect(videoHtml).toContain(
      'flex min-h-0 flex-1 items-center justify-center overflow-clip bg-background p-4',
    );
    expect(videoHtml).toContain('data-video-stage="true"');
    expect(videoHtml).toContain('max-h-full');
    expect(videoHtml).toContain('max-w-full');
    expect(videoHtml).toContain('object-contain');
    expect(videoHtml).toContain('rounded-xl border border-border shadow-card');
    expect(videoHtml).not.toContain('max-h-[520px]');
  });

  it('controls on-demand original image button states without leaking shadow-card on cardless view', () => {
    const disabledHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{
          title: 'shot.png',
          rawUrl: '/api/artifacts/a1/versions/v1/raw',
          sizeBytes: 2_516_582,
        }}
        previewUrl="/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp"
        allowLoadOriginal={false}
        fillHeight
        framed={false}
      />,
    );
    expect(disabledHtml).not.toContain('data-original-image-button="true"');

    const idleHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{
          title: 'shot.png',
          rawUrl: '/api/artifacts/a1/versions/v1/raw',
          sizeBytes: 2_516_582,
        }}
        previewUrl="/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp"
        allowLoadOriginal
        fillHeight
        framed={false}
      />,
    );
    expect(idleHtml).toContain('src="/api/artifacts/a1/versions/v1/raw?w=1080&amp;fmt=webp"');
    expect(idleHtml).toContain('data-original-image-button="true"');
    expect(idleHtml).toContain('data-state="idle"');
    expect(idleHtml).toContain('原图 · 2.4 MB');
    expect(idleHtml).not.toContain('shadow-card');

    const loadingHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{
          title: 'shot.png',
          rawUrl: '/api/artifacts/a1/versions/v1/raw',
          sizeBytes: 2_516_582,
        }}
        previewUrl="/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp"
        allowLoadOriginal
        originalState="loading"
        fillHeight
        framed={false}
      />,
    );
    expect(loadingHtml).toContain('data-state="loading"');
    expect(loadingHtml).toContain('aria-busy="true"');
    expect(loadingHtml).toContain('disabled=""');
    expect(loadingHtml).toContain('加载中…');
    expect(loadingHtml).not.toContain('shadow-card');

    const loadedHtml = renderToStaticMarkup(
      <ImageArtifactView
        artifact={{
          title: 'shot.png',
          rawUrl: '/api/artifacts/a1/versions/v1/raw',
          sizeBytes: 2_516_582,
        }}
        previewUrl="/api/artifacts/a1/versions/v1/raw?w=1080&fmt=webp"
        allowLoadOriginal
        originalState="loaded"
        fillHeight
        framed={false}
      />,
    );
    expect(loadedHtml).toContain('src="/api/artifacts/a1/versions/v1/raw"');
    expect(loadedHtml).not.toContain('data-original-image-button="true"');
  });
});
