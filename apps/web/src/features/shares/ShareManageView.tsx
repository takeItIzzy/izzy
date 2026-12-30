import { useState } from 'react';
import type { ShareMeta } from '@izzy/shared';
import { Check, Copy, ExternalLink, Lock, Pause, Play, Trash2 } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/lib/clipboard';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { formatShareCopyText } from './formatShareCopyText';

export interface ShareManageViewProps {
  readonly share: ShareMeta;
}

export function ShareManageView({ share }: ShareManageViewProps) {
  const closeShareDialog = useWorkbenchStore((s) => s.closeShareDialog);
  const updateShare = useWorkbenchStore((s) => s.updateShare);
  const deleteShare = useWorkbenchStore((s) => s.deleteShare);

  const [copiedShareInfo, setCopiedShareInfo] = useState(false);
  const [copiedRawUrl, setCopiedRawUrl] = useState(false);
  const [copiedPasscode, setCopiedPasscode] = useState(false);

  const handleCopyShareInfo = async () => {
    const ok = await copyTextToClipboard(formatShareCopyText(share));
    if (ok) {
      setCopiedShareInfo(true);
      window.setTimeout(() => setCopiedShareInfo(false), 1500);
    } else {
      notifyToast('error', '复制失败');
    }
  };

  const handleCopyRawUrl = async () => {
    const ok = await copyTextToClipboard(share.shareUrl);
    if (ok) {
      setCopiedRawUrl(true);
      window.setTimeout(() => setCopiedRawUrl(false), 1500);
    } else {
      notifyToast('error', '复制失败');
    }
  };

  const handleCopyPasscode = async (code: string) => {
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setCopiedPasscode(true);
      window.setTimeout(() => setCopiedPasscode(false), 1500);
    } else {
      notifyToast('error', '复制失败');
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] text-foreground select-all">
            {share.shareUrl}
          </span>
          <div className="flex shrink-0 items-center gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title={copiedRawUrl ? '已复制链接' : '复制纯链接'}
              aria-label="复制纯链接"
              onClick={() => void handleCopyRawUrl()}
              className="text-muted-foreground hover:text-foreground"
            >
              {copiedRawUrl ? (
                <Check className="size-3.5 text-success" />
              ) : (
                <Copy className="size-3.5" />
              )}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              title="打开链接"
              aria-label="打开链接"
              onClick={() => openExternalUrl(share.shareUrl)}
              className="text-muted-foreground hover:text-foreground"
            >
              <ExternalLink className="size-3.5" />
            </Button>
          </div>
        </div>

        {share.hasPasscode ? (
          <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
            <span className="inline-flex shrink-0 items-center gap-1.5">
              <Lock className="size-3 shrink-0" aria-hidden="true" />
              <span>{share.passcode ? '口令' : '已设置口令'}</span>
            </span>
            {share.passcode ? (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                title={copiedPasscode ? '已复制' : '复制口令'}
                aria-label={`复制口令 ${share.passcode}`}
                onClick={() => void handleCopyPasscode(share.passcode!)}
                className="gap-1.5 border border-border/70 px-2 font-mono text-[12px] font-medium tracking-wider text-foreground"
              >
                <span>{share.passcode}</span>
                {copiedPasscode ? (
                  <Check className="size-3 text-success" />
                ) : (
                  <Copy className="size-3 text-muted-foreground" />
                )}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-3">
        <div className="flex items-center gap-1">
          {share.status === 'active' ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void updateShare(share.id, { status: 'paused' })}
            >
              <Pause className="size-3.5" />
              <span>暂停</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void updateShare(share.id, { status: 'active' })}
            >
              <Play className="size-3.5" />
              <span>恢复</span>
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="删除分享"
            onClick={() => {
              void deleteShare(share.id).then((ok) => {
                if (ok) closeShareDialog();
              });
            }}
            className="text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
          >
            <Trash2 className="size-4" />
          </Button>
        </div>

        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={() => void handleCopyShareInfo()}
        >
          {copiedShareInfo ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          <span>{copiedShareInfo ? '已复制' : '复制分享信息'}</span>
        </Button>
      </div>
    </div>
  );
}
