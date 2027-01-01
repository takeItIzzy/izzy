import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ArtifactMeta } from '@izzy/shared';
import { ArrowUpRight, ChevronLeft, ChevronRight, ExternalLink } from 'lucide-react';
import { daemonClient } from '@/api/daemonClient';
import { openExternalUrl } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { resolveHtmlBrowserOpenUrl } from '@/components/patterns/SandboxedHtmlFrame';
import { Button } from '@/components/ui/button';
import { useWorkspaceMediaAdapter } from '@/features/artifacts/useWorkspaceMediaAdapter';
import {
  useWorkbenchNavigation,
  WorkbenchNavigationOverride,
  type OpenArtifactOptions,
} from '@/features/navigation/WorkbenchNavigationContext';
import { formatFileSize } from '@/lib/attachments';
import {
  getCurrentDetailImageWidth,
  isRemoteMediaMode,
  MOBILE_CAROUSEL_NEIGHBOR_WIDTH,
  resolveRemoteDetailImageUrl,
  resolveVideoDelivery,
} from '@/lib/mediaDelivery';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  bindArtifactCarouselTrack,
  resolveArtifactSlides,
  scrollTrackToOffset,
  shouldMountArtifactSlide,
} from './artifactCarouselLogic';
import { MobileArtifactSlide } from './MobileArtifactSlide';

const EMPTY_IDS: readonly string[] = [];
const EMPTY_SLIDES: readonly ArtifactMeta[] = [];

export interface MobileArtifactPreviewScreenProps {
  readonly workspaceId: string;
  readonly artifactId: string;
  readonly onBack: () => void;
  readonly onSelectArtifact: (artifactId: string) => void;
  readonly onJumpSession: (workspaceId: string, sessionId: string) => void;
}

