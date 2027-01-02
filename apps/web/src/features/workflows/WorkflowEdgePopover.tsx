import type { WorkflowExitDef } from '@izzy/shared';
import { RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { WorkflowEdgeDef, WorkflowGraphScope, WorkflowRun } from '@/store/workflowStoreTypes';
import { WorkflowEdgeInspectorSection } from './WorkflowEdgeInspectorSection';
import type { ComputedEdgePath } from './workflowGraphLayout';

export interface WorkflowEdgePopoverProps {
  readonly scope: WorkflowGraphScope;
  readonly edgePath: ComputedEdgePath;
  readonly fromTitle: string;
  readonly toTitle: string;
  readonly sourceSubExits?: readonly WorkflowExitDef[];
  readonly run?: WorkflowRun | null;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly onHoverChange: (hovered: boolean) => void;
  readonly onUpdateEdge: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
  readonly onDeleteEdge: (scope: WorkflowGraphScope, edgeId: string) => void;
}

export function WorkflowEdgePopover({
  scope,
  edgePath,
  fromTitle,
  toTitle,
  sourceSubExits,
  run,
  open,
  onOpenChange,
  onHoverChange,
  onUpdateEdge,
  onDeleteEdge,
}: WorkflowEdgePopoverProps) {
  const { edge, kind, labelX, labelY } = edgePath;
  const isLoop = kind === 'loop';
  const count = run ? (run.edgeTraversals[edge.id] ?? 0) : 0;
  const limitHit = Boolean(run && edge.maxTraversals && count >= edge.maxTraversals);
  const sourceExitLabel = edge.sourceExitId
    ? (sourceSubExits?.find((ex) => ex.id === edge.sourceExitId)?.label ?? edge.sourceExitId)
    : null;
  const rawEdgeLabel = edge.label.trim();
  const pillLabel = sourceExitLabel ?? (rawEdgeLabel || '流转');
  const extraCondition =
    sourceExitLabel && rawEdgeLabel && rawEdgeLabel !== sourceExitLabel ? rawEdgeLabel : null;

  return (
    <div
      style={{ left: `${labelX}px`, top: `${labelY}px` }}
      onClick={(e) => e.stopPropagation()}
      className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
    >
      <Popover open={open} onOpenChange={onOpenChange}>
        <Tooltip open={open ? false : undefined} disableHoverableContent>
          <TooltipTrigger asChild>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-workflow-edge={edge.id}
                onPointerEnter={() => onHoverChange(true)}
                onPointerLeave={() => onHoverChange(false)}
                className={cn(
                  'h-[20px] min-w-0 shrink gap-1.5 rounded-full border px-2 text-[10px] font-medium tracking-[0.01em] transition-colors',
                  kind === 'forward' ? 'max-w-[152px]' : 'max-w-[240px]',
                  open
                    ? 'border-border-strong bg-popover text-foreground shadow-card hover:bg-popover aria-expanded:bg-popover aria-expanded:text-foreground'
                    : 'border-border/70 bg-popover/95 text-secondary-foreground/90 shadow-none backdrop-blur-sm hover:border-border-strong hover:bg-popover hover:text-foreground hover:shadow-card',
                )}
              >
                {isLoop ? <RotateCcw className="size-2.5 shrink-0 text-muted-foreground" /> : null}
                <span className="min-w-0 truncate">{pillLabel}</span>
                {edge.maxTraversals ? (
                  <>
                    <span aria-hidden="true" className="h-2.5 w-px shrink-0 bg-border-strong/60" />
                    <span className="inline-flex shrink-0 items-center gap-1">
                      {limitHit ? (
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                      ) : null}
                      <span
                        className={cn(
                          'font-mono text-[10px] tabular-nums',
                          limitHit
                            ? 'font-semibold text-warning-foreground'
                            : 'text-muted-foreground',
                        )}
                      >
                        {run ? `${count}/${edge.maxTraversals}` : `≤${edge.maxTraversals}`}
                      </span>
                    </span>
                  </>
                ) : null}
              </Button>
            </PopoverTrigger>
          </TooltipTrigger>
          <TooltipContent
            side={isLoop ? 'bottom' : 'top'}
            sideOffset={6}
            className="max-w-[260px] leading-snug"
          >
            <div className="flex flex-col gap-0.5">
              <span aria-hidden="true">{pillLabel}</span>
              {extraCondition ? <span className="opacity-85">{extraCondition}</span> : null}
            </div>
          </TooltipContent>
        </Tooltip>

        <PopoverContent
          data-edge-popover={edge.id}
          side={isLoop ? 'bottom' : 'top'}
          sideOffset={8}
          align="center"
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onClick={(e) => e.stopPropagation()}
          className="w-[304px] gap-0 rounded-xl p-0"
        >
          <div className="flex items-start justify-between gap-2 border-b border-border px-3 py-2.5">
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <Input
                data-inspector-edge-label
                type="text"
                aria-label="流转条件"
                value={edge.label}
                placeholder="无条件流转"
                onChange={(e) => onUpdateEdge(scope, edge.id, { label: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.currentTarget.blur();
                  }
                }}
                className="-ml-1.5 h-7 w-[calc(100%+0.375rem)] rounded-md border-transparent bg-transparent px-1.5 text-[13px] font-semibold text-foreground shadow-none hover:bg-accent/60 focus-visible:border-border-strong focus-visible:bg-card dark:bg-transparent"
              />
              <span className="truncate text-[11px] text-muted-foreground">
                {fromTitle} → {toTitle}
                {run ? ` · ${count}${edge.maxTraversals ? `/${edge.maxTraversals}` : ''}` : ''}
              </span>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              data-edge-popover-delete
              aria-label="删除连线"
              title="删除连线"
              onClick={() => {
                onOpenChange(false);
                onDeleteEdge(scope, edge.id);
              }}
              className="mt-0.5 size-7 shrink-0 text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
            >
              <Trash2 className="size-3.5" />
            </Button>
          </div>
          <WorkflowEdgeInspectorSection
            scope={scope}
            edge={edge}
            sourceSubExits={sourceSubExits}
            onUpdate={onUpdateEdge}
          />
        </PopoverContent>
      </Popover>
    </div>
  );
}
