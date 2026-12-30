import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Eye, EyeOff, KeyRound, RefreshCw, Smartphone } from 'lucide-react';
import { DaemonApiError } from '@/api/daemonClient';
import { mobileApi } from '@/api/mobileApi';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { extractPairingCode } from '@/lib/qrScanner';
import { cn } from '@/lib/utils';
import { PairingBrandCrest } from './PairingBrandCrest';

export type DesktopPairingGateStatus = 'connecting' | 'unauthorized' | 'error' | 'ready';

export interface DesktopPairingGateProps {
  readonly daemonStatus: DesktopPairingGateStatus;
  readonly daemonError: string | null;
  readonly isBrowserHost: boolean;
  readonly hiddenForOrb?: boolean;
  readonly onPaired: () => void;
  readonly onSubmitToken: (token: string) => Promise<boolean>;
  readonly onRetry: () => void;
}

const GENERIC_UNAUTHORIZED_ERROR = '需要有效的 Daemon 访问令牌';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function triggerErrorShake(el: HTMLElement | null): void {
  if (!el || prefersReducedMotion() || typeof el.animate !== 'function') return;
  el.animate(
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
}

export function DesktopPairingGate({
  daemonStatus,
  daemonError,
  isBrowserHost,
  hiddenForOrb = false,
  onPaired,
  onSubmitToken,
  onRetry,
}: DesktopPairingGateProps) {
  const errorId = useId();
  const stageRef = useRef<HTMLDivElement>(null);
  const pairRowRef = useRef<HTMLDivElement>(null);
  const pairInputRef = useRef<HTMLInputElement>(null);
  const tokenRowRef = useRef<HTMLDivElement>(null);
  const tokenInputRef = useRef<HTMLInputElement>(null);
  const pendingFocusRef = useRef<'pair' | 'token' | null>(null);

  const [stageSize, setStageSize] = useState({ w: 388, h: 280 });
  const [authMode, setAuthMode] = useState<'pair' | 'token'>(() =>
    isBrowserHost ? 'pair' : 'token',
  );
  const [pairCode, setPairCode] = useState('');
  const [pairFocused, setPairFocused] = useState(false);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairedSuccess, setPairedSuccess] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [showToken, setShowToken] = useState(false);
  const [tokenBusy, setTokenBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height);
        setStageSize((prev) =>
          Math.abs(prev.w - nextW) > 2 || Math.abs(prev.h - nextH) > 2
            ? { w: nextW, h: nextH }
            : prev,
        );
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (!target) return;
    if (target === 'pair' && authMode === 'pair' && !pairingBusy) {
      pendingFocusRef.current = null;
      pairInputRef.current?.focus();
    } else if (target === 'token' && authMode === 'token' && !tokenBusy) {
      pendingFocusRef.current = null;
      tokenInputRef.current?.focus();
    }
  }, [authMode, pairingBusy, tokenBusy]);

  const externalError =
    daemonStatus === 'error'
      ? daemonError
      : daemonError && daemonError !== GENERIC_UNAUTHORIZED_ERROR
        ? daemonError
        : null;
  const visibleError = localError ?? externalError;

  const auraTone = pairedSuccess
    ? 'done'
    : daemonStatus === 'error' || Boolean(visibleError)
      ? 'error'
      : 'running';

  const heading =
    daemonStatus === 'error'
      ? '未连接到 Izzy Daemon'
      : authMode === 'pair'
        ? '配对 Izzy 桌面端'
        : '需要 Daemon 访问令牌';

  const isPairComplete = pairCode.length === 6;
  const activeIdx = Math.min(pairCode.length, 5);
  const isTokenReady = tokenInput.trim().length > 0;

  const submitPairCode = useCallback(
    async (rawCode: string) => {
      const cleaned = rawCode.replace(/\D/g, '').slice(0, 6);
      if (cleaned.length !== 6) {
        setLocalError('配对码无效或已过期');
        triggerErrorShake(pairRowRef.current);
        pendingFocusRef.current = 'pair';
        pairInputRef.current?.focus();
        return;
      }
      setPairingBusy(true);
      setLocalError(null);
      try {
        await mobileApi.exchangePairingCode({ code: cleaned });
        setPairedSuccess(true);
        notifyToast('success', '配对成功');
        onPaired();
      } catch (err) {
        setPairedSuccess(false);
        const msg =
          err instanceof DaemonApiError && err.code === 'PAIRING_RATE_LIMITED'
            ? '尝试次数过多，请稍后再试'
            : '配对码无效或已过期';
        setLocalError(msg);
        setPairCode('');
        pendingFocusRef.current = 'pair';
        triggerErrorShake(pairRowRef.current);
      } finally {
        setPairingBusy(false);
      }
    },
    [onPaired],
  );

  const handleSubmitToken = useCallback(async () => {
    if (!tokenInput.trim()) return;
    setTokenBusy(true);
    setLocalError(null);
    try {
      const ok = await onSubmitToken(tokenInput);
      if (!ok) {
        setLocalError(GENERIC_UNAUTHORIZED_ERROR);
        pendingFocusRef.current = 'token';
        triggerErrorShake(tokenRowRef.current);
      }
    } finally {
      setTokenBusy(false);
    }
  }, [onSubmitToken, tokenInput]);

  const handleSwitchMode = () => {
    const next = authMode === 'pair' ? 'token' : 'pair';
    setLocalError(null);
    pendingFocusRef.current = next;
    setAuthMode(next);
  };

  const renderDigitSlot = (idx: number) => {
    const digit = pairCode[idx];
    const isActive = pairFocused && idx === activeIdx;
    return (
      <div
        key={idx}
        aria-hidden="true"
        className={cn(
          'relative flex h-[50px] flex-1 items-center justify-center overflow-hidden rounded-[13px] border font-mono text-[20px] font-semibold tabular-nums backdrop-blur-md motion-safe:transition-[border-color,box-shadow,background-color] motion-safe:duration-150',
          visibleError
            ? 'border-destructive/55 bg-card/90 text-foreground shadow-card'
            : isActive
              ? 'border-primary/75 bg-card text-foreground shadow-card ring-2 ring-primary/25'
              : digit
                ? 'border-border-strong bg-card/90 text-foreground shadow-card'
                : 'border-border-strong/55 bg-card/65',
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

  const activeCtaClass =
    'border-0 [background:var(--ds-mobile-cta-bg)] [color:var(--ds-mobile-cta-fg)] [box-shadow:var(--ds-mobile-cta-shadow)] hover:opacity-95';
  const inactiveCtaClass = 'bg-background/60 text-muted-foreground shadow-none dark:bg-card/60';

  return (
    <section
      aria-hidden={hiddenForOrb || undefined}
      inert={hiddenForOrb || undefined}
      className={cn(
        'relative z-10 flex w-[calc(100vw-2rem)] max-w-[388px] flex-col gap-0 overflow-hidden rounded-[28px] border border-border/80 bg-popover/95 text-foreground shadow-popover backdrop-blur-2xl motion-safe:transition-[opacity,transform] motion-safe:duration-300 motion-safe:ease-out',
        hiddenForOrb ? 'pointer-events-none scale-[0.96] opacity-0' : 'scale-100 opacity-100',
      )}
    >
      <div ref={stageRef} className="relative overflow-hidden px-6 pt-7 pb-6">
        <AuraSurfaceLayer
          surfaceId="desktop-pairing-gate-stage"
          tone={auraTone}
          width={stageSize.w}
          height={stageSize.h}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1]"
          style={{
            background:
              'linear-gradient(155deg, var(--ds-wf-glass-veil-1) 0%, var(--ds-wf-glass-veil-2) 48%, var(--ds-wf-glass-veil-3) 100%)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-[1]"
          style={{
            background:
              'linear-gradient(135deg, var(--ds-mobile-rim-1) 0%, var(--ds-mobile-rim-2) 22%, transparent 48%)',
          }}
        />

        <div className="relative z-10 flex flex-col items-center gap-5">
          <div className="flex flex-col items-center gap-2 text-center">
            <PairingBrandCrest size={48} />
            <h1 className="text-[18px] font-semibold tracking-[-0.025em] text-foreground">
              {heading}
            </h1>
          </div>

          {daemonStatus === 'error' ? (
            <div className="flex w-full flex-col items-center gap-4">
              {visibleError ? (
                <p
                  id={errorId}
                  role="alert"
                  className="max-w-full text-center text-[12px] text-destructive"
                >
                  {visibleError}
                </p>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                onClick={onRetry}
                className={cn(
                  'h-10 w-full gap-1.5 rounded-[12px] text-[14px] font-semibold motion-safe:transition-[opacity,background,box-shadow,color] motion-safe:duration-200',
                  activeCtaClass,
                )}
              >
                <RefreshCw className="size-3.5" />
                <span>重试连接</span>
              </Button>
            </div>
          ) : authMode === 'pair' ? (
            <form
              method="POST"
              onSubmit={(e) => {
                e.preventDefault();
                void submitPairCode(pairCode);
              }}
              className="flex w-full flex-col gap-3.5"
            >
              <div
                ref={pairRowRef}
                className="relative flex items-center gap-2 will-change-transform"
              >
                <Input
                  ref={pairInputRef}
                  type="text"
                  name="pairingCode"
                  value={pairCode}
                  disabled={pairingBusy}
                  autoFocus
                  onPaste={(e) => {
                    const pasted = e.clipboardData.getData('text');
                    const extracted =
                      extractPairingCode(pasted) ?? pasted.replace(/\D/g, '').slice(0, 6);
                    e.preventDefault();
                    setPairCode(extracted);
                    setLocalError(null);
                    if (extracted.length === 6 && !pairingBusy) {
                      void submitPairCode(extracted);
                    }
                  }}
                  onChange={(e) => {
                    const next = e.target.value.replace(/\D/g, '').slice(0, 6);
                    setPairCode(next);
                    setLocalError(null);
                    if (next.length === 6 && !pairingBusy) {
                      void submitPairCode(next);
                    }
                  }}
                  onFocus={() => setPairFocused(true)}
                  onBlur={() => setPairFocused(false)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  pattern="\d{6}"
                  aria-label="输入 6 位配对码"
                  aria-invalid={Boolean(visibleError) || undefined}
                  aria-describedby={visibleError ? errorId : undefined}
                  className="absolute inset-0 z-10 h-full w-full cursor-text border-0 bg-transparent text-[16px] text-transparent caret-transparent opacity-0 selection:bg-transparent disabled:bg-transparent disabled:opacity-0"
                />
                <div className="flex flex-1 items-center gap-1.5">
                  {[0, 1, 2].map(renderDigitSlot)}
                </div>
                <span
                  aria-hidden="true"
                  className="size-1 shrink-0 rounded-full bg-border-strong/75"
                />
                <div className="flex flex-1 items-center gap-1.5">
                  {[3, 4, 5].map(renderDigitSlot)}
                </div>
              </div>

              {visibleError ? (
                <p id={errorId} role="alert" className="text-center text-[12px] text-destructive">
                  {visibleError}
                </p>
              ) : null}

              <Button
                type="submit"
                variant={isPairComplete ? 'ghost' : 'surface'}
                disabled={pairingBusy || !isPairComplete}
                className={cn(
                  'h-10 w-full rounded-[12px] text-[14px] font-semibold motion-safe:transition-[opacity,background,box-shadow,color] motion-safe:duration-200',
                  isPairComplete ? activeCtaClass : inactiveCtaClass,
                  pairingBusy && 'disabled:opacity-90',
                )}
              >
                {pairingBusy ? <AuraOrbLoader size="sm" /> : '连接'}
              </Button>
            </form>
          ) : (
            <form
              method="POST"
              onSubmit={(e) => {
                e.preventDefault();
                void handleSubmitToken();
              }}
              className="flex w-full flex-col gap-3.5"
            >
              <div
                ref={tokenRowRef}
                className="relative flex w-full items-center will-change-transform"
              >
                <Input
                  ref={tokenInputRef}
                  type={showToken ? 'text' : 'password'}
                  name="daemonToken"
                  value={tokenInput}
                  disabled={tokenBusy}
                  autoFocus
                  onChange={(e) => {
                    setTokenInput(e.target.value);
                    setLocalError(null);
                  }}
                  autoComplete="current-password"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="done"
                  placeholder="粘贴 IZZY_DAEMON_TOKEN..."
                  aria-label="Daemon 访问令牌"
                  aria-invalid={Boolean(visibleError) || undefined}
                  aria-describedby={visibleError ? errorId : undefined}
                  className={cn(
                    'h-11 rounded-[12px] border-border-strong/60 bg-card/85 pr-10 pl-3.5 font-mono text-[13px] shadow-card backdrop-blur-md',
                    visibleError && 'border-destructive/55',
                  )}
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-pressed={showToken}
                  aria-label={showToken ? '隐藏访问令牌' : '显示访问令牌'}
                  onClick={() => setShowToken((v) => !v)}
                  className="absolute right-2 size-7 rounded-lg text-muted-foreground hover:bg-accent/70 hover:text-foreground"
                >
                  {showToken ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                </Button>
              </div>

              {visibleError ? (
                <p id={errorId} role="alert" className="text-center text-[12px] text-destructive">
                  {visibleError}
                </p>
              ) : null}

              <Button
                type="submit"
                variant={isTokenReady ? 'ghost' : 'surface'}
                disabled={tokenBusy || !isTokenReady}
                className={cn(
                  'h-10 w-full rounded-[12px] text-[14px] font-semibold motion-safe:transition-[opacity,background,box-shadow,color] motion-safe:duration-200',
                  isTokenReady ? activeCtaClass : inactiveCtaClass,
                  tokenBusy && 'disabled:opacity-90',
                )}
              >
                {tokenBusy ? <AuraOrbLoader size="sm" /> : '连接'}
              </Button>
            </form>
          )}
        </div>
      </div>

      {daemonStatus === 'unauthorized' && isBrowserHost ? (
        <div className="flex items-center justify-center border-t border-border/65 bg-background/60 px-5 py-3 backdrop-blur-xl">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={handleSwitchMode}
            className="h-7 gap-1.5 rounded-full px-3 text-[12px] text-muted-foreground hover:bg-card/65 hover:text-foreground"
          >
            {authMode === 'pair' ? (
              <>
                <KeyRound className="size-3.5" />
                <span>使用访问令牌连接</span>
              </>
            ) : (
              <>
                <Smartphone className="size-3.5" />
                <span>使用 6 位配对码连接</span>
              </>
            )}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
