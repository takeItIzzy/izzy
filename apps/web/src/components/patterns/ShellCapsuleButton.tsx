import type * as React from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type ShellCapsuleButtonProps = Omit<
  React.ComponentProps<typeof Button>,
  'variant' | 'size'
> & {
  readonly shape?: 'icon' | 'pill';
};

/**
 * Unified chrome surface capsule shared by desktop shell regions (MainHeader & Sidebar footer).
 * Lifts to opaque white (`bg-popover`) in light mode and elevated surface (`bg-muted`) in dark
 * mode so hover/expanded states stay crisp over both translucent headers and darker shell edges.
 */
export function ShellCapsuleButton({
  shape = 'icon',
  type = 'button',
  className,
  ...props
}: ShellCapsuleButtonProps) {
  return (
    <Button
      type={type}
      variant="surface"
      size={shape === 'icon' ? 'icon-circle' : 'default'}
      className={cn(
        'text-secondary-foreground hover:bg-popover aria-expanded:bg-popover dark:hover:bg-muted dark:aria-expanded:bg-muted',
        shape === 'pill' && 'rounded-full px-2.5',
        className,
      )}
      {...props}
    />
  );
}
