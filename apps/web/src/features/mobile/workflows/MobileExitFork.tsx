import type { WorkflowExitDef } from '@izzy/shared';
import { Check, ChevronDown, LogOut } from 'lucide-react';
import { GLASS_SHEEN_BG } from '@/features/workflows/workflowCardStyles';
import { cn } from '@/lib/utils';

export interface MobileExitForkProps {
  readonly exits: readonly WorkflowExitDef[];
  readonly runCompleted: boolean;
  readonly completedExitId?: string | null;
}

function ExitCapsule({
  exit,
  hit,
  dimmed,
  maxWidthClass,
}: {
  readonly exit: WorkflowExitDef;
  readonly hit: boolean;
  readonly dimmed: boolean;
  readonly maxWidthClass?: string;
}) {
  return (
    <div
      data-mobile-exit-capsule={exit.id}
      data-exit-completed={hit ? 'true' : undefined}
      className={cn(
        'relative flex h-9 w-full items-center justify-center gap-1.5 overflow-hidden rounded-full border-0 px-3.5 backdrop-blur-xl select-none',
        maxWidthClass ?? 'max-w-[164px]',
        hit
          ? 'text-success [background:var(--ds-wf-node-bg-done)] [box-shadow:var(--ds-wf-node-shadow-done)]'
          : 'text-foreground [background:var(--ds-mobile-glass-bg)] [box-shadow:var(--ds-mobile-glass-shadow)]',
        dimmed && 'opacity-50',
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] opacity-60"
        style={{ background: GLASS_SHEEN_BG }}
      />
      <LogOut
        className={cn(
          'relative z-10 size-3.5 shrink-0',
          hit ? 'text-success' : 'text-workflow-text',
        )}
        aria-hidden="true"
      />
      <span className="relative z-10 min-w-0 truncate text-[12px] font-medium tracking-[-0.01em]">
        {exit.label}
      </span>
      {hit ? (
        <Check className="relative z-10 size-3 shrink-0 text-success" aria-hidden="true" />
      ) : null}
    </div>
  );
}

export function MobileExitFork({ exits, runCompleted, completedExitId }: MobileExitForkProps) {
  if (exits.length === 0) return null;

  const hasHitExit = runCompleted && Boolean(completedExitId);

  if (exits.length === 1) {
    const only = exits[0]!;
    const hit = runCompleted && completedExitId === only.id;
    return (
      <div data-mobile-exit-fork className="flex flex-col items-center">
        <div aria-hidden="true" className="flex h-4 flex-col items-center justify-center">
          <span
            className={cn(
              'w-[1.5px] flex-1 rounded-t-full',
              hit ? 'bg-success/55' : 'bg-border-strong/60',
            )}
          />
          <ChevronDown
            className={cn(
              '-mt-1.5 mb-0.5 size-3 shrink-0',
              hit ? 'text-success/80' : 'text-muted-foreground/60',
            )}
          />
        </div>
        <ExitCapsule exit={only} hit={hit} dimmed={false} maxWidthClass="max-w-[200px]" />
      </div>
    );
  }

  if (exits.length > 3) {
    return (
      <div data-mobile-exit-fork className="flex flex-col items-center">
        <div aria-hidden="true" className="flex h-4 flex-col items-center justify-center">
          <span
            className={cn(
              'w-[1.5px] flex-1 rounded-t-full',
              hasHitExit ? 'bg-success/55' : 'bg-border-strong/60',
            )}
          />
          <ChevronDown
            className={cn(
              '-mt-1.5 mb-0.5 size-3 shrink-0',
              hasHitExit ? 'text-success/80' : 'text-muted-foreground/60',
            )}
          />
        </div>
        <div className="flex flex-wrap justify-center gap-2 pt-0.5">
          {exits.map((ex) => {
            const hit = runCompleted && completedExitId === ex.id;
            const dimmed = hasHitExit && !hit;
            return (
              <ExitCapsule
                key={ex.id}
                exit={ex}
                hit={hit}
                dimmed={dimmed}
                maxWidthClass="w-auto max-w-[164px]"
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div data-mobile-exit-fork className="flex flex-col items-center">
      <div aria-hidden="true" className="flex h-3 justify-center">
        <span
          className={cn(
            'h-full w-[1.5px] rounded-t-full',
            hasHitExit ? 'bg-success/55' : 'bg-border-strong/60',
          )}
        />
      </div>
      <div className="flex w-full items-start">
        {exits.map((ex, idx) => {
          const isFirst = idx === 0;
          const isLast = idx === exits.length - 1;
          const hit = runCompleted && completedExitId === ex.id;
          const dimmed = hasHitExit && !hit;

          return (
            <div key={ex.id} className="flex min-w-0 flex-1 flex-col items-center px-1.5">
              <div aria-hidden="true" className="relative -mx-1.5 h-3.5 w-[calc(100%+12px)]">
                {isFirst ? (
                  <span
                    className={cn(
                      'absolute top-0 right-0 left-[calc(50%-0.75px)] h-full rounded-tl-[8px] border-t-[1.5px] border-l-[1.5px]',
                      hit ? 'border-success/60' : 'border-border-strong/60',
                    )}
                  />
                ) : isLast ? (
                  <span
                    className={cn(
                      'absolute top-0 right-[calc(50%-0.75px)] left-0 h-full rounded-tr-[8px] border-t-[1.5px] border-r-[1.5px]',
                      hit ? 'border-success/60' : 'border-border-strong/60',
                    )}
                  />
                ) : (
                  <>
                    <span
                      className={cn(
                        'absolute top-0 right-1/2 left-0 h-[1.5px]',
                        runCompleted && completedExitId === exits[0]?.id
                          ? 'bg-success/55'
                          : 'bg-border-strong/60',
                      )}
                    />
                    <span
                      className={cn(
                        'absolute top-0 right-0 left-1/2 h-[1.5px]',
                        runCompleted && completedExitId === exits[2]?.id
                          ? 'bg-success/55'
                          : 'bg-border-strong/60',
                      )}
                    />
                    <span
                      className={cn(
                        'absolute top-0 left-1/2 h-full w-[1.5px] -translate-x-1/2',
                        hit ? 'bg-success/60' : 'bg-border-strong/60',
                      )}
                    />
                  </>
                )}
              </div>
              <ChevronDown
                aria-hidden="true"
                className={cn(
                  '-mt-1.5 mb-1 size-3 shrink-0',
                  hit ? 'text-success/80' : 'text-muted-foreground/60',
                )}
              />
              <ExitCapsule exit={ex} hit={hit} dimmed={dimmed} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
