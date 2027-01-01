import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  isSubworkflowNode,
  type ArtifactMeta,
  type WorkflowEdgeDef,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import type { WorkflowGraphScope, WorkflowInspectorTarget } from '@/store/workflowStoreTypes';
import { useRenderActive } from '@/components/patterns/RenderActiveContext';
import {
  computeCanvasPortMaps,
  resolveActiveCanvasEdges,
} from '@/features/workflows/workflowCanvasPorts';
import {
  drawWorkflowEdges,
  readWorkflowEdgePalette,
} from '@/features/workflows/workflowEdgeRenderer';
import { WorkflowEdgePopover } from '@/features/workflows/WorkflowEdgePopover';
import { WorkflowExitCapsule } from '@/features/workflows/WorkflowExitCapsule';
import { prefersReducedMotion } from '@/features/workflows/workflowFlipMotion';
import {
  selectNodeArtifactsNewestFirst,
  selectSubworkflowRuntimeSummary,
} from '@/features/workflows/workflowHierarchySelectors';
import { WorkflowNodeCard } from '@/features/workflows/WorkflowNodeCard';
import motionStyles from '@/features/workflows/WorkflowStageMotion.module.css';
import { WorkflowSubworkflowNodeCard } from '@/features/workflows/WorkflowSubworkflowNodeCard';
import { cn } from '@/lib/utils';
import {
  formatLayerFilter,
  formatLayerTransform,
  type StageCamera,
  type StageGraphModel,
} from './workflowStageCamera';

export interface StagePeekTarget {
  readonly runId: string;
  readonly nodeId: string;
  readonly sessionId: string;
}

export interface WorkflowRuntimeGraphLayerProps {
  readonly run: WorkflowRun;
  readonly model: StageGraphModel;
  readonly role: 'active' | 'parent';
  readonly camera: StageCamera;
  readonly opacity: number;
  readonly blurPx: number;
  readonly portalNodeId?: string | null;
  readonly portalMiniOpacity: number;
  readonly fadeInOnMount?: boolean;
  readonly layerRef?: React.RefObject<HTMLDivElement | null>;
  readonly transformRef?: React.RefObject<HTMLDivElement | null>;
  readonly theme: 'light' | 'dark';
  readonly selectedTarget: WorkflowInspectorTarget;
  readonly peekTarget: StagePeekTarget | null;
  readonly peekClosing: boolean;
  readonly workflowRunsById: Readonly<Record<string, WorkflowRun>>;
  readonly workflowsById: Readonly<Record<string, WorkflowTemplate>>;
  readonly artifactsById: Readonly<Record<string, ArtifactMeta>>;
  readonly onSelectNode: (nodeId: string) => void;
  readonly onOpenPeek: (runId: string, nodeId: string, sessionId: string) => void;
  readonly onOpenArtifact?: (artifactId: string, nodeId: string) => void;
  readonly onDrillIntoRun: (childRunId: string) => void;
  readonly onUpdateEdge: (
    scope: WorkflowGraphScope,
    edgeId: string,
    patch: Partial<Omit<WorkflowEdgeDef, 'id'>>,
  ) => void;
  readonly onDeleteEdge: (scope: WorkflowGraphScope, edgeId: string) => void;
  readonly onBackdropClick?: (e: React.MouseEvent<HTMLDivElement>) => void;
}

/**
 * Reusable runtime graph layer for both the foreground active workflow and the single blurred
 * immediate-parent background layer so dive-in and float-up never tear down live node trees.
 */
