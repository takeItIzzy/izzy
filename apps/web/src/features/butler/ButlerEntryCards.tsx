import { useState } from 'react';
import type { ButlerActivityStep, ButlerConfirmation, ButlerEntityRef } from '@izzy/shared';
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  FolderGit2,
  ListTodo,
  MessageSquare,
  PlayCircle,
  Workflow,
} from 'lucide-react';
import {
  DiffusedAuraCard,
  type DiffusedAuraCardTone,
} from '@/components/patterns/aura/DiffusedAuraCard';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';
import { ButlerSessionCard } from './ButlerSessionCard';
import { ButlerTaskCard } from './ButlerTaskCard';

function EntityIcon({ kind }: { readonly kind: ButlerEntityRef['kind'] }) {
  if (kind === 'workspace') return <FolderGit2 className="size-4 text-primary-text" />;
  if (kind === 'session') return <MessageSquare className="size-4 text-primary-text" />;
  if (kind === 'task') return <ListTodo className="size-4 text-warning-text" />;
  if (kind === 'workflow_run') return <PlayCircle className="size-4 text-workflow-text" />;
  return <Workflow className="size-4 text-workflow-text" />;
}

export function DispatchStepsPill({
  steps,
  running,
  liveStatus,
  mobile = false,
}: {
  readonly steps: readonly ButlerActivityStep[];
  readonly running: boolean;
  readonly liveStatus?: string;
  readonly mobile?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const doneCount = steps.filter((s) => s.status === 'done').length;

  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      className={cn('flex flex-col items-start', mobile ? 'max-w-full' : 'max-w-[92%]')}
    >
      <CollapsibleTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          className="h-7 gap-1.5 rounded-full border border-border/75 bg-card/70 px-2.5 text-[11.5px] font-normal text-muted-foreground hover:bg-card hover:text-foreground"
        >
          {!running ? <Check className="size-3 text-success" /> : null}
          <span>
            {running ? liveStatus || `已完成 ${doneCount} 步调度` : `已完成 ${steps.length} 步调度`}
          </span>
          <ChevronRight
            className={cn(
              'size-3 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ds-ease-standard)]',
              open && 'rotate-90',
            )}
          />
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent
        forceMount
        aria-hidden={!open || undefined}
        inert={!open || undefined}
        className="max-w-full"
      >
        <div
          className={cn(
            'grid motion-safe:transition-[grid-template-rows,opacity] motion-safe:duration-200 motion-safe:ease-[var(--ds-ease-standard)]',
            open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
          )}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className={cn(
                'pt-1.5 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-[var(--ds-ease-standard)]',
                open ? 'translate-y-0' : '-translate-y-1',
              )}
            >
              <div className="flex flex-col gap-1.5 rounded-xl border border-border/75 bg-card/85 px-3 py-2 shadow-xs">
                {steps.map((step) => (
                  <div
                    key={step.id}
                    className="flex items-center gap-2 text-[12px] text-secondary-foreground"
                  >
                    {step.status === 'done' ? (
                      <Check className="size-3.5 shrink-0 text-success" />
                    ) : step.status === 'error' ? (
                      <span
                        aria-hidden="true"
                        className="size-1.5 shrink-0 rounded-full bg-destructive"
                      />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="flex size-3.5 shrink-0 items-center justify-center"
                      >
                        <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" />
                      </span>
                    )}
                    <span className="truncate">{step.label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function ConfirmationBlock({
  card,
  mobile,
  busy,
  onResolve,
}: {
  readonly card: ButlerConfirmation;
  readonly mobile: boolean;
  readonly busy: boolean;
  readonly onResolve: (decision: 'confirmed' | 'dismissed') => void;
}) {
  const isPending = card.status === 'pending';
  const cardTone: DiffusedAuraCardTone =
    card.status === 'pending'
      ? 'waiting'
      : card.status === 'confirmed'
        ? 'done'
        : card.status === 'failed'
          ? 'error'
          : 'neutral';

  const statusLabel =
    card.status === 'pending'
      ? '待确认'
      : card.status === 'confirmed'
        ? '已确认'
        : card.status === 'failed'
          ? '执行失败'
          : '已取消';

  return (
    <DiffusedAuraCard
      auraId={`butler-confirm-${card.id}`}
      tone={cardTone}
      className={cn('w-full px-4 py-3.5', mobile ? 'max-w-full' : 'max-w-[min(92%,420px)]')}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 truncate text-[13.5px] font-semibold tracking-[-0.015em] text-foreground">
          {card.title}
        </p>

        <span
          className={cn(
            'inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium',
            card.status === 'pending' && 'text-warning-text',
            card.status === 'confirmed' && 'text-success',
            card.status === 'failed' && 'text-destructive',
            card.status === 'dismissed' && 'text-muted-foreground',
          )}
        >
          <span
            aria-hidden="true"
            className={cn(
              'size-1.5 rounded-full',
              card.status === 'pending' && 'bg-warning motion-safe:animate-pulse',
              card.status === 'confirmed' && 'bg-success',
              card.status === 'failed' && 'bg-destructive',
              card.status === 'dismissed' && 'bg-muted-foreground/50',
            )}
          />
          <span>{statusLabel}</span>
        </span>
      </div>

      <p className="mt-2 text-[12.5px] leading-[1.6] text-secondary-foreground text-pretty">
        {card.summary}
      </p>

      {isPending ? (
        <div className="mt-3.5 flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            size={mobile ? 'default' : 'sm'}
            onClick={() => onResolve('dismissed')}
            className={cn(
              'rounded-xl px-3 text-[12px] font-medium text-muted-foreground hover:bg-secondary hover:text-foreground',
              mobile && 'min-h-11 px-4',
            )}
          >
            {card.cancelLabel}
          </Button>
          <Button
            type="button"
            disabled={busy}
            size={mobile ? 'default' : 'sm'}
            onClick={() => onResolve('confirmed')}
            className={cn(
              'gap-1.5 rounded-xl bg-foreground px-3.5 text-[12px] font-medium text-background shadow-xs hover:bg-foreground/90',
              mobile && 'min-h-11 px-4',
            )}
          >
            <Check className="size-3.5" />
            <span>{card.confirmLabel}</span>
          </Button>
        </div>
      ) : card.resolvedNote ? (
        <div className="mt-2.5 flex items-center gap-1.5 text-[11.5px] text-muted-foreground">
          {card.status === 'confirmed' ? (
            <Check className="size-3.5 shrink-0 text-success" />
          ) : null}
          <span className="text-pretty">{card.resolvedNote}</span>
        </div>
      ) : null}
    </DiffusedAuraCard>
  );
}

export function EntityJumpCard({
  entity,
  mobile,
  onOpenEntity,
}: {
  readonly entity: ButlerEntityRef;
  readonly mobile: boolean;
  readonly onOpenEntity: (entity: ButlerEntityRef) => void;
}) {
  if (entity.kind === 'session' || entity.kind === 'workspace') {
    return (
      <ButlerSessionCard entity={entity} mobile={mobile} onClick={() => onOpenEntity(entity)} />
    );
  }

  if (entity.kind === 'task') {
    return <ButlerTaskCard entity={entity} mobile={mobile} onOpenEntity={onOpenEntity} />;
  }

  return (
    <Button
      type="button"
      variant="outline"
      onClick={() => onOpenEntity(entity)}
      className={cn(
        'h-auto w-full justify-between gap-3 rounded-xl border-border bg-card px-3 py-2.5 text-left shadow-card hover:border-border-strong hover:bg-card',
        mobile
          ? 'min-h-12 max-w-full [background:var(--ds-mobile-glass-bg-elevated)] backdrop-blur-md'
          : 'max-w-[min(92%,360px)]',
      )}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-secondary">
          <EntityIcon kind={entity.kind} />
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[13px] font-medium text-foreground">{entity.title}</span>
          <span className="truncate text-[11px] font-normal text-muted-foreground">
            {entity.subtitle}
          </span>
        </span>
      </span>
      <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
    </Button>
  );
}
