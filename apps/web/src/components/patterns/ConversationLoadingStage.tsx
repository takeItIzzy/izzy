import {
  useCallback,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { AuraOrbLoader } from './AuraOrbLoader';
import styles from './ConversationLoadingStage.module.css';

export interface ConversationLoadingStageProps {
  readonly variant: 'session' | 'butler';
  readonly size?: 'sm' | 'md';
  readonly ariaLabel: string;
  readonly renderCenterpiece?: (ctx: { readonly burstSeq: number }) => ReactNode;
  readonly className?: string;
}

function clampUnit(value: number): number {
  return Math.max(-1, Math.min(1, value));
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Shared minimalist loading stage for normal sessions and Butler chat.
 * Renders only the levitating centerpiece (Fresnel orb or Butler avatar) with subtle cursor follow
 * and playful click feedback (squishy bounce, WebGL pulse, or Butler hop-smile).
 */
export function ConversationLoadingStage({
  variant,
  size = 'md',
  ariaLabel,
  renderCenterpiece,
  className,
}: ConversationLoadingStageProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLSpanElement>(null);
  const [burstSeq, setBurstSeq] = useState(0);

  const handlePointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const el = stageRef.current;
    if (!el || prefersReducedMotion()) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const mx = clampUnit(((e.clientX - rect.left) / rect.width) * 2 - 1);
    const my = clampUnit(((e.clientY - rect.top) / rect.height) * 2 - 1);
    el.style.setProperty('--stage-mx', mx.toFixed(3));
    el.style.setProperty('--stage-my', my.toFixed(3));
  }, []);

  const handlePointerLeave = useCallback(() => {
    const el = stageRef.current;
    if (!el) return;
    el.style.setProperty('--stage-mx', '0');
    el.style.setProperty('--stage-my', '0');
  }, []);

  const handleBurst = useCallback(() => {
    setBurstSeq((n) => n + 1);
    const popEl = popRef.current;
    if (!popEl || prefersReducedMotion() || typeof popEl.animate !== 'function') return;
    popEl.animate(
      [
        { transform: 'scale(1, 1)' },
        { transform: 'scale(1.13, 0.9)' },
        { transform: 'scale(0.95, 1.07)' },
        { transform: 'scale(1.03, 0.98)' },
        { transform: 'scale(1, 1)' },
      ],
      { duration: 460, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, []);

  return (
    <div
      ref={stageRef}
      role="status"
      aria-label={ariaLabel}
      data-loading-stage={variant}
      data-loading-size={size}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      className={cn(
        styles.stage,
        variant === 'butler' ? styles.toneButler : styles.toneSession,
        size === 'sm' && styles.compact,
        className,
      )}
    >
      <div className={styles.scene}>
        <div className={styles.coreMagnet}>
          <div className={styles.coreFloat}>
            <Button
              type="button"
              variant="ghost"
              aria-label={ariaLabel}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleBurst}
              className="relative h-auto w-auto rounded-full border-0 bg-transparent p-1 shadow-none hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring active:not-aria-[haspopup]:translate-y-0"
            >
              <span ref={popRef} className="relative flex flex-col items-center justify-center">
                {renderCenterpiece ? (
                  renderCenterpiece({ burstSeq })
                ) : (
                  <>
                    <div className={styles.orbFrame}>
                      <AuraOrbLoader
                        tone="default"
                        fresnel
                        pulseSeq={burstSeq}
                        className="size-full rounded-full"
                      />
                      <span aria-hidden="true" className={styles.orbRim} />
                    </div>
                    <span aria-hidden="true" className={styles.floorShadow} />
                  </>
                )}
              </span>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
