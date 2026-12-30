import { useEffect, useState } from 'react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { cn } from '@/lib/utils';

export type HeroOrbMode = 'hidden' | 'loading' | 'success';

export interface HeroAuraOrbProps {
  readonly tone?: 'default' | 'success';
  readonly pulseSeq?: number;
  readonly label?: string;
  readonly className?: string;
}

export function HeroAuraOrb({
  tone = 'default',
  pulseSeq = 0,
  label,
  className,
}: HeroAuraOrbProps) {
  return (
    <div className={cn('relative flex size-[124px] items-center justify-center', className)}>
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute -inset-6 -z-10 rounded-full opacity-60 blur-2xl motion-safe:transition-colors motion-safe:duration-300',
          tone === 'success' ? 'bg-success/25' : 'bg-primary/25',
        )}
      />
      <div
        className={cn(
          'relative flex size-[124px] items-center justify-center rounded-full motion-safe:transition-shadow motion-safe:duration-300 motion-safe:ease-out',
          tone === 'success'
            ? '[box-shadow:var(--ds-orb-hero-shadow-success)]'
            : '[box-shadow:var(--ds-orb-hero-shadow)]',
        )}
      >
        <AuraOrbLoader
          tone={tone}
          fresnel
          pulseSeq={pulseSeq}
          label={label}
          className="size-full rounded-full"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background:
              'linear-gradient(140deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 28%, transparent 56%)',
          }}
        />
      </div>
    </div>
  );
}

const ORB_EXIT_MS = 300;

export interface HeroOrbStageProps {
  readonly mode: HeroOrbMode;
  readonly label?: string;
}

export function HeroOrbStage({ mode, label }: HeroOrbStageProps) {
  const [prevMode, setPrevMode] = useState<HeroOrbMode>(mode);
  const [mounted, setMounted] = useState(mode !== 'hidden');
  const [entered, setEntered] = useState(false);
  const [lastTone, setLastTone] = useState<'default' | 'success'>(
    mode === 'success' ? 'success' : 'default',
  );
  const [pulseSeq, setPulseSeq] = useState(mode === 'success' ? 1 : 0);

  if (prevMode !== mode) {
    setPrevMode(mode);
    if (mode !== 'hidden') {
      setLastTone(mode === 'success' ? 'success' : 'default');
      if (mode === 'success') {
        setPulseSeq((n) => n + 1);
      }
      setMounted(true);
    } else {
      setEntered(false);
    }
  }

  useEffect(() => {
    if (mode !== 'hidden') {
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setEntered(true));
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }

    if (!mounted) return;
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, ORB_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [mode, mounted]);

  if (!mounted) return null;

  return (
    <div
      aria-hidden={mode === 'hidden'}
      className={cn(
        'pointer-events-none fixed inset-0 z-40 flex items-center justify-center motion-safe:transition-opacity motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]',
        entered
          ? 'opacity-100 motion-safe:duration-[420ms]'
          : 'opacity-0 motion-safe:duration-[280ms]',
      )}
    >
      <div
        className={cn(
          'motion-safe:transition-[transform,filter] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]',
          entered
            ? 'scale-100 blur-0 motion-safe:duration-[420ms]'
            : mode === 'hidden' && lastTone === 'success'
              ? 'scale-[1.08] blur-[6px] motion-safe:duration-[280ms]'
              : 'scale-[0.74] blur-[8px] motion-safe:duration-[280ms]',
        )}
      >
        <HeroAuraOrb tone={lastTone} pulseSeq={pulseSeq} label={label} />
      </div>
    </div>
  );
}

export const MobileHeroOrbStage = HeroOrbStage;
