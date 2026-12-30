import { useEffect, useState, type ReactNode } from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IndeterminateSpinner } from './IndeterminateSpinner';
import uploadStyles from './UploadProgress.module.css';

export type ProgressStepState = 'pending' | 'running' | 'done' | 'error' | 'canceling';

export interface StepProgressMetric {
  readonly percent: number | null;
  readonly label?: string;
}

export interface ProgressStepItem {
  readonly key: string;
  readonly title: string;
  readonly detail: string;
  readonly detailMono?: boolean;
  readonly state: ProgressStepState;
  readonly startedAt?: number;
  readonly durationMs?: number;
  readonly errorMessage?: string;
  readonly progress?: StepProgressMetric;
}

export interface StepProgressCardProps {
  readonly title: string;
  readonly badgeTone: 'primary' | 'warning' | 'destructive';
  readonly badgeIcon: ReactNode;
  readonly startedAt: number;
  readonly active: boolean;
  readonly steps: readonly ProgressStepItem[];
  readonly footerContext: string;
  readonly footerActions: ReactNode;
  readonly ariaLabel?: string;
}

function formatDurationMs(ms: number): string {
  const safe = Math.max(0, ms);
  return `${(safe / 1000).toFixed(1)}s`;
}

/** Isolated leaf timer so 100ms ticks never re-render parent steps or reset spinner CSS animations. */
function LiveElapsedTimer({
  startedAt,
  active,
  className,
}: {
  readonly startedAt: number;
  readonly active: boolean;
  readonly className?: string;
}) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      setNow(Date.now());
    }, 100);
    return () => window.clearInterval(timer);
  }, [active, startedAt]);

  return (
    <span className={cn('font-mono tabular-nums', className)}>
      {formatDurationMs(now - startedAt)}
    </span>
  );
}

const badgeToneClass: Record<StepProgressCardProps['badgeTone'], string> = {
  primary: 'bg-primary-soft text-primary-text',
  warning: 'bg-warning-soft text-warning',
  destructive: 'bg-destructive-soft text-destructive',
};

