import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { decodeQrFromVideo, extractPairingCode } from '@/lib/qrScanner';
import { cn } from '@/lib/utils';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';

export type MobileViewfinderStage = 'loading' | 'ready' | 'locked';

export interface MobileQrViewfinderProps {
  readonly onDetected: (code: string) => void;
  readonly onStageChange?: (stage: MobileViewfinderStage) => void;
  readonly disabled?: boolean;
  readonly hasError?: boolean;
}

type ViewfinderStatus = 'starting' | 'scanning' | 'denied' | 'unavailable';

const SCAN_INTERVAL_MS = 180;
const LOCK_DELAY_MS = 480;
const SPRING_EASE = 'linear(0, 0.28 12%, 0.78 28%, 1.08 46%, 1.02 64%, 0.99 82%, 1)';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function MobileQrViewfinder({
  onDetected,
  onStageChange,
  disabled = false,
  hasError = false,
}: MobileQrViewfinderProps) {
  const [status, setStatus] = useState<ViewfinderStatus>('starting');
  const [locked, setLocked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const beamRef = useRef<HTMLDivElement>(null);
  const onDetectedRef = useRef(onDetected);
  const onStageChangeRef = useRef(onStageChange);

  useEffect(() => {
    onDetectedRef.current = onDetected;
  }, [onDetected]);

  useEffect(() => {
    onStageChangeRef.current = onStageChange;
  }, [onStageChange]);

  // Camera stream & periodic QR frame decoding
  useEffect(() => {
    if (disabled) return;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let lockTimer: number | null = null;
    let decoding = false;

    const stopStream = () => {
      if (timer !== null) {
        window.clearInterval(timer);
        timer = null;
      }
      if (stream) {
        for (const track of stream.getTracks()) track.stop();
        stream = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
    };

    const start = async () => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        typeof navigator.mediaDevices.getUserMedia !== 'function'
      ) {
        await Promise.resolve();
        if (!cancelled) setStatus('unavailable');
        return;
      }

      try {
        const mediaStream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 1280 },
          },
          audio: false,
        });
        if (cancelled) {
          for (const track of mediaStream.getTracks()) track.stop();
          return;
        }
        stream = mediaStream;
        const video = videoRef.current;
        if (!video) {
          stopStream();
          return;
        }
        video.srcObject = mediaStream;
        await video.play().catch(() => {});
        if (cancelled) {
          stopStream();
          return;
        }
        setLocked(false);
        setStatus('scanning');

        timer = window.setInterval(() => {
          if (cancelled || decoding || document.visibilityState !== 'visible') return;
          const v = videoRef.current;
          const c = canvasRef.current;
          if (!v || !c) return;
          decoding = true;
          void decodeQrFromVideo(v, c)
            .then((raw) => {
              if (!raw || cancelled) return;
              const code = extractPairingCode(raw);
              if (code) {
                cancelled = true;
                stopStream();
                setLocked(true);
                lockTimer = window.setTimeout(() => {
                  onDetectedRef.current(code);
                }, LOCK_DELAY_MS);
              }
            })
            .catch(() => {})
            .finally(() => {
              decoding = false;
            });
        }, SCAN_INTERVAL_MS);
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : '';
        setStatus(
          name === 'NotAllowedError' || name === 'PermissionDeniedError' ? 'denied' : 'unavailable',
        );
      }
    };

    void start();
    return () => {
      cancelled = true;
      if (lockTimer !== null) {
        window.clearTimeout(lockTimer);
      }
      stopStream();
    };
  }, [attempt, disabled]);

  const isScanning = status === 'scanning' && !disabled && !locked;
  const stage: MobileViewfinderStage = locked
    ? 'locked'
    : status === 'starting'
      ? 'loading'
      : 'ready';

  useEffect(() => {
    onStageChangeRef.current?.(stage);
  }, [stage]);

  // Compositor-thread luminous scan curtain gated by reduced motion and tab visibility
  useEffect(() => {
    const beam = beamRef.current;
    if (!beam || !isScanning || prefersReducedMotion()) return;

    const animation = beam.animate(
      [
        { transform: 'translate3d(0, -100%, 0)', opacity: 0 },
        { transform: 'translate3d(0, 60%, 0)', opacity: 1, offset: 0.16 },
        { transform: 'translate3d(0, 320%, 0)', opacity: 1, offset: 0.84 },
        { transform: 'translate3d(0, 420%, 0)', opacity: 0 },
      ],
      {
        duration: 2400,
        iterations: Infinity,
        easing: 'cubic-bezier(0.42, 0, 0.58, 1)',
      },
    );

    const onVisibility = () => {
      if (document.hidden) {
        animation.pause();
      } else {
        animation.play();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      animation.cancel();
    };
  }, [isScanning]);

  const bezelTone = locked ? 'done' : hasError ? 'error' : 'running';
  const bracketClass = cn(
    'pointer-events-none absolute z-20 size-7 border-2 [filter:var(--ds-scanner-reticle-glow)] motion-safe:transition-[transform,border-color] motion-safe:duration-300',
    locked
      ? 'border-success'
      : isScanning
        ? 'border-primary'
        : 'border-primary/45 dark:border-primary/55',
  );
  const supportsLinear =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('transition-timing-function', SPRING_EASE);
  const reticleStyle = {
    transitionTimingFunction: supportsLinear ? SPRING_EASE : 'ease-out',
  };

  return (
    <MobileLiquidGlassCard
      auraId="mobile-pair-lens"
      tone={bezelTone}
      className="w-full max-w-[304px] rounded-[34px] p-2.5"
    >
      <div className="relative aspect-square w-full overflow-hidden rounded-[24px] border border-border/60 bg-background/55 backdrop-blur-xl dark:bg-card/75">
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          aria-hidden={!isScanning && !locked}
          className={cn(
            'absolute inset-0 h-full w-full object-cover motion-safe:transition-opacity motion-safe:duration-300',
            isScanning || locked ? 'opacity-100' : 'opacity-0',
          )}
        />
        <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

        {/* Optical edge vignette & top-left glass rim highlight */}
        {isScanning ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]"
            style={{ background: 'var(--ds-scanner-vignette)' }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]"
          style={{
            background:
              'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 18%, transparent 44%)',
          }}
        />

        {/* Luminous scan curtain animated on compositor thread */}
        {isScanning ? (
          <div
            ref={beamRef}
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-3 top-0 z-15 flex h-16 flex-col justify-end will-change-transform"
          >
            <div className="h-full w-full" style={{ background: 'var(--ds-scanner-beam-glow)' }} />
            <div className="h-[1.5px] w-full rounded-full bg-primary [box-shadow:0_0_12px_2px_var(--primary)]" />
          </div>
        ) : null}

        {/* Concentric optical corner reticles */}
        <span
          aria-hidden="true"
          style={reticleStyle}
          className={cn(
            bracketClass,
            'top-3.5 left-3.5 rounded-tl-[12px] border-r-0 border-b-0',
            locked && 'translate-x-1.5 translate-y-1.5 scale-95',
          )}
        />
        <span
          aria-hidden="true"
          style={reticleStyle}
          className={cn(
            bracketClass,
            'top-3.5 right-3.5 rounded-tr-[12px] border-b-0 border-l-0',
            locked && '-translate-x-1.5 translate-y-1.5 scale-95',
          )}
        />
        <span
          aria-hidden="true"
          style={reticleStyle}
          className={cn(
            bracketClass,
            'bottom-3.5 left-3.5 rounded-bl-[12px] border-t-0 border-r-0',
            locked && 'translate-x-1.5 -translate-y-1.5 scale-95',
          )}
        />
        <span
          aria-hidden="true"
          style={reticleStyle}
          className={cn(
            bracketClass,
            'right-3.5 bottom-3.5 rounded-br-[12px] border-t-0 border-l-0',
            locked && '-translate-x-1.5 -translate-y-1.5 scale-95',
          )}
        />

        {/* Live active micro-indicator */}
        {isScanning ? (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-3.5 left-1/2 z-20 flex h-5 w-8 -translate-x-1/2 items-center justify-center rounded-full border border-border/50 bg-background/55 backdrop-blur-md"
          >
            <span className="size-1.5 animate-pulse rounded-full bg-success" />
          </span>
        ) : null}

        {!isScanning && status !== 'starting' && !disabled && !locked ? (
          <div className="absolute inset-0 z-15 flex flex-col items-center justify-center gap-3.5">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-44 rounded-full border border-primary/15 bg-primary-soft/10"
            />
            <span
              aria-hidden="true"
              className="pointer-events-none absolute size-28 rounded-full border border-primary/25 bg-primary-soft/15"
            />
            <span className="relative z-10 flex size-14 items-center justify-center rounded-[18px] border border-primary/25 bg-card/80 text-primary-text shadow-card backdrop-blur-xl">
              <ScanLine className="size-6" />
            </span>
            <Button
              type="button"
              variant="surface"
              size="xs"
              onClick={() => {
                setLocked(false);
                setStatus('starting');
                setAttempt((n) => n + 1);
              }}
              className="relative z-10 h-8 rounded-full bg-card/85 px-4 text-[12px] shadow-card backdrop-blur-xl"
            >
              重试
            </Button>
          </div>
        ) : null}
      </div>
    </MobileLiquidGlassCard>
  );
}
