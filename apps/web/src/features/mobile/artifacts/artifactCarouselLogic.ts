import type { ArtifactMeta } from '@izzy/shared';

export function resolveArtifactSlides(
  sortedArtifacts: readonly ArtifactMeta[],
  currentArtifact: ArtifactMeta,
): readonly ArtifactMeta[] {
  return sortedArtifacts.some((item) => item.id === currentArtifact.id)
    ? sortedArtifacts
    : [currentArtifact];
}

export function resolveClosestSlideIndex(
  scrollLeft: number,
  slideOffsets: readonly number[],
): number {
  if (slideOffsets.length === 0) return 0;
  let closestIdx = 0;
  let minDistance = Number.POSITIVE_INFINITY;
  for (let i = 0; i < slideOffsets.length; i++) {
    const distance = Math.abs(scrollLeft - slideOffsets[i]!);
    if (distance < minDistance) {
      minDistance = distance;
      closestIdx = i;
    }
  }
  return closestIdx;
}

export function shouldMountArtifactSlide(
  slideIndex: number,
  activeIndex: number,
  previewIndex: number,
): boolean {
  return Math.abs(slideIndex - activeIndex) <= 1 || Math.abs(slideIndex - previewIndex) <= 1;
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function scrollTrackToOffset(
  track: HTMLElement,
  targetLeft: number,
  targetId: string,
  pendingTargetIdRef: { current: string | null },
  pendingOriginScrollLeftRef: { current: number | null },
): void {
  const behavior: ScrollBehavior = prefersReducedMotion() ? 'instant' : 'smooth';
  if (behavior === 'smooth' && typeof track.scrollTo === 'function') {
    pendingTargetIdRef.current = targetId;
    pendingOriginScrollLeftRef.current = track.scrollLeft;
    track.scrollTo({ left: targetLeft, behavior });
  } else {
    pendingTargetIdRef.current = null;
    pendingOriginScrollLeftRef.current = null;
    track.scrollLeft = targetLeft;
  }
}

interface SnapEvent extends Event {
  readonly snapTargetInline?: Element | null;
}

const SETTLE_DEBOUNCE_MS = 120;

export function bindArtifactCarouselTrack(opts: {
  readonly track: HTMLElement;
  readonly getSlides: () => readonly ArtifactMeta[];
  readonly getSlideElement: (id: string) => HTMLElement | null | undefined;
  readonly getCurrentArtifactId: () => string;
  readonly pendingTargetIdRef: { current: string | null };
  readonly pendingOriginScrollLeftRef: { current: number | null };
  readonly onPreviewChange: (artifactId: string | null) => void;
  readonly onSettle: (artifact: ArtifactMeta, index: number, total: number) => void;
}): () => void {
  const {
    track,
    getSlides,
    getSlideElement,
    getCurrentArtifactId,
    pendingTargetIdRef,
    pendingOriginScrollLeftRef,
    onPreviewChange,
    onSettle,
  } = opts;
  const supportsSnapChanging = 'onscrollsnapchanging' in HTMLElement.prototype;
  const supportsScrollEnd = 'onscrollend' in window;
  let rafId: number | null = null;
  let settleTimer: number | null = null;

  const clearPending = () => {
    pendingTargetIdRef.current = null;
    pendingOriginScrollLeftRef.current = null;
  };
  const getSlideOffsets = () =>
    getSlides().map((item) => getSlideElement(item.id)?.offsetLeft ?? 0);

  const handleSettled = () => {
    const list = getSlides();
    if (list.length === 0) return;
    const settledIdx = resolveClosestSlideIndex(track.scrollLeft, getSlideOffsets());
    const settled = list[settledIdx];
    if (!settled) return;

    if (pendingTargetIdRef.current !== null) {
      const originLeft = pendingOriginScrollLeftRef.current;
      if (
        originLeft !== null &&
        Math.abs(track.scrollLeft - originLeft) <= 1 &&
        settled.id !== pendingTargetIdRef.current
      ) {
        return;
      }
      clearPending();
    }
    onSettle(settled, settledIdx, list.length);
  };

  const onScrollSnapChanging = (event: Event) => {
    if (pendingTargetIdRef.current !== null) return;
    const targetId = (event as SnapEvent).snapTargetInline?.getAttribute('data-artifact-slide-id');
    if (targetId) {
      onPreviewChange(targetId === getCurrentArtifactId() ? null : targetId);
    }
  };

  const onScroll = () => {
    if (!supportsSnapChanging && pendingTargetIdRef.current === null && rafId === null) {
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        if (pendingTargetIdRef.current !== null) return;
        const list = getSlides();
        const closest = list[resolveClosestSlideIndex(track.scrollLeft, getSlideOffsets())];
        if (closest) {
          onPreviewChange(closest.id === getCurrentArtifactId() ? null : closest.id);
        }
      });
    }
    if (!supportsScrollEnd) {
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        handleSettled();
      }, SETTLE_DEBOUNCE_MS);
    }
  };

  track.addEventListener('pointerdown', clearPending, { passive: true });
  track.addEventListener('touchstart', clearPending, { passive: true });
  track.addEventListener('wheel', clearPending, { passive: true });
  track.addEventListener('scroll', onScroll, { passive: true });
  if (supportsSnapChanging) track.addEventListener('scrollsnapchanging', onScrollSnapChanging);
  if (supportsScrollEnd) track.addEventListener('scrollend', handleSettled);
  return () => {
    if (rafId !== null) window.cancelAnimationFrame(rafId);
    if (settleTimer !== null) window.clearTimeout(settleTimer);
    track.removeEventListener('pointerdown', clearPending);
    track.removeEventListener('touchstart', clearPending);
    track.removeEventListener('wheel', clearPending);
    track.removeEventListener('scroll', onScroll);
    if (supportsSnapChanging) track.removeEventListener('scrollsnapchanging', onScrollSnapChanging);
    if (supportsScrollEnd) track.removeEventListener('scrollend', handleSettled);
  };
}
