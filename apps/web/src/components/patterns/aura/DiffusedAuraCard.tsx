import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { AuraSurfaceLayer } from './AuraSurfaceLayer';
import type { AuraSurfaceTone } from './auraSurfaceShader';

export type DiffusedAuraCardTone = 'waiting' | 'running' | 'done' | 'error' | 'neutral';
export type DiffusedAuraCardSurface = 'workflow' | 'glass';

export interface DiffusedAuraCardProps {
  readonly as?: 'div' | 'article';
  readonly rounded?: '20px' | '2xl';
  readonly surface?: DiffusedAuraCardSurface;
  readonly auraId: string;
  readonly tone: DiffusedAuraCardTone;
  readonly className?: string;
  readonly contentClassName?: string;
  readonly children: ReactNode;
}

const SURFACE_TONE_MAP: Record<DiffusedAuraCardTone, AuraSurfaceTone> = {
  waiting: 'waiting',
  running: 'running',
  done: 'done',
  error: 'error',
  neutral: 'idle',
};

const BG_CLASS_BY_TONE: Record<DiffusedAuraCardTone, string> = {
  waiting: '[background:var(--ds-wf-node-bg-active)]',
  running: '[background:var(--ds-wf-node-bg-active)]',
  done: '[background:var(--ds-wf-node-bg-done)]',
  error: '[background:var(--ds-wf-node-bg-done)]',
  neutral: '[background:var(--ds-wf-node-bg)]',
};

const SHADOW_CLASS_BY_TONE: Record<DiffusedAuraCardTone, string> = {
  waiting: '[box-shadow:var(--ds-wf-node-shadow-waiting)]',
  running: '[box-shadow:var(--ds-wf-node-shadow-running)]',
  done: '[box-shadow:var(--ds-wf-node-shadow-done)]',
  error: '[box-shadow:var(--ds-wf-node-shadow-error)]',
  neutral: '[box-shadow:var(--ds-wf-node-shadow)]',
};

const GLASS_VEIL_BG =
  'linear-gradient(155deg, var(--ds-wf-glass-veil-1) 0%, var(--ds-wf-glass-veil-2) 48%, var(--ds-wf-glass-veil-3) 100%)';
const GLASS_SHEEN_BG =
  'linear-gradient(135deg, var(--ds-wf-glass-sheen-1) 0%, var(--ds-wf-glass-sheen-2) 18%, transparent 36%)';
const MOBILE_RIM_BG =
  'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 22%, transparent 50%)';

export function DiffusedAuraCard({
  as = 'div',
  rounded = '20px',
  surface = 'workflow',
  auraId,
  tone,
  className,
  contentClassName,
  children,
}: DiffusedAuraCardProps) {
  const divRef = useRef<HTMLDivElement>(null);
  const articleRef = useRef<HTMLElement>(null);
  const [size, setSize] = useState({ w: 420, h: 168 });
  const showAura = tone !== 'neutral';
  const isActiveAura = tone === 'waiting' || tone === 'running';
  const isGlassSurface = surface === 'glass';

  useEffect(() => {
    if (!showAura) return;
    const el = as === 'article' ? articleRef.current : divRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        setSize((prev) =>
          Math.abs(prev.w - nextW) > 2 || Math.abs(prev.h - nextH) > 2
            ? { w: nextW, h: nextH }
            : prev,
        );
      }
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [as, showAura]);

  const bgClass =
    isGlassSurface && tone === 'neutral'
      ? '[background:var(--ds-mobile-glass-bg)]'
      : BG_CLASS_BY_TONE[tone];
  const shadowClass =
    isGlassSurface && tone === 'neutral'
      ? '[box-shadow:var(--ds-mobile-elevated-shadow)]'
      : SHADOW_CLASS_BY_TONE[tone];
  const rootClassName = cn(
    'relative overflow-hidden backdrop-blur-xl backdrop-saturate-150 motion-safe:transition-shadow motion-safe:duration-300',
    rounded === '2xl' ? 'rounded-2xl' : 'rounded-[20px]',
    bgClass,
    shadowClass,
    className,
  );

  const inner = (
    <>
      {showAura ? (
        <AuraSurfaceLayer
          surfaceId={auraId}
          tone={SURFACE_TONE_MAP[tone]}
          width={size.w}
          height={size.h}
        />
      ) : null}

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden rounded-[inherit]"
      >
        {isActiveAura ? (
          <div className="absolute inset-0" style={{ background: GLASS_VEIL_BG }} />
        ) : null}
        <div
          className={cn('absolute inset-0', !isGlassSurface && !showAura && 'opacity-75')}
          style={{ background: isGlassSurface ? MOBILE_RIM_BG : GLASS_SHEEN_BG }}
        />
      </div>

      <div className={cn('relative z-10 flex min-w-0 flex-col', contentClassName)}>{children}</div>
    </>
  );

  if (as === 'article') {
    return (
      <article ref={articleRef} className={rootClassName}>
        {inner}
      </article>
    );
  }

  return (
    <div ref={divRef} className={rootClassName}>
      {inner}
    </div>
  );
}
