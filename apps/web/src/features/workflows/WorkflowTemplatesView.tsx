import { useCallback } from 'react';
import { isSubworkflowNode, type WorkflowNodeDef } from '@izzy/shared';
import { Copy, Layers, Link2, Play, Plus, Trash2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowGraphCanvas } from './WorkflowGraphCanvas';

export function WorkflowTemplatesView() {
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const activeTemplateId = useWorkbenchStore((s) => s.activeWorkflowTemplateId);
  const selectedTarget = useWorkbenchStore((s) => s.workflowTemplateInspectorTarget);

  const selectWorkflowTemplate = useWorkbenchStore((s) => s.selectWorkflowTemplate);
  const createWorkflowTemplate = useWorkbenchStore((s) => s.createWorkflowTemplate);
  const duplicateWorkflowTemplate = useWorkbenchStore((s) => s.duplicateWorkflowTemplate);
  const deleteWorkflowTemplate = useWorkbenchStore((s) => s.deleteWorkflowTemplate);
  const launchTemplate = useWorkbenchStore((s) => s.useWorkflowTemplate);
  const addWorkflowNode = useWorkbenchStore((s) => s.addWorkflowNode);
  const addWorkflowSubworkflowNode = useWorkbenchStore((s) => s.addWorkflowSubworkflowNode);
  const openAddEdgeDialog = useWorkbenchStore((s) => s.openAddEdgeDialog);
  const updateWorkflowEdge = useWorkbenchStore((s) => s.updateWorkflowEdge);
  const deleteWorkflowEdge = useWorkbenchStore((s) => s.deleteWorkflowEdge);
  const openWorkflowInspector = useWorkbenchStore((s) => s.openWorkflowInspector);
  const clearWorkflowInspectorSelection = useWorkbenchStore(
    (s) => s.clearWorkflowInspectorSelection,
  );

  const activeTpl =
    (activeTemplateId ? workflowsById[activeTemplateId] : undefined) ??
    (workflowOrder[0] ? workflowsById[workflowOrder[0]] : undefined);

  const resolveSubTemplate = useCallback(
    (templateId: string) => workflowsById[templateId],
    [workflowsById],
  );
  const resolveSubNodeCount = useCallback(
    (node: WorkflowNodeDef) =>
      isSubworkflowNode(node) ? (workflowsById[node.subTemplateId]?.graph.nodes.length ?? 0) : 0,
    [workflowsById],
  );

  if (!activeTpl) {
    return (
      <div
        data-workflow-templates-view
        className="flex flex-1 flex-col items-center justify-center gap-3 p-6"
      >
        <span className="text-[13px] text-muted-foreground">暂无工作流模板</span>
        <Button size="sm" onClick={createWorkflowTemplate}>
          <Plus className="size-3.5" />
          新建模板
        </Button>
      </div>
    );
  }

  return (
    <div data-workflow-templates-view className="flex min-h-0 flex-1 overflow-hidden">
      <div className="flex w-[208px] shrink-0 flex-col gap-1.5 overflow-y-auto border-r border-border/60 bg-transparent p-2.5">
        <Button
          type="button"
          variant="surface"
          size="sm"
          onClick={createWorkflowTemplate}
          className="mb-1 w-full gap-1.5 rounded-xl"
        >
          <Plus className="size-3.5" />
          <span>新建模板</span>
        </Button>

        {workflowOrder.map((id) => {
          const tpl = workflowsById[id];
          if (!tpl) return null;
          const isActive = tpl.id === activeTpl.id;
          return (
            <Button
              key={tpl.id}
              type="button"
              variant="ghost"
              onClick={() => {
                if (isActive) {
                  openWorkflowInspector(null);
                } else {
                  selectWorkflowTemplate(tpl.id);
                }
              }}
              className={cn(
                'h-auto w-full flex-col items-start justify-start gap-1 rounded-2xl border p-2.5 text-left font-normal whitespace-normal',
                isActive
                  ? 'border-border bg-card shadow-card hover:bg-card'
                  : 'border-transparent hover:bg-accent/70',
              )}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="truncate text-[12.5px] font-semibold text-foreground">
                  {tpl.name}
                </span>
                <Badge
                  variant="secondary"
                  className="h-[18px] shrink-0 px-1.5 font-mono text-[10px]"
                >
                  {tpl.graph.nodes.length}
                </Badge>
              </div>
              {tpl.description.trim() ? (
                <span className="line-clamp-2 text-[11px] leading-snug text-muted-foreground">
                  {tpl.description}
                </span>
              ) : null}
            </Button>
          );
        })}
      </div>

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="pointer-events-none absolute inset-x-3 top-3 z-30 flex justify-center">
          <div
            data-template-floating-toolbar
            className="pointer-events-auto flex min-h-[34px] w-fit max-w-full flex-wrap items-center justify-center gap-1 rounded-full border border-border bg-card p-1 shadow-card"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-toolbar-add-node
              onClick={() => addWorkflowNode('template')}
              className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
            >
              <Plus className="size-3" />
              <span>添加节点</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-toolbar-add-subworkflow
              onClick={() => addWorkflowSubworkflowNode('template')}
              className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
            >
              <Layers className="size-3" />
              <span>子工作流</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-toolbar-add-edge
              onClick={() => openAddEdgeDialog('template')}
              className="h-[26px] gap-1 rounded-full px-2.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
            >
              <Link2 className="size-3" />
              <span>添加连线</span>
            </Button>
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
            <Button
              type="button"
              size="xs"
              data-use-template-btn
              onClick={() => launchTemplate(activeTpl.id)}
              className="h-[26px] gap-1 rounded-full px-3 text-[11.5px]"
            >
              <Play className="size-3" />
              <span>使用模板</span>
            </Button>
            <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border-strong/60" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-template-duplicate
                  aria-label="复制模板"
                  onClick={() => duplicateWorkflowTemplate(activeTpl.id)}
                  className="size-[26px] rounded-full text-secondary-foreground hover:bg-accent hover:text-foreground"
                >
                  <Copy className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                复制模板
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  data-template-delete
                  aria-label="删除模板"
                  onClick={() => deleteWorkflowTemplate(activeTpl.id)}
                  className="size-[26px] rounded-full text-muted-foreground hover:bg-destructive-soft hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={8}>
                删除模板
              </TooltipContent>
            </Tooltip>
          </div>
        </div>

        <WorkflowGraphCanvas
          scope="template"
          graphKey={activeTpl.id}
          graph={activeTpl.graph}
          selectedTarget={selectedTarget}
          onSelectNode={(nodeId) => openWorkflowInspector({ type: 'node', id: nodeId })}
          onUpdateEdge={updateWorkflowEdge}
          onDeleteEdge={deleteWorkflowEdge}
          onClearSelection={clearWorkflowInspectorSelection}
          resolveSubTemplate={resolveSubTemplate}
          resolveSubNodeCount={resolveSubNodeCount}
          hasTopOverlay
        />
      </div>
    </div>
  );
}
