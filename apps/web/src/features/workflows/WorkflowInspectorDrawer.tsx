import { useMemo, useState } from 'react';
import { type ArtifactMeta } from '@izzy/shared';
import { AlertCircle, AlertTriangle, ArrowUpRight, Layers } from 'lucide-react';
import { openExternalUrl } from '@/api/desktopBridge';
import { ArtifactTypeIcon } from '@/components/patterns/ArtifactTypeIcon';
import { SegmentedTabButton, SegmentedTabsGroup } from '@/components/patterns/SegmentedTabs';
import { StackedDrawerStage } from '@/components/patterns/StackedDrawerStage';
import { Button } from '@/components/ui/button';
import { ArtifactStackedPreviewSheet } from '@/features/artifacts/ArtifactStackedPreviewSheet';
import { cn } from '@/lib/utils';
import { resolveActiveMainSessionId } from '@/store/storeTypes';
import { resolveDisplayedWorkflowRunId } from '@/store/workflowEntitiesReducer';
import type { WorkflowGraphScope } from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { WorkflowInspectorAttentionSection } from './WorkflowInspectorAttentionSection';
import { WorkflowInspectorHeader, nodeStatusDotClass } from './WorkflowInspectorHeader';
import {
  parseWorkflowNodeRunLink,
  selectNodeArtifactsNewestFirst,
  selectSubworkflowRuntimeSummary,
} from './workflowHierarchySelectors';
import { resolveNodeAttention } from './workflowNodeAttention';
import { WorkflowNodeConfigSection } from './WorkflowNodeConfigSection';
import { WorkflowNodeSummary } from './WorkflowNodeSummary';
import { WorkflowTemplateInfoSection } from './WorkflowTemplateInfoSection';

