import { useEffect, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface StackedDrawerStageProps {
  base: ReactNode;
  stacked?: ReactNode;
  stackedOpen: boolean;
  active?: boolean;
  onCloseStacked: () => void;
  className?: string;
}

const TOP_LAYER_OVERLAY_SELECTOR =
  '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="menu"][data-state="open"], [role="listbox"][data-state="open"]';

export function shouldCloseStackedOnEscape(
  event: Pick<KeyboardEvent, 'key' | 'defaultPrevented'>,
  doc: Pick<Document, 'querySelector'>,
  active = true,
): boolean {
  if (!active || event.key !== 'Escape' || event.defaultPrevented) return false;
  return doc.querySelector(TOP_LAYER_OVERLAY_SELECTOR) === null;
}

/**
 * Single-frame right-drawer stage that slides a secondary sheet in from the right,
 * leaving a 12px recessed strip of the base layer visible and clickable to dismiss.
 */
export function StackedDrawerStage({
  base,
  stacked,
  stackedOpen,
  active = true,
  onCloseStacked,
  className,
}: StackedDrawerStageProps) {
  useEffect(() => {
    if (!stackedOpen || !active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!shouldCloseStackedOnEscape(event, document, active)) return;
      event.preventDefault();
      event.stopPropagation();
      onCloseStacked();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [active, stackedOpen, onCloseStacked]);

  return (
    <div className={cn('relative h-full w-full overflow-hidden', className)}>
      <div
        aria-hidden={stackedOpen || undefined}
        inert={stackedOpen || undefined}
        data-stacked-layer="base"
        className={cn(
          'absolute inset-0 flex flex-col overflow-hidden rounded-2xl border border-border bg-surface-panel shadow-panel motion-safe:transition-transform motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)] [contain:layout_paint]',
          stackedOpen && 'pointer-events-none origin-left scale-[0.96] select-none',
        )}
      >
        {base}
      </div>

      <div
        aria-hidden={!stackedOpen || undefined}
        onClick={stackedOpen ? onCloseStacked : undefined}
        className={cn(
          'absolute inset-0 z-10',
          stackedOpen ? 'cursor-pointer' : 'pointer-events-none',
        )}
      />

      <div
        aria-hidden={!stackedOpen || undefined}
        inert={!stackedOpen || undefined}
        data-stacked-layer="sheet"
        className={cn(
          'absolute inset-y-0 right-0 left-3 z-20 flex flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-panel motion-safe:transition-transform motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)] [contain:layout_paint]',
          !stackedOpen && 'pointer-events-none translate-x-[calc(100%+16px)]',
        )}
      >
        {stacked}
      </div>
    </div>
  );
}
