import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { RefreshCw } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { renderStyledQrToCanvas } from './styledQrRenderer';

export interface PairingQrStageProps {
  readonly open: boolean;
  readonly pairUrl: string | null;
  readonly isExpired: boolean;
  readonly loadingPairing: boolean;
  readonly onRefreshPairing: () => void;
}

const QR_CSS_SIZE = 184;
const MAX_TILT_DEG = 5;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function PairingQrStage({
  open,
  pairUrl,
  isExpired,
  loadingPairing,
  onRefreshPairing,
}: PairingQrStageProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0, sx: 50, sy: 50, active: false });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!open || !canvas || !pairUrl) return;
    let cancelled = false;
    const styles = window.getComputedStyle(document.documentElement);
    const inkColor = styles.getPropertyValue('--ds-qr-ink').trim() || '#1e1e2e';
    const surfaceColor = styles.getPropertyValue('--ds-qr-surface').trim() || '#ffffff';

    void renderStyledQrToCanvas(canvas, pairUrl, {
      cssSize: QR_CSS_SIZE,
      inkColor,
      surfaceColor,
    }).catch(() => {
      if (!cancelled) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, pairUrl]);

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (isExpired || prefersReducedMotion()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const px = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const py = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
    setTilt({
      rx: (0.5 - py) * MAX_TILT_DEG * 2,
      ry: (px - 0.5) * MAX_TILT_DEG * 2,
      sx: px * 100,
      sy: py * 100,
      active: true,
    });
  };

  const handlePointerLeave = () => {
    setTilt({ rx: 0, ry: 0, sx: 50, sy: 50, active: false });
  };

  return (
    <div
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
      style={{
        transform:
          tilt.active && !isExpired
            ? `perspective(680px) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg)`
            : 'perspective(680px) rotateX(0deg) rotateY(0deg)',
      }}
      className={cn(
        'relative overflow-hidden rounded-[28px] bg-card/75 p-2.5 [box-shadow:var(--ds-mobile-glass-shadow)] backdrop-blur-xl will-change-transform',
        tilt.active
          ? 'motion-safe:transition-transform motion-safe:duration-75 motion-safe:ease-out'
          : 'motion-safe:transition-transform motion-safe:duration-300 motion-safe:ease-out',
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-10 rounded-[inherit]"
        style={{
          background:
            'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 22%, transparent 50%)',
        }}
      />
      <div
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-0 z-20 rounded-[inherit] motion-safe:transition-opacity motion-safe:duration-200',
          tilt.active && !isExpired ? 'opacity-100' : 'opacity-0',
        )}
        style={{
          background: `radial-gradient(circle 140px at ${tilt.sx}% ${tilt.sy}%, var(--ds-mobile-rim-1), transparent 72%)`,
        }}
      />

      <div className="relative flex size-[204px] items-center justify-center overflow-hidden rounded-[20px] p-2.5 shadow-card ring-1 ring-border/35 [background:var(--ds-qr-surface)]">
        {pairUrl ? (
          <>
            <canvas
              ref={canvasRef}
              width={QR_CSS_SIZE}
              height={QR_CSS_SIZE}
              aria-label="配对二维码"
              className={cn(
                'block size-[184px] motion-safe:transition-[opacity,filter] motion-safe:duration-200',
                isExpired && 'opacity-20 blur-[1.5px]',
              )}
            />
            <span
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute top-1/2 left-1/2 flex size-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[10px] p-1 shadow-card ring-1 ring-border/25 [background:var(--ds-qr-surface)] motion-safe:transition-opacity motion-safe:duration-200',
                isExpired && 'opacity-25',
              )}
            >
              <img src="./izzy-logo.svg" alt="Izzy" className="size-full rounded-[8px]" />
            </span>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center">
            <AuraOrbLoader size="md" className="size-7" />
          </div>
        )}

        {isExpired && pairUrl ? (
          <Button
            type="button"
            variant="surface"
            size="sm"
            disabled={loadingPairing}
            onClick={onRefreshPairing}
            className="absolute z-30 gap-1.5 rounded-full bg-popover/95 px-4 shadow-popover backdrop-blur-xl"
          >
            <RefreshCw className={cn('size-3.5', loadingPairing && 'animate-spin')} />
            <span>刷新</span>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
