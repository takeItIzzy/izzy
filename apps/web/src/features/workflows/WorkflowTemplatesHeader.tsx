import { useState } from 'react';
import { PanelLeftOpen, PanelRightClose, PanelRightOpen, Workflow } from 'lucide-react';
import { getDesktopBridge } from '@/api/desktopBridge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowBreadcrumb } from './WorkflowBreadcrumb';

export function WorkflowTemplatesHeader() {
  const sidebarOpen = useWorkbenchStore((s) => s.sidebarOpen);
  const toggleSidebar = useWorkbenchStore((s) => s.toggleSidebar);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const setRightDrawerMode = useWorkbenchStore((s) => s.setRightDrawerMode);
  const closeWorkflowInspector = useWorkbenchStore((s) => s.closeWorkflowInspector);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const activeTemplateId = useWorkbenchStore((s) => s.activeWorkflowTemplateId);
  const templateStack = useWorkbenchStore((s) => s.workflowTemplateStack);
  const navigateWorkflowTemplateStack = useWorkbenchStore((s) => s.navigateWorkflowTemplateStack);
  const updateWorkflowTemplateMeta = useWorkbenchStore((s) => s.updateWorkflowTemplateMeta);
  const isDesktop = getDesktopBridge() !== null;

  const activeTpl =
    (activeTemplateId ? workflowsById[activeTemplateId] : undefined) ??
    (workflowOrder[0] ? workflowsById[workflowOrder[0]] : undefined);

  const tplId = activeTpl?.id ?? '';
  const [prevTplId, setPrevTplId] = useState(tplId);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  if (tplId !== prevTplId) {
    setPrevTplId(tplId);
    setEditingTitle(false);
  }

  const commitTitle = () => {
    if (activeTpl) {
      const next = titleDraft.trim();
      if (next && next !== activeTpl.name) {
        void updateWorkflowTemplateMeta(activeTpl.id, { name: next });
      }
    }
    setEditingTitle(false);
  };

  return (
    <header
      className={cn(
        'flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-4',
        isDesktop &&
          'desktop-drag motion-safe:transition-[padding-left] motion-safe:duration-[var(--ds-duration-panel)] motion-safe:ease-[var(--ds-ease-standard)]',
        isDesktop && !sidebarOpen && 'pl-[74px]',
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {!sidebarOpen ? (
          <Button
            variant="ghost"
            size="icon-sm"
            title="展开侧边栏"
            aria-label="展开侧边栏"
            onClick={toggleSidebar}
            className="desktop-no-drag shrink-0 text-secondary-foreground hover:text-foreground"
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        ) : null}
        <Workflow className="size-4 shrink-0 text-workflow-text" />
        <span className="shrink-0 text-[12px] text-muted-foreground">工作流模板库</span>
        {activeTpl && templateStack.length > 1 ? (
          <>
            <span className="shrink-0 text-[12px] text-muted-foreground">/</span>
            <WorkflowBreadcrumb
              items={templateStack
                .map((id, rawIdx) => ({ id, rawIdx }))
                .filter(({ id }) => Boolean(workflowsById[id]))
                .map(({ id }, idx) => ({
                  id,
                  label: workflowsById[id]?.name || id,
                  isSub: idx > 0,
                }))}
              onNavigate={(visibleIdx) => {
                const visible = templateStack
                  .map((id, rawIdx) => ({ id, rawIdx }))
                  .filter(({ id }) => Boolean(workflowsById[id]));
                const entry = visible[visibleIdx];
                if (entry) navigateWorkflowTemplateStack(entry.rawIdx);
              }}
            />
          </>
        ) : activeTpl ? (
          <>
            <span className="shrink-0 text-[12px] text-muted-foreground">/</span>
            {editingTitle ? (
              <Input
                data-template-title-input
                type="text"
                size="sm"
                maxLength={80}
                aria-label="模板名称"
                autoFocus
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitTitle}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    commitTitle();
                  } else if (e.key === 'Escape') {
                    setEditingTitle(false);
                  }
                }}
                className="desktop-no-drag min-w-[140px] max-w-[260px] rounded-lg px-2 text-[13.5px] font-semibold"
              />
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-template-title-trigger
                onClick={() => {
                  setTitleDraft(activeTpl.name);
                  setEditingTitle(true);
                }}
                className="desktop-no-drag h-auto min-w-0 shrink overflow-hidden rounded-lg px-1.5 py-0.5 text-left"
              >
                <h1 className="truncate text-[13.5px] font-semibold text-foreground">
                  {activeTpl.name || '未命名工作流'}
                </h1>
              </Button>
            )}
          </>
        ) : null}
      </div>

      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="切换详情面板"
        onClick={() =>
          rightDrawerMode === 'workflow' ? closeWorkflowInspector() : setRightDrawerMode('workflow')
        }
        className="desktop-no-drag text-secondary-foreground hover:text-foreground"
      >
        {rightDrawerMode === 'workflow' ? (
          <PanelRightClose className="size-4" />
        ) : (
          <PanelRightOpen className="size-4" />
        )}
      </Button>
    </header>
  );
}
