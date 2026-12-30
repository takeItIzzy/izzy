import { useMemo, useState } from 'react';
import {
  isAgentWorkflowNode,
  type ProviderId,
  type WorkflowRun,
  type WorkflowTemplate,
} from '@izzy/shared';
import { ChevronRight, Folder, Play, TerminalSquare, Workflow } from 'lucide-react';
import { AuraOrbLoader } from '@/components/patterns/AuraOrbLoader';
import { MobileBottomSheet } from '@/components/patterns/MobileBottomSheet';
import { notifyToast } from '@/components/patterns/notifyToast';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PROVIDER_META } from '@/lib/providers';
import { resolveDeepAttention } from '@/features/workflows/workflowHierarchySelectors';
import { cn } from '@/lib/utils';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileLiquidGlassCard } from '../shared/MobileLiquidGlassCard';
import { resolveWorkflowRunSessionId } from '../workspaces/attentionSelector';

function getRunStatusMeta(status: WorkflowRun['status']) {
  if (status === 'waiting_input') return { label: '待确认', variant: 'warning' as const };
  if (status === 'stopped_without_handoff') return { label: '待推进', variant: 'warning' as const };
  if (status === 'error' || status === 'paused_limit') {
    return {
      label: status === 'paused_limit' ? '达上限' : '异常',
      variant: 'destructive' as const,
    };
  }
  if (status === 'running') return { label: '运行中', variant: 'soft' as const };
  if (status === 'paused') return { label: '已暂停', variant: 'secondary' as const };
  return { label: '草稿', variant: 'secondary' as const };
}

function getUniqueProviders(tpl: WorkflowTemplate): ProviderId[] {
  const seen = new Set<ProviderId>();
  const ordered: ProviderId[] = [];
  for (const node of tpl.graph.nodes) {
    if (!isAgentWorkflowNode(node)) continue;
    if (!seen.has(node.provider)) {
      seen.add(node.provider);
      ordered.push(node.provider);
    }
  }
  return ordered;
}

export interface MobileWorkflowsScreenProps {
  readonly onOpenRun: (workspaceId: string, runId: string) => void;
  readonly onOpenSession?: (workspaceId: string, sessionId: string) => void;
}

