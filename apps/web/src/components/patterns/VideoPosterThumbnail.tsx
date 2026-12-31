import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface VideoPosterThumbnailProps {
  readonly posterUrl?: string;
  readonly title: string;
  readonly isVisible?: boolean;
  readonly playButtonSize?: 'sm' | 'md';
  readonly className?: string;
}

/**
 * Static video poster surface for lists and canvas cards with zero `<video>` network traffic.
 * Smoothly falls back to a theme-adaptive placeholder with a frosted play icon when poster is absent or fails.
 */
export function VideoPosterThumbnail({
  posterUrl,
  title,
  isVisible = true,
  playButtonSize = 'md',
  className,
}: VideoPosterThumbnailProps) {
  const imgRef = useRef<HTMLImageElement>(null);
  const [loadedUrl, setLoadedUrl] = useState<string | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const shouldRenderImg = Boolean(posterUrl && isVisible && failedUrl !== posterUrl);
  const isLoaded = Boolean(shouldRenderImg && loadedUrl === posterUrl);

  useEffect(() => {
    if (
      shouldRenderImg &&
      posterUrl &&
      imgRef.current?.complete &&
      imgRef.current.naturalWidth > 0
    ) {
      setLoadedUrl(posterUrl);
    }
  }, [posterUrl, shouldRenderImg]);

  return (
    <div
      data-video-poster-thumbnail="true"
      data-poster-state={shouldRenderImg ? (isLoaded ? 'loaded' : 'loading') : 'placeholder'}
      className={cn(
        'relative flex h-full w-full items-center justify-center overflow-hidden [background-image:var(--ds-player-thumb-bg)]',
        className,
      )}
    >
      {shouldRenderImg && posterUrl ? (
        <img
          ref={imgRef}
          src={posterUrl}
          alt={title}
          draggable={false}
          loading="lazy"
          decoding="async"
          onLoad={() => setLoadedUrl(posterUrl)}
          onError={() => setFailedUrl(posterUrl)}
          className={cn(
            'pointer-events-none block h-full w-full object-cover select-none motion-safe:transition-opacity motion-safe:duration-[var(--ds-duration-base)]',
            isLoaded ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 flex items-center justify-center"
      >
        <span
          className={cn(
            'flex items-center justify-center rounded-full border border-[var(--ds-player-glass-border)] bg-[var(--ds-player-glass-bg)] text-[var(--ds-player-fg)] shadow-[var(--ds-player-glass-shadow)] backdrop-blur-md',
            playButtonSize === 'sm' ? 'size-8' : 'size-10',
          )}
        >
          <Play
            className={cn('ml-0.5 fill-current', playButtonSize === 'sm' ? 'size-3.5' : 'size-4')}
          />
        </span>
      </div>
    </div>
  );
}
