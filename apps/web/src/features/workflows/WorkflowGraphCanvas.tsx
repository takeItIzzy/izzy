import { isSubworkflowNode, type WorkflowNodeDef, type WorkflowTemplate } from '@izzy/shared';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CanvasZoomBar } from '@/components/patterns/CanvasZoomBar';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import { cn } from '@/lib/utils';
import type {
  WorkflowEdgeDef,
  WorkflowGraph,
  WorkflowGraphScope,
  WorkflowInspectorTarget,
  WorkflowRun,
} from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowEdgePopover } from './WorkflowEdgePopover';
import { computeCanvasPortMaps, resolveActiveCanvasEdges } from './workflowCanvasPorts';
import {
  MIN_CANVAS_SCALE,
  clampCanvasScale,
  classifyCanvasWheelAction,
  computeWheelNextScale,
} from './workflowCanvasZoom';
import { drawWorkflowEdges, readWorkflowEdgePalette } from './workflowEdgeRenderer';
import { WorkflowExitCapsule } from './WorkflowExitCapsule';
import { computeWorkflowGraphLayout } from './workflowGraphLayout';
import {
  selectNodeArtifactsNewestFirst,
  type SubworkflowRuntimeSummary,
} from './workflowHierarchySelectors';
import { WorkflowNodeCard } from './WorkflowNodeCard';
import { WorkflowSubworkflowNodeCard } from './WorkflowSubworkflowNodeCard';

export interface WorkflowGraphCanvasProps {
  readonly scope: WorkflowGraphScope;
  readonly graphKey: string;
  readonly graph: WorkflowGraph;
  readonly run?: WorkflowRun | null;
  readonly selectedTarget: WorkflowInspectorTarget;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onUpdateEdge: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
  readonly onDeleteEdge: (scope: WorkflowGraphScope, edgeId: string) => void;
  readonly onOpenSession?: (sessionId: string) => void;
  readonly onOpenArtifact?: (artifactId: string, nodeId: string) => void;
  readonly onClearSelection?: () => void;
  readonly hasTopOverlay?: boolean;
  readonly resolveSubNodeCount?: (node: WorkflowNodeDef) => number;
  readonly resolveSubTemplate?: (templateId: string) => WorkflowTemplate | undefined;
  readonly resolveSubSummary?: (node: WorkflowNodeDef) => SubworkflowRuntimeSummary | null;
  readonly onDrillIntoRun?: (childRunId: string) => void;
}

