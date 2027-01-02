import { useEffect, useState } from 'react';
import {
  generateRandomSharePasscode,
  type ShareLintDiagnostic,
  type SharePreflightReport,
} from '@izzy/shared';
import { AlertTriangle, Lock, RefreshCw, Wrench, XCircle } from 'lucide-react';
import { DaemonApiError } from '@/api/daemonClient';
import { shareApi } from '@/api/shareApi';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { formatShareCopyText } from './formatShareCopyText';

const EXPIRY_OPTIONS = [
  { value: 'none', label: '长期有效', ms: null },
  { value: '2h', label: '2 小时', ms: 2 * 60 * 60_000 },
  { value: '24h', label: '24 小时', ms: 24 * 60 * 60_000 },
  { value: '7d', label: '7 天', ms: 7 * 24 * 60 * 60_000 },
] as const;

type ShareDialogTarget = NonNullable<
  ReturnType<typeof useWorkbenchStore.getState>['shareDialogTarget']
>;

export function formatPreflightFixPrompt(diagnostics: readonly ShareLintDiagnostic[]): string {
  const lines = diagnostics.map(
    (d) =>
      `- [${d.code}] ${d.message}${d.file ? ` (${d.file}${d.line ? `:${d.line}` : ''})` : ''}\n  修复建议：${d.fixHint}`,
  );
  return `请修复以下分享预检问题：\n${lines.join('\n')}`;
}

export interface SharePreflightPanelProps {
  readonly errors: readonly ShareLintDiagnostic[];
  readonly warnings: readonly ShareLintDiagnostic[];
  readonly onAskAgentToFix: () => void;
}

export function SharePreflightPanel({
  errors,
  warnings,
  onAskAgentToFix,
}: SharePreflightPanelProps) {
  if (errors.length === 0 && warnings.length === 0) return null;
  const hasErrors = errors.length > 0;

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border',
        hasErrors
          ? 'border-destructive/20 bg-destructive-soft/15'
          : 'border-warning/25 bg-warning-soft/15',
      )}
    >
      <div
        className={cn(
          'flex max-h-44 flex-col divide-y overflow-y-auto px-3 py-2.5',
          hasErrors ? 'divide-destructive/15' : 'divide-warning/20',
        )}
      >
        {errors.map((d, i) => (
          <DiagnosticItem key={`e-${i}`} diagnostic={d} tone="error" />
        ))}
        {warnings.map((d, i) => (
          <DiagnosticItem key={`w-${i}`} diagnostic={d} tone="warning" />
        ))}
      </div>

      <div
        className={cn(
          'flex items-center justify-end border-t px-3 py-2',
          hasErrors
            ? 'border-destructive/15 bg-destructive-soft/10'
            : 'border-warning/20 bg-warning-soft/10',
        )}
      >
        <Button
          type="button"
          variant={hasErrors ? 'default' : 'outline'}
          size="xs"
          onClick={onAskAgentToFix}
          className={cn(!hasErrors && 'bg-card/85 hover:bg-card')}
        >
          <Wrench className="size-3" />
          <span>交给 Agent 修复</span>
        </Button>
      </div>
    </div>
  );
}

