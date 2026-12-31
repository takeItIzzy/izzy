import { describe, expect, it, vi } from 'vitest';
import {
  applyPendingPlaybackResume,
  classifyPlayRejection,
  hasActiveVideoSource,
  resetVideoElementSource,
  resolveSetQualityAction,
  resolveSurfaceSingleTapAction,
  resolveVideoAspectRatio,
  runGestureVideoPlay,
  shouldRevealControlsOnPointerMove,
  startVideoPlaybackFromGesture,
  togglePlayerFullscreen,
  type GesturePlayVideoElement,
  type PendingPlaybackIntent,
  type ResettableVideoElement,
  type WebkitFullscreenVideoElement,
} from '../videoPlayerInteraction';

describe('video switch unload, gesture playback, and webkit fullscreen guards', () => {
  it('pauses, strips src, and reloads active video elements while skipping already-empty ones', () => {
    const pause = vi.fn();
    const removeAttribute = vi.fn();
    const load = vi.fn();
    const activeVideo: ResettableVideoElement = {
      currentSrc: 'http://127.0.0.1/api/artifacts/a/raw',
      readyState: 2,
      paused: false,
      getAttribute: () => '/api/artifacts/a/raw',
      removeAttribute,
      pause,
      load,
    };
    expect(resetVideoElementSource(activeVideo)).toBe(true);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(removeAttribute).toHaveBeenCalledWith('src');
    expect(load).toHaveBeenCalledTimes(1);

    const idleLoad = vi.fn();
    const idleVideo: ResettableVideoElement = {
      currentSrc: '',
      readyState: 0,
      paused: true,
      getAttribute: () => null,
      removeAttribute: vi.fn(),
      pause: vi.fn(),
      load: idleLoad,
    };
    expect(resetVideoElementSource(idleVideo)).toBe(false);
    expect(idleLoad).not.toHaveBeenCalled();

    expect(hasActiveVideoSource({ getAttribute: () => null }, undefined)).toBe(false);
    expect(hasActiveVideoSource({ getAttribute: () => '/api/artifacts/b/raw' }, undefined)).toBe(
      true,
    );
    expect(hasActiveVideoSource({ getAttribute: () => null }, '/api/artifacts/b/raw')).toBe(true);
  });

  it('starts playback synchronously inside the user gesture stack and handles play errors', async () => {
    const attrs = new Map<string, string>();
    const play = vi.fn<GesturePlayVideoElement['play']>(() => Promise.resolve());
    const load = vi.fn();
    const video: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => {
        attrs.set(name, value);
      },
      load,
      play,
    };
    const onPlayBlocked = vi.fn();

    expect(
      startVideoPlaybackFromGesture(video, {
        targetSrc: '/api/artifacts/v1/raw?quality=preview',
        playbackRate: 1.5,
        muted: true,
        onPlayBlocked,
      }),
    ).toBe(true);
    expect(attrs.get('src')).toBe('/api/artifacts/v1/raw?quality=preview');
    expect(video.playbackRate).toBe(1.5);
    expect(video.muted).toBe(true);
    expect(play).toHaveBeenCalledTimes(1);
    expect(load).not.toHaveBeenCalled();

    expect(
      startVideoPlaybackFromGesture(video, {
        targetSrc: '/api/artifacts/v1/raw?quality=preview',
        playbackRate: 1,
        muted: false,
        reloadOnSameSrc: true,
        onPlayBlocked,
      }),
    ).toBe(true);
    expect(load).toHaveBeenCalledTimes(1);

    play.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error('abort'), { name: 'AbortError' })),
    );
    startVideoPlaybackFromGesture(video, {
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      onPlayBlocked,
    });
    await Promise.resolve();
    expect(onPlayBlocked).not.toHaveBeenCalled();

    play.mockImplementationOnce(() =>
      Promise.reject(Object.assign(new Error('blocked'), { name: 'NotAllowedError' })),
    );
    startVideoPlaybackFromGesture(video, {
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      onPlayBlocked,
    });
    await Promise.resolve();
    expect(onPlayBlocked).toHaveBeenCalledTimes(1);
  });

  it('commits React src synchronously before invoking gesture play without double setAttribute', () => {
    const events: string[] = [];
    const attrs = new Map<string, string>();
    const setAttribute = vi.fn((name: string, value: string) => {
      events.push(`set:${name}=${value}`);
      attrs.set(name, value);
    });
    const load = vi.fn(() => {
      events.push('load');
    });
    const play = vi.fn<GesturePlayVideoElement['play']>(() => {
      events.push(`play:${attrs.get('src') ?? ''}`);
      return Promise.resolve();
    });
    const video: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute,
      load,
      play,
    };
    const onPlayBlocked = vi.fn();
    const onFallbackIntent = vi.fn<(intent: PendingPlaybackIntent) => void>();
    const commitSync = vi.fn((alreadyStarted: boolean) => {
      events.push(`commit:${String(alreadyStarted)}`);
      attrs.set('src', '/api/artifacts/v1/raw?quality=preview');
    });

    const started = runGestureVideoPlay({
      getVideo: () => video,
      targetSrc: '/api/artifacts/v1/raw?quality=preview',
      playbackRate: 1.25,
      muted: true,
      isErrorStatus: false,
      commitSync,
      onPlayBlocked,
      onFallbackIntent,
    });

    expect(started).toBe(true);
    expect(events).toEqual(['commit:true', 'play:/api/artifacts/v1/raw?quality=preview']);
    expect(setAttribute).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(video.playbackRate).toBe(1.25);
    expect(video.muted).toBe(true);
    expect(onFallbackIntent).not.toHaveBeenCalled();
    expect(onPlayBlocked).not.toHaveBeenCalled();
  });

  it('uses pre-commit DOM src for error reload and handles null video or sync play throws', () => {
    const retryAttrs = new Map<string, string>([['src', '/api/artifacts/v1/raw']]);
    const retryLoad = vi.fn();
    const retryPlay = vi.fn<GesturePlayVideoElement['play']>(() => Promise.resolve());
    const retryVideo: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => retryAttrs.get(name) ?? null,
      setAttribute: (name, value) => {
        retryAttrs.set(name, value);
      },
      load: retryLoad,
      play: retryPlay,
    };
    runGestureVideoPlay({
      getVideo: () => retryVideo,
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      isErrorStatus: true,
      commitSync: vi.fn(),
      onPlayBlocked: vi.fn(),
      onFallbackIntent: vi.fn(),
    });
    expect(retryLoad).toHaveBeenCalledTimes(1);
    expect(retryPlay).toHaveBeenCalledTimes(1);

    const switchAttrs = new Map<string, string>([['src', '/api/artifacts/v1/raw?quality=preview']]);
    const switchLoad = vi.fn();
    const switchPlay = vi.fn<GesturePlayVideoElement['play']>(() => Promise.resolve());
    const switchVideo: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => switchAttrs.get(name) ?? null,
      setAttribute: (name, value) => {
        switchAttrs.set(name, value);
      },
      load: switchLoad,
      play: switchPlay,
    };
    runGestureVideoPlay({
      getVideo: () => switchVideo,
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      isErrorStatus: true,
      commitSync: () => {
        switchAttrs.set('src', '/api/artifacts/v1/raw');
      },
      onPlayBlocked: vi.fn(),
      onFallbackIntent: vi.fn(),
    });
    expect(switchLoad).not.toHaveBeenCalled();
    expect(switchPlay).toHaveBeenCalledTimes(1);

    const nullCommit = vi.fn();
    const nullFallback = vi.fn<(intent: PendingPlaybackIntent) => void>();
    expect(
      runGestureVideoPlay({
        getVideo: () => null,
        targetSrc: '/api/artifacts/v2/raw',
        playbackRate: 2,
        muted: true,
        isErrorStatus: false,
        commitSync: nullCommit,
        onPlayBlocked: vi.fn(),
        onFallbackIntent: nullFallback,
      }),
    ).toBe(false);
    expect(nullCommit).toHaveBeenCalledWith(false);
    expect(nullFallback).toHaveBeenCalledWith({
      targetSrc: '/api/artifacts/v2/raw',
      resumeTime: null,
      shouldPlay: true,
      playbackRate: 2,
      muted: true,
    });

    const throwBlocked = vi.fn();
    const throwFallback = vi.fn<(intent: PendingPlaybackIntent) => void>();
    const throwVideo: GesturePlayVideoElement = {
      playbackRate: 1,
      muted: false,
      getAttribute: () => '/api/artifacts/v3/raw',
      setAttribute: vi.fn(),
      load: vi.fn(),
      play: vi.fn(() => {
        throw new Error('NotAllowedError');
      }),
    };
    expect(
      runGestureVideoPlay({
        getVideo: () => throwVideo,
        targetSrc: '/api/artifacts/v3/raw',
        playbackRate: 1,
        muted: false,
        isErrorStatus: false,
        commitSync: vi.fn(),
        onPlayBlocked: throwBlocked,
        onFallbackIntent: throwFallback,
      }),
    ).toBe(false);
    expect(throwBlocked).toHaveBeenCalledTimes(1);
    expect(throwFallback).not.toHaveBeenCalled();
  });

  it('resolves video aspect ratio by candidate priority and falls back to 16/9', () => {
    expect(resolveVideoAspectRatio(null, undefined)).toBeCloseTo(16 / 9);
    expect(resolveVideoAspectRatio({ width: 0, height: 1080 }, { width: 720, height: 1280 })).toBe(
      720 / 1280,
    );
    expect(
      resolveVideoAspectRatio({ width: 1280, height: 720 }, { width: 720, height: 1280 }),
    ).toBeCloseTo(16 / 9);
    expect(resolveVideoAspectRatio({ width: Number.NaN, height: 100 })).toBeCloseTo(16 / 9);
  });

  it('resolves setQuality actions idempotently across preparing, negotiating, and error states', () => {
    const base = {
      canSwitchQuality: true,
      hasPreviewStreamUrl: true,
      hasPreparingResume: false,
      isNegotiating: false,
      isPreviewReadyOrDirect: false,
    };
    const cases: Array<[Partial<Parameters<typeof resolveSetQualityAction>[0]>, string]> = [
      [
        { nextQuality: 'original', currentQuality: 'preview', status: 'preparing' },
        'switch_original_from_gesture',
      ],
      [
        {
          nextQuality: 'original',
          currentQuality: 'original',
          status: 'playing',
          hasPreparingResume: true,
          isNegotiating: true,
        },
        'switch_original_from_gesture',
      ],
      [{ nextQuality: 'preview', currentQuality: 'original', status: 'preparing' }, 'noop'],
      [
        {
          nextQuality: 'preview',
          currentQuality: 'original',
          status: 'playing',
          hasPreparingResume: true,
          isNegotiating: true,
        },
        'noop',
      ],
      [
        { nextQuality: 'original', currentQuality: 'preview', status: 'error' },
        'switch_original_from_gesture',
      ],
      [
        { nextQuality: 'preview', currentQuality: 'original', status: 'playing' },
        'start_preview_negotiation',
      ],
      [
        {
          nextQuality: 'preview',
          currentQuality: 'original',
          status: 'playing',
          isPreviewReadyOrDirect: true,
        },
        'commit_preview',
      ],
    ];
    for (const [overrides, expected] of cases) {
      expect(
        resolveSetQualityAction({ ...base, ...overrides } as Parameters<
          typeof resolveSetQualityAction
        >[0]),
      ).toBe(expected);
    }
  });

  it('catches synchronous InvalidStateError from webkitEnterFullscreen and exit errors', () => {
    const enterThrowVideo: WebkitFullscreenVideoElement = {
      webkitEnterFullscreen: vi.fn(() => {
        throw new Error('InvalidStateError');
      }),
    };
    expect(
      togglePlayerFullscreen(
        null,
        enterThrowVideo,
        null,
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',
      ),
    ).toBe('unsupported');

    const exitThrowVideo: WebkitFullscreenVideoElement = {
      webkitDisplayingFullscreen: true,
      webkitExitFullscreen: vi.fn(() => {
        throw new Error('exit failed');
      }),
    };
    expect(
      togglePlayerFullscreen(
        null,
        exitThrowVideo,
        null,
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)',
      ),
    ).toBe('exited');
  });

  it('resolves surface single-tap actions across idle, mouse hidden controls, and touch hidden controls', () => {
    const tap = (
      status: Parameters<typeof resolveSurfaceSingleTapAction>[0]['status'],
      controlsVisible: boolean,
      isTouch: boolean,
    ) => resolveSurfaceSingleTapAction({ status, controlsVisible, isTouch });
    expect(tap('idle', false, false)).toBe('play');
    expect(tap('idle', false, true)).toBe('play');
    expect(tap('idle', true, true)).toBe('play');
    expect(tap('playing', false, false)).toBe('pause');
    expect(tap('playing', true, false)).toBe('pause');
    expect(tap('playing', false, true)).toBe('reveal_controls');
    expect(tap('playing', true, true)).toBe('pause');
    expect(tap('paused', true, false)).toBe('play');
    expect(tap('paused', true, true)).toBe('play');
    expect(tap('preparing', true, false)).toBe('none');
    expect(tap('loading', true, true)).toBe('none');
    expect(tap('error', true, false)).toBe('none');
  });

  it('reveals controls on mouse pointermove only and ignores touch/pen pointermove jitter', () => {
    expect(shouldRevealControlsOnPointerMove('mouse')).toBe(true);
    expect(shouldRevealControlsOnPointerMove('')).toBe(true);
    expect(shouldRevealControlsOnPointerMove('touch')).toBe(false);
    expect(shouldRevealControlsOnPointerMove('pen')).toBe(false);
  });

  it('preserves error state on NotSupportedError or media error and reloads on retry', async () => {
    const abortErr = Object.assign(new Error('abort'), { name: 'AbortError' });
    const blockedErr = Object.assign(new Error('blocked'), { name: 'NotAllowedError' });
    const unsupportedErr = Object.assign(new Error('unsupported'), { name: 'NotSupportedError' });
    expect(classifyPlayRejection(abortErr)).toBe('ignore');
    expect(classifyPlayRejection(blockedErr, { error: null }, 'loading')).toBe('paused');
    expect(classifyPlayRejection(unsupportedErr, { error: null }, 'loading')).toBe('error');
    expect(classifyPlayRejection(blockedErr, { error: { code: 4 } }, 'loading')).toBe('error');
    expect(classifyPlayRejection(blockedErr, { error: null }, 'error')).toBe('error');

    const attrs = new Map<string, string>([['src', '/api/artifacts/v1/raw']]);
    let status: 'idle' | 'loading' | 'paused' | 'error' = 'error';
    const mediaError = { code: 4 };
    const load = vi.fn();
    const play = vi
      .fn<GesturePlayVideoElement['play']>()
      .mockImplementationOnce(() => Promise.reject(unsupportedErr))
      .mockImplementationOnce(() => Promise.resolve());
    const video: GesturePlayVideoElement = {
      error: mediaError,
      playbackRate: 1,
      muted: false,
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => void attrs.set(name, value),
      load,
      play,
    };
    const onPlayBlocked = vi.fn((next: 'paused' | 'error') => {
      status = next;
    });
    startVideoPlaybackFromGesture(video, {
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      onPlayBlocked,
      getStatus: () => status,
    });
    await Promise.resolve();
    expect(status).toBe('error');
    expect(onPlayBlocked).toHaveBeenCalledWith('error');

    runGestureVideoPlay({
      getVideo: () => video,
      targetSrc: '/api/artifacts/v1/raw',
      playbackRate: 1,
      muted: false,
      isErrorStatus: false,
      commitSync: vi.fn(),
      onPlayBlocked,
      getStatus: () => status,
      onFallbackIntent: vi.fn(),
    });
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(2);

    const resumeBlocked = vi.fn();
    const mkResume = (error: { code: number } | null) => ({
      currentTime: 0,
      duration: 10,
      error,
      playbackRate: 1,
      muted: false,
      play: () => Promise.reject(blockedErr),
      pause: vi.fn(),
    });
    const intent = {
      targetSrc: '/raw',
      resumeTime: null,
      shouldPlay: true,
      playbackRate: 1 as const,
      muted: false,
    };
    applyPendingPlaybackResume(
      mkResume({ code: 4 }),
      intent,
      vi.fn(),
      resumeBlocked,
      () => 'loading',
    );
    applyPendingPlaybackResume(mkResume(null), intent, vi.fn(), resumeBlocked, () => 'loading');
    await Promise.resolve();
    expect(resumeBlocked.mock.calls).toEqual([['error'], ['paused']]);
  });
});
