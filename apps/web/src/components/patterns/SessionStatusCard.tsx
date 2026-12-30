import type { ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { DiffusedAuraCard } from '@/components/patterns/aura/DiffusedAuraCard';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type SessionStatusCardStatus = 'waiting' | 'error' | 'running' | 'done' | 'neutral';

export interface SessionStatusCardProps {
  readonly auraId: string;
  readonly status: SessionStatusCardStatus;
  readonly statusLabel: string;
  readonly directoryLabel?: string;
  readonly title: string;
  readonly preview?: string;
  readonly footerMeta?: string;
  readonly trailingAction?: ReactNode;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly className?: string;
}

const BADGE_VARIANT_BY_STATUS: Record<
  SessionStatusCardStatus,
  'warning' | 'destructive' | 'soft' | 'secondary'
> = {
  waiting: 'warning',
  error: 'destructive',
  running: 'soft',
  done: 'secondary',
  neutral: 'secondary',
};

export function SessionStatusCard({
  auraId,
  status,
  statusLabel,
  directoryLabel,
  title,
  preview,
  footerMeta,
  trailingAction,
  onClick,
  ariaLabel,
  className,
}: SessionStatusCardProps) {
  return (
    <DiffusedAuraCard
      as="article"
      auraId={auraId}
      tone={status}
      rounded="2xl"
      surface="glass"
      contentClassName="h-full w-full"
      className={cn(
        onClick && [
          'group/session-card cursor-pointer motion-safe:transition-[transform,box-shadow] motion-safe:duration-150 motion-safe:ease-[var(--ds-ease-standard)]',
          'has-[[data-card-primary-trigger]:focus-visible]:ring-2 has-[[data-card-primary-trigger]:focus-visible]:ring-ring',
          'has-[[data-card-primary-trigger]:active]:motion-safe:scale-[0.985]',
        ],
        className,
      )}
    >
      <div
        data-session-status-card={status}
        className="flex h-full min-w-0 flex-col justify-between gap-2.5 p-3.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {statusLabel ? (
              <Badge
                variant={BADGE_VARIANT_BY_STATUS[status]}
                className={cn(
                  'h-5 gap-1 px-1.5 text-[10.5px]',
                  status === 'done' && 'bg-success-soft text-success',
                )}
              >
                {status === 'running' ? <AuraOrbLoader size="xs" /> : null}
                <span>{statusLabel}</span>
              </Badge>
            ) : null}
            {directoryLabel ? (
              <span className="truncate rounded-full bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-secondary-foreground">
                {directoryLabel}
              </span>
            ) : null}
          </div>
          {trailingAction ? <div className="relative z-20 shrink-0">{trailingAction}</div> : null}
        </div>

        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="m-0 min-w-0">
            {onClick ? (
              <Button
                type="button"
                variant="ghost"
                data-card-primary-trigger="true"
                onClick={onClick}
                aria-label={ariaLabel}
                className="static h-auto w-full min-w-0 justify-start rounded-none border-0 p-0 text-left text-[15px] leading-tight font-semibold tracking-[-0.02em] text-foreground hover:bg-transparent hover:text-foreground focus-visible:border-transparent focus-visible:ring-0 focus-visible:outline-none active:not-aria-[haspopup]:translate-y-0 after:absolute after:inset-0 after:z-10 after:content-['']"
              >
                <span className="min-w-0 flex-1 truncate">{title}</span>
              </Button>
            ) : (
              <span className="block truncate text-[15px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
                {title}
              </span>
            )}
          </h3>
          {preview ? (
            <p className="line-clamp-1 min-w-0 text-[12px] leading-snug text-secondary-foreground">
              {preview}
            </p>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <span className="truncate font-mono text-[10.5px] text-muted-foreground tabular-nums">
            {footerMeta ?? ''}
          </span>
          <ArrowUpRight
            aria-hidden="true"
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground',
              onClick &&
                'motion-safe:transition-[transform,color] motion-safe:duration-150 group-hover/session-card:translate-x-0.5 group-hover/session-card:-translate-y-0.5 group-hover/session-card:text-foreground',
            )}
          />
        </div>
      </div>
    </DiffusedAuraCard>
  );
}
