import type { ReactNode } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

export interface CanvasZoomBarProps {
  readonly zoom: number;
  readonly canFit?: boolean;
  readonly onZoomOut: () => void;
  readonly onZoomIn: () => void;
  readonly onFitView: () => void;
  readonly trailing?: ReactNode;
  readonly className?: string;
}

/**
 * Shared floating bottom-right zoom pill for canvas views (zoom out, fit-to-view percentage, zoom in, optional trailing actions).
 */
export function CanvasZoomBar({
  zoom,
  canFit = true,
  onZoomOut,
  onZoomIn,
  onFitView,
  trailing,
  className,
}: CanvasZoomBarProps) {
  return (
    <div
      data-canvas-zoom-bar
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={cn(
        'absolute right-3 bottom-3 z-20 flex items-center gap-0.5 rounded-full border border-border bg-card/90 px-1.5 py-1 shadow-popover backdrop-blur-md',
        className,
      )}
    >
      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="缩小"
            onClick={onZoomOut}
            className="size-6 rounded-full text-secondary-foreground hover:text-foreground"
          >
            <Minus className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          缩小
        </TooltipContent>
      </Tooltip>

      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <span className="inline-flex">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label="适应画布"
              disabled={!canFit}
              onClick={onFitView}
              className="h-6 min-w-[46px] rounded-full px-1.5 font-mono text-[11px] font-medium text-foreground tabular-nums"
            >
              {Math.round(zoom * 100)}%
            </Button>
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          适应画布
        </TooltipContent>
      </Tooltip>

      <Tooltip disableHoverableContent>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="放大"
            onClick={onZoomIn}
            className="size-6 rounded-full text-secondary-foreground hover:text-foreground"
          >
            <Plus className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={8}>
          放大
        </TooltipContent>
      </Tooltip>

      {trailing ? (
        <>
          <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-border" />
          {trailing}
        </>
      ) : null}
    </div>
  );
}
