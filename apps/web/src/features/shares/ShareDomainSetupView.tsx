import { useState } from 'react';
import type { ShareDomainProbeReason, VerifyShareDomainResponse } from '@izzy/shared';
import { Globe, Loader2 } from 'lucide-react';
import { shareApi } from '@/api/shareApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';

function normalizeBaseDomain(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
}

function formatProbeFailure(res: VerifyShareDomainResponse, baseDomain: string): string {
  const reason: ShareDomainProbeReason | undefined = res.reason;
  const statusSuffix = res.httpStatus ? ` (HTTP ${res.httpStatus})` : '';
  if (reason === 'dns_not_found') return `*.${baseDomain} 未解析`;
  if (reason === 'tls_error') return 'HTTPS 证书错误';
  if (reason === 'wrong_target') return `未路由到当前实例${statusSuffix}`;
  if (reason === 'timeout') return '连接超时';
  return `无法连接${statusSuffix}`;
}

export interface ShareDomainSetupViewProps {
  readonly onDone: () => void;
}

export function ShareDomainSetupView({ onDone }: ShareDomainSetupViewProps) {
  const authInfo = useWorkbenchStore((s) => s.authInfo);
  const shareDomainConfig = useWorkbenchStore((s) => s.shareDomainConfig);
  const saveShareDomainConfig = useWorkbenchStore((s) => s.saveShareDomainConfig);

  const [domainDraft, setDomainDraft] = useState(() => shareDomainConfig?.baseDomain ?? '');
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);

  if (authInfo?.principalKind !== 'daemon_bearer') {
    return (
      <div className="flex flex-col items-center gap-3 py-4">
        <div className="flex size-10 items-center justify-center rounded-2xl border border-border bg-muted/40 text-muted-foreground">
          <Globe className="size-4.5" />
        </div>
        <span className="text-[13px] text-secondary-foreground">尚未配置分享域名</span>
      </div>
    );
  }

  const hostPrefix = shareDomainConfig?.hostPrefix ?? 's-';

  const commitDomain = async (baseDomain: string) => {
    setSaving(true);
    try {
      const ok = await saveShareDomainConfig({ baseDomain, hostPrefix });
      if (ok) {
        setProbeError(null);
        onDone();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyAndSave = async () => {
    const cleaned = normalizeBaseDomain(domainDraft);
    if (verifying || saving) return;
    if (!cleaned) {
      if (!shareDomainConfig) return;
      setSaving(true);
      try {
        const ok = await saveShareDomainConfig(null);
        if (ok) {
          setProbeError(null);
          onDone();
        }
      } finally {
        setSaving(false);
      }
      return;
    }
    setVerifying(true);
    setProbeError(null);
    try {
      const res = await shareApi.verifyDomain({ baseDomain: cleaned, hostPrefix });
      if (res.ok) {
        await commitDomain(cleaned);
        return;
      }
      setProbeError(formatProbeFailure(res, cleaned));
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '连通性检测失败');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="relative">
        <Globe className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={domainDraft}
          onChange={(e) => {
            setDomainDraft(e.target.value);
            if (probeError) {
              setProbeError(null);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void handleVerifyAndSave();
          }}
          placeholder="example.com"
          aria-label="分享根域名"
          className="h-8 pl-8 font-mono text-[12px]"
        />
      </div>

      {probeError ? <span className="text-[11.5px] text-destructive">{probeError}</span> : null}

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={verifying || saving || (!shareDomainConfig && !domainDraft.trim())}
          onClick={() => void handleVerifyAndSave()}
          className="gap-1.5"
        >
          {verifying ? <Loader2 className="size-3.5 animate-spin" /> : null}
          <span>保存</span>
        </Button>
      </div>
    </div>
  );
}