export function MobileWorkflowsScreen({ onOpenRun, onOpenSession }: MobileWorkflowsScreenProps) {
  const [selectedTplId, setSelectedTplId] = useState<string | null>(null);
  const [targetDirId, setTargetDirId] = useState<string | null>(null);
  const [goal, setGoal] = useState('');
  const [launching, setLaunching] = useState(false);

  const workflowOrder = useWorkbenchStore((s) => s.workflowOrder);
  const workflowsById = useWorkbenchStore((s) => s.workflowsById);
  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const workspacesById = useWorkbenchStore((s) => s.workspacesById);
  const sessionsById = useWorkbenchStore((s) => s.sessionsById);
  const directoryOrder = useWorkbenchStore((s) => s.directoryOrder);
  const directoriesById = useWorkbenchStore((s) => s.directoriesById);
  const launchWorkflowFromDraft = useWorkbenchStore((s) => s.launchWorkflowFromDraft);

  const activeRuns = useMemo(
    () =>
      Object.values(workflowRunsById)
        .filter((r) => r.parentRunId === null && r.status !== 'completed')
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [workflowRunsById],
  );

  const templates = useMemo(
    () =>
      workflowOrder.map((id) => workflowsById[id]).filter((t): t is WorkflowTemplate => Boolean(t)),
    [workflowOrder, workflowsById],
  );

  const selectedTpl = selectedTplId ? workflowsById[selectedTplId] : undefined;

  const openTemplateSheet = (tplId: string) => {
    setSelectedTplId(tplId);
    setTargetDirId(directoryOrder[0] ?? null);
    setGoal('');
  };

  const handleLaunch = async () => {
    if (!selectedTpl) return;
    setLaunching(true);
    try {
      const created = await launchWorkflowFromDraft({
        workspaceId: null,
        directoryId: targetDirId,
        templateId: selectedTpl.id,
        goal: goal.trim(),
        composerKey: `mobile-wf-${selectedTpl.id}`,
      });
      if (created) {
        setSelectedTplId(null);
        setGoal('');
        onOpenRun(created.workspaceId, created.id);
      }
    } catch (err) {
      notifyToast('error', err instanceof Error ? err.message : '发起工作流失败');
    } finally {
      setLaunching(false);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-12 shrink-0 items-center px-3.5">
        <h1 className="text-[17px] font-semibold tracking-tight text-foreground">工作流</h1>
      </header>

      <div className="flex flex-1 flex-col gap-4 overflow-y-auto overscroll-y-contain px-3.5 pt-1 pb-28">
        {activeRuns.length > 0 ? (
          <section className="flex flex-col gap-2">
            <div className="px-1 text-[11.5px] font-medium text-muted-foreground">
              运行中 · {activeRuns.length}
            </div>
            <div className="flex flex-col gap-2.5">
              {activeRuns.map((run) => {
                const bubbled = resolveDeepAttention(run, workflowRunsById);
                const effectiveStatus: WorkflowRun['status'] =
                  bubbled?.kind === 'error'
                    ? 'error'
                    : bubbled?.kind === 'paused_limit'
                      ? 'paused_limit'
                      : bubbled?.kind === 'waiting_input'
                        ? 'waiting_input'
                        : bubbled?.kind === 'stopped_without_handoff'
                          ? 'stopped_without_handoff'
                          : run.status;
                const statusMeta = getRunStatusMeta(effectiveStatus);
                const nodes = run.graph.nodes;
                const doneCount = nodes.filter(
                  (n) => run.nodeStates[n.id]?.status === 'done',
                ).length;
                const wsTitle = workspacesById[run.workspaceId]?.title;
                const focusNode = run.currentNodeId
                  ? nodes.find((n) => n.id === run.currentNodeId)
                  : nodes[0];
                const targetSessionId = resolveWorkflowRunSessionId(
                  run,
                  sessionsById,
                  workflowRunsById,
                );

                return (
                  <MobileLiquidGlassCard
                    key={run.id}
                    auraId={`wf-list-${run.id}`}
                    tone={
                      effectiveStatus === 'waiting_input' ||
                      effectiveStatus === 'stopped_without_handoff'
                        ? 'waiting_input'
                        : effectiveStatus === 'error' || effectiveStatus === 'paused_limit'
                          ? 'error'
                          : effectiveStatus === 'paused'
                            ? 'glass'
                            : 'running'
                    }
                    interactive
                    onClick={() => {
                      if (targetSessionId && onOpenSession) {
                        onOpenSession(run.workspaceId, targetSessionId);
                        return;
                      }
                      onOpenRun(run.workspaceId, run.id);
                    }}
                    className="p-3.5"
                  >
                    <div className="flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <Badge
                            variant={statusMeta.variant}
                            className="h-5 shrink-0 gap-1 px-1.5 text-[10.5px]"
                          >
                            {effectiveStatus === 'running' ? <AuraOrbLoader size="xs" /> : null}
                            <span>{statusMeta.label}</span>
                          </Badge>
                          {wsTitle ? (
                            <span className="truncate rounded-full bg-secondary px-2 py-0.5 text-[10.5px] font-medium text-secondary-foreground">
                              {wsTitle}
                            </span>
                          ) : null}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          data-mobile-open-workflow={run.id}
                          aria-label="查看工作流执行状态"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenRun(run.workspaceId, run.id);
                          }}
                          className="-my-1 -mr-1 size-8 shrink-0 rounded-full bg-workflow-soft text-workflow-text hover:bg-workflow-soft/80 hover:text-workflow-text"
                        >
                          <Workflow className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>

                      <div className="flex flex-col gap-1">
                        <div className="truncate text-[15px] leading-tight font-semibold tracking-[-0.02em] text-foreground">
                          {run.name}
                        </div>
                        {focusNode ? (
                          <p className="line-clamp-1 text-[12px] leading-snug text-secondary-foreground">
                            {focusNode.title}
                          </p>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-2 pt-0.5">
                        <div className="flex flex-1 items-center gap-1">
                          {nodes.map((node) => {
                            const st = run.nodeStates[node.id]?.status ?? 'pending';
                            return (
                              <span
                                key={node.id}
                                aria-hidden="true"
                                className={cn(
                                  'h-1.5 flex-1 rounded-full',
                                  st === 'done'
                                    ? 'bg-success'
                                    : st === 'running' || st === 'waiting_subworkflow'
                                      ? 'bg-primary'
                                      : st === 'waiting_input'
                                        ? 'bg-warning'
                                        : st === 'error'
                                          ? 'bg-destructive'
                                          : 'bg-border-strong/60',
                                )}
                              />
                            );
                          })}
                        </div>
                        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground tabular-nums">
                          {doneCount} / {nodes.length}
                        </span>
                      </div>
                    </div>
                  </MobileLiquidGlassCard>
                );
              })}
            </div>
          </section>
        ) : null}

        <section className="flex flex-col gap-2">
          <div className="px-1 text-[11.5px] font-medium text-muted-foreground">
            模板 · {templates.length}
          </div>
          {templates.length === 0 ? (
            <div className="py-10 text-center text-[12.5px] text-muted-foreground">
              暂无工作流模板
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {templates.map((tpl) => {
                const providers = getUniqueProviders(tpl);
                return (
                  <MobileLiquidGlassCard key={tpl.id} tone="glass" className="p-3.5">
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => openTemplateSheet(tpl.id)}
                      className="flex h-auto w-full flex-col items-stretch gap-3 rounded-xl p-0 text-left font-normal whitespace-normal hover:bg-transparent active:opacity-85"
                    >
                      <div className="flex w-full min-w-0 items-center gap-2.5">
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-workflow-soft text-workflow-text">
                          <Workflow className="size-4" />
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-[14px] font-semibold tracking-[-0.015em] text-foreground">
                            {tpl.name}
                          </span>
                          {tpl.description ? (
                            <span className="line-clamp-1 text-[11.5px] text-muted-foreground">
                              {tpl.description}
                            </span>
                          ) : null}
                        </div>
                        <ChevronRight className="size-4 shrink-0 text-muted-foreground/75" />
                      </div>

                      <div className="w-full rounded-[14px] border border-border/55 bg-background/50 px-3 py-2 dark:bg-card/45">
                        <div className="flex flex-col">
                          {tpl.graph.nodes.map((node, idx) => (
                            <div key={node.id} className="relative flex h-8 items-center gap-2.5">
                              <div className="relative flex h-full w-[18px] shrink-0 items-center justify-center">
                                {idx > 0 ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute top-0 bottom-1/2 left-1/2 w-px -translate-x-1/2 bg-border-strong/65"
                                  />
                                ) : null}
                                {idx < tpl.graph.nodes.length - 1 ? (
                                  <span
                                    aria-hidden="true"
                                    className="absolute top-1/2 bottom-0 left-1/2 w-px -translate-x-1/2 bg-border-strong/65"
                                  />
                                ) : null}
                                <span className="relative z-10 flex size-[18px] items-center justify-center rounded-full border border-border-strong/60 bg-card font-mono text-[9.5px] font-semibold text-secondary-foreground shadow-card tabular-nums">
                                  {idx + 1}
                                </span>
                              </div>
                              <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium tracking-[-0.01em] text-foreground">
                                {node.title}
                              </span>
                              <div className="flex shrink-0 items-center gap-1.5">
                                {providers.length > 1 && isAgentWorkflowNode(node) ? (
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      'size-1.5 rounded-full',
                                      PROVIDER_META[node.provider].dotClass,
                                    )}
                                  />
                                ) : null}
                                <span
                                  className={cn(
                                    'rounded-full px-2 py-0.5 text-[10px] font-medium',
                                    isAgentWorkflowNode(node) && node.mode === 'manual'
                                      ? 'bg-warning-soft text-warning-text'
                                      : 'bg-secondary text-muted-foreground',
                                  )}
                                >
                                  {isAgentWorkflowNode(node)
                                    ? node.mode === 'manual'
                                      ? '人工'
                                      : '自动'
                                    : '子流'}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </Button>

                    <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                        <span className="font-mono tabular-nums">
                          {tpl.graph.nodes.length} 节点
                        </span>
                        {providers.map((provider) => (
                          <span key={provider} className="inline-flex items-center gap-1">
                            <span
                              className={cn(
                                'size-1.5 rounded-full',
                                PROVIDER_META[provider].dotClass,
                              )}
                            />
                            <span>{PROVIDER_META[provider].name}</span>
                          </span>
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="soft"
                        size="xs"
                        onClick={() => openTemplateSheet(tpl.id)}
                        className="h-7 shrink-0 gap-1 rounded-full px-3 text-[11.5px] font-medium"
                      >
                        <Play className="size-3 fill-current" />
                        <span>使用模板</span>
                      </Button>
                    </div>
                  </MobileLiquidGlassCard>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <MobileBottomSheet
        open={Boolean(selectedTpl)}
        title={selectedTpl?.name ?? '工作流模板'}
        onClose={() => setSelectedTplId(null)}
      >
        {selectedTpl ? (
          <div className="flex flex-col gap-3">
            {selectedTpl.description ? (
              <p className="text-[12.5px] text-secondary-foreground">{selectedTpl.description}</p>
            ) : null}

            <div className="flex flex-col gap-1.5">
              {selectedTpl.graph.nodes.map((node, idx) => (
                <div
                  key={node.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-border/75 bg-card px-3 py-2"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10.5px] text-muted-foreground tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate text-[13px] font-medium text-foreground">
                        {node.title}
                      </div>
                      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        {isAgentWorkflowNode(node) ? (
                          <>
                            <span
                              className={cn(
                                'size-1.5 rounded-full',
                                PROVIDER_META[node.provider].dotClass,
                              )}
                            />
                            <span className="truncate">{node.modelId}</span>
                          </>
                        ) : (
                          <span className="truncate">子工作流</span>
                        )}
                      </div>
                    </div>
                  </div>
                  <Badge
                    variant={
                      isAgentWorkflowNode(node) && node.mode === 'manual' ? 'warning' : 'secondary'
                    }
                    className="shrink-0 text-[10.5px]"
                  >
                    {isAgentWorkflowNode(node)
                      ? node.mode === 'manual'
                        ? '人工'
                        : '自动'
                      : '子流'}
                  </Badge>
                </div>
              ))}
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[11.5px] font-medium text-muted-foreground">目标目录</span>
              <div className="flex items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <Button
                  type="button"
                  variant={targetDirId === null ? 'soft' : 'surface'}
                  size="xs"
                  onClick={() => setTargetDirId(null)}
                  className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[12px]"
                >
                  <TerminalSquare className="size-3.5" />
                  <span>临时项目</span>
                </Button>
                {directoryOrder.map((id) => {
                  const dir = directoriesById[id];
                  if (!dir) return null;
                  return (
                    <Button
                      key={dir.id}
                      type="button"
                      variant={targetDirId === dir.id ? 'soft' : 'surface'}
                      size="xs"
                      onClick={() => setTargetDirId(dir.id)}
                      className="h-8 shrink-0 gap-1.5 rounded-xl px-2.5 text-[12px]"
                    >
                      <Folder className="size-3.5" />
                      <span>{dir.name}</span>
                    </Button>
                  );
                })}
              </div>
            </div>

            <Textarea
              value={goal}
              rows={3}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="输入本次运行目标..."
              className="rounded-xl bg-card text-[16px]"
            />

            <Button
              type="button"
              disabled={launching}
              onClick={() => void handleLaunch()}
              className="h-11 rounded-xl text-[14px] font-semibold"
            >
              以此模板发起
            </Button>
          </div>
        ) : null}
      </MobileBottomSheet>
    </div>
  );
}
