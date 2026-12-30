import type { PairedDevice } from '@izzy/shared';
import { Smartphone, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

function formatRelativeTime(ts: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  return new Date(ts).toLocaleDateString('zh-CN');
}

export interface PairedDevicesListProps {
  readonly devices: readonly PairedDevice[];
  readonly nowMs: number;
  readonly revokingId: string | null;
  readonly onRevoke: (deviceId: string) => void;
}

export function PairedDevicesList({
  devices,
  nowMs,
  revokingId,
  onRevoke,
}: PairedDevicesListProps) {
  if (devices.length === 0) return null;

  return (
    <div className="flex flex-col gap-2 border-t border-border/55 pt-2.5">
      <div className="flex items-center justify-between px-0.5 text-[11px] font-medium text-muted-foreground">
        <span>已配对设备</span>
        <span className="font-mono tabular-nums">{devices.length}</span>
      </div>
      <div className="flex max-h-36 flex-col gap-1.5 overflow-y-auto">
        {devices.map((device) => (
          <div
            key={device.id}
            data-paired-device-id={device.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-border/60 bg-card/70 px-3 py-2"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft/75 text-primary-text">
                <Smartphone className="size-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[12.5px] font-medium text-foreground">
                  {device.label}
                </div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {formatRelativeTime(device.lastSeenAt, nowMs)}
                </div>
              </div>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={revokingId === device.id}
              onClick={() => onRevoke(device.id)}
              className="shrink-0 gap-1 text-destructive hover:bg-destructive-soft hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
              <span>移除</span>
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}
