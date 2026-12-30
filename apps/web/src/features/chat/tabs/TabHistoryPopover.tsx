import { useMemo, useState } from 'react';
import type { Session, WorkflowRun } from '@izzy/shared';
import { GitCommitHorizontal, History, Search, Workflow } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { getWorkflowRunTabIconClass } from './WorkflowRunTabItem';

const EMPTY_WORKFLOW_RUNS: readonly WorkflowRun[] = [];

export type TabHistoryItem =
  | { readonly kind: 'session'; readonly session: Session; readonly sortAt: number }
  | { readonly kind: 'workflow_run'; readonly run: WorkflowRun; readonly sortAt: number };

export function filterClosedSessions(closedSessions: readonly Session[], query: string): Session[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...closedSessions];
  return closedSessions.filter((ses) => ses.title.toLowerCase().includes(normalized));
}

export function selectClosedWorkflowRuns(
  orderedRunIds: readonly string[],
  openRunIds: readonly string[],
  workflowRunsById: Readonly<Record<string, WorkflowRun>>,
): WorkflowRun[] {
  const openSet = new Set(openRunIds);
  const closed: WorkflowRun[] = [];
  for (const id of orderedRunIds) {
    if (openSet.has(id)) continue;
    const run = workflowRunsById[id];
    if (!run || run.tabOpen || run.parentRunId !== null || run.parentSessionId !== null) continue;
    closed.push(run);
  }
  closed.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
  return closed;
}

export function buildTabHistoryItems(
  closedSessions: readonly Session[],
  closedWorkflowRuns: readonly WorkflowRun[],
): TabHistoryItem[] {
  const items: TabHistoryItem[] = [
    ...closedSessions.map((session) => ({
      kind: 'session' as const,
      session,
      sortAt: session.closedAt ?? session.updatedAt,
    })),
    ...closedWorkflowRuns.map((run) => ({
      kind: 'workflow_run' as const,
      run,
      sortAt: run.updatedAt,
    })),
  ];
  items.sort((a, b) => {
    if (b.sortAt !== a.sortAt) return b.sortAt - a.sortAt;
    const aId = a.kind === 'session' ? a.session.id : a.run.id;
    const bId = b.kind === 'session' ? b.session.id : b.run.id;
    return aId.localeCompare(bId);
  });
  return items;
}

export function filterTabHistoryItems(
  items: readonly TabHistoryItem[],
  query: string,
): TabHistoryItem[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [...items];
  return items.filter((item) => {
    const label = item.kind === 'session' ? item.session.title : item.run.name;
    return label.toLowerCase().includes(normalized);
  });
}

export interface TabHistoryPopoverProps {
  readonly closedSessions: readonly Session[];
  readonly closedWorkflowRuns?: readonly WorkflowRun[];
  readonly pendingUserInputsBySession: Readonly<Record<string, unknown>>;
  readonly onSelectHistorySession: (sessionId: string) => void;
  readonly onSelectHistoryWorkflowRun?: (runId: string) => void;
}