export function WorkflowInspectorDrawer() {
  const mainView = useWorkbenchStore((s) => s.mainView);
  const theme = useWorkbenchStore((s) => s.theme);
  const openUrlInBrowser = useWorkbenchStore((s) => s.openUrlInBrowser);
  const rightDrawerMode = useWorkbenchStore((s) => s.rightDrawerMode);
  const activeWorkspaceId = useWorkbenchStore((s) => s.activeWorkspaceId);
  const activeWorkflowRunId = useWorkbenchStore((s) =>
    resolveDisplayedWorkflowRunId(s, s.activeWorkspaceId),
  );
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const primarySessionIdsByWorkspace = useWorkbenchStore((s) => s.primarySessionIdsByWorkspace);
  const activeSessionIdByWorkspace = useWorkbenchStore((s) => s.activeSessionIdByWorkspace);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const activeSessionId = resolveActiveMainSessionId({
    workspaceId: activeWorkspaceId,
    workspacesById,
    sessionsById,
    primarySessionIdsByWorkspace,
    activeSessionIdByWorkspace,
  });
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const activeTemplateId = useWorkbenchStore((s) => s.activeWorkflowTemplateId);
  const instanceTarget = useWorkbenchStore((s) => s.workflowInspectorTarget);
  const templateTarget = useWorkbenchStore((s) => s.workflowTemplateInspectorTarget);
  const stackedArtifactId = useWorkbenchStore((s) => s.workflowStackedArtifactId);
  const artifactsById = useWorkbenchStore((s) => s.artifactsById);

  const closeWorkflowInspector = useWorkbenchStore((s) => s.closeWorkflowInspector);
  const openWorkflowStackedArtifact = useWorkbenchStore((s) => s.openWorkflowStackedArtifact);
  const closeWorkflowStackedArtifact = useWorkbenchStore((s) => s.closeWorkflowStackedArtifact);
  const openWorkflowNodeSession = useWorkbenchStore((s) => s.openWorkflowNodeSession);
  const openWorkflowRunPath = useWorkbenchStore((s) => s.openWorkflowRunPath);
  const drillIntoWorkflowRun = useWorkbenchStore((s) => s.drillIntoWorkflowRun);
  const openWorkflowInspector = useWorkbenchStore((s) => s.openWorkflowInspector);
  const drillIntoWorkflowTemplate = useWorkbenchStore((s) => s.drillIntoWorkflowTemplate);
  const selectWorkflowTemplate = useWorkbenchStore((s) => s.selectWorkflowTemplate);
  const addWorkflowExit = useWorkbenchStore((s) => s.addWorkflowExit);
  const updateWorkflowExit = useWorkbenchStore((s) => s.updateWorkflowExit);
  const deleteWorkflowExit = useWorkbenchStore((s) => s.deleteWorkflowExit);
  const setSelectedNodeRoundSession = useWorkbenchStore((s) => s.setSelectedNodeRoundSession);
  const updateWorkflowNode = useWorkbenchStore((s) => s.updateWorkflowNode);
  const deleteWorkflowNode = useWorkbenchStore((s) => s.deleteWorkflowNode);
  const updateWorkflowTemplateMeta = useWorkbenchStore((s) => s.updateWorkflowTemplateMeta);
  const retryWorkflowRunNode = useWorkbenchStore((s) => s.retryWorkflowRunNode);
  const resolveWorkflowRunLimit = useWorkbenchStore((s) => s.resolveWorkflowRunLimit);
  const advanceWorkflowRun = useWorkbenchStore((s) => s.advanceWorkflowRun);

  const scope: WorkflowGraphScope = mainView === 'workflows' ? 'template' : 'instance';
  const sessionRunId = activeSessionId
    ? (parseWorkflowNodeRunLink(sessionsById[activeSessionId]?.workflowNodeRunId)?.runId ?? null)
    : null;
  const run =
    scope === 'instance'
      ? ((activeWorkflowRunId ? workflowRunsById[activeWorkflowRunId] : null) ??
        (sessionRunId ? workflowRunsById[sessionRunId] : null))
      : null;
  const tpl =
    scope === 'template'
      ? ((activeTemplateId ? workflowsById[activeTemplateId] : undefined) ??
        (workflowOrder[0] ? workflowsById[workflowOrder[0]] : undefined) ??
        null)
      : null;
  const graph = scope === 'template' ? tpl?.graph : run?.graph;
  const target = scope === 'template' ? templateTarget : instanceTarget;

  const selectedNode =
    graph && target?.type === 'node'
      ? (graph.nodes.find((n) => n.id === target.id) ?? graph.nodes[0])
      : undefined;
  const showTemplateInfo = Boolean(scope === 'template' && tpl && !selectedNode);
  const stackedArtifact = stackedArtifactId ? (artifactsById[stackedArtifactId] ?? null) : null;

  const ns = run && selectedNode ? run.nodeStates[selectedNode.id] : undefined;
  const subSummary = useMemo(
    () =>
      run && selectedNode
        ? selectSubworkflowRuntimeSummary(run, selectedNode, workflowRunsById)
        : null,
    [run, selectedNode, workflowRunsById],
  );
  const attention = selectedNode ? resolveNodeAttention(run, selectedNode, ns) : null;
  const lastSessionId =
    ns && ns.sessionIds.length > 0 ? ns.sessionIds[ns.sessionIds.length - 1] : undefined;
  const isCompleted = Boolean(run && ns?.status === 'done');
  const canDeleteNode = Boolean(selectedNode && !isCompleted && graph && graph.nodes.length > 1);

  const hasRuntimeDetails = Boolean(
    run &&
    ns &&
    (ns.sessionIds.length > 0 ||
      (subSummary?.childRuns.length ?? 0) > 0 ||
      ns.summary ||
      ns.artifactIds.length > 0),
  );
  const hasRuntimeData = Boolean(
    run && ns && (Boolean(attention) || Boolean(subSummary?.bubbledAttention) || hasRuntimeDetails),
  );
  const showNodeTabs = scope === 'instance' && Boolean(selectedNode && hasRuntimeData);
  const nodeStateKey = `${scope}:${run?.id ?? ''}:${selectedNode?.id ?? ''}`;
  const [prevNodeStateKey, setPrevNodeStateKey] = useState(nodeStateKey);
  const [nodeTab, setNodeTab] = useState<'runtime' | 'config'>('runtime');
  const [lastStackedArtifact, setLastStackedArtifact] = useState<ArtifactMeta | null>(null);

  const nodeStateChanged = nodeStateKey !== prevNodeStateKey;
  if (nodeStateChanged) {
    setPrevNodeStateKey(nodeStateKey);
    setNodeTab('runtime');
    setLastStackedArtifact(null);
  }

  const nodeArtifacts = useMemo(
    () => selectNodeArtifactsNewestFirst(ns?.artifactIds, artifactsById),
    [ns?.artifactIds, artifactsById],
  );

  if (!nodeStateChanged && stackedArtifact && stackedArtifact !== lastStackedArtifact) {
    setLastStackedArtifact(stackedArtifact);
  }
  const renderedStackedArtifact =
    stackedArtifact ?? (nodeStateChanged ? null : lastStackedArtifact);

  const effectiveTab: 'runtime' | 'config' = showNodeTabs ? nodeTab : 'config';

  const baseContent = (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <WorkflowInspectorHeader
        scope={scope}
        runId={run?.id}
        selectedNode={selectedNode}
        nodeState={ns}
        attention={attention}
        isCompleted={isCompleted}
        canDeleteNode={canDeleteNode}
        hasRun={Boolean(run)}
        showTemplateHeader={showTemplateInfo}
        hideExpandMainButton={Boolean(stackedArtifact)}
        onUpdateNode={updateWorkflowNode}
        onDeleteNode={deleteWorkflowNode}
        onClose={closeWorkflowInspector}
      />

      {showNodeTabs ? (
        <div className="shrink-0 border-b border-border px-4 py-2">
          <SegmentedTabsGroup
            size="sm"
            role="tablist"
            aria-label="节点视图"
            className="grid w-full grid-cols-2"
          >
            <SegmentedTabButton
              role="tab"
              aria-selected={effectiveTab === 'runtime'}
              active={effectiveTab === 'runtime'}
              size="sm"
              data-inspector-runtime-tab
              onClick={() => setNodeTab('runtime')}
              className="justify-center"
            >
              运行
            </SegmentedTabButton>
            <SegmentedTabButton
              role="tab"
              aria-selected={effectiveTab === 'config'}
              active={effectiveTab === 'config'}
              size="sm"
              data-inspector-config-toggle
              onClick={() => setNodeTab('config')}
              className="justify-center"
            >
              配置
            </SegmentedTabButton>
          </SegmentedTabsGroup>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
        {!selectedNode && !showTemplateInfo ? (
          <div className="p-4 text-[12px] text-muted-foreground">
            {activeWorkspaceId ? '单击节点查看详情' : '请先选择或启动工作流'}
          </div>
        ) : null}

        {!selectedNode && showTemplateInfo && tpl ? (
          <WorkflowTemplateInfoSection
            template={tpl}
            templatesById={workflowsById}
            onUpdateMeta={updateWorkflowTemplateMeta}
            onAddExit={() => addWorkflowExit('template')}
            onUpdateExit={(exitId, label) => updateWorkflowExit('template', exitId, label)}
            onDeleteExit={(exitId) => deleteWorkflowExit('template', exitId)}
            onOpenTemplate={selectWorkflowTemplate}
          />
        ) : null}

        {selectedNode ? (
          effectiveTab === 'runtime' ? (
            <>
              {run && subSummary?.bubbledAttention ? (
                <section
                  data-inspector-bubbled-attention
                  className={cn(
                    'flex flex-col gap-2 px-4 py-3',
                    hasRuntimeDetails && 'border-b border-border',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-medium text-muted-foreground">
                      {subSummary.bubbledAttention.label}
                    </span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      data-inspector-drill-attention
                      onClick={() => {
                        const att = subSummary.bubbledAttention!;
                        openWorkflowRunPath(run.workspaceId, att.deepRunPath);
                        openWorkflowInspector({ type: 'node', id: att.deepNodeId });
                      }}
                      className="-mr-1.5 h-6 gap-1 rounded-md px-1.5 text-[11.5px] font-medium text-primary-text hover:bg-accent hover:text-primary-text"
                    >
                      <span>直达处理</span>
                      <ArrowUpRight className="size-3" />
                    </Button>
                  </div>
                  <div
                    className={cn(
                      'flex items-start gap-2 rounded-lg px-2.5 py-2',
                      subSummary.bubbledAttention.severity === 'destructive'
                        ? 'bg-destructive-soft text-destructive'
                        : 'bg-warning-soft text-warning-text',
                    )}
                  >
                    {subSummary.bubbledAttention.severity === 'destructive' ? (
                      <AlertCircle className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="mt-[2.5px] size-3.5 shrink-0" aria-hidden="true" />
                    )}
                    <p className="min-w-0 text-[12px] leading-relaxed break-words">
                      {subSummary.bubbledAttention.tooltip}
                    </p>
                  </div>
                </section>
              ) : null}

              {run && subSummary && subSummary.childRuns.length > 0 ? (
                <section className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
                  <span className="text-[11.5px] font-medium text-muted-foreground">子流轮次</span>
                  <div className="flex flex-col gap-0.5">
                    {subSummary.childRuns.map((child, idx) => {
                      const isLatest = idx === subSummary.childRuns.length - 1;
                      const exitLabel = child.completedExitId
                        ? (child.graph.exits?.find((ex) => ex.id === child.completedExitId)
                            ?.label ?? child.completedExitId)
                        : null;
                      return (
                        <Button
                          key={child.id}
                          type="button"
                          variant="ghost"
                          size="xs"
                          data-inspector-child-run-row={child.id}
                          onClick={() => drillIntoWorkflowRun(run.workspaceId, child.id)}
                          className="h-8 w-full justify-between gap-2 rounded-lg px-1.5 text-left text-[12px] font-normal text-secondary-foreground hover:bg-accent hover:text-foreground"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <Layers className="size-3.5 shrink-0 text-workflow-text" />
                            <span
                              className={cn('truncate', isLatest && 'font-medium text-foreground')}
                            >
                              第 {child.roundInParent ?? idx + 1} 轮{isLatest ? '（当前）' : ''}
                            </span>
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {exitLabel ? (
                              <span className="rounded-full bg-workflow-soft/80 px-1.5 py-0.5 text-[10px] font-medium text-workflow-text">
                                {exitLabel}
                              </span>
                            ) : null}
                            <span
                              aria-hidden="true"
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                child.status === 'completed'
                                  ? 'bg-success'
                                  : child.status === 'paused_limit' ||
                                      child.status === 'waiting_input' ||
                                      child.status === 'stopped_without_handoff'
                                    ? 'bg-warning'
                                    : child.status === 'running'
                                      ? 'bg-primary'
                                      : 'bg-muted-foreground',
                              )}
                            />
                          </span>
                        </Button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {run && attention ? (
                <WorkflowInspectorAttentionSection
                  run={run}
                  attention={attention}
                  lastSessionId={lastSessionId}
                  hasRuntimeDetails={hasRuntimeDetails}
                  onRetry={retryWorkflowRunNode}
                  onResolveLimit={resolveWorkflowRunLimit}
                  onOpenSession={openWorkflowNodeSession}
                  onAdvance={advanceWorkflowRun}
                />
              ) : null}

              {run && ns && ns.sessionIds.length > 0 ? (
                <section className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
                  <span className="text-[11.5px] font-medium text-muted-foreground">会话</span>
                  <div className="flex flex-col gap-0.5">
                    {ns.sessionIds.map((sid, idx) => {
                      const isLatest = idx === ns.sessionIds.length - 1;
                      const label =
                        ns.sessionIds.length > 1
                          ? `第 ${idx + 1} 轮${isLatest ? '（当前）' : ''}`
                          : ns.round > 1
                            ? `第 1–${ns.round} 轮`
                            : '第 1 轮';
                      return (
                        <Button
                          key={sid}
                          type="button"
                          variant="ghost"
                          size="xs"
                          data-inspector-session-row={sid}
                          onClick={() => {
                            setSelectedNodeRoundSession(run.id, selectedNode.id, sid);
                            openWorkflowNodeSession(sid);
                          }}
                          className="h-8 w-full justify-between gap-2 rounded-lg px-1.5 text-left text-[12px] font-normal text-secondary-foreground hover:bg-accent hover:text-foreground"
                        >
                          <span className="flex min-w-0 items-center gap-1.5">
                            <ArrowUpRight className="size-3.5 shrink-0 text-primary" />
                            <span
                              className={cn('truncate', isLatest && 'font-medium text-foreground')}
                            >
                              {label}
                            </span>
                          </span>
                          <span
                            aria-hidden="true"
                            className={cn(
                              'size-1.5 shrink-0 rounded-full',
                              isLatest ? nodeStatusDotClass(ns.status) : 'bg-success',
                            )}
                          />
                        </Button>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {ns?.summary ? (
                <section className="flex flex-col gap-1.5 border-b border-border px-4 py-3">
                  <span className="text-[11.5px] font-medium text-muted-foreground">交接摘要</span>
                  <WorkflowNodeSummary
                    key={nodeStateKey}
                    summary={ns.summary}
                    theme={theme}
                    onOpenUrl={openUrlInBrowser}
                    onOpenExternalUrl={openExternalUrl}
                  />
                </section>
              ) : null}

              {nodeArtifacts.length > 0 ? (
                <section className="flex flex-col gap-1.5 px-4 py-3">
                  <span className="text-[11.5px] font-medium text-muted-foreground">产物</span>
                  <div className="flex flex-col gap-0.5">
                    {nodeArtifacts.map((art) => (
                      <Button
                        key={art.id}
                        type="button"
                        variant="ghost"
                        size="xs"
                        data-inspector-artifact={art.id}
                        onClick={() => openWorkflowStackedArtifact(art.id)}
                        className="h-8 w-full justify-start gap-2 rounded-lg px-1.5 text-left text-[12px] font-normal text-foreground hover:bg-accent"
                      >
                        <ArtifactTypeIcon kind={art.kind} />
                        <span className="truncate">{art.title}</span>
                      </Button>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : (
            <WorkflowNodeConfigSection
              scope={scope}
              node={selectedNode}
              graph={graph}
              currentTemplateId={scope === 'template' ? (tpl?.id ?? null) : null}
              isCompleted={scope === 'instance' && isCompleted}
              onUpdate={updateWorkflowNode}
              onOpenSubTemplate={scope === 'template' ? drillIntoWorkflowTemplate : undefined}
            />
          )
        ) : null}
      </div>
    </div>
  );

  const isPreviewActive = rightDrawerMode === 'workflow' && Boolean(stackedArtifact);

  const stackedContent = renderedStackedArtifact ? (
    <ArtifactStackedPreviewSheet
      artifact={renderedStackedArtifact}
      orderedArtifacts={nodeArtifacts}
      backLabel="返回工作流详情"
      isActive={isPreviewActive}
      onSelectArtifact={openWorkflowStackedArtifact}
      onBack={closeWorkflowStackedArtifact}
      onJumpSession={(_wsId, sesId) => openWorkflowNodeSession(sesId)}
    />
  ) : null;

  return (
    <StackedDrawerStage
      base={baseContent}
      stacked={stackedContent}
      stackedOpen={Boolean(stackedArtifact)}
      active={rightDrawerMode === 'workflow'}
      onCloseStacked={closeWorkflowStackedArtifact}
    />
  );
}
