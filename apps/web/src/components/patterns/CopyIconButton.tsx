import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { copyTextToClipboard } from '@/lib/clipboard';
import { cn } from '@/lib/utils';

export interface CopyIconButtonProps {
  readonly text?: string;
  readonly getText?: () => string;
  readonly ariaLabel: string;
  readonly title?: string;
  readonly className?: string;
}

const FEEDBACK_RESET_MS = 1500;
let lastAnnouncement = '';

function buildAnnouncement(ok: boolean): string {
  let message = ok ? '已复制' : '复制失败';
  if (message === lastAnnouncement) {
    message += '\u00A0';
  }
  lastAnnouncement = message;
  return message;
}

/**
 * Reusable L2 icon-only clipboard copy button with icon feedback and an external live region.
 */
export function CopyIconButton({
  text,
  getText,
  ariaLabel,
  title,
  className,
}: CopyIconButtonProps) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [announcement, setAnnouncement] = useState('');
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const handleCopy = async () => {
    const value = getText ? getText() : (text ?? '');
    if (!value) return;

    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }

    const ok = await copyTextToClipboard(value);

    setStatus(ok ? 'copied' : 'failed');
    setAnnouncement(buildAnnouncement(ok));
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setStatus('idle');
      setAnnouncement('');
    }, FEEDBACK_RESET_MS);
  };

  return (
    <span className="relative inline-flex items-center">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title={status === 'copied' ? '已复制' : status === 'failed' ? '复制失败' : title}
        aria-label={ariaLabel}
        data-copied={status === 'copied' ? '' : undefined}
        data-failed={status === 'failed' ? '' : undefined}
        onClick={() => void handleCopy()}
        className={cn('min-h-6 min-w-6 text-muted-foreground hover:text-foreground', className)}
      >
        {status === 'copied' ? (
          <Check className="size-3.5 text-success" aria-hidden="true" />
        ) : status === 'failed' ? (
          <AlertCircle className="size-3.5 text-destructive" aria-hidden="true" />
        ) : (
          <Copy className="size-3.5" aria-hidden="true" />
        )}
      </Button>
      <span role="status" className="sr-only">
        {announcement}
      </span>
    </span>
  );
}