export function TabHistoryPopover({
  closedSessions,
  closedWorkflowRuns = EMPTY_WORKFLOW_RUNS,
  pendingUserInputsBySession,
  onSelectHistorySession,
  onSelectHistoryWorkflowRun,
}: TabHistoryPopoverProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const historyItems = useMemo(
    () => buildTabHistoryItems(closedSessions, closedWorkflowRuns),
    [closedSessions, closedWorkflowRuns],
  );
  const totalCount = historyItems.length;
  const hasHistory = totalCount > 0;

  if (!hasHistory && open) {
    setOpen(false);
  }

  const filtered = useMemo(() => filterTabHistoryItems(historyItems, query), [historyItems, query]);

  return (
    <div
      data-tab-history-container="true"
      inert={!hasHistory}
      className={cn(
        'grid shrink-0 transition-[grid-template-columns,opacity] duration-200 ease-[var(--ds-ease-standard)]',
        hasHistory
          ? 'grid-cols-[1fr] opacity-100'
          : 'pointer-events-none grid-cols-[0fr] opacity-0',
      )}
    >
      <div className="overflow-hidden">
        <div
          className={cn(
            'flex items-center pl-2 transition-transform duration-200 ease-[var(--ds-ease-standard)]',
            hasHistory ? 'translate-x-0' : 'translate-x-[18px]',
          )}
        >
          <Popover
            open={open}
            onOpenChange={(nextOpen) => {
              setOpen(nextOpen);
              if (!nextOpen) setQuery('');
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                aria-label="历史"
                className="h-7 gap-1.5 rounded-xl px-2 text-[12px] font-normal text-secondary-foreground hover:text-foreground"
              >
                <History className="size-3.5 shrink-0" />
                <span>历史</span>
                <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary-soft px-1 font-mono text-[10.5px] font-medium text-primary-text">
                  {totalCount}
                </span>
              </Button>
            </PopoverTrigger>

            <PopoverContent align="end" sideOffset={6} className="w-72 gap-1.5 p-2">
              {totalCount > 2 ? (
                <div className="relative flex items-center">
                  <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
                  <Input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="筛选历史会话..."
                    className="h-7 rounded-xl pl-8 pr-2.5 text-[12px]"
                  />
                </div>
              ) : null}

              <div className="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
                {filtered.length === 0 ? (
                  <div className="py-4 text-center text-[12px] text-muted-foreground">
                    无匹配会话
                  </div>
                ) : (
                  filtered.map((item) => {
                    if (item.kind === 'workflow_run') {
                      const { run } = item;
                      return (
                        <Button
                          key={`wf:${run.id}`}
                          type="button"
                          variant="ghost"
                          size="xs"
                          data-history-workflow-run={run.id}
                          onClick={() => {
                            setOpen(false);
                            setQuery('');
                            onSelectHistoryWorkflowRun?.(run.id);
                          }}
                          className="h-auto w-full justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] font-normal text-foreground"
                        >
                          <span className="flex min-w-0 flex-1 items-center gap-1.5">
                            <Workflow
                              className={cn(
                                'size-3.5 shrink-0',
                                getWorkflowRunTabIconClass(run.status),
                              )}
                            />
                            <span className="truncate">{run.name}</span>
                          </span>
                        </Button>
                      );
                    }
                    const ses = item.session;
                    const isWaitingInput = Boolean(pendingUserInputsBySession[ses.id]);
                    const isRunning = ses.status === 'running';
                    return (
                      <Button
                        key={`ses:${ses.id}`}
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => {
                          setOpen(false);
                          setQuery('');
                          onSelectHistorySession(ses.id);
                        }}
                        className="h-auto w-full justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[12px] font-normal text-foreground"
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-1.5">
                          {ses.kind === 'workflow_node' ? (
                            <span
                              title={
                                isWaitingInput
                                  ? '工作流节点 · 等待回答'
                                  : isRunning
                                    ? '工作流节点 · 执行中'
                                    : '工作流节点'
                              }
                              aria-label={
                                isWaitingInput
                                  ? '工作流节点 · 等待回答'
                                  : isRunning
                                    ? '工作流节点 · 执行中'
                                    : '工作流节点'
                              }
                              data-workflow-node-icon=""
                              className={cn(
                                'inline-flex shrink-0 items-center',
                                isWaitingInput
                                  ? 'text-warning'
                                  : isRunning
                                    ? 'animate-pulse text-primary'
                                    : 'text-workflow-text',
                              )}
                            >
                              <GitCommitHorizontal className="size-3.5" />
                            </span>
                          ) : isWaitingInput ? (
                            <span
                              aria-label="等待回答"
                              className="size-1.5 shrink-0 rounded-full bg-warning"
                            />
                          ) : isRunning ? (
                            <span
                              aria-label="执行中"
                              className="size-1.5 shrink-0 animate-pulse rounded-full bg-primary"
                            />
                          ) : null}
                          <span className="truncate">{ses.title}</span>
                        </span>
                      </Button>
                    );
                  })
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </div>
  );
}
