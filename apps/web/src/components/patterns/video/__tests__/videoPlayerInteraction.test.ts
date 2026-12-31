import { describe, expect, it, vi } from 'vitest';
import {
  accumulateSeekTarget,
  applyPendingPlaybackResume,
  classifyTapTransition,
  DOUBLE_TAP_WINDOW_MS,
  isIphoneUserAgent,
  isPlayerInFullscreen,
  resolvePlayerKeyboardAction,
  resolveTapHalfZone,
  shouldApplyPendingIntentImmediately,
  shouldIgnoreSurfaceTap,
  togglePlayerFullscreen,
  type FullscreenCapableContainer,
  type FullscreenCapableDocument,
  type PlaybackResumeVideoElement,
  type WebkitFullscreenVideoElement,
} from '../videoPlayerInteraction';

function makeTarget(matches: readonly string[], isContentEditable = false): EventTarget {
  return {
    isContentEditable,
    closest(selector: string) {
      return matches.some((token) => selector.includes(token)) ? ({} as Element) : null;
    },
  } as unknown as EventTarget;
}

describe('accumulateSeekTarget', () => {
  it('stacks rapid forward and backward taps without falling back to lagged currentTime', () => {
    const t1 = accumulateSeekTarget({
      pendingTarget: null,
      currentTime: 10,
      duration: 60,
      deltaSec: 5,
    });
    expect(t1).toBe(15);
    const t2 = accumulateSeekTarget({
      pendingTarget: t1,
      currentTime: 10,
      duration: 60,
      deltaSec: 5,
    });
    expect(t2).toBe(20);
    const t3 = accumulateSeekTarget({
      pendingTarget: t2,
      currentTime: 10,
      duration: 60,
      deltaSec: -5,
    });
    expect(t3).toBe(15);
    const t4 = accumulateSeekTarget({
      pendingTarget: null,
      currentTime: 18,
      duration: 60,
      deltaSec: 5,
    });
    expect(t4).toBe(23);
  });

  it('clamps accumulated seeks to [0, duration]', () => {
    expect(
      accumulateSeekTarget({ pendingTarget: 58, currentTime: 50, duration: 60, deltaSec: 5 }),
    ).toBe(60);
    expect(
      accumulateSeekTarget({ pendingTarget: 2, currentTime: 10, duration: 60, deltaSec: -5 }),
    ).toBe(0);
  });
});

