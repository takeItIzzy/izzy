import { useEffect, useRef, useState, type ReactNode } from 'react';
import { HardDrive, LogOut, Moon, Smartphone, Sun } from 'lucide-react';
import { mobileApi } from '@/api/mobileApi';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobilePushSettingsRow, useMobilePushSubscription } from './MobilePushSettingsRow';

export interface MobileSettingsSheetProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly pushSectionSlot?: ReactNode;
}

export function MobileSettingsSheet({ open, onClose, pushSectionSlot }: MobileSettingsSheetProps) {
  const theme = useWorkbenchStore((s) => s.theme);
  const toggleTheme = useWorkbenchStore((s) => s.toggleTheme);
  const activeWorktreeCount = useWorkbenchStore((s) => s.activeWorktreeCount);
  const maxWorktrees = useWorkbenchStore((s) => s.maxWorktrees);
  const authInfo = useWorkbenchStore((s) => s.authInfo);
  const [loggingOut, setLoggingOut] = useState(false);
  const initialOpenRef = useRef(open);

  const pushSupported = Boolean(authInfo?.pushSupported && authInfo.device);
  const updateServerPushEnabled = (next: boolean) => {
    useWorkbenchStore.setState((s) =>
      s.authInfo?.device
        ? {
            authInfo: {
              ...s.authInfo,
              device: { ...s.authInfo.device, pushEnabled: next },
            },
          }
        : {},
    );
  };
  const pushState = useMobilePushSubscription({
    open,
    enabled: pushSupported,
    deviceId: authInfo?.device?.id ?? null,
    serverPushEnabled: authInfo?.device?.pushEnabled ?? false,
    onAutoResynced: updateServerPushEnabled,
  });

  useEffect(() => {
    if (initialOpenRef.current || useWorkbenchStore.getState().authInfo !== null) return;
    let active = true;
    void mobileApi
      .getAuthMe()
      .then((res) => {
        if (active && useWorkbenchStore.getState().daemonStatus === 'ready') {
          useWorkbenchStore.setState({ authInfo: res });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void mobileApi
      .getAuthMe()
      .then((res) => {
        if (active && useWorkbenchStore.getState().daemonStatus === 'ready') {
          useWorkbenchStore.setState({ authInfo: res });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  const handlePushSubscribedChange = (next: boolean) => {
    pushState.setSubscribed(next);
    updateServerPushEnabled(next);
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      try {
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          const sub = await reg?.pushManager?.getSubscription();
          await sub?.unsubscribe().catch(() => {});
        }
      } catch {
        // Ignore browser push unsubscribe errors during logout
      }
      await mobileApi.logout();
      onClose();
      useWorkbenchStore.setState({
        daemonStatus: 'unauthorized',
        daemonError: null,
        authInfo: null,
      });
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '解绑失败');
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <MobileBottomSheet open={open} title="设置" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between rounded-2xl border border-border/75 bg-card px-3.5 py-3">
          <div className="flex items-center gap-2.5">
            <HardDrive className="size-4 text-muted-foreground" />
            <span className="text-[13.5px] font-medium text-foreground">Worktree</span>
          </div>
          <span className="font-mono text-[13px] font-semibold text-foreground tabular-nums">
            {activeWorktreeCount} / {maxWorktrees}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-2xl border border-border/75 bg-card px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            {theme === 'dark' ? (
              <Moon className="size-4 text-muted-foreground" />
            ) : (
              <Sun className="size-4 text-muted-foreground" />
            )}
            <span className="text-[13.5px] font-medium text-foreground">
              {theme === 'dark' ? '深色模式' : '亮色模式'}
            </span>
          </div>
          <Button
            type="button"
            variant="surface"
            size="sm"
            onClick={toggleTheme}
            className="h-9 rounded-xl px-3 text-[12.5px]"
          >
            切换
          </Button>
        </div>

        {pushSectionSlot ?? (
          <MobilePushSettingsRow
            pushSupported={pushSupported}
            standalone={pushState.standalone}
            browserCapable={pushState.browserCapable}
            subscribed={pushState.subscribed}
            registrationRef={pushState.registrationRef}
            publicKeyRef={pushState.publicKeyRef}
            onSubscribedChange={handlePushSubscribedChange}
          />
        )}

        {authInfo?.device ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-border/75 bg-card px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <Smartphone className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="truncate text-[13.5px] font-medium text-foreground">
                  {authInfo.device.label}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="destructive-soft"
              size="sm"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="h-9 shrink-0 gap-1.5 rounded-xl px-3 text-[12.5px]"
            >
              <LogOut className="size-3.5" />
              <span>解绑</span>
            </Button>
          </div>
        ) : null}
      </div>
    </MobileBottomSheet>
  );
}
