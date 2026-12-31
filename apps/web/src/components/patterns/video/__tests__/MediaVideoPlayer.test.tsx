import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  formatIdleMetaBadge,
  formatQualityLabel,
  formatVideoTime,
  MediaVideoPlayer,
} from '../index';

describe('MediaVideoPlayer formatters', () => {
  it('formats timestamps accurately across invalid, minute, and hour ranges', () => {
    expect(formatVideoTime(Number.NaN)).toBe('00:00');
    expect(formatVideoTime(-5)).toBe('00:00');
    expect(formatVideoTime(0)).toBe('00:00');
    expect(formatVideoTime(42.9)).toBe('00:42');
    expect(formatVideoTime(84)).toBe('01:24');
    expect(formatVideoTime(3661)).toBe('1:01:01');
  });

  it('formats locked quality labels and idle metadata badges', () => {
    expect(formatQualityLabel('preview')).toBe('流畅');
    expect(formatQualityLabel('original')).toBe('原画');
    expect(formatQualityLabel('preview', 3_355_443)).toBe('流畅 · 3.2 MB');
    expect(formatQualityLabel('original', 19_503_513)).toBe('原画 · 18.6 MB');

    expect(formatIdleMetaBadge(undefined, undefined)).toBeNull();
    expect(formatIdleMetaBadge(84, undefined)).toBe('01:24');
    expect(formatIdleMetaBadge(0, 13_002_342)).toBe('12.4 MB');
    expect(formatIdleMetaBadge(84, 13_002_342)).toBe('01:24 · 12.4 MB');
  });
});

