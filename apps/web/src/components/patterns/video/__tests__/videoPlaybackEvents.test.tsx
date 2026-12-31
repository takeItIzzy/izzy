import type { SyntheticEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MediaPreviewCard } from '../../MediaPreviewCard';
import {
  resolveCanPlayEventStatus,
  resolvePlayEventStatus,
  shouldRecoverPlayingOnTimeUpdate,
  shouldTransitionToLoadingOnStalled,
  shouldTransitionToLoadingOnWaiting,
  useVideoElementEventHandlers,
} from '../videoPlaybackEvents';
import {
  runGestureVideoPlay,
  type GesturePlayVideoElement,
  type PendingPlaybackIntent,
} from '../videoPlayerInteraction';
import type { VideoPlayerStatus } from '../videoPlayerTypes';

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeVideoEvent(
  overrides: Partial<HTMLVideoElement> = {},
): SyntheticEvent<HTMLVideoElement> {
  const target = {
    readyState: 0,
    paused: false,
    ended: false,
    currentTime: 0,
    duration: 85.2,
    videoWidth: 1440,
    videoHeight: 900,
    playbackRate: 1,
    muted: false,
    buffered: { length: 0, start: () => 0, end: () => 0 },
    getAttribute: (name: string) => (name === 'src' ? '/api/artifacts/v1/raw' : null),
    ...overrides,
  } as unknown as HTMLVideoElement;
  return { currentTarget: target } as SyntheticEvent<HTMLVideoElement>;
}

describe('videoPlaybackEvents pure transitions', () => {
  it('maps play events to loading until readyState reaches HAVE_FUTURE_DATA (3)', () => {
    expect(resolvePlayEventStatus({ readyState: 0 })).toBe('loading');
    expect(resolvePlayEventStatus({ readyState: 1 })).toBe('loading');
    expect(resolvePlayEventStatus({ readyState: 2 })).toBe('loading');
    expect(resolvePlayEventStatus({ readyState: 3 })).toBe('playing');
    expect(resolvePlayEventStatus({ readyState: 4 })).toBe('playing');
  });

  it('guards waiting and stalled transitions appropriately', () => {
    expect(shouldTransitionToLoadingOnWaiting('idle')).toBe(false);
    expect(shouldTransitionToLoadingOnWaiting('preparing')).toBe(false);
    expect(shouldTransitionToLoadingOnWaiting('error')).toBe(false);
    expect(shouldTransitionToLoadingOnWaiting('playing')).toBe(true);
    expect(shouldTransitionToLoadingOnWaiting('loading')).toBe(true);
    expect(shouldTransitionToLoadingOnWaiting('paused')).toBe(true);

    expect(
      shouldTransitionToLoadingOnStalled('playing', { readyState: 2, paused: false, ended: false }),
    ).toBe(true);
    expect(
      shouldTransitionToLoadingOnStalled('loading', { readyState: 1, paused: false, ended: false }),
    ).toBe(true);
    expect(
      shouldTransitionToLoadingOnStalled('playing', { readyState: 3, paused: false, ended: false }),
    ).toBe(false);
    expect(
      shouldTransitionToLoadingOnStalled('playing', { readyState: 1, paused: true, ended: false }),
    ).toBe(false);
    expect(
      shouldTransitionToLoadingOnStalled('playing', { readyState: 1, paused: false, ended: true }),
    ).toBe(false);
    for (const st of ['idle', 'preparing', 'paused', 'error'] as const) {
      expect(
        shouldTransitionToLoadingOnStalled(st, { readyState: 0, paused: false, ended: false }),
      ).toBe(false);
    }
  });

  it('recovers loading to playing on canplay or timeupdate only when unblocked and ready', () => {
    expect(resolveCanPlayEventStatus('loading', false, { paused: false })).toBe('playing');
    expect(resolveCanPlayEventStatus('loading', false, { paused: true })).toBe('paused');
    expect(resolveCanPlayEventStatus('loading', true, { paused: false })).toBeNull();
    expect(resolveCanPlayEventStatus('playing', false, { paused: false })).toBeNull();

    expect(
      shouldRecoverPlayingOnTimeUpdate('loading', false, {
        readyState: 3,
        paused: false,
        ended: false,
      }),
    ).toBe(true);
    expect(
      shouldRecoverPlayingOnTimeUpdate('loading', true, {
        readyState: 3,
        paused: false,
        ended: false,
      }),
    ).toBe(false);
    expect(
      shouldRecoverPlayingOnTimeUpdate('loading', false, {
        readyState: 2,
        paused: false,
        ended: false,
      }),
    ).toBe(false);
    expect(
      shouldRecoverPlayingOnTimeUpdate('loading', false, {
        readyState: 3,
        paused: true,
        ended: false,
      }),
    ).toBe(false);
  });
});

