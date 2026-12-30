import { useCallback, useEffect, useRef, useState } from 'react';
import { DaemonApiError } from '@/api/daemonClient';
import { mobileApi } from '@/api/mobileApi';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useVisualViewportInset } from '@/lib/visualViewport';
import { type HeroOrbMode } from '@/components/patterns/HeroAuraOrb';
import { PairingBrandCrest } from '@/features/pairing/PairingBrandCrest';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import { MobileQrViewfinder, type MobileViewfinderStage } from './MobileQrViewfinder';

export interface MobilePairingGateProps {
  readonly onPaired: () => void;
  readonly onOrbModeChange?: (mode: HeroOrbMode) => void;
  readonly initialError?: string | null;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export function MobilePairingGate({
  onPaired,
  onOrbModeChange,
  initialError = null,
}: MobilePairingGateProps) {
  useVisualViewportInset(true);
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pairedSuccess, setPairedSuccess] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(initialError);
  const [viewfinderStage, setViewfinderStage] = useState<MobileViewfinderStage>('loading');
  const digitRowRef = useRef<HTMLDivElement>(null);
  const onOrbModeChangeRef = useRef(onOrbModeChange);

  useEffect(() => {
    onOrbModeChangeRef.current = onOrbModeChange;
  }, [onOrbModeChange]);

  const orbMode: HeroOrbMode =
    viewfinderStage === 'locked' || pairedSuccess
      ? 'success'
      : viewfinderStage === 'loading' || submitting
        ? 'loading'
        : 'hidden';
  const fullScreenOrbActive = orbMode !== 'hidden';

  useEffect(() => {
    onOrbModeChangeRef.current?.(orbMode);
  }, [orbMode]);

  const isComplete = code.length === 6;
  const activeIdx = Math.min(code.length, 5);

  const triggerErrorShake = useCallback(() => {
    const row = digitRowRef.current;
    if (!row || prefersReducedMotion()) return;
    row.animate(
      [
        { transform: 'translate3d(0, 0, 0)' },
        { transform: 'translate3d(-7px, 0, 0)' },
        { transform: 'translate3d(6px, 0, 0)' },
        { transform: 'translate3d(-4px, 0, 0)' },
        { transform: 'translate3d(2px, 0, 0)' },
        { transform: 'translate3d(0, 0, 0)' },
      ],
      { duration: 320, easing: 'ease-out' },
    );
  }, []);

  const exchange = useCallback(
    async (rawCode: string) => {
      if (rawCode.length !== 6) {
        setErrorMessage('配对码无效或已过期');
        triggerErrorShake();
        return;
      }
      setSubmitting(true);
      setErrorMessage(null);
      try {
        await mobileApi.exchangePairingCode({ code: rawCode });
        setPairedSuccess(true);
        notifyToast('success', '配对成功');
        onPaired();
      } catch (err) {
        setPairedSuccess(false);
        if (err instanceof DaemonApiError) {
          if (err.code === 'PAIRING_RATE_LIMITED') {
            setErrorMessage('尝试次数过多，请稍后再试');
          } else {
            setErrorMessage('配对码无效或已过期');
          }
        } else {
          setErrorMessage(err instanceof Error ? err.message : '连接失败');
        }
        setCode('');
        triggerErrorShake();
      } finally {
        setSubmitting(false);
      }
    },
    [onPaired, triggerErrorShake],
  );

  const renderSlot = (idx: number) => {
    const digit = code[idx];
    const isActive = focused && idx === activeIdx;
    return (
      <div
        key={idx}
        aria-hidden="true"
        className={cn(
          'relative flex h-[46px] flex-1 items-center justify-center overflow-hidden rounded-[12px] border font-mono text-[20px] font-semibold tabular-nums motion-safe:transition-[border-color,box-shadow,background-color] motion-safe:duration-150',
          errorMessage
            ? 'border-destructive/55 bg-card/85 text-foreground shadow-card'
            : isActive
              ? 'border-primary/75 bg-card text-foreground shadow-card ring-2 ring-primary/20'
              : digit
                ? 'border-border-strong bg-card text-foreground shadow-card'
                : 'border-border-strong/55 bg-background/55 dark:bg-card/55',
        )}
      >
        <span
          className={cn(
            'motion-safe:transition-[transform,opacity] motion-safe:duration-150 motion-safe:ease-out',
            digit ? 'scale-100 opacity-100' : 'scale-50 opacity-0',
          )}
        >
          {digit ?? '0'}
        </span>
        {!digit && !isActive ? (
          <span className="absolute size-1.5 rounded-full bg-border-strong/65" />
        ) : null}
        {!digit && isActive ? (
          <span className="absolute bottom-2 h-[2.5px] w-4 rounded-full bg-primary motion-safe:animate-pulse" />
        ) : null}
      </div>
    );
  };

