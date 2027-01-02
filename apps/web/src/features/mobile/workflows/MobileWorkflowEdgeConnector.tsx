import type {
  WorkflowEdgeDef,
  WorkflowNodeDef,
  WorkflowNodeRunStatus,
  WorkflowRun,
} from '@izzy/shared';
import { ArrowLeft, ArrowRight, ChevronDown, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { cn } from '@/lib/utils';

export function collectLoopEdgesByFrom(run: WorkflowRun): Map<string, WorkflowEdgeDef[]> {
  const indexById = new Map(run.graph.nodes.map((node, idx) => [node.id, idx]));
  const map = new Map<string, WorkflowEdgeDef[]>();
  for (const edge of run.graph.edges) {
    if (!edge.to) continue;
    const fromIdx = indexById.get(edge.from) ?? -1;
    const toIdx = indexById.get(edge.to) ?? -1;
    if (fromIdx >= 0 && toIdx >= 0 && toIdx <= fromIdx) {
      const list = map.get(edge.from) ?? [];
      list.push(edge);
      map.set(edge.from, list);
    }
  }
  return map;
}

export function resolveParentSiblingWings(
  immediateParentRun: WorkflowRun | null,
  parentNodeId: string | null,
): { readonly prevNode?: WorkflowNodeDef; readonly nextNode?: WorkflowNodeDef } | null {
  if (!immediateParentRun || !parentNodeId) return null;
  const parentNodes = immediateParentRun.graph.nodes;
  const prevEdge = immediateParentRun.graph.edges.find((e) => e.to === parentNodeId);
  const nextEdge = immediateParentRun.graph.edges.find((e) => e.from === parentNodeId);
  return {
    prevNode: prevEdge ? parentNodes.find((n) => n.id === prevEdge.from) : undefined,
    nextNode: nextEdge ? parentNodes.find((n) => n.id === nextEdge.to) : undefined,
  };
}

function LoopEdgeCapsule({
  edge,
  allNodes,
  edgeTraversals,
}: {
  readonly edge: WorkflowEdgeDef;
  readonly allNodes: WorkflowRun['graph']['nodes'];
  readonly edgeTraversals: WorkflowRun['edgeTraversals'];
}) {
  const targetNode = allNodes.find((n) => n.id === edge.to);
  const count = edgeTraversals[edge.id] ?? 0;
  return (
    <span
      data-mobile-loop-edge={edge.id}
      className="inline-flex max-w-full items-start gap-1 rounded-2xl border border-warning/35 bg-warning-soft/75 px-2.5 py-1 text-[10.5px] leading-snug font-medium text-warning-text"
    >
      <RotateCcw className="mt-[2.5px] size-2.5 shrink-0" />
      <span className="min-w-0 break-words">
        {edge.label ?? '返工'}回环 → {targetNode?.title ?? edge.to}
        {edge.maxTraversals ? (
          <span className="ml-1 font-mono text-[9.5px] opacity-80 tabular-nums">
            {count}/{edge.maxTraversals}
          </span>
        ) : count > 0 ? (
          <span className="ml-1 font-mono text-[9.5px] opacity-80 tabular-nums">{count}次</span>
        ) : null}
      </span>
    </span>
  );
}

export interface MobileWorkflowEdgeConnectorProps {
  readonly status: WorkflowNodeRunStatus;
  readonly label?: string;
  readonly loopEdges?: readonly WorkflowEdgeDef[];
  readonly allNodes?: WorkflowRun['graph']['nodes'];
  readonly edgeTraversals?: WorkflowRun['edgeTraversals'];
}

function resolveEdgeStemClass(status: WorkflowNodeRunStatus): string {
  if (status === 'done') return 'bg-success/45';
  if (status === 'running' || status === 'waiting_subworkflow') return 'bg-primary/50';
  if (status === 'waiting_input') return 'bg-warning/50';
  if (status === 'error') return 'bg-destructive/50';
  return 'bg-border-strong/55';
}

function LoopEdgeRow({
  edges,
  allNodes,
  edgeTraversals,
}: {
  readonly edges: readonly WorkflowEdgeDef[];
  readonly allNodes: WorkflowRun['graph']['nodes'];
  readonly edgeTraversals: WorkflowRun['edgeTraversals'];
}) {
  return (
    <div className="flex w-full flex-wrap justify-center gap-1.5 px-0.5">
      {edges.map((edge) => (
        <LoopEdgeCapsule
          key={edge.id}
          edge={edge}
          allNodes={allNodes}
          edgeTraversals={edgeTraversals}
        />
      ))}
    </div>
  );
}

function EdgeStemSegment({
  stemClass,
  className,
}: {
  readonly stemClass: string;
  readonly className?: string;
}) {
  return (
    <span
      data-mobile-edge-stem=""
      className={cn('w-[1.5px] shrink-0 rounded-full', stemClass, className)}
    />
  );
}

/**
 * Segmented flow connector between mobile workflow cards.
 * Stems and capsules sit in vertical flex flow so translucent pills and wrapped labels never collide with stems.
 */
export function MobileWorkflowEdgeConnector({
  status,
  label,
  loopEdges,
  allNodes,
  edgeTraversals,
}: MobileWorkflowEdgeConnectorProps) {
  const stemClass = resolveEdgeStemClass(status);
  const arrowClass =
    status === 'done'
      ? 'text-success/75'
      : status === 'running' || status === 'waiting_subworkflow'
        ? 'text-primary/80'
        : status === 'waiting_input'
          ? 'text-warning/80'
          : status === 'error'
            ? 'text-destructive/80'
            : 'text-muted-foreground/55';
  const hasLoop = Boolean(loopEdges && loopEdges.length > 0 && allNodes && edgeTraversals);

  const labelPill = label ? (
    <span
      data-mobile-edge-label={label}
      className="max-w-full rounded-full border border-border/75 bg-popover px-2.5 py-0.5 text-center text-[10.5px] leading-snug font-medium text-muted-foreground shadow-xs break-words"
    >
      {label}
    </span>
  ) : null;

  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex w-full flex-col items-center',
        hasLoop ? 'py-0.5' : label ? 'min-h-11 py-0.5' : 'h-7',
      )}
    >
      {hasLoop && loopEdges && allNodes && edgeTraversals ? (
        <>
          <EdgeStemSegment stemClass={stemClass} className="h-2.5" />
          <LoopEdgeRow edges={loopEdges} allNodes={allNodes} edgeTraversals={edgeTraversals} />
          {labelPill ? (
            <>
              <EdgeStemSegment stemClass={stemClass} className="h-2.5" />
              {labelPill}
              <EdgeStemSegment stemClass={stemClass} className="h-2" />
            </>
          ) : (
            <EdgeStemSegment stemClass={stemClass} className="h-3" />
          )}
        </>
      ) : labelPill ? (
        <>
          <EdgeStemSegment stemClass={stemClass} className="min-h-2 flex-1" />
          {labelPill}
          <EdgeStemSegment stemClass={stemClass} className="min-h-1.5 flex-1" />
        </>
      ) : (
        <EdgeStemSegment stemClass={stemClass} className="flex-1" />
      )}
      <ChevronDown className={cn('-mt-1 size-3 shrink-0', arrowClass)} />
    </div>
  );
}