function DiagnosticItem({
  diagnostic,
  tone,
}: {
  diagnostic: ShareLintDiagnostic;
  tone: 'error' | 'warning';
}) {
  return (
    <div
      data-lint-code={diagnostic.code}
      className="flex items-start gap-2 py-2 first:pt-0 last:pb-0"
    >
      {tone === 'error' ? (
        <XCircle className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden="true" />
      ) : (
        <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <p className="text-[12px] leading-snug font-medium text-foreground">{diagnostic.message}</p>
        <p className="text-[11px] leading-relaxed text-muted-foreground">{diagnostic.fixHint}</p>
        {diagnostic.file ? (
          <span className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground/80">
            {diagnostic.file}
            {diagnostic.line ? `:${diagnostic.line}` : ''}
          </span>
        ) : null}
      </div>
    </div>
  );
}

export interface ShareCreateViewProps {
  readonly target: ShareDialogTarget;
}

export function ShareCreateView({ target }: ShareCreateViewProps) {
  const closeShareDialog = useWorkbenchStore((s) => s.closeShareDialog);
  const createShare = useWorkbenchStore((s) => s.createShare);
  const setComposerText = useWorkbenchStore((s) => s.setComposerText);

  const [passcodeDraft, setPasscodeDraft] = useState(() => generateRandomSharePasscode());
  const [expiryValue, setExpiryValue] = useState<string>(() =>
    target.target.kind === 'local_server' ? '2h' : 'none',
  );
  const [versionMode, setVersionMode] = useState<'follow_latest' | 'pinned'>(() =>
    target.target.kind === 'artifact_html' ? target.target.versionMode : 'follow_latest',
  );
  const [preflight, setPreflight] = useState<SharePreflightReport | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    void shareApi
      .preflight(target.workspaceId, { target: target.target })
      .then((res) => {
        if (active) setPreflight(res.report);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [target]);

  const codeErrors = preflight?.errors.filter((e) => e.code !== 'SHARE_DOMAIN_UNCONFIGURED') ?? [];
  const hasCodeErrors = codeErrors.length > 0;
  const hasWarnings = Boolean(preflight && preflight.warnings.length > 0);

  const handleCreate = async (ignoreWarnings = false) => {
    setSubmitting(true);
    try {
      const expiryOpt = EXPIRY_OPTIONS.find((o) => o.value === expiryValue);
      const effectiveTarget =
        target.target.kind === 'artifact_html'
          ? { ...target.target, versionMode }
          : { ...target.target, forwardHmrWs: false };
      const created = await createShare(target.workspaceId, {
        target: effectiveTarget,
        allowComments: true,
        ...(passcodeDraft.trim() ? { passcode: passcodeDraft.trim() } : {}),
        expiresInMs: expiryOpt?.ms ?? null,
        ignoreWarnings,
      });
      if (created) {
        const copiedOk = await copyTextToClipboard(formatShareCopyText(created));
        useWorkbenchStore.setState({
          shareDialogTarget: { ...target, existingShareId: created.id },
        });
        notifyToast('success', copiedOk ? '已生成并复制分享信息' : '分享链接已生成');
      }
    } catch (err) {
      if (err instanceof DaemonApiError && err.status === 422 && err.details) {
        setPreflight(err.details as SharePreflightReport);
      } else {
        notifyToast('error', err instanceof Error ? err.message : '创建分享失败');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleAskAgentToFix = () => {
    const diagnosticsToFix = [...codeErrors, ...(preflight?.warnings ?? [])];
    if (diagnosticsToFix.length === 0) return;
    const s = useWorkbenchStore.getState();
    const activeSessionId = resolveActiveMainSessionId({
      workspaceId: target.workspaceId,
      workspacesById: s.workspacesById,
      sessionsById: s.sessionsById,
      primarySessionIdsByWorkspace: s.primarySessionIdsByWorkspace,
      activeSessionIdByWorkspace: s.activeSessionIdByWorkspace,
      workflowTabGroupByWorkspace: s.workflowTabGroupByWorkspace,
    });
    if (!activeSessionId) {
      notifyToast('warning', '未找到当前会话');
      return;
    }
    setComposerText(activeSessionId, formatPreflightFixPrompt(diagnosticsToFix));
    closeShareDialog();
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Select value={expiryValue} onValueChange={setExpiryValue}>
          <SelectTrigger className="h-8 flex-1 text-[12px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {EXPIRY_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {target.target.kind === 'artifact_html' ? (
          <Select
            value={versionMode}
            onValueChange={(v) => setVersionMode(v as 'follow_latest' | 'pinned')}
          >
            <SelectTrigger className="h-8 flex-1 text-[12px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="follow_latest">跟随最新</SelectItem>
              <SelectItem value="pinned">锁定当前版本</SelectItem>
            </SelectContent>
          </Select>
        ) : null}
      </div>

      <div className="relative">
        <Lock
          className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          value={passcodeDraft}
          onChange={(e) => setPasscodeDraft(e.target.value)}
          placeholder="访问口令（留空则无需口令）"
          aria-label="访问口令"
          className="h-8 pr-8 pl-8 font-mono text-[12.5px] tracking-wider"
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          title="重新生成口令"
          aria-label="重新生成口令"
          onClick={() => setPasscodeDraft(generateRandomSharePasscode())}
          className="absolute top-1/2 right-1 -translate-y-1/2 text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </div>

      {preflight && (hasCodeErrors || hasWarnings) ? (
        <SharePreflightPanel
          errors={codeErrors}
          warnings={preflight.warnings}
          onAskAgentToFix={handleAskAgentToFix}
        />
      ) : null}

      <div className="flex items-center justify-end pt-1">
        <Button
          type="button"
          variant={hasCodeErrors ? 'outline' : 'default'}
          size="sm"
          disabled={submitting || hasCodeErrors}
          onClick={() => void handleCreate(hasWarnings)}
        >
          {hasWarnings ? '仍然分享' : '生成链接'}
        </Button>
      </div>
    </div>
  );
}