describe('applyPendingPlaybackResume', () => {
  function createMockVideo(overrides?: Partial<PlaybackResumeVideoElement>) {
    const play = vi.fn<PlaybackResumeVideoElement['play']>(() => Promise.resolve());
    const pause = vi.fn<PlaybackResumeVideoElement['pause']>();
    const video: PlaybackResumeVideoElement = {
      currentTime: 0,
      duration: 90,
      playbackRate: 1,
      muted: false,
      play,
      pause,
      ...overrides,
    };
    return { video, play, pause };
  }

  it('restores rate, mute, clamped time, and resumes playback when shouldPlay is true', () => {
    const { video, play, pause } = createMockVideo({ duration: 40 });
    const onTimeSync = vi.fn();
    const onPlayBlocked = vi.fn();

    applyPendingPlaybackResume(
      video,
      {
        targetSrc: '/api/artifacts/v1/raw',
        resumeTime: 55,
        shouldPlay: true,
        playbackRate: 1.5,
        muted: true,
      },
      onTimeSync,
      onPlayBlocked,
    );

    expect(video.playbackRate).toBe(1.5);
    expect(video.muted).toBe(true);
    expect(video.currentTime).toBe(40);
    expect(onTimeSync).toHaveBeenCalledWith(40);
    expect(play).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
    expect(onPlayBlocked).not.toHaveBeenCalled();
  });

  it('keeps paused state and notifies callback when shouldPlay is false or play rejects', async () => {
    const pausedMock = createMockVideo();
    const onBlockedPaused = vi.fn();
    applyPendingPlaybackResume(
      pausedMock.video,
      {
        targetSrc: '/api/artifacts/v1/raw',
        resumeTime: 12,
        shouldPlay: false,
        playbackRate: 1.25,
        muted: false,
      },
      vi.fn(),
      onBlockedPaused,
    );
    expect(pausedMock.pause).toHaveBeenCalledTimes(1);
    expect(pausedMock.play).not.toHaveBeenCalled();
    expect(onBlockedPaused).toHaveBeenCalledTimes(1);

    const rejectedMock = createMockVideo({
      play: vi.fn(() => Promise.reject(new Error('Autoplay blocked'))),
    });
    const onBlockedRejected = vi.fn();
    applyPendingPlaybackResume(
      rejectedMock.video,
      {
        targetSrc: '/api/artifacts/v1/raw',
        resumeTime: null,
        shouldPlay: true,
        playbackRate: 1,
        muted: false,
      },
      vi.fn(),
      onBlockedRejected,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(onBlockedRejected).toHaveBeenCalledTimes(1);

    const abortedMock = createMockVideo({
      play: vi.fn(() =>
        Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
      ),
    });
    const onBlockedAborted = vi.fn();
    applyPendingPlaybackResume(
      abortedMock.video,
      {
        targetSrc: '/api/artifacts/v1/raw',
        resumeTime: null,
        shouldPlay: true,
        playbackRate: 1,
        muted: false,
      },
      vi.fn(),
      onBlockedAborted,
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(onBlockedAborted).not.toHaveBeenCalled();
  });
});

describe('togglePlayerFullscreen and isIphoneUserAgent', () => {
  it('distinguishes iPhone/iPod from iPad, Android, and desktop', () => {
    expect(
      isIphoneUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605'),
    ).toBe(true);
    expect(isIphoneUserAgent('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)')).toBe(
      true,
    );
    expect(isIphoneUserAgent('Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605')).toBe(
      false,
    );
    expect(isIphoneUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36')).toBe(
      false,
    );
    expect(isIphoneUserAgent('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(false);
  });

  it('uses container requestFullscreen on desktop/iPad/Android and webkitEnterFullscreen on iPhone or unsupported containers', () => {
    const reqFs = vi.fn(() => Promise.resolve());
    const enterFs = vi.fn();
    const container = { requestFullscreen: reqFs } as unknown as Element &
      FullscreenCapableContainer;
    const video: WebkitFullscreenVideoElement = { webkitEnterFullscreen: enterFs };
    const doc: FullscreenCapableDocument = { fullscreenElement: null, exitFullscreen: vi.fn() };

    expect(togglePlayerFullscreen(container, video, doc, 'Mozilla/5.0 (iPad; CPU OS 18_0)')).toBe(
      'container',
    );
    expect(reqFs).toHaveBeenCalledTimes(1);
    expect(enterFs).not.toHaveBeenCalled();

    expect(
      togglePlayerFullscreen(container, video, doc, 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)'),
    ).toBe('video');
    expect(enterFs).toHaveBeenCalledTimes(1);

    const bareContainer = {} as Element & FullscreenCapableContainer;
    expect(
      togglePlayerFullscreen(bareContainer, video, doc, 'Mozilla/5.0 (Macintosh; Intel Mac OS X)'),
    ).toBe('video');
    expect(enterFs).toHaveBeenCalledTimes(2);
  });

  it('exits container fullscreen or iPhone webkit fullscreen when already active', () => {
    const exitFs = vi.fn(() => Promise.resolve());
    const webkitExitFs = vi.fn();
    const container = { requestFullscreen: vi.fn() } as unknown as Element &
      FullscreenCapableContainer;
    const activeDoc: FullscreenCapableDocument = {
      fullscreenElement: container,
      exitFullscreen: exitFs,
    };
    const video: WebkitFullscreenVideoElement = {
      webkitDisplayingFullscreen: true,
      webkitExitFullscreen: webkitExitFs,
    };

    expect(isPlayerInFullscreen(container, null, activeDoc)).toBe(true);
    expect(togglePlayerFullscreen(container, null, activeDoc, 'Macintosh')).toBe('exited');
    expect(exitFs).toHaveBeenCalledTimes(1);

    const idleDoc: FullscreenCapableDocument = { fullscreenElement: null };
    expect(isPlayerInFullscreen(container, video, idleDoc)).toBe(true);
    expect(togglePlayerFullscreen(container, video, idleDoc, 'iPhone')).toBe('exited');
    expect(webkitExitFs).toHaveBeenCalledTimes(1);
  });
});

describe('resolvePlayerKeyboardAction', () => {
  it('maps ArrowLeft, ArrowRight, and Space while honoring status and focus exclusions', () => {
    const containerTarget = makeTarget([]);
    expect(
      resolvePlayerKeyboardAction({ key: 'ArrowLeft', target: containerTarget }, 'playing'),
    ).toBe('seek_backward');
    expect(
      resolvePlayerKeyboardAction({ key: 'ArrowRight', target: containerTarget }, 'paused'),
    ).toBe('seek_forward');
    expect(
      resolvePlayerKeyboardAction({ key: ' ', code: 'Space', target: containerTarget }, 'playing'),
    ).toBe('toggle_play');
    expect(
      resolvePlayerKeyboardAction({ key: ' ', code: 'Space', target: containerTarget }, 'idle'),
    ).toBe('toggle_play');
    expect(
      resolvePlayerKeyboardAction({ key: 'ArrowLeft', target: containerTarget }, 'idle'),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction(
        { key: ' ', code: 'Space', target: containerTarget },
        'preparing',
      ),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction(
        { key: 'ArrowLeft', metaKey: true, target: containerTarget },
        'playing',
      ),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction(
        { key: 'ArrowRight', target: makeTarget(['[role="menuitem"]']) },
        'playing',
      ),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction(
        { key: ' ', code: 'Space', target: makeTarget(['button']) },
        'playing',
      ),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction(
        { key: ' ', code: 'Space', target: makeTarget(['[data-slot="popover-content"]']) },
        'playing',
      ),
    ).toBeNull();
    expect(
      resolvePlayerKeyboardAction({ key: 'ArrowLeft', target: makeTarget([], true) }, 'playing'),
    ).toBeNull();
  });
});

describe('surface tap and double-tap helpers', () => {
  it('splits video width into left and right halves and ignores control bar targets', () => {
    expect(resolveTapHalfZone(149, { left: 100, width: 100 })).toBe('left');
    expect(resolveTapHalfZone(150, { left: 100, width: 100 })).toBe('right');
    expect(shouldIgnoreSurfaceTap(makeTarget(['[data-video-control-bar="true"]']))).toBe(true);
    expect(shouldIgnoreSurfaceTap(makeTarget(['button']))).toBe(true);
    expect(shouldIgnoreSurfaceTap(makeTarget(['[role="slider"]']))).toBe(true);
    expect(shouldIgnoreSurfaceTap(makeTarget([]))).toBe(false);
  });

  it('detects left/right double-taps, chains triple-taps, resets cross-side, and expires after window', () => {
    const first = classifyTapTransition(null, { time: 1000, side: 'right' });
    expect(first.kind).toBe('single_pending');

    const second = classifyTapTransition(first.nextRecord, { time: 1180, side: 'right' });
    expect(second).toEqual({
      kind: 'double_tap',
      deltaSec: 5,
      nextRecord: { time: 1180, side: 'right' },
    });

    const third = classifyTapTransition(second.nextRecord, { time: 1350, side: 'right' });
    expect(third.kind).toBe('double_tap');
    if (third.kind === 'double_tap') expect(third.deltaSec).toBe(5);

    const crossSide = classifyTapTransition(third.nextRecord, { time: 1450, side: 'left' });
    expect(crossSide.kind).toBe('single_pending');

    const leftDouble = classifyTapTransition(crossSide.nextRecord, { time: 1650, side: 'left' });
    expect(leftDouble.kind).toBe('double_tap');
    if (leftDouble.kind === 'double_tap') expect(leftDouble.deltaSec).toBe(-5);

    const expired = classifyTapTransition(leftDouble.nextRecord, {
      time: 1650 + DOUBLE_TAP_WINDOW_MS + 1,
      side: 'left',
    });
    expect(expired.kind).toBe('single_pending');
  });
});

describe('shouldApplyPendingIntentImmediately', () => {
  const baseIntent = {
    targetSrc: '/api/artifacts/v1/raw',
    shouldPlay: true,
    playbackRate: 1 as const,
    muted: false,
  };

  it('allows immediate apply when resumeTime is null', () => {
    expect(
      shouldApplyPendingIntentImmediately(
        { src: '/api/artifacts/v1/raw', currentSrc: '/other', readyState: 0 },
        { ...baseIntent, resumeTime: null },
      ),
    ).toBe(true);
  });

  it('waits when readyState is stale from a previous currentSrc and resumes once matched', () => {
    expect(
      shouldApplyPendingIntentImmediately(
        {
          src: '/api/artifacts/v1/raw',
          currentSrc: '/api/artifacts/v1/raw?quality=preview',
          readyState: 4,
        },
        { ...baseIntent, resumeTime: 18 },
      ),
    ).toBe(false);

    expect(
      shouldApplyPendingIntentImmediately(
        {
          src: '/api/artifacts/v1/raw',
          currentSrc: '/api/artifacts/v1/raw',
          readyState: 1,
        },
        { ...baseIntent, resumeTime: 18 },
      ),
    ).toBe(true);

    expect(
      shouldApplyPendingIntentImmediately(
        { src: '/api/artifacts/v1/raw', currentSrc: '', readyState: 2 },
        { ...baseIntent, resumeTime: 18 },
      ),
    ).toBe(false);
  });
});