export function MobileLoopEdgePills({
  edges,
  allNodes,
  edgeTraversals,
  status = 'pending',
}: {
  readonly edges: readonly WorkflowEdgeDef[];
  readonly allNodes: WorkflowRun['graph']['nodes'];
  readonly edgeTraversals: WorkflowRun['edgeTraversals'];
  readonly status?: WorkflowNodeRunStatus;
}) {
  if (edges.length === 0) return null;
  return (
    <div aria-hidden="true" className="flex w-full flex-col items-center pt-0.5">
      <EdgeStemSegment stemClass={resolveEdgeStemClass(status)} className="h-2.5" />
      <LoopEdgeRow edges={edges} allNodes={allNodes} edgeTraversals={edgeTraversals} />
    </div>
  );
}

export function MobileSiblingWings({
  prevTitle,
  nextTitle,
  onPrev,
  onNext,
}: {
  readonly prevTitle?: string;
  readonly nextTitle?: string;
  readonly onPrev: () => void;
  readonly onNext: () => void;
}) {
  if (!prevTitle && !nextTitle) return null;
  return (
    <div className="mt-5 flex items-center justify-between gap-2 px-0.5">
      <div>
        {prevTitle ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-mobile-wing="prev"
            onClick={onPrev}
            className={cn(
              'h-8 gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium text-muted-foreground hover:text-foreground',
              motionStyles.wingPill,
            )}
          >
            <ArrowLeft className="size-3.5 shrink-0" />
            <span className="max-w-[116px] truncate">{prevTitle}</span>
          </Button>
        ) : null}
      </div>
      <div>
        {nextTitle ? (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-mobile-wing="next"
            onClick={onNext}
            className={cn(
              'h-8 gap-1.5 rounded-full border-0 px-3 text-[11.5px] font-medium text-muted-foreground hover:text-foreground',
              motionStyles.wingPill,
            )}
          >
            <span className="max-w-[116px] truncate">{nextTitle}</span>
            <ArrowRight className="size-3.5 shrink-0" />
          </Button>
        ) : null}
      </div>
    </div>
  );
}
