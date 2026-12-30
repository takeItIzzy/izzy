import { SquareDashedMousePointer, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface WebAnnotationHeaderControlsProps {
  readonly annotateMode: boolean;
  readonly annotationCount: number;
  readonly onToggleMode: () => void;
  readonly onClearAll: () => void;
}

export function WebAnnotationHeaderControls({
  annotateMode,
  annotationCount,
  onToggleMode,
  onClearAll,
}: WebAnnotationHeaderControlsProps) {
  const modeLabel = annotateMode ? '退出标注' : '标注';

  if (annotationCount === 0) {
    return (
      <div className="desktop-no-drag flex shrink-0 items-center">
        <Button
          type="button"
          variant={annotateMode ? 'soft' : 'outline'}
          size="icon-xs"
          title={modeLabel}
          aria-label={modeLabel}
          aria-pressed={annotateMode}
          onClick={onToggleMode}
          className={cn(
            'size-7 rounded-full',
            annotateMode
              ? 'border border-primary/40 text-primary-text'
              : 'border-border bg-card text-secondary-foreground shadow-card hover:bg-accent hover:text-foreground dark:bg-card dark:hover:bg-accent',
          )}
        >
          <SquareDashedMousePointer className="size-3.5" />
        </Button>
      </div>
    );
  }

  return (
    <div
      role="group"
      aria-label={modeLabel}
      className={cn(
        'desktop-no-drag inline-flex h-7 shrink-0 items-center gap-0.5 rounded-full border p-[3px]',
        annotateMode ? 'border-primary/40 bg-primary-soft' : 'border-border bg-card shadow-card',
      )}
    >
      <Button
        type="button"
        variant="ghost"
        size="xs"
        title={modeLabel}
        aria-label={modeLabel}
        aria-pressed={annotateMode}
        onClick={onToggleMode}
        className={cn(
          'h-5 gap-1 rounded-full border-0 px-1.5 shadow-none active:translate-y-0',
          annotateMode
            ? 'text-primary-text hover:bg-primary/15 hover:text-primary-text'
            : 'text-secondary-foreground hover:bg-accent hover:text-foreground',
        )}
      >
        <SquareDashedMousePointer
          className={cn('size-3.5 shrink-0', annotateMode ? 'text-primary-text' : 'text-primary')}
        />
        <span
          className={cn(
            'font-mono text-[11px] leading-none font-semibold tabular-nums',
            annotateMode ? 'text-primary-text' : 'text-foreground',
          )}
        >
          {annotationCount}
        </span>
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        title="清除标注"
        aria-label="清除标注"
        onClick={onClearAll}
        className={cn(
          'size-5 rounded-full border-0 shadow-none hover:bg-destructive/15 hover:text-destructive active:translate-y-0',
          annotateMode ? 'text-primary-text/70' : 'text-muted-foreground',
        )}
      >
        <Trash2 className="size-3" />
      </Button>
    </div>
  );
}
