import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { mobileApi } from '@/api/mobileApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true || nav.standalone === true
  );
}

function isBrowserPushCapable(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll('-', '+').replaceAll('_', '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function arrayBufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return window.btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

async function syncExistingSubscription(sub: PushSubscription): Promise<void> {
  await mobileApi.registerPushSubscription({
    endpoint: sub.endpoint,
    keys: {
      p256dh: arrayBufferToBase64Url(sub.getKey('p256dh')),
      auth: arrayBufferToBase64Url(sub.getKey('auth')),
    },
  });
}

export function useMobilePushSubscription(opts: {
  readonly open: boolean;
  readonly enabled: boolean;
  readonly deviceId: string | null;
  readonly serverPushEnabled: boolean;
  readonly onAutoResynced?: (subscribed: boolean) => void;
}) {
  const { open, enabled, deviceId, serverPushEnabled, onAutoResynced } = opts;
  const [standalone] = useState(() => isStandaloneMode());
  const [browserCapable] = useState(() => isBrowserPushCapable());
  const [browserState, setBrowserState] = useState<{
    readonly deviceId: string | null;
    readonly subscribed: boolean;
  } | null>(null);
  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const publicKeyRef = useRef<string | null>(null);
  const autoResyncAttemptedRef = useRef<string | null>(null);
  const onAutoResyncedRef = useRef(onAutoResynced);
  useEffect(() => {
    onAutoResyncedRef.current = onAutoResynced;
  }, [onAutoResynced]);

  const subscribed =
    browserState && browserState.deviceId === deviceId
      ? browserState.subscribed
      : serverPushEnabled;

  const setSubscribed = useCallback(
    (next: boolean) => {
      setBrowserState({ deviceId, subscribed: next });
    },
    [deviceId],
  );

  useEffect(() => {
    if (!enabled || !standalone || !browserCapable) return;
    let active = true;
    void navigator.serviceWorker.ready
      .then(async (reg) => {
        registrationRef.current = reg;
        if (!publicKeyRef.current) {
          void mobileApi
            .getPushPublicKey()
            .then((res) => {
              publicKeyRef.current = res.publicKey;
            })
            .catch(() => {});
        }
        const sub = await reg.pushManager.getSubscription();
        if (!active) return;
        if (!sub) {
          setBrowserState({ deviceId, subscribed: false });
          return;
        }
        if (serverPushEnabled) {
          setBrowserState({ deviceId, subscribed: true });
          return;
        }
        // Re-paired device has a leftover browser subscription that the server no longer tracks.
        if (deviceId && autoResyncAttemptedRef.current !== deviceId) {
          autoResyncAttemptedRef.current = deviceId;
          try {
            await syncExistingSubscription(sub);
            if (!active) return;
            setBrowserState({ deviceId, subscribed: true });
            onAutoResyncedRef.current?.(true);
            return;
          } catch {
            if (!active) return;
            setBrowserState({ deviceId, subscribed: false });
            return;
          }
        }
        setBrowserState({ deviceId, subscribed: false });
      })
      .catch(() => {
        // Leave existing UI state untouched if SW readiness check transiently fails
      });
    return () => {
      active = false;
    };
  }, [enabled, open, deviceId, serverPushEnabled, standalone, browserCapable]);

  return {
    standalone,
    browserCapable,
    subscribed,
    setSubscribed,
    registrationRef,
    publicKeyRef,
  };
}

export interface MobilePushSettingsRowProps {
  readonly pushSupported: boolean;
  readonly standalone: boolean;
  readonly browserCapable: boolean;
  readonly subscribed: boolean;
  readonly registrationRef?: { current: ServiceWorkerRegistration | null };
  readonly publicKeyRef?: { current: string | null };
  readonly onSubscribedChange: (subscribed: boolean) => void;
}

export function MobilePushSettingsRow({
  pushSupported,
  standalone,
  browserCapable,
  subscribed,
  registrationRef,
  publicKeyRef,
  onSubscribedChange,
}: MobilePushSettingsRowProps) {
  const [busy, setBusy] = useState(false);

  if (!pushSupported) {
    return null;
  }

  const handleToggle = async () => {
    if (!standalone || !browserCapable) return;
    setBusy(true);
    try {
      if (subscribed) {
        const reg = registrationRef?.current ?? (await navigator.serviceWorker.ready);
        const existing = await reg.pushManager.getSubscription();
        if (existing) {
          const endpoint = existing.endpoint;
          await existing.unsubscribe();
          await mobileApi.deletePushSubscription({ endpoint });
        }
        onSubscribedChange(false);
        return;
      }

      // Request permission first to preserve iOS PWA transient user activation.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        notifyToast('warning', '未授予通知权限');
        return;
      }

      const reg = registrationRef?.current ?? (await navigator.serviceWorker.ready);
      if (registrationRef) registrationRef.current = reg;
      const existing = await reg.pushManager.getSubscription();
      if (existing) {
        await syncExistingSubscription(existing);
        onSubscribedChange(true);
        return;
      }

      const publicKey = publicKeyRef?.current ?? (await mobileApi.getPushPublicKey()).publicKey;
      if (publicKeyRef) publicKeyRef.current = publicKey;
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      await syncExistingSubscription(sub);
      onSubscribedChange(true);
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '推送设置失败');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/75 bg-card px-3.5 py-2.5">
      <div className="flex min-w-0 items-center gap-2.5">
        {subscribed ? (
          <Bell className="size-4 shrink-0 text-primary-text" />
        ) : (
          <BellOff className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate text-[13.5px] font-medium text-foreground">推送通知</span>
      </div>
      {!standalone ? (
        <Badge variant="secondary" className="shrink-0 text-[11px] font-normal">
          先添加到主屏幕
        </Badge>
      ) : !browserCapable ? (
        <Badge variant="secondary" className="shrink-0 text-[11px] font-normal">
          当前不支持
        </Badge>
      ) : (
        <Button
          type="button"
          variant={subscribed ? 'soft' : 'surface'}
          size="sm"
          disabled={busy}
          onClick={() => void handleToggle()}
          className="h-9 shrink-0 rounded-xl px-3 text-[12.5px]"
        >
          {subscribed ? '关闭' : '开启'}
        </Button>
      )}
    </div>
  );
}
