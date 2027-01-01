import { useEffect, useLayoutEffect, useRef } from 'react';
import type { WorkflowRun } from '@izzy/shared';
import { ArrowLeft, Pause, Play, Square } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { Button } from '@/components/ui/button';
import {
  animateAxisFlip,
  animateSizeFlip,
  FLIP_EASE,
  prefersReducedMotion,
} from '@/features/workflows/workflowFlipMotion';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';

function getStatusDotClass(status: WorkflowRun['status']): string {
  if (status === 'completed') return 'bg-success';
  if (
    status === 'waiting_input' ||
    status === 'paused_limit' ||
    status === 'paused' ||
    status === 'stopped_without_handoff'
  ) {
    return 'bg-warning';
  }
  if (status === 'error') return 'bg-destructive';
  if (status === 'draft') return 'bg-workflow';
  return 'bg-primary';
}

export interface MobileStageHudPillProps {
  readonly displayedRun: WorkflowRun;
  readonly immediateParentRun: WorkflowRun | null;
  readonly depth: number;
  readonly onFloatUp: () => void;
  readonly onStartDraftRun: (runId: string) => void;
  readonly onTogglePause: (runId: string) => void;
  readonly onRequestTerminate: (runId: string) => void;
}

/**
 * Floating mobile workflow HUD capsule with shared-anchor horizontal FLIP continuity
 * (360ms, anchor text strictly opaque) matching desktop `WorkflowStageHudPill`.
 */
