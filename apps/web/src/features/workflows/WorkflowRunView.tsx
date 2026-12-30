import { useCallback, useMemo } from 'react';
import { isSubworkflowNode, type WorkflowNodeDef } from '@izzy/shared';
import { BookmarkPlus, Link2, Pause, Play, Plus, Square } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowBreadcrumb, type WorkflowBreadcrumbItem } from './WorkflowBreadcrumb';
import { WorkflowGraphCanvas } from './WorkflowGraphCanvas';
import { selectSubworkflowRuntimeSummary } from './workflowHierarchySelectors';

export interface WorkflowRunViewProps {
  readonly runId: string;
}

export function WorkflowRunView({ runId }: WorkflowRunViewProps) {
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const rootRun = workflowRunsById[runId];
  const rawStack = useWorkbenchStore((s) =>
    rootRun ? s.workflowRunStackByWorkspace[rootRun.workspaceId] : undefined,
  );
  const selectedTarget = useWorkbenchStore((s) => s.workflowInspectorTarget);
  const openWorkflowInspector = useWorkbenchStore((s) => s.openWorkflowInspector);
  const closeWorkflowInspector = useWorkbenchStore((s) => s.closeWorkflowInspector);
  const openWorkflowNodeSession = useWorkbenchStore((s) => s.openWorkflowNodeSession);
  const openWorkflowStackedArtifact = useWorkbenchStore((s) => s.openWorkflowStackedArtifact);
  const drillIntoWorkflowRun = useWorkbenchStore((s) => s.drillIntoWorkflowRun);
  const navigateWorkflowRunStack = useWorkbenchStore((s) => s.navigateWorkflowRunStack);
  const addWorkflowNode = useWorkbenchStore((s) => s.addWorkflowNode);
  const openAddEdgeDialog = useWorkbenchStore((s) => s.openAddEdgeDialog);
  const updateWorkflowEdge = useWorkbenchStore((s) => s.updateWorkflowEdge);
  const deleteWorkflowEdge = useWorkbenchStore((s) => s.deleteWorkflowEdge);
  const startDraftWorkflowRun = useWorkbenchStore((s) => s.startDraftWorkflowRun);
  const saveWorkflowRunAsTemplate = useWorkbenchStore((s) => s.saveWorkflowRunAsTemplate);
  const togglePauseWorkflowRun = useWorkbenchStore((s) => s.togglePauseWorkflowRun);
  const terminateWorkflowRun = useWorkbenchStore((s) => s.terminateWorkflowRun);

  const stack = useMemo(() => {
    if (!rootRun) return [];
    if (rawStack && rawStack.length > 0 && rawStack[0] === rootRun.id) {
      const valid = rawStack.filter((id) => Boolean(workflowRunsById[id]));
      if (valid.length > 0) return valid;
    }
    return [rootRun.id];
  }, [rawStack, rootRun, workflowRunsById]);

  const displayedRun = stack.length > 0 ? workflowRunsById[stack[stack.length - 1]!] : rootRun;

  const breadcrumbItems = useMemo<WorkflowBreadcrumbItem[]>(() => {
    return stack.map((id, idx) => {
      const r = workflowRunsById[id];
      return {
        id,
        label: r?.name ?? id,
        round: r?.roundInParent ?? undefined,
        isSub: idx > 0,
      };
    });
  }, [stack, workflowRunsById]);

  const resolveSubTemplate = useCallback(
    (templateId: string) => workflowsById[templateId],
    [workflowsById],
  );

  const resolveSubSummary = useCallback(
    (node: WorkflowNodeDef) =>
      displayedRun ? selectSubworkflowRuntimeSummary(displayedRun, node, workflowRunsById) : null,
    [displayedRun, workflowRunsById],
  );

  const resolveSubNodeCount = useCallback(
    (node: WorkflowNodeDef) => {
      if (!displayedRun || !isSubworkflowNode(node)) return 0;
      const summary = selectSubworkflowRuntimeSummary(displayedRun, node, workflowRunsById);
      const childNodes = summary?.activeChildRun?.graph.nodes;
      if (childNodes) return childNodes.length;
      return workflowsById[node.subTemplateId]?.graph.nodes.length ?? 0;
    },
    [displayedRun, workflowRunsById, workflowsById],
  );

  if (!rootRun || !displayedRun) return null;

  const isDrilled = stack.length > 1;

  return (
    <div
      data-workflow-run-view={displayedRun.id}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center">
          <div
            data-workflow-floating-toolbar
            className="pointer-events-auto flex min-h-[34px] w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-border bg-card p-1 shadow-card"
          >
            {isDrilled ? (
              <>
                <WorkflowBreadcrumb
                  compact
                  items={breadcrumbItems}
                  onNavigate={(idx) => navigateWorkflowRunStack(rootRun.workspaceId, idx)}
                />
                {displayedRun.status !== 'completed' ? (
                  <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
                ) : null}
              </>
            ) : null}
            {!isDrilled ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-toolbar-add-node
                  onClick={() => addWorkflowNode('instance')}
                  className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
                >
                  <Plus className="size-3" />
                  <span>添加节点</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-toolbar-add-edge
                  onClick={() => openAddEdgeDialog('instance')}
                  className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
                >
                  <Link2 className="size-3" />
                  <span>添加连线</span>
                </Button>
              </>
            ) : null}
            {displayedRun.status === 'draft' ? (
              <>
                {!isDrilled ? (
                  <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
                ) : null}
                <Button
                  type="button"
                  size="xs"
                  data-toolbar-start-run
                  onClick={() => startDraftWorkflowRun(displayedRun.id)}
                  className="h-[26px] gap-1 rounded-full px-3 text-[11.5px]"
                >
                  <Play className="size-3" />
                  <span>开始运行</span>
                </Button>
              </>
            ) : displayedRun.status !== 'completed' ? (
              <>
                {!isDrilled ? (
                  <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-toolbar-pause
                  onClick={() => togglePauseWorkflowRun(displayedRun.id)}
                  className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
                >
                  {displayedRun.status === 'paused' || displayedRun.status === 'error' ? (
                    <>
                      <Play className="size-3" />
                      <span>恢复</span>
                    </>
                  ) : (
                    <>
                      <Pause className="size-3" />
                      <span>暂停</span>
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  data-toolbar-terminate
                  onClick={() => terminateWorkflowRun(displayedRun.id)}
                  className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-destructive hover:bg-destructive-soft hover:text-destructive"
                >
                  <Square className="size-3" />
                  <span>终止运行</span>
                </Button>
              </>
            ) : null}
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-toolbar-save-template
                  aria-label="存为模板"
                  onClick={() => saveWorkflowRunAsTemplate(displayedRun.id)}
                  className="size-[26px] rounded-full text-secondary-foreground hover:bg-accent hover:text-foreground"
                >
                  <BookmarkPlus className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                存为模板
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        <WorkflowGraphCanvas
          scope="instance"
          graphKey={displayedRun.id}
          graph={displayedRun.graph}
          run={displayedRun}
          selectedTarget={selectedTarget}
          onSelectNode={(nodeId) => openWorkflowInspector({ type: 'node', id: nodeId })}
          onUpdateEdge={updateWorkflowEdge}
          onDeleteEdge={deleteWorkflowEdge}
          onOpenSession={openWorkflowNodeSession}
          onOpenArtifact={openWorkflowStackedArtifact}
          onClearSelection={closeWorkflowInspector}
          resolveSubNodeCount={resolveSubNodeCount}
          resolveSubTemplate={resolveSubTemplate}
          resolveSubSummary={resolveSubSummary}
          onDrillIntoRun={(childRunId) => drillIntoWorkflowRun(rootRun.workspaceId, childRunId)}
          hasTopOverlay
        />
      </div>
    </div>
  );
}