describe('MediaVideoPlayer states', () => {
  it('renders remote idle state with poster, no native controls, preload="none", and no src', () => {
    const html = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        title="demo.mp4"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        previewStreamUrl="/api/artifacts/v1/raw?quality=preview"
        isRemote
        durationSec={84}
        sizeBytes={13_002_342}
        fillHeight
      />,
    );

    expect(html).toContain('data-media-video-player="true"');
    expect(html).toContain('data-player-status="idle"');
    expect(html).toContain('data-player-quality="preview"');
    expect(html).not.toContain('controls=""');
    expect(html).toContain('playsInline=""');
    expect(html).toContain('preload="none"');
    expect(html).not.toContain('<video[^>]*src=');
    expect(html).toMatch(/<video\b(?![^>]*\bsrc=)/);
    expect(html).toMatch(/<video\b(?![^>]*\bposter=)/);
    expect(html).toContain('src="/api/artifacts/v1/poster?w=480&amp;fmt=webp"');
    expect(html).toContain('data-video-idle-overlay="true"');
    expect(html).toMatch(/<div[^>]*data-video-idle-overlay="true"[^>]*cursor-pointer/);
    expect(html).toContain('data-video-idle-play="true"');
    expect(html).toContain('01:24 · 12.4 MB');
    expect(html).not.toContain('data-video-control-bar="true"');
    expect(html).toContain('shadow-card');
  });

  it('falls back to theme player stage background without poster img when poster is missing or failed', () => {
    const missingHtml = renderToStaticMarkup(
      <MediaVideoPlayer src="/api/artifacts/v1/raw" isRemote />,
    );
    expect(missingHtml).toContain('bg-[var(--ds-player-stage-bg)]');
    expect(missingHtml).not.toContain('<img ');

    const failedHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        isRemote
        uiStateOverride={{ posterFailed: true }}
      />,
    );
    expect(failedHtml).not.toContain('<img ');
    expect(failedHtml).toContain('data-video-idle-play="true"');
  });

  it('renders preparing state with lightweight spinner, poster, visible control bar, and no modal card', () => {
    const html = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        previewStreamUrl="/api/artifacts/v1/raw?quality=preview"
        isRemote
        uiStateOverride={{ status: 'preparing' }}
      />,
    );

    expect(html).toContain('data-video-loading-overlay="true"');
    expect(html).toContain('data-loading-phase="preparing"');
    expect(html).toContain('src="/api/artifacts/v1/poster?w=480&amp;fmt=webp"');
    expect(html).toContain('data-video-control-bar="true"');
    expect(html).toContain('data-visible="true"');
    expect(html).toContain('data-video-control="quality"');
    expect(html).not.toContain('data-video-idle-overlay="true"');
    const posterLayerTag = html.match(/<div[^>]*absolute inset-0 z-10[^>]*>/)?.[0] ?? '';
    expect(posterLayerTag).toContain('bg-[var(--ds-player-stage-bg)]');
    expect(posterLayerTag).not.toContain('cursor-pointer');
    expect(html).not.toContain('data-video-preparing-overlay');
    expect(html).not.toContain('正在优化流畅版…');
    expect(html).not.toContain('播原画');
    expect(html).not.toContain('data-video-play-original');
    expect(html).toMatch(/<video\b(?![^>]*\bsrc=)/);
    expect(html).not.toContain('shadow-card');
  });

  it('renders fillHeight aspect-fitted stage container with card frame classes', () => {
    const html = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        fillHeight
        uiStateOverride={{ status: 'idle' }}
      />,
    );
    expect(html).toContain('data-video-stage="true"');
    expect(html).toContain('bg-[var(--ds-player-stage-bg)]');
    expect(html).toContain('rounded-xl border border-border shadow-card');
  });

  it('applies cinema fullscreen classes and strips card/compact caps when isFullscreen is true', () => {
    const fillFsHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        fillHeight
        className="rounded-xl shadow-card"
        uiStateOverride={{ status: 'playing', isFullscreen: true }}
      />,
    );
    const compactFsHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        compact
        uiStateOverride={{ status: 'playing', isFullscreen: true }}
      />,
    );
    for (const html of [fillFsHtml, compactFsHtml]) {
      const playerTag = html.match(/<div[^>]*data-media-video-player="true"[^>]*>/)?.[0] ?? '';
      expect(playerTag).toContain('bg-[var(--ds-player-fullscreen-bg)]');
      expect(playerTag).toContain('max-h-none');
      expect(playerTag).toContain('max-w-none');
      expect(playerTag).toContain('rounded-none');
      expect(playerTag).toContain('border-0');
      expect(playerTag).toContain('shadow-none');
      expect(playerTag).not.toContain('max-h-[320px]');
      expect(playerTag).not.toContain('max-h-[520px]');
      expect(playerTag).not.toContain('shadow-card');
      expect(playerTag).not.toContain('rounded-xl');
      expect(playerTag).not.toContain('fullscreen:');
      expect(html).toContain('data-video-control-surface="true"');
      expect(html).toContain('bg-[var(--ds-player-bar-bg)]');
      expect(html).not.toContain('--ds-player-scrim');
    }
  });

  it('renders loading state with spinner, poster attribute, and control bar', () => {
    const html = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        posterUrl="/api/artifacts/v1/poster?w=480&fmt=webp"
        uiStateOverride={{ status: 'loading', duration: 84 }}
      />,
    );

    expect(html).toContain('data-video-loading-overlay="true"');
    expect(html).toContain('poster="/api/artifacts/v1/poster?w=480&amp;fmt=webp"');
    expect(html).toContain('data-video-control-bar="true"');
  });

  it('renders playing control bar with dual-layer slider, locked labels, and conditional quality trigger', () => {
    const withQualityHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        previewStreamUrl="/api/artifacts/v1/raw?quality=preview"
        isRemote
        fillHeight
        uiStateOverride={{
          status: 'playing',
          currentTime: 42,
          duration: 84,
          bufferedEnd: 63,
          playbackRate: 1,
          quality: 'preview',
          canSwitchQuality: true,
          controlsVisible: true,
        }}
      />,
    );

    expect(withQualityHtml).toContain('data-video-control-bar="true"');
    expect(withQualityHtml).toContain('data-video-control-surface="true"');
    expect(withQualityHtml).toContain('data-visible="true"');
    expect(withQualityHtml).not.toContain('--ds-player-scrim');
    expect(withQualityHtml).toContain('bg-[var(--ds-player-bar-bg)]');
    const surfaceStart = withQualityHtml.indexOf('data-video-control-surface="true"');
    expect(surfaceStart).toBeGreaterThan(-1);
    expect(withQualityHtml.indexOf('role="slider"')).toBeGreaterThan(surfaceStart);
    expect(withQualityHtml.indexOf('data-video-control="play-toggle"')).toBeGreaterThan(
      surfaceStart,
    );
    const thumbTag = withQualityHtml.match(/<span[^>]*data-video-thumb="true"[^>]*>/)?.[0] ?? '';
    expect(thumbTag).toContain('bg-[var(--ds-player-accent)]');
    expect(thumbTag).toContain('ring-[var(--ds-player-glass-bg)]');
    expect(withQualityHtml).toContain('role="slider"');
    expect(withQualityHtml).toContain('data-video-buffered="true"');
    expect(withQualityHtml).toContain('data-video-played="true"');
    expect(withQualityHtml).toContain('aria-label="快退 5 秒"');
    expect(withQualityHtml).toContain('-5s');
    expect(withQualityHtml).toContain('aria-label="快进 5 秒"');
    expect(withQualityHtml).toContain('+5s');
    expect(withQualityHtml).toContain('font-mono');
    expect(withQualityHtml).toContain('tabular-nums');
    expect(withQualityHtml).toContain('00:42');
    expect(withQualityHtml).toContain('01:24');
    expect(withQualityHtml).toContain('aria-label="静音"');
    expect(withQualityHtml).toContain('1x');
    expect(withQualityHtml).toContain('data-video-control="quality"');
    expect(withQualityHtml).toContain('流畅');
    expect(withQualityHtml).toContain('aria-label="全屏"');
    expect(withQualityHtml).not.toContain('<input');
    expect(withQualityHtml).not.toContain('controls=""');
    expect(withQualityHtml).toContain('shadow-card');

    const withoutQualityHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        uiStateOverride={{
          status: 'playing',
          currentTime: 10,
          duration: 60,
          canSwitchQuality: false,
          controlsVisible: true,
        }}
      />,
    );
    expect(withoutQualityHtml).not.toContain('data-video-control="quality"');
  });

  it('renders seek feedback overlay and error recovery controls', () => {
    const feedbackHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        uiStateOverride={{
          status: 'playing',
          seekFeedback: { direction: 'forward', label: '+5s', nonce: 1 },
        }}
      />,
    );
    expect(feedbackHtml).toContain('data-video-seek-feedback="forward"');
    expect(feedbackHtml).toContain('+5s');

    const errorHtml = renderToStaticMarkup(
      <MediaVideoPlayer
        src="/api/artifacts/v1/raw"
        title="broken.mp4"
        previewStreamUrl="/api/artifacts/v1/raw?quality=preview"
        isRemote
        uiStateOverride={{ status: 'error', quality: 'preview', canSwitchQuality: true }}
      />,
    );
    expect(errorHtml).toContain('data-video-error-overlay="true"');
    expect(errorHtml).toContain('broken.mp4');
    expect(errorHtml).toContain('data-video-retry="true"');
    expect(errorHtml).toContain('data-video-control-bar="true"');
    expect(errorHtml).not.toContain('data-video-play-original');
    expect(errorHtml).not.toContain('播原画');
  });
});