export function MobileArtifactPreviewScreen({
  workspaceId,
  artifactId,
  onBack,
  onSelectArtifact,
  onJumpSession,
}: MobileArtifactPreviewScreenProps) {
  const theme = useWorkbenchStore((s) => s.theme);
  const artifactIds = useWorkbenchStore((s) => s.artifactIdsByWorkspace[workspaceId] ?? EMPTY_IDS);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const artifactContentById = useWorkbenchStore((s) => s.artifactContentById);
  const ensureArtifactContent = useWorkbenchStore((s) => s.ensureArtifactContent);
  const setLightboxArtifact = useWorkbenchStore((s) => s.setLightboxArtifact);
  const createAnnotation = useWorkbenchStore((s) => s.createAnnotation);
  const mediaCapabilities = useWorkbenchStore((s) => s.mediaCapabilities);

  const trackRef = useRef<HTMLDivElement>(null);
  const slideRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const prevBtnRef = useRef<HTMLButtonElement>(null);
  const nextBtnRef = useRef<HTMLButtonElement>(null);

  const [prevArtifactId, setPrevArtifactId] = useState(artifactId);
  const [visualArtifactId, setVisualArtifactId] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  if (artifactId !== prevArtifactId) {
    setPrevArtifactId(artifactId);
    setVisualArtifactId(null);
  }

  const sortedArtifacts = useMemo(() => {
    const list: ArtifactMeta[] = [];
    for (const id of artifactIds) {
      const item = artifactsById[id];
      if (item) list.push(item);
    }
    return list.sort((a, b) => b.updatedAt - a.updatedAt);
  }, [artifactIds, artifactsById]);

  const artifact = artifactsById[artifactId];
  const hasArtifact = Boolean(artifact);
  const slides = useMemo(
    () => (artifact ? resolveArtifactSlides(sortedArtifacts, artifact) : EMPTY_SLIDES),
    [artifact, sortedArtifacts],
  );

  const routeIdx = useMemo(
    () => slides.findIndex((item) => item.id === artifactId),
    [artifactId, slides],
  );

  const displayArtifactId =
    visualArtifactId && slides.some((item) => item.id === visualArtifactId)
      ? visualArtifactId
      : artifactId;
  const displayIdx = useMemo(() => {
    const found = slides.findIndex((item) => item.id === displayArtifactId);
    return found >= 0 ? found : Math.max(0, routeIdx);
  }, [displayArtifactId, routeIdx, slides]);
  const displayArtifact = slides[displayIdx] ?? artifact;

  const prevItem = displayIdx > 0 ? slides[displayIdx - 1] : undefined;
  const nextItem =
    displayIdx >= 0 && displayIdx < slides.length - 1 ? slides[displayIdx + 1] : undefined;
  const hasPrev = Boolean(prevItem);
  const hasNext = Boolean(nextItem);

  const nav = useWorkbenchNavigation();
  const handleOpenLinkedArtifact = useCallback(
    (nextArtifactId: string, opts?: OpenArtifactOptions) => {
      const targetArtifact = useWorkbenchStore.getState().artifactsById[nextArtifactId];
      if (targetArtifact?.workspaceId === workspaceId) return onSelectArtifact(nextArtifactId);
      nav.openArtifact(
        nextArtifactId,
        targetArtifact ? { workspaceId: targetArtifact.workspaceId } : opts,
      );
    },
    [nav, onSelectArtifact, workspaceId],
  );
  const mediaAdapter = useWorkspaceMediaAdapter({
    workspaceId,
    readOnly: false,
    onOpenArtifact: handleOpenLinkedArtifact,
  });

  const slidesRef = useRef(slides);
  const artifactIdRef = useRef(artifactId);
  const onSelectArtifactRef = useRef(onSelectArtifact);
  const pendingTargetIdRef = useRef<string | null>(null);
  const pendingOriginScrollLeftRef = useRef<number | null>(null);
  const hasInitializedScrollRef = useRef(false);
  const lastSyncedArtifactIdRef = useRef<string | null>(null);
  const lastSyncedIndexRef = useRef<number>(-1);
  const lastTrackWidthRef = useRef<number>(0);
  const lastActivatedNavRef = useRef<'prev' | 'next' | null>(null);

  useEffect(() => {
    slidesRef.current = slides;
    artifactIdRef.current = artifactId;
    onSelectArtifactRef.current = onSelectArtifact;
  }, [artifactId, onSelectArtifact, slides]);

  // Prefetch content for active legacy HTML and markdown slides/neighbors
  useEffect(() => {
    if (displayArtifact && displayArtifact.kind === 'html' && !displayArtifact.previewUrl) {
      void ensureArtifactContent(displayArtifact.id);
    }
    for (const item of [prevItem, displayArtifact, nextItem]) {
      if (item && item.kind === 'markdown') {
        void ensureArtifactContent(item.id);
      }
    }
  }, [displayArtifact, ensureArtifactContent, nextItem, prevItem]);

  // Keep track scroll position aligned on mount, reorder, and external route changes
  useLayoutEffect(() => {
    const track = trackRef.current;
    const targetSlide = slideRefs.current[artifactId];
    if (!track || !targetSlide || track.clientWidth <= 0) return;

    const targetLeft = targetSlide.offsetLeft;
    if (!hasInitializedScrollRef.current) {
      hasInitializedScrollRef.current = true;
      lastTrackWidthRef.current = track.clientWidth;
      lastSyncedArtifactIdRef.current = artifactId;
      lastSyncedIndexRef.current = routeIdx;
      track.scrollLeft = targetLeft;
      return;
    }

    if (artifactId === lastSyncedArtifactIdRef.current && routeIdx !== lastSyncedIndexRef.current) {
      lastSyncedIndexRef.current = routeIdx;
      track.scrollLeft = targetLeft;
      return;
    }

    if (artifactId !== lastSyncedArtifactIdRef.current) {
      lastSyncedArtifactIdRef.current = artifactId;
      lastSyncedIndexRef.current = routeIdx;
      if (
        pendingTargetIdRef.current === artifactId ||
        Math.abs(track.scrollLeft - targetLeft) <= 2
      ) {
        return;
      }
      scrollTrackToOffset(
        track,
        targetLeft,
        artifactId,
        pendingTargetIdRef,
        pendingOriginScrollLeftRef,
      );
    }
  }, [artifactId, routeIdx, slides.length]);

  // Re-align only when track width changes (ignore height-only mobile Safari URL bar resizes)
  useEffect(() => {
    const track = trackRef.current;
    if (!track || typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(() => {
      const nextWidth = track.clientWidth;
      if (nextWidth <= 0 || nextWidth === lastTrackWidthRef.current) return;
      lastTrackWidthRef.current = nextWidth;
      if (!hasInitializedScrollRef.current) {
        hasInitializedScrollRef.current = true;
        lastSyncedArtifactIdRef.current = artifactIdRef.current;
        lastSyncedIndexRef.current = slidesRef.current.findIndex(
          (item) => item.id === artifactIdRef.current,
        );
      }
      const activeSlideEl = slideRefs.current[artifactIdRef.current];
      if (pendingTargetIdRef.current === null && activeSlideEl) {
        track.scrollLeft = activeSlideEl.offsetLeft;
      }
    });
    observer.observe(track);
    return () => observer.disconnect();
  }, [hasArtifact]);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;
    return bindArtifactCarouselTrack({
      track,
      getSlides: () => slidesRef.current,
      getSlideElement: (id) => slideRefs.current[id],
      getCurrentArtifactId: () => artifactIdRef.current,
      pendingTargetIdRef,
      pendingOriginScrollLeftRef,
      onPreviewChange: (nextId) => {
        setVisualArtifactId((prev) => (prev === nextId ? prev : nextId));
      },
      onSettle: (settled, settledIdx, total) => {
        setVisualArtifactId(null);
        if (settled.id !== artifactIdRef.current) {
          setLiveAnnouncement(`${settled.title}，第 ${settledIdx + 1} / ${total} 个产物`);
          onSelectArtifactRef.current(settled.id);
        }
      },
    });
  }, [hasArtifact]);

  // Redirect focus to the opposite control when prev/next becomes disabled after click
  useEffect(() => {
    const lastNav = lastActivatedNavRef.current;
    if (lastNav === 'prev' && !hasPrev) {
      lastActivatedNavRef.current = null;
      if (document.activeElement === document.body || document.activeElement === prevBtnRef.current)
        nextBtnRef.current?.focus();
    } else if (lastNav === 'next' && !hasNext) {
      lastActivatedNavRef.current = null;
      if (document.activeElement === document.body || document.activeElement === nextBtnRef.current)
        prevBtnRef.current?.focus();
    }
  }, [hasPrev, hasNext]);

  const originSession = useMemo(() => {
    const findOriginSession = (sessionId: string) => {
      const raw = sessionsById[sessionId];
      return raw?.kind === 'side' && raw.parentSessionId
        ? (sessionsById[raw.parentSessionId] ?? raw)
        : (raw ?? null);
    };
    return displayArtifact ? findOriginSession(displayArtifact.sessionId) : null;
  }, [displayArtifact, sessionsById]);

  if (!artifact || !displayArtifact) {
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center px-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="返回"
            onClick={onBack}
          >
            <ChevronLeft className="size-5" />
          </Button>
        </header>
        <div className="flex flex-1 items-center justify-center text-[13px] text-muted-foreground">
          未找到产物
        </div>
      </div>
    );
  }

  const displayRawUrl = daemonClient.resolveAssetUrl(displayArtifact.rawUrl);
  const displayPreviewUrl =
    displayArtifact.kind === 'html' && displayArtifact.previewUrl
      ? daemonClient.resolveAssetUrl(displayArtifact.previewUrl)
      : undefined;
  const remoteMedia = isRemoteMediaMode();
  const activeImageWidth = getCurrentDetailImageWidth(true);

  const scrollToArtifact = (target: ArtifactMeta, direction: 'prev' | 'next') => {
    const targetIdx = slides.findIndex((item) => item.id === target.id);
    lastActivatedNavRef.current = direction;
    setVisualArtifactId(null);
    setLiveAnnouncement(`${target.title}，第 ${targetIdx + 1} / ${slides.length} 个产物`);
    onSelectArtifact(target.id);
    const track = trackRef.current;
    const targetSlide = slideRefs.current[target.id];
    if (!track || !targetSlide) return;
    scrollTrackToOffset(
      track,
      targetSlide.offsetLeft,
      target.id,
      pendingTargetIdRef,
      pendingOriginScrollLeftRef,
    );
  };

  return (
    <WorkbenchNavigationOverride openArtifact={handleOpenLinkedArtifact}>
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-2 px-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-circle"
            aria-label="返回"
            onClick={onBack}
            className="size-10"
          >
            <ChevronLeft className="size-5" />
          </Button>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-center gap-1.5">
              <ArtifactTypeIcon kind={displayArtifact.kind} className="size-3.5 shrink-0" />
              <span className="truncate text-[14px] font-semibold text-foreground">
                {displayArtifact.title}
              </span>
            </div>
            <div className="truncate font-mono text-[11px] text-muted-foreground tabular-nums">
              {formatFileSize(displayArtifact.sizeBytes)}
            </div>
          </div>

          {slides.length > 1 ? (
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                ref={prevBtnRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="上一个"
                disabled={!prevItem}
                onClick={() => prevItem && scrollToArtifact(prevItem, 'prev')}
                className="touch-manipulation"
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                ref={nextBtnRef}
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="下一个"
                disabled={!nextItem}
                onClick={() => nextItem && scrollToArtifact(nextItem, 'next')}
                className="touch-manipulation"
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>
          ) : null}
        </header>

        {originSession || displayArtifact.kind === 'html' ? (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
            {originSession ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => onJumpSession(workspaceId, originSession.id)}
                className="h-7 min-w-0 shrink gap-1 rounded-lg px-2 text-[11.5px] text-secondary-foreground"
              >
                <ArrowUpRight className="size-3.5 shrink-0 text-primary" />
                <span className="truncate">{originSession.title}</span>
              </Button>
            ) : (
              <span />
            )}

            {displayArtifact.kind === 'html' ? (
              <Button
                type="button"
                variant="surface"
                size="xs"
                onClick={() => {
                  const target = resolveHtmlBrowserOpenUrl(displayPreviewUrl ?? displayRawUrl);
                  if (target) openExternalUrl(target);
                }}
                className="h-7 shrink-0 gap-1 rounded-lg px-2.5 text-[11.5px]"
              >
                <ExternalLink className="size-3" />
                <span>在 Safari 中打开</span>
              </Button>
            ) : null}
          </div>
        ) : null}

        <div
          ref={trackRef}
          data-artifact-carousel-track="true"
          role="region"
          aria-roledescription="carousel"
          aria-label="产物内容"
          tabIndex={0}
          className="relative flex min-h-0 flex-1 touch-manipulation overflow-x-auto overflow-y-hidden overscroll-x-contain [scroll-snap-type:x_mandatory] [scrollbar-width:none] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring [&::-webkit-scrollbar]:hidden"
        >
          {slides.map((item, idx) => {
            const isMounted = shouldMountArtifactSlide(idx, Math.max(0, routeIdx), displayIdx);
            const isActiveSlide = item.id === displayArtifactId;
            const itemRawUrl = daemonClient.resolveAssetUrl(item.rawUrl);
            const itemPreviewUrl =
              item.kind === 'html' && item.previewUrl
                ? daemonClient.resolveAssetUrl(item.previewUrl)
                : undefined;
            const imageDelivery =
              item.kind === 'image'
                ? resolveRemoteDetailImageUrl(
                    item.rawUrl,
                    (path, opts) => daemonClient.resolveAssetUrl(path, opts),
                    {
                      isRemote: remoteMedia,
                      width: isActiveSlide ? activeImageWidth : MOBILE_CAROUSEL_NEIGHBOR_WIDTH,
                      mimeType: item.mimeType,
                    },
                  )
                : undefined;
            const videoDelivery =
              item.kind === 'video'
                ? resolveVideoDelivery(
                    item.rawUrl,
                    (path, opts) => daemonClient.resolveAssetUrl(path, opts),
                    {
                      isRemote: remoteMedia,
                      mediaCapabilities,
                      getMediaMeta: (urlPath, signal) =>
                        daemonClient.getArtifactMediaMeta(urlPath, signal),
                    },
                  )
                : undefined;
            return (
              <div
                key={item.id}
                ref={(el) => {
                  slideRefs.current[item.id] = el;
                }}
                data-artifact-slide-id={item.id}
                role="group"
                aria-roledescription="slide"
                aria-label={`${idx + 1} / ${slides.length}`}
                className="flex h-full w-full shrink-0 flex-col overflow-hidden p-2.5 pb-[max(12px,env(safe-area-inset-bottom,0px))] [scroll-snap-align:start] [scroll-snap-stop:always]"
              >
                {isMounted ? (
                  <MobileArtifactSlide
                    workspaceId={workspaceId}
                    artifact={item}
                    rawUrl={itemRawUrl}
                    previewUrl={itemPreviewUrl}
                    imageDisplayUrl={imageDelivery?.previewUrl}
                    allowLoadOriginal={Boolean(imageDelivery?.allowLoadOriginal)}
                    isRemote={videoDelivery?.isRemote}
                    posterUrl={videoDelivery?.posterUrl}
                    previewStreamUrl={videoDelivery?.previewStreamUrl}
                    fetchMediaMeta={videoDelivery?.fetchMediaMeta}
                    isActive={isActiveSlide}
                    theme={theme}
                    content={artifactContentById[item.id]}
                    mediaAdapter={mediaAdapter}
                    onJumpSession={onJumpSession}
                    onPreviewImage={setLightboxArtifact}
                    onCreateAnnotation={(sessionId, anchor, rect) => {
                      void createAnnotation(sessionId, anchor, rect);
                    }}
                  />
                ) : null}
              </div>
            );
          })}
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {liveAnnouncement}
        </p>
      </div>
    </WorkbenchNavigationOverride>
  );
}