export function WorkflowGraphCanvas({
  scope,
  graphKey,
  graph,
  run,
  selectedTarget,
  onSelectNode,
  onUpdateEdge,
  onDeleteEdge,
  onOpenSession,
  onOpenArtifact,
  onClearSelection,
  hasTopOverlay = false,
  resolveSubNodeCount,
  resolveSubTemplate,
  resolveSubSummary,
  onDrillIntoRun,
}: WorkflowGraphCanvasProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const sizerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const scaleRef = useRef(1);
  const renderActive = useRenderActive();
  const pendingZoomAnchorRef = useRef<{
    readonly clientX: number;
    readonly clientY: number;
    readonly graphX: number;
    readonly graphY: number;
  } | null>(null);
  const theme = useWorkbenchStore((s) => s.theme);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);

  const [zoomMode, setZoomMode] = useState<'fit' | number>('fit');
  const [containerSize, setContainerSize] = useState({ w: 800, h: 460 });
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [openEdgeId, setOpenEdgeId] = useState<string | null>(null);
  const [openAttentionNodeId, setOpenAttentionNodeId] = useState<string | null>(null);

  const contextKey = `${scope}:${graphKey}`;
  const [prevContextKey, setPrevContextKey] = useState(contextKey);
  if (contextKey !== prevContextKey) {
    setPrevContextKey(contextKey);
    setOpenEdgeId(null);
    setOpenAttentionNodeId(null);
    setZoomMode('fit');
  }
  const runAttentionKey = `${run?.id ?? ''}:${run?.status ?? ''}:${run?.currentNodeId ?? ''}:${run?.limitEdgeId ?? ''}`;
  const [prevRunAttentionKey, setPrevRunAttentionKey] = useState(runAttentionKey);
  if (runAttentionKey !== prevRunAttentionKey) {
    setPrevRunAttentionKey(runAttentionKey);
    setOpenAttentionNodeId(null);
  }

  const activeOpenEdgeId =
    openEdgeId && graph.edges.some((e) => e.id === openEdgeId) ? openEdgeId : null;
  const effectiveSelectedTarget: WorkflowInspectorTarget = useMemo(
    () => (activeOpenEdgeId ? { type: 'edge', id: activeOpenEdgeId } : selectedTarget),
    [activeOpenEdgeId, selectedTarget],
  );
  const nodeTitleById = useMemo(
    () => new Map(graph.nodes.map((n) => [n.id, n.title])),
    [graph.nodes],
  );

  const layout = useMemo(
    () =>
      computeWorkflowGraphLayout(
        graph,
        resolveSubNodeCount ? { getSubNodeCount: resolveSubNodeCount } : undefined,
      ),
    [graph, resolveSubNodeCount],
  );

  const { portsByNodeId, exitPortToneById } = useMemo(
    () =>
      computeCanvasPortMaps({
        edgePaths: layout.edgePaths,
        selectedTarget: effectiveSelectedTarget,
        hoveredEdgeId,
        run,
        positions: layout.positions,
      }),
    [effectiveSelectedTarget, hoveredEdgeId, layout.edgePaths, layout.positions, run],
  );

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    let rafId = 0;
    const commitMeasure = () => {
      rafId = 0;
      const w = el.clientWidth;
      const h = el.clientHeight;
      setContainerSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    const scheduleMeasure = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(commitMeasure);
    };
    commitMeasure();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(scheduleMeasure);
    obs.observe(el);
    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      obs.disconnect();
    };
  }, []);

  const fitScale = Math.min(
    1,
    Math.max(260, containerSize.w - 32) / layout.totalW,
    Math.max(200, containerSize.h - (hasTopOverlay ? 88 : 32)) / layout.totalH,
  );
  const scale =
    zoomMode === 'fit' ? Math.max(MIN_CANVAS_SCALE, fitScale) : clampCanvasScale(zoomMode);

  useLayoutEffect(() => {
    scaleRef.current = scale;
    const anchor = pendingZoomAnchorRef.current;
    if (!anchor) return;
    pendingZoomAnchorRef.current = null;
    const wrap = wrapRef.current;
    const sizer = sizerRef.current;
    if (!wrap || !sizer) return;
    const rect = sizer.getBoundingClientRect();
    wrap.scrollLeft += rect.left + anchor.graphX * scale - anchor.clientX;
    wrap.scrollTop += rect.top + anchor.graphY * scale - anchor.clientY;
  }, [scale]);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const handleWheel = (e: WheelEvent) => {
      const wheelEvent = e as WheelEvent & { wheelDeltaY?: number };
      const action = classifyCanvasWheelAction(wheelEvent);
      if (action === 'pan') return;
      e.preventDefault();
      const curScale = scaleRef.current;
      const nextScale = computeWheelNextScale(curScale, wheelEvent);
      if (Math.abs(nextScale - curScale) < 0.0005) return;
      const sizer = sizerRef.current;
      if (sizer) {
        const rect = sizer.getBoundingClientRect();
        pendingZoomAnchorRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          graphX: (e.clientX - rect.left) / curScale,
          graphY: (e.clientY - rect.top) / curScale,
        };
      }
      setZoomMode(nextScale);
    };
    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => el.removeEventListener('wheel', handleWheel);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const maxDim = Math.max(1, layout.totalW, layout.totalH);
    const dpr = Math.min(window.devicePixelRatio || 1, 2, 4096 / maxDim);
    const pxW = Math.round(layout.totalW * dpr);
    const pxH = Math.round(layout.totalH * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }

    const palette = readWorkflowEdgePalette();
    const activeEdges = resolveActiveCanvasEdges(layout.edgePaths, run);
    const activeEdgeIds = new Set(activeEdges.map((ep) => ep.edge.id));
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate = activeEdges.length > 0 && !reducedMotion;

    const paint = (ts: number) => {
      drawWorkflowEdges({
        ctx,
        dpr,
        totalW: layout.totalW,
        totalH: layout.totalH,
        edgePaths: layout.edgePaths,
        activeEdges,
        activeEdgeIds,
        run,
        selectedTarget: effectiveSelectedTarget,
        hoveredEdgeId,
        palette,
        animate,
        ts,
      });
    };

    paint(performance.now());
    if (!animate || !renderActive) return;

    let rafId: number | null = null;
    const tick = (ts: number) => {
      rafId = null;
      if (document.hidden) return;
      paint(ts);
      rafId = window.requestAnimationFrame(tick);
    };
    const startLoop = () => {
      if (rafId === null && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };
    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };
    const onVisibility = () => {
      if (document.hidden) {
        stopLoop();
      } else {
        paint(performance.now());
        startLoop();
      }
    };
    startLoop();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      stopLoop();
    };
  }, [
    effectiveSelectedTarget,
    hoveredEdgeId,
    layout.edgePaths,
    layout.totalH,
    layout.totalW,
    renderActive,
    run,
    theme,
  ]);

  return (
    <div className="relative flex min-h-0 flex-1 overflow-hidden">
      <div
        ref={wrapRef}
        data-workflow-graph
        onClick={() => {
          setOpenEdgeId(null);
          setOpenAttentionNodeId(null);
          onClearSelection?.();
        }}
        className={cn(
          'relative flex min-h-0 flex-1 items-center justify-center overflow-auto bg-transparent [background-image:radial-gradient(circle,var(--ds-wf-dot)_1px,transparent_1px)] [background-size:22px_22px]',
          hasTopOverlay ? 'px-4 pt-16 pb-4' : 'p-4',
        )}
      >
        <div
          ref={sizerRef}
          className="relative m-auto shrink-0"
          style={{
            width: `${Math.round(layout.totalW * scale)}px`,
            height: `${Math.round(layout.totalH * scale)}px`,
          }}
        >
          <div
            className="relative origin-top-left"
            style={{
              width: `${layout.totalW}px`,
              height: `${layout.totalH}px`,
              transform: `scale(${scale})`,
            }}
          >
            <canvas
              ref={canvasRef}
              className="pointer-events-none absolute inset-0 z-0"
              style={{ width: `${layout.totalW}px`, height: `${layout.totalH}px` }}
            />

            {layout.edgePaths.map((ep) => {
              const fromNode = graph.nodes.find((n) => n.id === ep.edge.from);
              const sourceSubExits =
                fromNode && isSubworkflowNode(fromNode)
                  ? (resolveSubTemplate?.(fromNode.subTemplateId)?.graph.exits ?? [])
                  : undefined;
              return (
                <WorkflowEdgePopover
                  key={ep.edge.id}
                  scope={scope}
                  edgePath={ep}
                  fromTitle={nodeTitleById.get(ep.edge.from) ?? ''}
                  toTitle={
                    ep.edge.to !== null
                      ? (nodeTitleById.get(ep.edge.to) ?? '')
                      : (graph.exits?.find((ex) => ex.id === ep.edge.targetExitId)?.label ?? '')
                  }
                  sourceSubExits={sourceSubExits}
                  run={run}
                  open={activeOpenEdgeId === ep.edge.id}
                  onOpenChange={(next) => {
                    if (next) setOpenAttentionNodeId(null);
                    setOpenEdgeId((prev) =>
                      next ? ep.edge.id : prev === ep.edge.id ? null : prev,
                    );
                  }}
                  onHoverChange={(hov) =>
                    setHoveredEdgeId((prev) =>
                      hov ? ep.edge.id : prev === ep.edge.id ? null : prev,
                    )
                  }
                  onUpdateEdge={onUpdateEdge}
                  onDeleteEdge={onDeleteEdge}
                />
              );
            })}

            {graph.nodes.map((node) => {
              const pos = layout.positions.get(node.id) ?? { x: 36, y: 92, rank: 0 };
              const sz = layout.sizes.get(node.id) ?? { w: layout.nodeW, h: layout.nodeH };
              const ns = run ? run.nodeStates[node.id] : undefined;
              const isSelected =
                effectiveSelectedTarget?.type === 'node' && effectiveSelectedTarget.id === node.id;

              if (isSubworkflowNode(node)) {
                return (
                  <WorkflowSubworkflowNodeCard
                    key={node.id}
                    surfaceKey={`${contextKey}:${node.id}`}
                    node={node}
                    subTemplate={resolveSubTemplate?.(node.subTemplateId)}
                    subSummary={resolveSubSummary?.(node) ?? null}
                    pos={pos}
                    nodeW={sz.w}
                    nodeH={sz.h}
                    run={run}
                    nodeState={ns}
                    selected={isSelected}
                    ports={portsByNodeId.get(node.id) ?? {}}
                    attentionOpen={openAttentionNodeId === node.id}
                    onAttentionOpenChange={(next) => {
                      if (next) setOpenEdgeId(null);
                      setOpenAttentionNodeId((prev) =>
                        next ? node.id : prev === node.id ? null : prev,
                      );
                    }}
                    onSelect={() => {
                      setOpenEdgeId(null);
                      setOpenAttentionNodeId(null);
                      onSelectNode(node.id);
                    }}
                    onDrillIn={onDrillIntoRun}
                  />
                );
              }

              const nodeArts = selectNodeArtifactsNewestFirst(ns?.artifactIds, artifactsById);

              return (
                <WorkflowNodeCard
                  key={node.id}
                  node={node}
                  pos={pos}
                  nodeW={sz.w}
                  nodeH={sz.h}
                  run={run}
                  nodeState={ns}
                  artifacts={nodeArts}
                  selected={isSelected}
                  ports={portsByNodeId.get(node.id) ?? {}}
                  subSummary={resolveSubSummary?.(node) ?? null}
                  attentionOpen={openAttentionNodeId === node.id}
                  onAttentionOpenChange={(next) => {
                    if (next) setOpenEdgeId(null);
                    setOpenAttentionNodeId((prev) =>
                      next ? node.id : prev === node.id ? null : prev,
                    );
                  }}
                  onSelect={() => {
                    setOpenEdgeId(null);
                    setOpenAttentionNodeId(null);
                    onSelectNode(node.id);
                  }}
                  onOpenSession={onOpenSession}
                  onOpenArtifact={
                    onOpenArtifact
                      ? (artifactId) => {
                          setOpenEdgeId(null);
                          setOpenAttentionNodeId(null);
                          onOpenArtifact(artifactId, node.id);
                        }
                      : undefined
                  }
                  onDrillIntoRun={onDrillIntoRun}
                />
              );
            })}

            {(graph.exits ?? []).map((exit) => {
              const pos = layout.exitPositions.get(exit.id);
              if (!pos) return null;
              return (
                <WorkflowExitCapsule
                  key={exit.id}
                  exit={exit}
                  pos={pos}
                  width={layout.exitW}
                  height={layout.exitH}
                  selected={false}
                  completedHere={Boolean(run && run.completedExitId === exit.id)}
                  portTone={exitPortToneById.get(exit.id) ?? 'idle'}
                />
              );
            })}
          </div>
        </div>
      </div>

      <CanvasZoomBar
        zoom={scale}
        onZoomOut={() => setZoomMode(clampCanvasScale(scale - 0.15))}
        onZoomIn={() => setZoomMode(clampCanvasScale(scale + 0.15))}
        onFitView={() => setZoomMode('fit')}
      />
    </div>
  );
}
