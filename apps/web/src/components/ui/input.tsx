import * as React from 'react';
import { cn } from '@/lib/utils';

function Input({
  className,
  type,
  size = 'default',
  ...props
}: Omit<React.ComponentProps<'input'>, 'size'> & {
  size?: 'default' | 'sm';
}) {
  return (
    <input
      type={type}
      data-slot="input"
      data-size={size}
      className={cn(
        'w-full min-w-0 border border-input bg-card text-foreground transition-colors outline-none file:inline-flex file:h-6 file:border-0 file:bg-transparent file:text-sm file:font-medium file:text-foreground placeholder:text-muted-foreground hover:border-border-strong focus-visible:border-ring disabled:pointer-events-none disabled:cursor-not-allowed disabled:bg-muted/60 disabled:opacity-50 aria-invalid:border-destructive',
        size === 'sm'
          ? 'h-7 rounded-md px-2 py-1 text-xs'
          : 'h-8 rounded-lg px-2.5 py-1 text-base md:text-sm',
        className,
      )}
      {...props}
    />
  );
}

export { Input };
