import { useCallback, useEffect, useRef } from 'react';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import { paintBotSphere2D } from '@/features/workspaces/badges/botCanvas2d';
import {
  evaluateBotGreetPose,
  evaluateBotPlayfulHopPose,
  evaluateBotSettlePose,
  evaluateBotWorkingPose,
  NEUTRAL_BOT_POSE,
} from '@/features/workspaces/badges/botMotion';
import { cn } from '@/lib/utils';

export interface ButlerAvatarCanvasProps {
  readonly size?: number;
  readonly mode?: 'idle' | 'working';
  readonly showShadow?: boolean;
  readonly interactive?: boolean;
  readonly greetSeq?: number;
  readonly className?: string;
}

const MAX_DPR = 2;

function isReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Standalone DPR-aware canvas avatar matching the reference Bot sphere.
 * Uses zero RAF while idle; runs shared living choreography while working or greeted.
 */
export function ButlerAvatarCanvas({
  size = 28,
  mode = 'idle',
  showShadow = false,
  interactive = false,
  greetSeq = 0,
  className,
}: ButlerAvatarCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef<number | null>(null);
  const renderActive = useRenderActive();
  const renderActiveRef = useRef(renderActive);
  const prevModeRef = useRef<'idle' | 'working'>(mode);
  const lastGreetSeqRef = useRef(0);
  const animRef = useRef<{
    kind: 'idle' | 'greet' | 'playful_hop' | 'working' | 'settling';
    startTs: number;
  }>({
    kind: mode === 'working' ? 'working' : 'idle',
    startTs: 0,
  });

  const paint = useCallback(
    (pose = NEUTRAL_BOT_POSE) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(
        typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
        MAX_DPR,
      );
      const px = Math.max(1, Math.round(size * dpr));
      if (canvas.width !== px || canvas.height !== px) {
        canvas.width = px;
        canvas.height = px;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      paintBotSphere2D(ctx, px, pose, { showShadow });
    },
    [showShadow, size],
  );

  const stopLoop = useCallback(() => {
    if (rafRef.current !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  const startLoop = useCallback(() => {
    if (
      rafRef.current !== null ||
      typeof window === 'undefined' ||
      document.hidden ||
      !renderActiveRef.current
    ) {
      return;
    }
    const tick = (ts: number) => {
      if (document.hidden || !renderActiveRef.current) {
        rafRef.current = null;
        return;
      }
      const anim = animRef.current;
      if (anim.kind === 'idle') {
        rafRef.current = null;
        paint(NEUTRAL_BOT_POSE);
        return;
      }
      if (isReducedMotion()) {
        paint(
          anim.kind === 'working' ? { ...NEUTRAL_BOT_POSE, glowPulse: 0.65 } : NEUTRAL_BOT_POSE,
        );
        if (anim.kind !== 'working') anim.kind = 'idle';
        rafRef.current = null;
        return;
      }
      const elapsed = ts - anim.startTs;
      if (anim.kind === 'working') {
        paint(evaluateBotWorkingPose(elapsed));
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }
      if (anim.kind === 'playful_hop') {
        const res = evaluateBotPlayfulHopPose(elapsed);
        paint(res.pose);
        if (res.done) {
          if (prevModeRef.current === 'working') {
            anim.kind = 'working';
            anim.startTs = ts;
            rafRef.current = window.requestAnimationFrame(tick);
            return;
          }
          anim.kind = 'idle';
          rafRef.current = null;
          return;
        }
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }
      if (anim.kind === 'greet') {
        const res = evaluateBotGreetPose(elapsed);
        paint(res.pose);
        if (res.done) {
          anim.kind = 'idle';
          rafRef.current = null;
          return;
        }
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }
      const res = evaluateBotSettlePose(elapsed);
      paint(res.pose);
      if (res.done) {
        anim.kind = 'idle';
        rafRef.current = null;
        return;
      }
      rafRef.current = window.requestAnimationFrame(tick);
    };
    rafRef.current = window.requestAnimationFrame(tick);
  }, [paint]);

  useEffect(() => {
    const prev = prevModeRef.current;
    prevModeRef.current = mode;

    if (mode === 'working') {
      animRef.current = { kind: 'working', startTs: performance.now() };
      if (isReducedMotion()) {
        paint({ ...NEUTRAL_BOT_POSE, glowPulse: 0.65 });
      } else {
        startLoop();
      }
    } else if (prev === 'working') {
      if (isReducedMotion() || document.hidden) {
        stopLoop();
        animRef.current = { kind: 'idle', startTs: 0 };
        paint(NEUTRAL_BOT_POSE);
      } else {
        animRef.current = { kind: 'settling', startTs: performance.now() };
        startLoop();
      }
    } else if (animRef.current.kind === 'idle') {
      paint(NEUTRAL_BOT_POSE);
    }
  }, [mode, paint, startLoop, stopLoop]);

  useEffect(() => {
    renderActiveRef.current = renderActive;
    if (!renderActive) {
      stopLoop();
      return;
    }
    if (animRef.current.kind === 'working' && !isReducedMotion()) {
      startLoop();
    } else if (animRef.current.kind === 'idle') {
      paint(NEUTRAL_BOT_POSE);
    }
  }, [paint, renderActive, startLoop, stopLoop]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
        if (animRef.current.kind !== 'working') {
          animRef.current = { kind: 'idle', startTs: 0 };
          paint(NEUTRAL_BOT_POSE);
        }
      } else if (
        animRef.current.kind === 'working' &&
        renderActiveRef.current &&
        !isReducedMotion()
      ) {
        startLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopLoop();
    };
  }, [paint, startLoop, stopLoop]);

  useEffect(() => {
    if (greetSeq <= lastGreetSeqRef.current) return;
    lastGreetSeqRef.current = greetSeq;
    if (isReducedMotion() || document.hidden) return;
    animRef.current = { kind: 'playful_hop', startTs: performance.now() };
    startLoop();
  }, [greetSeq, startLoop]);

  const handlePointerEnter = () => {
    if (
      !interactive ||
      animRef.current.kind === 'working' ||
      isReducedMotion() ||
      document.hidden
    ) {
      return;
    }
    animRef.current = { kind: 'greet', startTs: performance.now() };
    startLoop();
  };

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      width={size}
      height={size}
      onPointerEnter={interactive ? handlePointerEnter : undefined}
      style={{ width: size, height: size }}
      className={cn('block shrink-0 select-none', interactive && 'cursor-pointer', className)}
    />
  );
}
