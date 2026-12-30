import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import type { AuraSurfaceTone } from '@/components/patterns/aura/auraSurfaceShader';
import { cn } from '@/lib/utils';

export type MobileGlassTone = 'running' | 'waiting_input' | 'done' | 'error' | 'glass' | 'primary';

export type MobileGlassElevation = 'surface' | 'elevated';

export interface MobileLiquidGlassCardProps {
  readonly auraId?: string;
  readonly tone?: MobileGlassTone;
  readonly elevation?: MobileGlassElevation;
  readonly interactive?: boolean;
  readonly className?: string;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly children: ReactNode;
}

const BG_CLASS: Record<MobileGlassTone, string> = {
  running: '[background:var(--ds-wf-node-bg-active)]',
  waiting_input: '[background:var(--ds-wf-node-bg-active)]',
  done: '[background:var(--ds-wf-node-bg-done)]',
  error: '[background:var(--ds-wf-node-bg-done)]',
  glass: '[background:var(--ds-mobile-glass-bg)]',
  primary: '[background:var(--ds-mobile-cta-bg)]',
};

function resolveShadowClass(tone: MobileGlassTone, elevation?: MobileGlassElevation): string {
  if (tone === 'running') return '[box-shadow:var(--ds-wf-node-shadow-running)]';
  if (tone === 'waiting_input') return '[box-shadow:var(--ds-wf-node-shadow-waiting)]';
  if (tone === 'done') return '[box-shadow:var(--ds-wf-node-shadow-done)]';
  if (tone === 'error') return '[box-shadow:var(--ds-wf-node-shadow-error)]';
  if (tone === 'primary') return '[box-shadow:var(--ds-mobile-cta-shadow)]';
  return elevation === 'elevated'
    ? '[box-shadow:var(--ds-mobile-elevated-shadow)]'
    : '[box-shadow:var(--ds-mobile-glass-shadow)]';
}

export function MobileLiquidGlassCard({
  auraId,
  tone = 'glass',
  elevation,
  interactive = false,
  className,
  onClick,
  ariaLabel,
  children,
}: MobileLiquidGlassCardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 320, h: 140 });
  const showAura = tone !== 'glass' && tone !== 'primary' && Boolean(auraId);
  const isActiveAura = tone === 'running' || tone === 'waiting_input';

  useEffect(() => {
    if (!showAura) return;
    const el = ref.current;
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
  }, [showAura]);

  const sharedClass = cn(
    'relative overflow-hidden rounded-2xl backdrop-blur-xl backdrop-saturate-150',
    BG_CLASS[tone],
    resolveShadowClass(tone, elevation),
    (interactive || onClick) &&
      'cursor-pointer outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.985]',
    className,
  );

  const inner = (
    <>
      {showAura && auraId ? (
        <AuraSurfaceLayer
          surfaceId={auraId}
          tone={(tone === 'waiting_input' ? 'waiting' : tone) as AuraSurfaceTone}
          width={size.w}
          height={size.h}
        />
      ) : null}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] overflow-hidden rounded-[inherit]"
      >
        {isActiveAura ? (
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(155deg, var(--ds-wf-glass-veil-1) 0%, var(--ds-wf-glass-veil-2) 48%, var(--ds-wf-glass-veil-3) 100%)',
            }}
          />
        ) : null}
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 22%, transparent 50%)',
          }}
        />
      </div>
      <div className="relative z-10 flex h-full w-full flex-col">{children}</div>
    </>
  );

  if (onClick) {
    return (
      <div
        ref={ref}
        role="button"
        tabIndex={0}
        aria-label={ariaLabel}
        onClick={onClick}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onClick();
          }
        }}
        className={sharedClass}
      >
        {inner}
      </div>
    );
  }

  return (
    <div ref={ref} aria-label={ariaLabel} className={sharedClass}>
      {inner}
    </div>
  );
}
