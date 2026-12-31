import { useEffect, useRef, useState, useSyncExternalStore, type HTMLAttributes } from 'react';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import { cn } from '@/lib/utils';
import type { AuraOrbTone } from './aura/auraGl';
import dotStyles from './aura/AuraOrbDot.module.css';
import {
  clampOrbFrameDeltaSeconds,
  getAuraOrbManager,
  type AuraOrbHandle,
} from './aura/auraOrbManager';

export { clampOrbFrameDeltaSeconds };

const NOOP_SUBSCRIBE = () => () => {};
const getServerWebglSnapshot = () => true;
const subscribeOrbAvailability = (listener: () => void) =>
  getAuraOrbManager()?.subscribeAvailability(() => listener()) ?? (() => {});
const getOrbWebglSnapshot = () => getAuraOrbManager()?.hasWebgl() ?? true;

export interface AuraOrbLoaderProps extends Omit<HTMLAttributes<HTMLElement>, 'children'> {
  readonly pulseSeq?: number;
  readonly size?: 'xs' | 'sm' | 'md';
  readonly label?: string;
  readonly tone?: AuraOrbTone;
  readonly fresnel?: boolean;
}

const SIZE_CLASSES: Record<NonNullable<AuraOrbLoaderProps['size']>, string> = {
  xs: 'size-2.5',
  sm: 'size-5',
  md: 'size-6',
};

const TINY_ORB_THRESHOLD_PX = 12;

export function measureOrbLayoutSize(
  el: Pick<
    HTMLElement,
    'clientWidth' | 'clientHeight' | 'offsetWidth' | 'offsetHeight' | 'getBoundingClientRect'
  >,
): { readonly width: number; readonly height: number } {
  const layoutW = el.clientWidth || el.offsetWidth;
  const layoutH = el.clientHeight || el.offsetHeight;
  if (layoutW > 0 && layoutH > 0) {
    return { width: layoutW, height: layoutH };
  }
  const rect = el.getBoundingClientRect();
  return { width: rect.width, height: rect.height };
}

function isTinySize(size: { readonly width: number; readonly height: number }): boolean {
  return (
    size.width > 0 && size.height > 0 && Math.max(size.width, size.height) <= TINY_ORB_THRESHOLD_PX
  );
}

function OrbDot({
  tone,
  active,
  sizeClass,
  className,
  ariaProps,
  rest,
}: {
  readonly tone: AuraOrbTone;
  readonly active: boolean;
  readonly sizeClass: string;
  readonly className?: string;
  readonly ariaProps:
    | { readonly role: 'status'; readonly 'aria-label': string }
    | { readonly 'aria-hidden': true };
  readonly rest: Omit<HTMLAttributes<HTMLElement>, 'children'>;
}) {
  return (
    <span
      {...rest}
      {...ariaProps}
      data-aura-orb="dot"
      className={cn(
        'pointer-events-none inline-block shrink-0 rounded-full',
        dotStyles.dot,
        tone === 'success' ? dotStyles.success : dotStyles.default,
        !active && dotStyles.paused,
        sizeClass,
        className,
      )}
    />
  );
}

/**
 * Icon-sized or hero flowing diffuse-gradient orb loader driven by L0 `--ds-aura-*` tokens.
 * Tiny (`<= 12px`) dots use pure CSS; larger orbs share a single offscreen WebGL context.
 */
export function AuraOrbLoader({
  pulseSeq = 0,
  size = 'sm',
  label,
  tone = 'default',
  fresnel = false,
  className,
  ...rest
}: AuraOrbLoaderProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const handleRef = useRef<AuraOrbHandle | null>(null);
  const renderActive = useRenderActive();
  const webglAvailable = useSyncExternalStore(
    size === 'xs' ? NOOP_SUBSCRIBE : subscribeOrbAvailability,
    size === 'xs' ? getServerWebglSnapshot : getOrbWebglSnapshot,
    getServerWebglSnapshot,
  );
  const [measuredTiny, setMeasuredTiny] = useState(false);

  const isCssDot = size === 'xs' || measuredTiny || !webglAvailable;

  useEffect(() => {
    if (isCssDot) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const manager = getAuraOrbManager();
    if (!manager || !manager.hasWebgl()) return;

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const nextSize = measureOrbLayoutSize(canvas);
            if (isTinySize(nextSize)) {
              setMeasuredTiny(true);
              return;
            }
            if (nextSize.width > 0 && nextSize.height > 0) {
              handleRef.current?.setSize(nextSize.width, nextSize.height);
            }
          })
        : null;
    ro?.observe(canvas);

    const size = measureOrbLayoutSize(canvas);
    if (isTinySize(size)) {
      return () => {
        ro?.disconnect();
      };
    }

    const handle = manager.register(canvas, {
      tone,
      fresnel,
      pulseSeq,
      width: size.width || 20,
      height: size.height || 20,
      active: renderActive,
    });
    if (!handle) {
      return () => {
        ro?.disconnect();
      };
    }
    handleRef.current = handle;

    return () => {
      ro?.disconnect();
      handleRef.current = null;
      handle.dispose();
    };
    // Dynamic props are synced via dedicated effects below without re-registering.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isCssDot]);

  useEffect(() => {
    handleRef.current?.setPulseSeq(pulseSeq);
  }, [pulseSeq]);

  useEffect(() => {
    handleRef.current?.setTone(tone);
  }, [tone]);

  useEffect(() => {
    handleRef.current?.setFresnel(fresnel);
  }, [fresnel]);

  useEffect(() => {
    handleRef.current?.setActive(renderActive);
  }, [renderActive]);

  const sizeClass = SIZE_CLASSES[size];
  const ariaProps = label
    ? { role: 'status' as const, 'aria-label': label }
    : { 'aria-hidden': true as const };

  if (isCssDot) {
    return (
      <OrbDot
        tone={tone}
        active={renderActive}
        sizeClass={sizeClass}
        className={className}
        ariaProps={ariaProps}
        rest={rest}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      {...rest}
      {...ariaProps}
      className={cn('pointer-events-none block shrink-0', sizeClass, className)}
    />
  );
}
