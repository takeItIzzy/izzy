import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatFileSize } from '@/lib/attachments';
import { cn } from '@/lib/utils';

export function formatOriginalImageLabel(sizeBytes?: number, loading?: boolean): string {
  if (loading) {
    return '加载中…';
  }
  if (sizeBytes !== undefined && Number.isFinite(sizeBytes) && sizeBytes >= 0) {
    return `原图 · ${formatFileSize(sizeBytes)}`;
  }
  return '原图';
}

export interface OriginalImageButtonProps {
  readonly sizeBytes?: number;
  readonly loading?: boolean;
  readonly onClick: () => void;
  readonly className?: string;
}

/**
 * Compact pill button for on-demand original image loading using locked copy.
 */
export function OriginalImageButton({
  sizeBytes,
  loading = false,
  onClick,
  className,
}: OriginalImageButtonProps) {
  const label = formatOriginalImageLabel(sizeBytes, loading);

  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      disabled={loading}
      aria-busy={loading || undefined}
      data-original-image-button="true"
      data-state={loading ? 'loading' : 'idle'}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className={cn(
        'h-7 touch-manipulation rounded-full border-border bg-popover/90 px-2.5 text-[11.5px] font-medium text-foreground backdrop-blur-md hover:border-border-strong hover:bg-popover tabular-nums',
        className,
      )}
    >
      {loading ? (
        <Loader2 data-icon="inline-start" className="motion-safe:animate-spin" aria-hidden="true" />
      ) : null}
      <span>{label}</span>
    </Button>
  );
}
