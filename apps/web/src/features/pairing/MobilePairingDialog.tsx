import { useCallback, useEffect, useRef, useState } from 'react';
import type { PairedDevice, PairingSessionInfo } from '@izzy/shared';
import { Check, Copy, Globe, Link2, Pencil, RefreshCw, Smartphone, Wifi, X } from 'lucide-react';
import { mobileApi } from '@/api/mobileApi';
import { subscribeMobileDevicesUpdated } from '@/api/wsSessionBridge';
import { AuraSurfaceLayer } from '@/components/patterns/aura/AuraSurfaceLayer';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { PairedDevicesList } from './PairedDevicesList';
import { PairingQrStage } from './PairingQrStage';

const EMPTY_DEVICES: PairedDevice[] = [];

export interface MobilePairingDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onDeviceCountChange?: (count: number) => void;
}

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.ceil(remainingMs / 1000));
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return `${min}:${String(sec).padStart(2, '0')}`;
}

function normalizeOriginInput(raw: string): string | null {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function MobilePairingDialog({
  open,
  onOpenChange,
  onDeviceCountChange,
}: MobilePairingDialogProps) {
  const stageRef = useRef<HTMLDivElement>(null);
  const [stageSize, setStageSize] = useState({ w: 388, h: 430 });
  const [pairing, setPairing] = useState<PairingSessionInfo | null>(null);
  const [editingOrigin, setEditingOrigin] = useState(false);
  const [remoteDraft, setRemoteDraft] = useState('');
  const devices = useWorkbenchStore((s) => s.pairedDevices ?? EMPTY_DEVICES);
  const [loadingPairing, setLoadingPairing] = useState(false);
  const [savingRemote, setSavingRemote] = useState(false);
  const [enablingTailscale, setEnablingTailscale] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!open) return;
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
  }, [open]);

  const applyPairingInfo = useCallback((info: PairingSessionInfo, closeEditor: boolean) => {
    setPairing(info);
    setNowMs(Date.now());
    setRemoteDraft(info.savedRemoteOrigin ?? '');
    if (closeEditor) {
      setEditingOrigin(false);
    }
  }, []);

  const handleRefreshPairing = useCallback(async () => {
    setLoadingPairing(true);
    try {
      const res = await mobileApi.startPairing();
      applyPairingInfo(res.pairing, false);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '生成配对码失败');
    } finally {
      setLoadingPairing(false);
    }
  }, [applyPairingInfo]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const syncDevices = () => {
      void mobileApi
        .listDevices()
        .then((res) => {
          if (!active) return;
          useWorkbenchStore.setState({ pairedDevices: res.devices });
          onDeviceCountChange?.(res.devices.length);
        })
        .catch(() => {});
    };
    syncDevices();
    void mobileApi
      .startPairing()
      .then((res) => {
        if (!active) return;
        applyPairingInfo(res.pairing, true);
      })
      .catch((err) => {
        if (active) {
          notifyToast('error', err instanceof Error ? err.message : '生成配对码失败');
        }
      });
    const unsub = subscribeMobileDevicesUpdated(syncDevices);
    return () => {
      active = false;
      unsub();
    };
  }, [open, onDeviceCountChange, applyPairingInfo]);

  useEffect(() => {
    if (!open || !pairing) return;
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, pairing]);

  const activeOrigin = pairing?.detectedOrigin ?? null;
  const isHttpsOrigin = Boolean(activeOrigin?.startsWith('https://'));
  const pairUrl =
    pairing && activeOrigin
      ? `${activeOrigin}/pair?code=${encodeURIComponent(pairing.code)}`
      : null;

  const remainingMs = pairing ? Math.max(0, pairing.expiresAt - nowMs) : 0;
  const progressRatio = pairing ? Math.min(1, Math.max(0, remainingMs / pairing.ttlMs)) : 0;
  const isExpired = Boolean(pairing && remainingMs <= 0);
  const isExpiringSoon = Boolean(pairing && !isExpired && remainingMs <= 20_000);
  const canEnableTailscale =
    pairing?.tailscaleStatus === 'installed' && pairing.originSource !== 'tailscale';

  const handleCopy = async (value: string, kind: 'code' | 'link') => {
    const ok = await copyTextToClipboard(value);
    if (!ok) {
      notifyToast('error', '复制失败');
      return;
    }
    if (kind === 'code') {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1500);
    } else {
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1500);
    }
  };

  const handleSaveRemote = async () => {
    const trimmed = remoteDraft.trim();
    const normalized = trimmed ? normalizeOriginInput(trimmed) : null;
    if (trimmed && !normalized) {
      notifyToast('error', '请输入有效的 http(s):// 地址');
      return;
    }
    setSavingRemote(true);
    try {
      await mobileApi.saveRemoteOrigin({ origin: normalized });
      const res = await mobileApi.startPairing();
      applyPairingInfo(res.pairing, true);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '保存失败');
    } finally {
      setSavingRemote(false);
    }
  };

  const handleEnableTailscale = async () => {
    setEnablingTailscale(true);
    try {
      await mobileApi.enableTailscaleServe();
      const res = await mobileApi.startPairing();
      applyPairingInfo(res.pairing, true);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '开启失败');
    } finally {
      setEnablingTailscale(false);
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setRevokingId(deviceId);
    try {
      await mobileApi.revokeDevice(deviceId);
      let nextLength = 0;
      useWorkbenchStore.setState((s) => {
        const next = (s.pairedDevices ?? []).filter((d) => d.id !== deviceId);
        nextLength = next.length;
        return { pairedDevices: next };
      });
      onDeviceCountChange?.(nextLength);
      notifyToast('success', '已移除设备');
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '移除设备失败');
    } finally {
      setRevokingId(null);
    }
  };

  const renderDigitTile = (idx: number) => (
    <span
      key={idx}
      className={cn(
        'flex h-10 w-9 items-center justify-center rounded-[11px] border border-border-strong/55 bg-card/85 font-mono text-[18px] font-semibold tabular-nums shadow-card backdrop-blur-md',
        isExpired ? 'text-muted-foreground line-through' : 'text-foreground',
      )}
    >
      {pairing ? pairing.code[idx] : '–'}
    </span>
  );

  const showFooterEditor = editingOrigin || (pairing !== null && !activeOrigin);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        onOpenAutoFocus={(e) => e.preventDefault()}
        className="flex w-[calc(100vw-2rem)] max-w-[388px] flex-col gap-0 overflow-hidden rounded-[28px] border border-border/80 bg-popover/95 p-0 text-foreground shadow-popover backdrop-blur-2xl"
      >
        <div ref={stageRef} className="relative overflow-hidden px-6 pt-5 pb-5">
          {open ? (
            <AuraSurfaceLayer
              surfaceId="desktop-pairing-stage"
              tone={isExpired ? 'waiting' : 'running'}
              width={stageSize.w}
              height={stageSize.h}
            />
          ) : null}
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

          <div className="relative z-10 flex flex-col items-center gap-4">
            <DialogHeader className="relative w-full flex-row items-center justify-center">
              <DialogTitle className="flex items-center gap-2 text-[15.5px] leading-7 font-semibold tracking-tight text-foreground">
                <Smartphone className="size-4 text-primary-text" />
                <span>连接手机</span>
              </DialogTitle>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="absolute top-1/2 -right-1.5 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-4" />
                  <span className="sr-only">Close</span>
                </Button>
              </DialogClose>
            </DialogHeader>

            <PairingQrStage
              open={open}
              pairUrl={pairUrl}
              isExpired={isExpired}
              loadingPairing={loadingPairing}
              onRefreshPairing={() => void handleRefreshPairing()}
            />

            <div className="flex w-full flex-col items-center gap-2.5">
              <Button
                type="button"
                variant="ghost"
                data-testid="pairing-short-code"
                disabled={!pairing || isExpired}
                onClick={() => pairing && void handleCopy(pairing.code, 'code')}
                className="h-auto gap-2 rounded-2xl p-1 hover:bg-card/40 active:scale-[0.985]"
              >
                <span className="flex items-center gap-1.5">{[0, 1, 2].map(renderDigitTile)}</span>
                <span aria-hidden="true" className="size-1 rounded-full bg-border-strong/75" />
                <span className="flex items-center gap-1.5">{[3, 4, 5].map(renderDigitTile)}</span>
              </Button>

              <div className="h-[2.5px] w-full max-w-[236px] overflow-hidden rounded-full bg-border/65">
                <div
                  className={cn(
                    'h-full origin-left rounded-full motion-safe:transition-[transform,background-color] motion-safe:duration-1000 motion-safe:ease-linear',
                    isExpired
                      ? 'bg-muted-foreground/40'
                      : isExpiringSoon
                        ? 'bg-warning'
                        : 'bg-primary',
                  )}
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>

              <div className="flex items-center gap-1 text-[11.5px] text-muted-foreground">
                <span
                  className={cn(
                    'mr-1 font-mono tabular-nums',
                    isExpiringSoon && 'text-warning-text',
                  )}
                >
                  {isExpired ? '已过期' : formatCountdown(remainingMs)}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={!pairing || isExpired}
                  onClick={() => pairing && void handleCopy(pairing.code, 'code')}
                  className="h-7 gap-1 rounded-full px-2 text-[11.5px] text-secondary-foreground hover:bg-card/65"
                >
                  {copiedCode ? (
                    <Check className="size-3.5 text-success" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                  <span>复制配对码</span>
                </Button>
                {pairing === null || Boolean(pairUrl) ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!pairUrl || isExpired}
                    onClick={() => pairUrl && void handleCopy(pairUrl, 'link')}
                    className="h-7 gap-1 rounded-full px-2 text-[11.5px] text-secondary-foreground hover:bg-card/65"
                  >
                    {copiedLink ? (
                      <Check className="size-3.5 text-success" />
                    ) : (
                      <Link2 className="size-3.5" />
                    )}
                    <span>复制链接</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="刷新"
                  disabled={loadingPairing}
                  onClick={() => void handleRefreshPairing()}
                  className="size-7 rounded-full text-secondary-foreground hover:bg-card/65"
                >
                  <RefreshCw className={cn('size-3.5', loadingPairing && 'animate-spin')} />
                </Button>
              </div>
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-3 border-t border-border/65 bg-background/60 px-5 py-3.5 backdrop-blur-xl">
          {canEnableTailscale && !editingOrigin ? (
            <Button
              type="button"
              variant="soft"
              size="sm"
              disabled={enablingTailscale}
              onClick={() => void handleEnableTailscale()}
              className="w-full"
            >
              {enablingTailscale ? '开启中...' : '开启 Tailscale'}
            </Button>
          ) : null}

          {showFooterEditor ? (
            <div className="flex items-center gap-2">
              <Input
                value={remoteDraft}
                onChange={(e) => setRemoteDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSaveRemote();
                }}
                placeholder="https://mac.tail.ts.net"
                aria-label="自定义地址"
                className="h-8 min-w-0 flex-1 bg-card font-mono text-[12px]"
              />
              {activeOrigin ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => {
                    setRemoteDraft(pairing?.savedRemoteOrigin ?? '');
                    setEditingOrigin(false);
                  }}
                >
                  取消
                </Button>
              ) : null}
              <Button
                type="button"
                variant="soft"
                size="xs"
                disabled={savingRemote}
                onClick={() => void handleSaveRemote()}
              >
                保存
              </Button>
            </div>
          ) : pairing === null ? (
            <div
              aria-busy="true"
              className="flex h-[34px] items-center gap-2 rounded-xl border border-border/65 bg-card/75 px-3 py-1.5"
            >
              <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground/35 motion-safe:animate-pulse" />
              <span className="h-3 w-40 rounded-full bg-muted/70 motion-safe:animate-pulse" />
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border/65 bg-card/75 px-3 py-1.5">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={cn(
                    'size-1.5 shrink-0 rounded-full',
                    isHttpsOrigin ? 'bg-success motion-safe:animate-pulse' : 'bg-warning',
                  )}
                />
                {isHttpsOrigin ? (
                  <Globe className="size-3 shrink-0 text-muted-foreground" />
                ) : (
                  <Wifi className="size-3 shrink-0 text-muted-foreground" />
                )}
                <span className="truncate font-mono text-[11.5px] text-secondary-foreground">
                  {activeOrigin}
                </span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="自定义地址"
                onClick={() => {
                  setRemoteDraft(pairing?.savedRemoteOrigin ?? '');
                  setEditingOrigin(true);
                }}
                className="size-6 shrink-0 text-muted-foreground hover:text-foreground"
              >
                <Pencil className="size-3" />
              </Button>
            </div>
          )}

          <PairedDevicesList
            devices={devices}
            nowMs={nowMs}
            revokingId={revokingId}
            onRevoke={(deviceId) => void handleRevoke(deviceId)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
