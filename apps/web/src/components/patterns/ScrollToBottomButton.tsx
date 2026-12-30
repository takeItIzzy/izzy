import type { Ref } from 'react';
import { ArrowDown } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface ScrollToBottomButtonProps {
  readonly visible: boolean;
  readonly onClick: () => void;
  readonly buttonRef?: Ref<HTMLButtonElement>;
  readonly className?: string;
}

/**
 * Floating circular button centered above a chat composer to jump straight to the latest message.
 */
export function ScrollToBottomButton({
  visible,
  onClick,
  buttonRef,
  className,
}: ScrollToBottomButtonProps) {
  return (
    <div
      className={cn(
        'pointer-events-none absolute inset-x-0 bottom-3 z-20 flex justify-center',
        visible
          ? 'visible translate-y-0 opacity-100 motion-safe:[transition:opacity_var(--ds-duration-base)_var(--ds-ease-standard),translate_var(--ds-duration-base)_var(--ds-ease-standard),visibility_0ms_linear_0ms]'
          : 'invisible translate-y-2 opacity-0 motion-safe:[transition:opacity_var(--ds-duration-base)_var(--ds-ease-standard),translate_var(--ds-duration-base)_var(--ds-ease-standard),visibility_0ms_linear_var(--ds-duration-base)]',
        className,
      )}
    >
      <Button
        ref={buttonRef}
        type="button"
        variant="outline"
        size="icon-circle"
        aria-label="滚动到底部"
        title="滚动到底部"
        tabIndex={visible ? 0 : -1}
        data-scroll-to-bottom="true"
        onClick={onClick}
        className={cn(
          'border-border-strong bg-popover/95 text-secondary-foreground shadow-panel hover:bg-popover hover:text-foreground dark:bg-popover/95 dark:hover:bg-popover',
          visible ? 'pointer-events-auto' : 'pointer-events-none',
        )}
      >
        <ArrowDown className="size-4" aria-hidden="true" />
      </Button>
    </div>
  );
}
