import { useState } from 'react';
import type { ShareMeta, ShareStatus } from '@izzy/shared';
import { ArrowLeft, Settings2, Share2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ShareCreateView } from './ShareCreateView';
import { ShareDomainSetupView } from './ShareDomainSetupView';
import { ShareManageView } from './ShareManageView';

const SHARE_STATUS_LABEL: Record<ShareStatus, string> = {
  active: '生效中',
  paused: '已暂停',
  revoked: '已撤销',
  expired: '已过期',
};

const SHARE_STATUS_DOT_CLASS: Record<ShareStatus, string> = {
  active: 'bg-success',
  paused: 'bg-warning',
  revoked: 'bg-destructive',
  expired: 'bg-destructive',
};

export function ShareConfigDialog() {
  const target = useWorkbenchStore((s) => s.shareDialogTarget);
  const sharesById = useWorkbenchStore((s) => s.sharesById);
  const closeShareDialog = useWorkbenchStore((s) => s.closeShareDialog);
  const existingShare: ShareMeta | null = target?.existingShareId
    ? (sharesById[target.existingShareId] ?? null)
    : null;
  const bodyKey = target
    ? `${target.workspaceId}:${target.existingShareId ?? 'new'}:${target.target.kind}:${
        target.target.kind === 'artifact_html' ? target.target.artifactId : target.target.port
      }`
    : 'closed';

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && closeShareDialog()}>
      <DialogContent
        showCloseButton={false}
        className="flex w-[calc(100vw-2rem)] max-w-[420px] flex-col gap-4 rounded-2xl border border-border bg-popover p-5 text-foreground shadow-popover"
      >
        {target ? (
          <ShareConfigDialogBody key={bodyKey} target={target} existingShare={existingShare} />
        ) : (
          <DialogHeader className="sr-only">
            <DialogTitle>分享</DialogTitle>
          </DialogHeader>
        )}
      </DialogContent>
    </Dialog>
  );
}

type ShareDialogTarget = NonNullable<
  ReturnType<typeof useWorkbenchStore.getState>['shareDialogTarget']
>;

function ShareConfigDialogBody({
  target,
  existingShare,
}: {
  target: ShareDialogTarget;
  existingShare: ShareMeta | null;
}) {
  const shareDomainConfig = useWorkbenchStore((s) => s.shareDomainConfig);
  const authInfo = useWorkbenchStore((s) => s.authInfo);
  const [editingDomain, setEditingDomain] = useState(false);

  const showDomainSetup = !shareDomainConfig || editingDomain;

  return (
    <>
      <DialogHeader className="flex-row items-center justify-between gap-2">
        <DialogTitle className="flex min-w-0 flex-1 items-center gap-2 text-[15px] leading-6 font-semibold">
          {shareDomainConfig && editingDomain ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="返回"
              aria-label="返回"
              onClick={() => setEditingDomain(false)}
              className="-ml-1.5 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" />
            </Button>
          ) : (
            <Share2 className="size-4 shrink-0 text-primary" />
          )}
          <span className="truncate">
            {!shareDomainConfig
              ? '请先配置分享域名'
              : editingDomain
                ? '配置分享域名'
                : existingShare
                  ? '分享设置'
                  : '创建分享'}
          </span>
          {!showDomainSetup && existingShare ? (
            <span className="ml-1 inline-flex shrink-0 items-center gap-1.5 text-[12px] font-normal text-secondary-foreground">
              <span
                aria-hidden="true"
                className={cn(
                  'size-1.5 shrink-0 rounded-full',
                  SHARE_STATUS_DOT_CLASS[existingShare.status],
                )}
              />
              <span>{SHARE_STATUS_LABEL[existingShare.status]}</span>
            </span>
          ) : null}
        </DialogTitle>
        <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
          {shareDomainConfig && !showDomainSetup && authInfo?.principalKind === 'daemon_bearer' ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              title="配置分享域名"
              aria-label="配置分享域名"
              onClick={() => setEditingDomain(true)}
              className="text-muted-foreground hover:text-foreground"
            >
              <Settings2 className="size-4" />
            </Button>
          ) : null}
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-4" />
              <span className="sr-only">Close</span>
            </Button>
          </DialogClose>
        </div>
      </DialogHeader>

      {showDomainSetup ? (
        <ShareDomainSetupView onDone={() => setEditingDomain(false)} />
      ) : existingShare ? (
        <ShareManageView share={existingShare} />
      ) : (
        <ShareCreateView target={target} />
      )}
    </>
  );
}
