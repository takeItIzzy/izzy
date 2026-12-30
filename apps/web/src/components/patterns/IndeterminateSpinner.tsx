import { cn } from '@/lib/utils';

export interface IndeterminateSpinnerProps {
  readonly label?: string;
  readonly className?: string;
}

/** Semantic indeterminate <progress> spinner styled via L0 `.ds-spinner` tokens. */
export function IndeterminateSpinner({ label = '进行中', className }: IndeterminateSpinnerProps) {
  return <progress aria-label={label} className={cn('ds-spinner shrink-0', className)} />;
}
