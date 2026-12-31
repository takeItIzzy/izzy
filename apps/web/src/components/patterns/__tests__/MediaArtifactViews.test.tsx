import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  ImageArtifactView,
  syncVideoPlayback,
  VideoArtifactView,
  type VideoPlaybackController,
} from '../MediaArtifactViews';

function createMockVideo(overrides?: Partial<VideoPlaybackController>) {
  const play = vi.fn<VideoPlaybackController['play']>(() => Promise.resolve());
  const pause = vi.fn<VideoPlaybackController['pause']>();
  const video: VideoPlaybackController = {
    currentTime: 0,
    readyState: 0,
    play,
    pause,
    ...overrides,
  };
  return { video, play, pause };
}

describe('syncVideoPlayback', () => {
  it('calls play when active and autoPlay are enabled', () => {
    const { video, play, pause } = createMockVideo();
    syncVideoPlayback(video, { active: true, autoPlay: true });
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it('rewinds currentTime to 0 when re-entering an already-played video', () => {
    const { video, play, pause } = createMockVideo({ readyState: 2, currentTime: 12.5 });
    syncVideoPlayback(video, { active: true, autoPlay: true });
    expect(video.currentTime).toBe(0);
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
  });

  it('pauses immediately when active is false and never calls play', () => {
    const { video, play, pause } = createMockVideo({ readyState: 2, currentTime: 4 });
    syncVideoPlayback(video, { active: false, autoPlay: true });
    expect(pause).toHaveBeenCalledTimes(1);
    expect(play).not.toHaveBeenCalled();
  });

  it('does nothing for inline default usage when active is undefined and autoPlay is false', () => {
    const { video, play, pause } = createMockVideo();
    syncVideoPlayback(video, { active: undefined, autoPlay: false });
    expect(play).not.toHaveBeenCalled();
    expect(pause).not.toHaveBeenCalled();
  });

  it('swallows rejected play promises gracefully', async () => {
    const customPlay = vi.fn<VideoPlaybackController['play']>(() =>
      Promise.reject(new Error('Autoplay blocked')),
    );
    const { video } = createMockVideo({
      play: customPlay,
    });
    expect(() => syncVideoPlayback(video, { active: true, autoPlay: true })).not.toThrow();
    expect(customPlay).toHaveBeenCalledTimes(1);
    await Promise.resolve();
  });
});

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
    expect(videoHtml).toContain('max-h-full');
    expect(videoHtml).toContain('max-w-full');
    expect(videoHtml).toContain('object-contain');
    expect(videoHtml).not.toContain('rounded-xl border border-border');
    expect(videoHtml).not.toContain('shadow-card');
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