describe('useVideoElementEventHandlers', () => {
  it('tracks stalled state, avoids premature playing onPlay, and recovers on playing/timeupdate', () => {
    const statusRef: { current: VideoPlayerStatus } = { current: 'playing' };
    const stalledRef = { current: false };
    const pendingIntentRef: { current: PendingPlaybackIntent | null } = { current: null };
    const pendingSeekTargetRef: { current: number | null } = { current: null };
    const notifyStatus = vi.fn((next: VideoPlayerStatus) => {
      statusRef.current = next;
    });
    const syncMetrics = vi.fn();

    let handlers!: ReturnType<typeof useVideoElementEventHandlers>;
    function Probe() {
      handlers = useVideoElementEventHandlers({
        src: '/api/artifacts/v1/raw',
        videoSrc: '/api/artifacts/v1/raw',
        targetStreamUrl: '/api/artifacts/v1/raw',
        effectivePlaybackRate: 1,
        effectiveMuted: false,
        statusRef,
        stalledRef,
        pendingIntentRef,
        pendingSeekTargetRef,
        setVideoDims: vi.fn(),
        setBufferedEnd: vi.fn(),
        syncMetrics,
        resumeFromIntent: vi.fn(),
        notifyStatus,
      });
      return null;
    }
    renderToStaticMarkup(<Probe />);

    handlers.onPlay(makeVideoEvent({ readyState: 1 }));
    expect(statusRef.current).toBe('loading');

    handlers.onStalled(makeVideoEvent({ readyState: 2, paused: false, ended: false }));
    expect(stalledRef.current).toBe(true);
    expect(statusRef.current).toBe('loading');

    handlers.onPlaying(makeVideoEvent({ readyState: 3 }));
    expect(stalledRef.current).toBe(false);
    expect(statusRef.current).toBe('playing');

    statusRef.current = 'loading';
    stalledRef.current = true;
    handlers.onTimeUpdate(makeVideoEvent({ readyState: 3, paused: false, ended: false }));
    expect(stalledRef.current).toBe(false);
    expect(statusRef.current).toBe('playing');
    expect(syncMetrics).toHaveBeenCalledTimes(1);
  });
});

describe('runGestureVideoPlay forceReload and MediaPreviewCard remote wiring', () => {
  it('reloads video element when forceReload is true on the same src', () => {
    const attrs = new Map<string, string>([['src', '/api/artifacts/v1/raw']]);
    const load = vi.fn();
    const play = vi.fn<GesturePlayVideoElement['play']>(() => Promise.resolve());
    const video: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => void attrs.set(name, value),
      load,
      play,
    };

    const started = runGestureVideoPlay({
      getVideo: () => video,
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      isErrorStatus: false,
      forceReload: true,
      commitSync: vi.fn(),
      onPlayBlocked: vi.fn(),
      onFallbackIntent: vi.fn(),
    });

    expect(started).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('keeps remote MediaPreviewCard idle with preload="none" when near viewport', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MediaPreviewCard
          kind="video"
          title="regression-one-take.mp4"
          url="/api/artifacts/art_1/versions/av_1/raw"
          posterUrl="/api/artifacts/art_1/versions/av_1/poster?w=480&fmt=webp"
          previewStreamUrl="/api/artifacts/art_1/versions/av_1/raw?quality=preview"
          isRemote
          sizeBytes={5_383_756}
          fetchMediaMeta={vi.fn(async () => null)}
          status="ready"
        />
      </TooltipProvider>,
    );

    expect(html).toContain('data-media-video-player="true"');
    expect(html).toContain('data-player-status="idle"');
    expect(html).toContain('preload="none"');
    expect(html).toMatch(/<video\b(?![^>]*\bsrc=)/);
  });
});
