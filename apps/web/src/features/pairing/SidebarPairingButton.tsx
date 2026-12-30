import { useEffect, useState } from 'react';
import { Smartphone } from 'lucide-react';
import { mobileApi } from '@/api/mobileApi';
import { subscribeMobileDevicesUpdated } from '@/api/wsSessionBridge';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobilePairingDialog } from './MobilePairingDialog';

export function SidebarPairingButton() {
  const daemonStatus = useWorkbenchStore((s) => s.daemonStatus);
  const authInfo = useWorkbenchStore((s) => s.authInfo);
  const pairedDevices = useWorkbenchStore((s) => s.pairedDevices);
  const [open, setOpen] = useState(false);

  const allowed = authInfo?.principalKind === 'daemon_bearer';
  const deviceCount = pairedDevices?.length ?? 0;

  useEffect(() => {
    if (daemonStatus !== 'ready' || authInfo !== null) return;
    let active = true;
    void mobileApi
      .getAuthMe()
      .then((me) => {
        if (active && useWorkbenchStore.getState().daemonStatus === 'ready') {
          useWorkbenchStore.setState({ authInfo: me });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [daemonStatus, authInfo]);

  useEffect(() => {
    if (daemonStatus !== 'ready' || !allowed) return;
    let active = true;
    const syncDevices = () => {
      void mobileApi
        .listDevices()
        .then((res) => {
          if (active && useWorkbenchStore.getState().daemonStatus === 'ready') {
            useWorkbenchStore.setState({ pairedDevices: res.devices });
          }
        })
        .catch(() => {});
    };
    if (useWorkbenchStore.getState().pairedDevices === null) {
      syncDevices();
    }
    const unsub = subscribeMobileDevicesUpdated(syncDevices);
    return () => {
      active = false;
      unsub();
    };
  }, [daemonStatus, allowed]);

  if (!allowed) return null;

  return (
    <>
      <ShellCapsuleButton
        onClick={() => setOpen(true)}
        title="连接手机"
        aria-label="连接手机"
        data-testid="sidebar-pairing-trigger"
        className="relative"
      >
        <Smartphone className="size-3.5" />
        {deviceCount > 0 ? (
          <span
            aria-hidden="true"
            className="absolute top-0 right-0 size-2 rounded-full bg-success ring-2 ring-card"
          />
        ) : null}
      </ShellCapsuleButton>
      <MobilePairingDialog open={open} onOpenChange={setOpen} />
    </>
  );
}