describe('dual-theme player design tokens', () => {
  it('defines distinct Latte light and Mocha dark --ds-player-* palettes without --ds-player-scrim', () => {
    const css = readFileSync(new URL('../../../../styles/tokens.css', import.meta.url), 'utf8');
    const rootBlock = css.match(/:root\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';
    const darkBlock = css.match(/\.dark\s*\{([\s\S]*?)\n\}/)?.[1] ?? '';

    expect(rootBlock).not.toContain('--ds-player-scrim');
    expect(darkBlock).not.toContain('--ds-player-scrim');
    expect(rootBlock).toContain('--ds-player-stage-bg: #e6e9ef;');
    expect(rootBlock).toContain('--ds-player-fullscreen-bg: #0b0c12;');

    const dualThemeTokens = [
      '--ds-player-stage-bg',
      '--ds-player-thumb-bg',
      '--ds-player-bar-bg',
      '--ds-player-glass-bg',
      '--ds-player-glass-border',
      '--ds-player-glass-shadow',
      '--ds-player-fg',
      '--ds-player-fg-muted',
      '--ds-player-fg-soft',
      '--ds-player-hover-bg',
      '--ds-player-pill-bg',
      '--ds-player-track-bg',
      '--ds-player-buffer-bg',
      '--ds-player-accent',
    ];
    for (const token of dualThemeTokens) {
      expect(rootBlock).toContain(`${token}:`);
      expect(darkBlock).toContain(`${token}:`);
    }
  });
});