  return (
    <div
      style={{ paddingBottom: 'var(--mobile-kb-inset, 0px)' }}
      className="relative flex min-h-0 flex-1 overflow-y-auto px-5 py-6"
    >
      <div
        aria-hidden={fullScreenOrbActive || undefined}
        inert={fullScreenOrbActive || undefined}
        className={cn(
          'm-auto flex w-full max-w-[304px] flex-col items-center gap-4 text-center motion-safe:transition-[opacity,transform] motion-safe:duration-300 motion-safe:ease-out',
          fullScreenOrbActive
            ? 'pointer-events-none scale-[0.96] opacity-0'
            : 'scale-100 opacity-100',
        )}
      >
        <div className="flex flex-col items-center gap-1.5">
          <PairingBrandCrest />
          <h1 className="text-[19px] font-semibold tracking-[-0.028em] text-foreground">
            配对 Izzy 桌面端
          </h1>
        </div>

        <MobileQrViewfinder
          disabled={submitting}
          hasError={Boolean(errorMessage)}
          onStageChange={setViewfinderStage}
          onDetected={(detected) => {
            setCode(detected);
            void exchange(detected);
          }}
        />

        <MobileLiquidGlassCard tone="glass" className="w-full rounded-[24px] p-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void exchange(code);
            }}
            className="flex flex-col gap-3"
          >
            <div
              ref={digitRowRef}
              className="relative flex items-center gap-2 will-change-transform"
            >
              <Input
                type="text"
                value={code}
                disabled={submitting}
                onChange={(e) => {
                  const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                  setCode(next);
                  setErrorMessage(null);
                  if (next.length === 6 && !submitting) {
                    void exchange(next);
                  }
                }}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="\d{6}"
                maxLength={6}
                aria-label="输入 6 位配对码"
                className="absolute inset-0 z-10 h-full w-full cursor-text border-0 bg-transparent text-[16px] text-transparent caret-transparent opacity-0 selection:bg-transparent disabled:bg-transparent disabled:opacity-0"
              />
              <div className="flex flex-1 items-center gap-1.5">{[0, 1, 2].map(renderSlot)}</div>
              <span
                aria-hidden="true"
                className="h-0.5 w-1.5 shrink-0 rounded-full bg-border-strong/70"
              />
              <div className="flex flex-1 items-center gap-1.5">{[3, 4, 5].map(renderSlot)}</div>
            </div>

            {errorMessage ? (
              <p role="alert" className="text-[12px] text-destructive">
                {errorMessage}
              </p>
            ) : null}

            <Button
              type="submit"
              variant={isComplete ? 'ghost' : 'surface'}
              disabled={submitting || !isComplete}
              className={cn(
                'h-10 w-full rounded-[12px] text-[14px] font-semibold motion-safe:transition-[opacity,background,box-shadow,color] motion-safe:duration-200',
                isComplete
                  ? 'border-0 [background:var(--ds-mobile-cta-bg)] [color:var(--ds-mobile-cta-fg)] [box-shadow:var(--ds-mobile-cta-shadow)] hover:opacity-95'
                  : 'bg-background/60 text-muted-foreground shadow-none dark:bg-card/60',
                submitting && 'disabled:opacity-90',
              )}
            >
              {submitting ? <AuraOrbLoader size="sm" /> : '连接'}
            </Button>
          </form>
        </MobileLiquidGlassCard>
      </div>
    </div>
  );
}