/** Fixed-height vertical multi-step progress card with persistent morphed icon nodes and 0px CLS. */
export function StepProgressCard({
  title,
  badgeTone,
  badgeIcon,
  startedAt,
  active,
  steps,
  footerContext,
  footerActions,
  ariaLabel,
}: StepProgressCardProps) {
  return (
    <section
      data-step-progress-card="true"
      role="status"
      aria-live="polite"
      aria-label={ariaLabel ?? title}
      className="w-full max-w-[460px] overflow-hidden rounded-2xl border border-border shadow-card"
    >
      {/* Header: fixed h-12 to guarantee 0px layout shift */}
      <header className="flex h-12 items-center justify-between gap-3 border-b border-border bg-card px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={cn(
              'flex size-[26px] shrink-0 items-center justify-center rounded-lg transition-colors duration-200',
              badgeToneClass[badgeTone],
            )}
          >
            {badgeIcon}
          </span>
          <span className="truncate text-[13px] font-semibold text-foreground">{title}</span>
        </div>
        <LiveElapsedTimer
          startedAt={startedAt}
          active={active}
          className="shrink-0 text-[11.5px] text-muted-foreground"
        />
      </header>

      {/* Body: semantic ordered step list */}
      <ol className="flex flex-col bg-card px-4 py-3.5">
        {steps.map((step, index) => {
          const isLast = index === steps.length - 1;
          const isError = step.state === 'error';
          const detailText = isError ? step.errorMessage || step.detail : step.detail;

          return (
            <li
              key={step.key}
              data-step-key={step.key}
              data-state={step.state}
              aria-current={step.state === 'running' ? 'step' : undefined}
              className={cn('ds-step-item relative flex gap-3', isLast ? 'pb-0' : 'pb-[14px]')}
            >
              {!isLast ? (
                <span
                  aria-hidden="true"
                  className={cn(
                    'pointer-events-none absolute top-[26px] bottom-[2px] left-[11.25px] w-[1.5px] rounded-full transition-colors duration-300',
                    step.state === 'done'
                      ? 'bg-success/55'
                      : step.state === 'error'
                        ? 'bg-destructive/45'
                        : 'bg-border-strong',
                  )}
                />
              ) : null}

              <div className="ds-step-node" aria-hidden="true">
                <span className="ds-step-icon-layer" data-layer="dot">
                  <span className="size-[5px] rounded-full bg-muted-foreground/60" />
                </span>
                <span className="ds-step-icon-layer" data-layer="spinner">
                  <IndeterminateSpinner label={step.title} />
                </span>
                <span className="ds-step-icon-layer ds-morph-check" data-layer="check">
                  <Check className="size-[13px]" strokeWidth={2.6} />
                </span>
                <span className="ds-step-icon-layer ds-morph-cross" data-layer="cross">
                  <X className="size-[13px]" strokeWidth={2.5} />
                </span>
                <span className="ds-step-icon-layer ds-morph-undo" data-layer="undo">
                  <RotateCcw className="size-[12px]" strokeWidth={2.2} />
                </span>
              </div>

              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex h-5 items-center justify-between gap-2">
                  <span
                    className={cn(
                      'truncate text-[12.5px] leading-5',
                      step.state === 'pending' && 'font-normal text-muted-foreground',
                      step.state === 'running' && 'font-semibold text-foreground',
                      step.state === 'done' && 'font-medium text-foreground',
                      step.state === 'error' && 'font-semibold text-destructive',
                      step.state === 'canceling' && 'font-medium text-secondary-foreground',
                    )}
                  >
                    {step.title}
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5 font-mono text-[11px] leading-5 text-muted-foreground tabular-nums">
                    {step.state === 'running' && step.progress && step.progress.percent !== null ? (
                      <span className="font-medium text-primary-text">
                        {Math.round(step.progress.percent)}%
                      </span>
                    ) : null}
                    {step.state === 'done' || step.state === 'error' ? (
                      step.durationMs !== undefined ? (
                        formatDurationMs(step.durationMs)
                      ) : (
                        ''
                      )
                    ) : step.state === 'running' && step.startedAt !== undefined ? (
                      <LiveElapsedTimer startedAt={step.startedAt} active />
                    ) : null}
                  </span>
                </div>

                {/* Always-rendered single-line detail slot preserves constant card height */}
                <div
                  title={isError ? detailText : undefined}
                  className={cn(
                    'mt-0.5 h-[17px] truncate text-[11.5px] leading-[17px]',
                    step.detailMono && !isError && 'font-mono text-[11px]',
                    step.state === 'pending' && 'text-muted-foreground/65',
                    step.state !== 'pending' && !isError && 'text-muted-foreground',
                    isError && 'text-destructive',
                  )}
                >
                  {detailText}
                </div>
                {step.state === 'running' && step.progress ? (
                  <progress
                    data-step-progress-bar=""
                    aria-label={step.title}
                    aria-valuetext={
                      step.progress.label ??
                      (step.progress.percent !== null
                        ? `${Math.round(step.progress.percent)}%`
                        : '正在上传')
                    }
                    max={100}
                    {...(step.progress.percent !== null
                      ? { value: Math.min(100, Math.max(0, Math.round(step.progress.percent))) }
                      : {})}
                    className={cn('mt-1.5', uploadStyles.stepBar)}
                  />
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Footer: uniform bg-card matching header/body, fixed h-12 */}
      <footer className="flex h-12 items-center justify-between gap-3 border-t border-border bg-card px-4">
        <span className="min-w-0 truncate text-[11.5px] text-muted-foreground">
          {footerContext}
        </span>
        <div className="flex shrink-0 items-center gap-2">{footerActions}</div>
      </footer>
    </section>
  );
}