export function WorkflowRuntimeGraphLayer({
  run,
  model,
  role,
  camera,
  opacity,
  blurPx,
  portalNodeId,
  portalMiniOpacity,
  fadeInOnMount = false,
  layerRef,
  transformRef,
  theme,
  selectedTarget,
  peekTarget,
  peekClosing,
  workflowRunsById,
  workflowsById,
  artifactsById,
  onSelectNode,
  onOpenPeek,
  onOpenArtifact,
  onDrillIntoRun,
  onUpdateEdge,
  onDeleteEdge,
  onBackdropClick,
}: WorkflowRuntimeGraphLayerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const localTransformRef = useRef<HTMLDivElement | null>(null);
  const renderActive = useRenderActive();
  const isActive = role === 'active';
  const { layout } = model;

  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [openEdgeId, setOpenEdgeId] = useState<string | null>(null);
  const [openAttentionNodeId, setOpenAttentionNodeId] = useState<string | null>(null);

  const runAttentionKey = `${run.id}:${run.status}:${run.currentNodeId ?? ''}:${run.limitEdgeId ?? ''}`;
  const [prevRunAttentionKey, setPrevRunAttentionKey] = useState(runAttentionKey);
  if (runAttentionKey !== prevRunAttentionKey) {
    setPrevRunAttentionKey(runAttentionKey);
    setOpenAttentionNodeId(null);
  }

  const activeOpenEdgeId =
    isActive && openEdgeId && run.graph.edges.some((e) => e.id === openEdgeId) ? openEdgeId : null;

  const effectiveSelectedTarget: WorkflowInspectorTarget = useMemo(() => {
    if (!isActive) return null;
    if (activeOpenEdgeId) return { type: 'edge', id: activeOpenEdgeId };
    if (peekTarget && peekTarget.runId === run.id && !peekClosing) {
      return { type: 'node', id: peekTarget.nodeId };
    }
    return selectedTarget;
  }, [activeOpenEdgeId, isActive, peekClosing, peekTarget, run.id, selectedTarget]);

  const nodeTitleById = useMemo(
    () => new Map(run.graph.nodes.map((n) => [n.id, n.title])),
    [run.graph.nodes],
  );

  const setMergedTransformRef = useCallback(
    (el: HTMLDivElement | null) => {
      localTransformRef.current = el;
      if (transformRef) transformRef.current = el;
    },
    [transformRef],
  );

  useEffect(() => {
    const el = localTransformRef.current;
    if (el) el.inert = !isActive;
  }, [isActive]);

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
    const animate = isActive && activeEdges.length > 0 && !prefersReducedMotion();

    const paint = (ts: number) =>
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
        hoveredEdgeId: isActive ? hoveredEdgeId : null,
        palette,
        animate,
        ts,
      });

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
  }, [effectiveSelectedTarget, hoveredEdgeId, isActive, layout, renderActive, run, theme]);

  const { portsByNodeId, exitPortToneById } = useMemo(
    () =>
      computeCanvasPortMaps({
        edgePaths: layout.edgePaths,
        selectedTarget: effectiveSelectedTarget,
        hoveredEdgeId: isActive ? hoveredEdgeId : null,
        run,
        positions: layout.positions,
      }),
    [effectiveSelectedTarget, hoveredEdgeId, isActive, layout, run],
  );

  const clearPopovers = useCallback(() => {
    setOpenEdgeId(null);
    setOpenAttentionNodeId(null);
  }, []);

  return (
    <div
      ref={layerRef}
      data-active-workflow-layer={isActive ? run.id : undefined}
      data-parent-ghost={!isActive ? run.id : undefined}
      aria-hidden={!isActive ? true : undefined}
      onClick={!isActive ? onBackdropClick : undefined}
      style={{
        opacity,
        filter: formatLayerFilter(blurPx),
        ['--portal-mini-opacity' as string]: portalMiniOpacity.toFixed(3),
      }}
      className={cn(
        'absolute inset-0 overflow-hidden',
        isActive ? 'pointer-events-none z-10' : 'z-0 cursor-pointer',
      )}
    >
      <div className={cn('size-full', fadeInOnMount && motionStyles.layerFadeIn)}>
        <div
          ref={setMergedTransformRef}
          style={{
            width: `${layout.totalW}px`,
            height: `${layout.totalH}px`,
            transformOrigin: '0 0',
            transform: formatLayerTransform(camera),
          }}
          className="pointer-events-none relative select-none"
        >
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 z-0"
            style={{ width: `${layout.totalW}px`, height: `${layout.totalH}px` }}
          />

          {isActive
            ? layout.edgePaths.map((ep) => {
                const fromNode = run.graph.nodes.find((n) => n.id === ep.edge.from);
                const sourceSubExits =
                  fromNode && isSubworkflowNode(fromNode)
                    ? (workflowsById[fromNode.subTemplateId]?.graph.exits ?? [])
                    : undefined;
                return (
                  <div key={ep.edge.id} className="pointer-events-auto">
                    <WorkflowEdgePopover
                      scope="instance"
                      edgePath={ep}
                      fromTitle={nodeTitleById.get(ep.edge.from) ?? ''}
                      toTitle={
                        ep.edge.to !== null
                          ? (nodeTitleById.get(ep.edge.to) ?? '')
                          : (run.graph.exits?.find((ex) => ex.id === ep.edge.targetExitId)?.label ??
                            '')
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
                  </div>
                );
              })
            : null}

          {run.graph.nodes.map((node) => {
            const pos = layout.positions.get(node.id) ?? { x: 36, y: 92, rank: 0 };
            const sz = layout.sizes.get(node.id) ?? { w: layout.nodeW, h: layout.nodeH };
            const ns = run.nodeStates[node.id];
            const isSelected =
              isActive &&
              effectiveSelectedTarget?.type === 'node' &&
              effectiveSelectedTarget.id === node.id;
            const isPortal = !isActive && portalNodeId === node.id;

            if (isSubworkflowNode(node)) {
              const subSummary = selectSubworkflowRuntimeSummary(run, node, workflowRunsById);
              return (
                <div
                  key={node.id}
                  className={cn(
                    isActive ? 'pointer-events-auto' : 'pointer-events-none',
                    isPortal && motionStyles.portalCardActive,
                  )}
                >
                  <WorkflowSubworkflowNodeCard
                    surfaceKey={`stage:${run.id}:${node.id}`}
                    node={node}
                    subTemplate={workflowsById[node.subTemplateId]}
                    subSummary={subSummary}
                    pos={pos}
                    nodeW={sz.w}
                    nodeH={sz.h}
                    run={run}
                    nodeState={ns}
                    selected={isSelected}
                    ports={portsByNodeId.get(node.id) ?? {}}
                    attentionOpen={isActive && openAttentionNodeId === node.id}
                    onAttentionOpenChange={(next) => {
                      if (!isActive) return;
                      if (next) setOpenEdgeId(null);
                      setOpenAttentionNodeId((prev) =>
                        next ? node.id : prev === node.id ? null : prev,
                      );
                    }}
                    onSelect={() => {
                      clearPopovers();
                      onSelectNode(node.id);
                    }}
                    onDrillIn={onDrillIntoRun}
                  />
                </div>
              );
            }

            const nodeArts = selectNodeArtifactsNewestFirst(ns?.artifactIds, artifactsById);
            const subSummary = selectSubworkflowRuntimeSummary(run, node, workflowRunsById);

            return (
              <div
                key={node.id}
                className={isActive ? 'pointer-events-auto' : 'pointer-events-none'}
              >
                <WorkflowNodeCard
                  node={node}
                  pos={pos}
                  nodeW={sz.w}
                  nodeH={sz.h}
                  run={run}
                  nodeState={ns}
                  artifacts={nodeArts}
                  selected={isSelected}
                  ports={portsByNodeId.get(node.id) ?? {}}
                  subSummary={subSummary}
                  attentionOpen={isActive && openAttentionNodeId === node.id}
                  onAttentionOpenChange={(next) => {
                    if (!isActive) return;
                    if (next) setOpenEdgeId(null);
                    setOpenAttentionNodeId((prev) =>
                      next ? node.id : prev === node.id ? null : prev,
                    );
                  }}
                  onSelect={() => {
                    clearPopovers();
                    onSelectNode(node.id);
                  }}
                  onOpenSession={(sid) => {
                    clearPopovers();
                    onOpenPeek(run.id, node.id, sid);
                  }}
                  onOpenArtifact={
                    onOpenArtifact
                      ? (artifactId) => {
                          clearPopovers();
                          onOpenArtifact(artifactId, node.id);
                        }
                      : undefined
                  }
                  onDrillIntoRun={onDrillIntoRun}
                />
              </div>
            );
          })}

          {(run.graph.exits ?? []).map((exit) => {
            const pos = layout.exitPositions.get(exit.id);
            if (!pos) return null;
            return (
              <div
                key={exit.id}
                className={isActive ? 'pointer-events-auto' : 'pointer-events-none'}
              >
                <WorkflowExitCapsule
                  exit={exit}
                  pos={pos}
                  width={layout.exitW}
                  height={layout.exitH}
                  selected={false}
                  completedHere={run.completedExitId === exit.id}
                  portTone={exitPortToneById.get(exit.id) ?? 'idle'}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
