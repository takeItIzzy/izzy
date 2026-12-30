import { useState } from 'react';
import { isAgentWorkflowNode, type Session } from '@izzy/shared';
import { ChevronRight, Workflow } from 'lucide-react';
import { ShellCapsuleButton } from '@/components/patterns/ShellCapsuleButton';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { WorkflowNodeRunStatus } from '@/store/workflowStoreTypes';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { parseWorkflowNodeRunLink, selectRunAncestryPath } from './workflowHierarchySelectors';
import { resolveNodeAttention, type WorkflowNodeAttention } from './workflowNodeAttention';

export interface HeaderWorkflowCapsuleProps {
  readonly session: Session;
}

function nodeStatusLabel(status: WorkflowNodeRunStatus): string {
  switch (status) {
    case 'running':
      return '运行中';
    case 'waiting_input':
      return '等待输入';
    case 'waiting_subworkflow':
      return '等待子流';
    case 'done':
      return '已完成';
    case 'error':
      return '报错';
    default:
      return '未执行';
  }
}

function resolveStatusDotClass(
  status: WorkflowNodeRunStatus,
  attention: WorkflowNodeAttention | null,
): string {
  if (attention) {
    return attention.severity === 'destructive' ? 'bg-destructive' : 'bg-warning';
  }
  switch (status) {
    case 'running':
      return 'bg-primary';
    case 'waiting_input':
    case 'waiting_subworkflow':
      return 'bg-warning';
    case 'done':
      return 'bg-success';
    case 'error':
      return 'bg-destructive';
    default:
      return 'bg-muted-foreground';
  }
}

export function HeaderWorkflowCapsule({ session }: HeaderWorkflowCapsuleProps) {
  const [open, setOpen] = useState(false);

  const workflowRunsById = useWorkbenchStore((s) => s.workflowRunsById);
  const openWorkflowRunPath = useWorkbenchStore((s) => s.openWorkflowRunPath);
  const openWorkflowNodeSession = useWorkbenchStore((s) => s.openWorkflowNodeSession);

  if (session.kind !== 'workflow_node') return null;
  const link = parseWorkflowNodeRunLink(session.workflowNodeRunId);
  if (!link) return null;
  const run = workflowRunsById[link.runId];
  const node = run ? run.graph.nodes.find((n) => n.id === link.nodeId) : undefined;
  const ns = run && node ? run.nodeStates[node.id] : undefined;
  if (!run || !node || !ns) return null;
  const runPath = selectRunAncestryPath(workflowRunsById, run.id);
  const isNested = runPath.length > 1;

  const sessionIndex = ns.sessionIds.indexOf(session.id);
  const isHistoricalRound = sessionIndex >= 0 && sessionIndex < ns.sessionIds.length - 1;
  const latestAttention = resolveNodeAttention(run, node, ns);
  const latestDotClass = resolveStatusDotClass(ns.status, latestAttention);
  const sessionDotClass = isHistoricalRound ? 'bg-success' : latestDotClass;
  const sessionStatusText = isHistoricalRound
    ? nodeStatusLabel('done')
    : latestAttention
      ? latestAttention.headerLabel
      : nodeStatusLabel(ns.status);
  const label = `${run.name} · ${node.title}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip open={open ? false : undefined} disableHoverableContent>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <ShellCapsuleButton
              data-header-workflow-capsule
              aria-label={`工作流节点：${label}`}
              className="desktop-no-drag relative"
            >
              <Workflow className="size-3.5" />
              <span
                aria-hidden="true"
                className={cn(
                  'absolute top-0 right-0 size-2 rounded-full ring-2 ring-card',
                  sessionDotClass,
                )}
              />
            </ShellCapsuleButton>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={8}>
          {label}
        </TooltipContent>
      </Tooltip>

      <PopoverContent align="end" className="w-80 gap-2.5 rounded-xl p-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-1.5">
              <Workflow className="size-3.5 shrink-0 text-workflow-text" />
              <span className="truncate text-[11.5px] font-medium text-muted-foreground">
                {isNested ? '所属层级' : run.name}
              </span>
            </div>
            {!isNested ? (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-capsule-return-graph
                onClick={() => {
                  setOpen(false);
                  openWorkflowRunPath(run.workspaceId, runPath);
                }}
                className="h-6 shrink-0 rounded-md px-1.5 text-[11.5px] text-secondary-foreground hover:bg-accent hover:text-foreground"
              >
                返回流程图
              </Button>
            ) : null}
          </div>
          {isNested ? (
            <div className="flex flex-wrap items-center gap-1 text-[12px]">
              {runPath.map((rid, idx) => {
                const ancestor = workflowRunsById[rid];
                if (!ancestor) return null;
                const isLast = idx === runPath.length - 1;
                return (
                  <div key={rid} className="inline-flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => {
                        setOpen(false);
                        openWorkflowRunPath(run.workspaceId, runPath.slice(0, idx + 1));
                      }}
                      className={cn(
                        'h-5 rounded-md px-1.5 text-[11.5px]',
                        isLast
                          ? 'bg-accent font-medium text-foreground'
                          : 'font-normal text-secondary-foreground hover:bg-accent hover:text-foreground',
                      )}
                    >
                      {ancestor.name}
                    </Button>
                    {!isLast ? (
                      <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-2 rounded-lg bg-secondary px-2.5 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[12.5px] font-semibold text-foreground">
              {node.title}
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground">
              {isAgentWorkflowNode(node)
                ? node.mode === 'manual'
                  ? '人工推进'
                  : '自动推进'
                : '子工作流'}
            </span>
          </div>
          <span
            data-capsule-session-status
            className="inline-flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-muted-foreground"
          >
            <span aria-hidden="true" className={cn('size-1.5 rounded-full', sessionDotClass)} />
            <span>{sessionStatusText}</span>
          </span>
        </div>

        {isNested ? (
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              data-capsule-return-graph
              onClick={() => {
                setOpen(false);
                openWorkflowRunPath(run.workspaceId, runPath);
              }}
              className="h-7 flex-1 rounded-lg px-2 text-[11.5px]"
            >
              返回当前流程图
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              data-capsule-return-root
              onClick={() => {
                setOpen(false);
                openWorkflowRunPath(run.workspaceId, [runPath[0]!]);
              }}
              className="h-7 flex-1 rounded-lg px-2 text-[11.5px]"
            >
              返回顶层流程图
            </Button>
          </div>
        ) : null}

        {ns.sessionIds.length > 1 ? (
          <div className="flex flex-col gap-1">
            <span className="px-1 text-[11px] font-medium text-muted-foreground">会话</span>
            <div className="flex flex-col gap-0.5">
              {ns.sessionIds.map((sid, idx) => {
                const isLatest = idx === ns.sessionIds.length - 1;
                const isCurrentTab = sid === session.id;
                return (
                  <Button
                    key={sid}
                    type="button"
                    variant="ghost"
                    size="xs"
                    data-capsule-round-session={sid}
                    onClick={() => {
                      setOpen(false);
                      openWorkflowNodeSession(sid);
                    }}
                    className={cn(
                      'h-7 w-full justify-between rounded-lg px-2 text-[12px]',
                      isCurrentTab
                        ? 'bg-accent font-medium text-foreground'
                        : 'font-normal text-secondary-foreground hover:bg-accent hover:text-foreground',
                    )}
                  >
                    <span>
                      第 {idx + 1} 轮{isLatest ? '（当前）' : ''}
                    </span>
                    <span
                      aria-hidden="true"
                      className={cn(
                        'size-1.5 rounded-full',
                        isLatest ? latestDotClass : 'bg-success',
                      )}
                    />
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