export function MobileStageHudPill({
  displayedRun,
  immediateParentRun,
  depth,
  onFloatUp,
  onStartDraftRun,
  onTogglePause,
  onRequestTerminate,
}: MobileStageHudPillProps) {
  const pillRef = useRef<HTMLDivElement>(null);
  const prevPillSizeRef = useRef<{ w: number; h: number } | null>(null);
  const widthAnimRef = useRef<Animation | null>(null);
  const anchorLeftsRef = useRef<Map<string, number>>(new Map());
  const prevRoleByIdRef = useRef<Map<string, 'parent' | 'active'>>(new Map());
  const prevDepthRef = useRef<number | null>(null);
  const parentId = immediateParentRun?.id ?? null;

  useEffect(() => () => widthAnimRef.current?.cancel(), []);

  useLayoutEffect(() => {
    const pill = pillRef.current;
    if (!pill) return;

    let fromW = prevPillSizeRef.current?.w ?? null;
    if (widthAnimRef.current?.playState === 'running') {
      fromW = pill.getBoundingClientRect().width;
      widthAnimRef.current.cancel();
      widthAnimRef.current = null;
    }

    const prevDepth = prevDepthRef.current;
    const dir: 'none' | 'dive' | 'float' | 'sibling' =
      prevDepth === null
        ? 'none'
        : depth > prevDepth
          ? 'dive'
          : depth < prevDepth
            ? 'float'
            : 'sibling';

    const pillLeft = pill.getBoundingClientRect().left;
    const nextLefts = new Map<string, number>();
    const nextRoles = new Map<string, 'parent' | 'active'>();
    const reduced = prefersReducedMotion();

    const entries = Array.from(pill.querySelectorAll<HTMLElement>('[data-hud-anchor]')).map(
      (anchorEl) => {
        const id = anchorEl.getAttribute('data-hud-anchor') ?? '';
        const role: 'parent' | 'active' =
          anchorEl.closest('[data-hud-crumb-role]')?.getAttribute('data-hud-crumb-role') ===
          'parent'
            ? 'parent'
            : 'active';
        const curLeft = anchorEl.getBoundingClientRect().left - pillLeft;
        const prevLeft = anchorLeftsRef.current.get(id);
        const prevRole = prevRoleByIdRef.current.get(id);
        const unitEl = anchorEl.closest<HTMLElement>('[data-hud-unit]');
        const crumbEl = anchorEl.closest<HTMLElement>('[data-hud-crumb]');
        const dx = prevLeft !== undefined ? prevLeft - curLeft : 0;
        if (id) {
          nextLefts.set(id, curLeft);
          nextRoles.set(id, role);
        }
        return { id, role, prevLeft, prevRole, dx, unitEl, crumbEl };
      },
    );

    const hasLargeGlide = entries.some(
      (item) => item.prevLeft !== undefined && Math.abs(item.dx) > 24,
    );

    for (const item of entries) {
      if (!item.id) continue;
      if (item.prevLeft !== undefined) {
        if (item.unitEl) animateAxisFlip(item.unitEl, 'x', item.dx, { duration: 360 });
        if (!reduced && item.prevRole && item.prevRole !== item.role) {
          if (item.unitEl) {
            for (const affix of item.unitEl.querySelectorAll<HTMLElement>('[data-hud-affix]')) {
              if (typeof affix.animate === 'function') {
                affix.animate(
                  [
                    { opacity: 0, transform: 'scale(0.84)' },
                    { opacity: 1, transform: 'scale(1)' },
                  ],
                  { duration: 220, fill: 'backwards', easing: FLIP_EASE },
                );
              }
            }
          }
          const sepEl = item.crumbEl?.querySelector<HTMLElement>('[data-hud-sep]');
          if (sepEl && typeof sepEl.animate === 'function') {
            sepEl.animate([{ opacity: 0 }, { opacity: 1 }], {
              duration: 220,
              delay: Math.abs(item.dx) > 24 ? 95 : 40,
              fill: 'backwards',
              easing: FLIP_EASE,
            });
          }
        }
      } else if (
        !reduced &&
        dir !== 'none' &&
        item.crumbEl &&
        typeof item.crumbEl.animate === 'function'
      ) {
        const fromKf: Keyframe =
          dir === 'dive'
            ? { opacity: 0, transform: 'translateX(16px)', filter: 'blur(2px)' }
            : dir === 'float'
              ? { opacity: 0, transform: 'translateX(-16px)', filter: 'blur(2px)' }
              : { opacity: 0, transform: 'translateY(6px)', filter: 'blur(1.5px)' };
        item.crumbEl.animate(
          [fromKf, { opacity: 1, transform: 'translate3d(0, 0, 0)', filter: 'blur(0px)' }],
          {
            duration: hasLargeGlide ? 290 : 340,
            delay: hasLargeGlide ? 95 : dir === 'dive' ? 35 : 0,
            fill: 'backwards',
            easing: FLIP_EASE,
          },
        );
      }
    }

    anchorLeftsRef.current = nextLefts;
    prevRoleByIdRef.current = nextRoles;
    prevDepthRef.current = depth;

    prevPillSizeRef.current =
      fromW !== null ? { w: fromW, h: pill.getBoundingClientRect().height } : null;
    animateSizeFlip(pill, widthAnimRef, prevPillSizeRef, 'width', { duration: 360 });
  }, [depth, displayedRun.id, displayedRun.status, parentId]);

  const isDraft = displayedRun.status === 'draft';
  const showLifecycleControls = !isDraft && displayedRun.status !== 'completed';
  const isResumable = displayedRun.status === 'paused' || displayedRun.status === 'error';

  return (
    <div className="flex min-w-0 flex-1 items-center">
      <div
        ref={pillRef}
        data-mobile-hud-pill=""
        className={cn(
          'pointer-events-auto flex h-9 max-w-full items-center gap-0.5 overflow-hidden rounded-full px-1.5 whitespace-nowrap text-foreground',
          motionStyles.hudPill,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
          {immediateParentRun ? (
            <div
              key={`parent-${immediateParentRun.id}`}
              data-hud-crumb={immediateParentRun.id}
              data-hud-crumb-role="parent"
              className="flex shrink-0 items-center gap-0.5"
            >
              <div
                data-hud-unit={immediateParentRun.id}
                className="inline-flex shrink-0 items-center"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-mobile-float-up=""
                  onClick={onFloatUp}
                  className="h-7 max-w-[96px] gap-1 rounded-full px-1.5 text-[11.5px] font-medium text-secondary-foreground hover:bg-foreground/[0.05] hover:text-foreground"
                >
                  <ArrowLeft data-hud-affix="" className="size-3 shrink-0" />
                  <span data-hud-anchor={immediateParentRun.id} className="truncate">
                    {immediateParentRun.name}
                  </span>
                </Button>
              </div>
              <span
                data-hud-sep=""
                aria-hidden="true"
                className="text-[11px] text-muted-foreground/55"
              >
                /
              </span>
            </div>
          ) : null}

          <span
            key={`active-${displayedRun.id}`}
            data-hud-crumb={displayedRun.id}
            data-hud-crumb-role="active"
            data-hud-unit={displayedRun.id}
            className="inline-flex h-7 min-w-0 flex-1 items-center gap-1.5 px-1.5 text-[12px] font-semibold tracking-[-0.015em] text-foreground"
          >
            <span data-hud-affix="" className="inline-flex shrink-0 items-center">
              {displayedRun.status === 'running' ? (
                <AuraOrbLoader size="xs" className="shrink-0" />
              ) : (
                <span
                  className={cn(
                    'size-2 shrink-0 rounded-full',
                    getStatusDotClass(displayedRun.status),
                  )}
                />
              )}
            </span>
            <span data-hud-anchor={displayedRun.id} className="min-w-0 truncate">
              {displayedRun.name}
            </span>
            {displayedRun.roundInParent && displayedRun.roundInParent > 1 ? (
              <span
                data-hud-affix=""
                className="shrink-0 rounded-full bg-secondary/90 px-1.5 py-0 font-mono text-[9.5px] font-medium text-muted-foreground tabular-nums"
              >
                R{displayedRun.roundInParent}
              </span>
            ) : null}
          </span>
        </div>

        {isDraft ? (
          <div className="ml-auto flex shrink-0 items-center gap-1 pl-1">
            <Button
              type="button"
              size="xs"
              data-mobile-workflow-start=""
              onClick={() => onStartDraftRun(displayedRun.id)}
              className="h-7 gap-1 rounded-full px-2.5 text-[11px] font-medium"
            >
              <Play className="size-3" />
              <span>开始运行</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-mobile-workflow-terminate=""
              aria-label="终止工作流"
              onClick={() => onRequestTerminate(displayedRun.id)}
              className="size-6.5 shrink-0 rounded-full text-destructive/85 hover:bg-destructive-soft hover:text-destructive"
            >
              <Square className="size-2.5" />
            </Button>
          </div>
        ) : showLifecycleControls ? (
          <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-0.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-mobile-workflow-pause=""
              aria-label={isResumable ? '恢复运行' : '暂停运行'}
              onClick={() => onTogglePause(displayedRun.id)}
              className="size-6.5 shrink-0 rounded-full text-secondary-foreground hover:bg-foreground/[0.06] hover:text-foreground"
            >
              {isResumable ? <Play className="size-3" /> : <Pause className="size-3" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-mobile-workflow-terminate=""
              aria-label="终止工作流"
              onClick={() => onRequestTerminate(displayedRun.id)}
              className="size-6.5 shrink-0 rounded-full text-destructive/85 hover:bg-destructive-soft hover:text-destructive"
            >
              <Square className="size-2.5" />
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
