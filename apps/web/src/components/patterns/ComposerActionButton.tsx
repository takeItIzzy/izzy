import { useEffect, useState, type CSSProperties } from 'react';
import { Loader2, Play, Send, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import uploadStyles from './UploadProgress.module.css';

export const SUBMIT_SPINNER_DELAY_MS = 150;

export interface ComposerActionButtonProps {
  readonly hasContent: boolean;
  readonly isRunning: boolean;
  readonly hasPendingUserInput: boolean;
  readonly canInterrupt: boolean;
  readonly canResume?: boolean;
  readonly submitting?: boolean;
  readonly uploadProgress?: number | null;
  readonly submitSpinnerDelayMs?: number;
  readonly compact?: boolean;
  readonly onSend: () => void;
  readonly onStop: () => void;
  readonly onResume?: () => void;
}

export function ComposerActionButton({
  hasContent,
  isRunning,
  hasPendingUserInput,
  canInterrupt,
  canResume = false,
  submitting = false,
  uploadProgress,
  submitSpinnerDelayMs = SUBMIT_SPINNER_DELAY_MS,
  compact = false,
  onSend,
  onStop,
  onResume,
}: ComposerActionButtonProps) {
  const [prevSubmitting, setPrevSubmitting] = useState(submitting);
  const [spinnerDelayElapsed, setSpinnerDelayElapsed] = useState(false);

  if (prevSubmitting !== submitting) {
    setPrevSubmitting(submitting);
    if (!submitting) {
      setSpinnerDelayElapsed(false);
    }
  }

  useEffect(() => {
    if (!submitting || submitSpinnerDelayMs <= 0) return;
    const timer = window.setTimeout(() => {
      setSpinnerDelayElapsed(true);
    }, submitSpinnerDelayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [submitting, submitSpinnerDelayMs]);

  const isUploading = uploadProgress !== undefined;
  const clampedUploadPercent =
    typeof uploadProgress === 'number'
      ? Math.min(100, Math.max(0, Math.round(uploadProgress)))
      : null;
  const showSubmitSpinner =
    !isUploading && submitting && (submitSpinnerDelayMs <= 0 || spinnerDelayElapsed);
  const showStop =
    !isUploading &&
    !submitting &&
    !hasContent &&
    canInterrupt &&
    (isRunning || hasPendingUserInput);
  const showResume =
    !isUploading && !submitting && !showStop && !hasContent && Boolean(canResume && onResume);
  const compactSizeClass = compact ? 'size-7' : undefined;

  if (showStop) {
    return (
      <Button
        type="button"
        variant="destructive-soft"
        size="icon-circle"
        title="停止"
        aria-label="停止生成"
        disabled={submitting}
        onClick={() => onStop()}
        className={
          compact
            ? `${compactSizeClass} border border-destructive/40`
            : 'border border-destructive/40'
        }
      >
        <Square className={compact ? 'size-2.5 fill-current' : 'size-3 fill-current'} />
      </Button>
    );
  }

  if (showResume) {
    return (
      <Button
        type="button"
        variant="default"
        size="icon-circle"
        title="继续"
        aria-label="继续执行"
        data-composer-resume
        disabled={submitting}
        onClick={() => onResume?.()}
        className={compactSizeClass}
      >
        <Play
          className={
            compact
              ? 'size-3 translate-x-[0.5px] fill-current'
              : 'size-3.5 translate-x-[0.5px] fill-current'
          }
        />
      </Button>
    );
  }

  if (isUploading) {
    const label =
      clampedUploadPercent !== null ? `正在上传附件 ${clampedUploadPercent}%` : '正在上传附件';
    const ringStyle =
      clampedUploadPercent !== null
        ? ({ '--ds-upload-ring-value': String(clampedUploadPercent) } as CSSProperties)
        : undefined;
    return (
      <span
        data-composer-upload-ring={
          clampedUploadPercent !== null ? String(clampedUploadPercent) : 'indeterminate'
        }
        className="relative inline-flex shrink-0 items-center justify-center"
      >
        <progress
          aria-label={label}
          aria-valuetext={clampedUploadPercent !== null ? `${clampedUploadPercent}%` : '正在上传'}
          max={100}
          {...(clampedUploadPercent !== null ? { value: clampedUploadPercent } : {})}
          style={ringStyle}
          className={cn(uploadStyles.uploadRing, compact && uploadStyles.uploadRingCompact)}
        />
        <Button
          type="button"
          variant="default"
          size="icon-circle"
          title={label}
          aria-label={label}
          aria-busy="true"
          disabled
          className={cn(compactSizeClass, 'disabled:opacity-90')}
        >
          <Send className={compact ? 'size-3' : 'size-3.5'} />
        </Button>
      </span>
    );
  }

  return (
    <Button
      type="button"
      variant="default"
      size="icon-circle"
      title={showSubmitSpinner ? '发送中' : '发送'}
      aria-label={showSubmitSpinner ? '发送中' : '发送消息'}
      aria-busy={submitting || undefined}
      data-composer-submitting={showSubmitSpinner ? 'true' : undefined}
      disabled={submitting || !hasContent}
      onClick={() => onSend()}
      className={cn(compactSizeClass, submitting && 'disabled:opacity-85')}
    >
      {showSubmitSpinner ? (
        <Loader2
          className={cn(compact ? 'size-3' : 'size-3.5', 'motion-safe:animate-spin')}
          aria-hidden="true"
        />
      ) : (
        <Send className={compact ? 'size-3' : 'size-3.5'} />
      )}
    </Button>
  );
}
