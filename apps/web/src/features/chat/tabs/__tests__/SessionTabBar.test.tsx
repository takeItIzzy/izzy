import type { Session, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  computeTabScrollEdges,
  partitionWorkspacePrimarySessions,
  SessionTabBarView,
} from '../SessionTabBar';
import { SessionTabItem } from '../SessionTabItem';
import { TabContextMenu } from '../TabContextMenu';
import { filterClosedSessions, TabHistoryPopover } from '../TabHistoryPopover';
import {
  getWorkflowRunRuntimeAction,
  WorkflowRunTabContextMenu,
} from '../WorkflowRunTabContextMenu';
import { getWorkflowRunTabIconClass, WorkflowRunTabItem } from '../WorkflowRunTabItem';

function makeSession(id: string, openedAt: number, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_1',
    kind: 'primary',
    title: `Session ${id}`,
    provider: 'codex',
    providerLocked: true,
    modelId: 'gpt-6.3-astra',
    thinkingLevel: 'high',
    status: 'idle',
    turnCount: 1,
    openedAt,
    createdAt: openedAt,
    updatedAt: openedAt,
    ...overrides,
  };
}

function makeRun(id: string, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_1',
    templateId: null,
    seedSessionId: null,
    parentRunId: null,
    parentNodeId: null,
    parentSessionId: null,
    depth: 0,
    roundInParent: null,
    completedExitId: null,
    name: 'Release Flow',
    goal: '',
    status: 'running',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: true,
    createdAt: 100,
    updatedAt: 100,
    completedAt: null,
    ...overrides,
  };
}

describe('SessionTabBar, TabHistoryPopover, and TabContextMenu', () => {
  it('partitions open tabs (openedAt ASC) and closed history tabs (closedAt DESC)', () => {
    const s1 = makeSession('ses_1', 100);
    const s2 = makeSession('ses_2', 200, { closedAt: 400 });
    const s3 = makeSession('ses_3', 300);
    const s4 = makeSession('ses_4', 250, { closedAt: 900 });
    const side = makeSession('ses_side', 150, { kind: 'side', parentSessionId: 'ses_1' });

    const { openTabs, closedTabs } = partitionWorkspacePrimarySessions(
      ['ses_1', 'ses_2', 'ses_4', 'ses_3', 'ses_side'],
      { ses_1: s1, ses_2: s2, ses_3: s3, ses_4: s4, ses_side: side },
    );
    expect(openTabs.map((s) => s.id)).toEqual(['ses_1', 'ses_3']);
    expect(closedTabs.map((s) => s.id)).toEqual(['ses_4', 'ses_2']);
  });

  it('filters closed sessions case-insensitively by title', () => {
    const list = [
      makeSession('ses_a', 100, { title: 'Fix Redis Lua Lock', closedAt: 300 }),
      makeSession('ses_b', 200, { title: 'SQLite Index Tune', closedAt: 200 }),
    ];
    expect(filterClosedSessions(list, 'redis').map((s) => s.id)).toEqual(['ses_a']);
    expect(filterClosedSessions(list, 'missing')).toEqual([]);
  });

  it('renders animated History trigger only active when closedSessions is non-empty', () => {
    const emptyHtml = renderToStaticMarkup(
      <TabHistoryPopover
        closedSessions={[]}
        pendingUserInputsBySession={{}}
        onSelectHistorySession={vi.fn()}
      />,
    );
    expect(emptyHtml).toContain('grid-cols-[0fr]');
    expect(emptyHtml).toContain('inert=""');

    const populatedHtml = renderToStaticMarkup(
      <TabHistoryPopover
        closedSessions={[makeSession('ses_closed', 100, { closedAt: 500 })]}
        pendingUserInputsBySession={{}}
        onSelectHistorySession={vi.fn()}
      />,
    );
    expect(populatedHtml).toContain('grid-cols-[1fr]');
    expect(populatedHtml).not.toContain('inert=""');
    expect(populatedHtml).toContain('历史');
    expect(populatedHtml).toContain('>1<');
  });

  it('enforces archived workspace read-only guards while allowing create/close on active workspaces', () => {
    const ses1 = makeSession('ses_1', 100);
    const ses2 = makeSession('ses_2', 200, { closedAt: 500 });

    const archivedHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived
        openTabs={[ses1]}
        closedTabs={[ses2]}
        activeMainSessionId="ses_1"
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(archivedHtml).toContain('Session ses_1');
    expect(archivedHtml).not.toContain('aria-label="新建会话"');
    expect(archivedHtml).not.toContain('aria-label="关闭标签页"');
    expect(archivedHtml).toContain('grid-cols-[1fr]'); // History badge still visible if closed sessions exist

    const activeHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[ses1]}
        closedTabs={[ses2]}
        activeMainSessionId="ses_1"
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(activeHtml).toContain('aria-label="新建会话"');
    expect(activeHtml).toContain('aria-label="关闭标签页"');
    expect(activeHtml).not.toContain('bg-background');
    const tablistEnd = activeHtml.indexOf('</div></div><button');
    expect(activeHtml.indexOf('aria-label="新建会话"')).toBeGreaterThan(
      activeHtml.indexOf('role="tablist"'),
    );
    expect(activeHtml.indexOf('aria-label="新建会话"')).toBeGreaterThan(tablistEnd);

    const draftWsHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId={null}
        isArchived={false}
        openTabs={[]}
        closedTabs={[]}
        activeMainSessionId={null}
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(draftWsHtml).toBe('');

    const emptyActiveWsHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[]}
        closedTabs={[]}
        activeMainSessionId={null}
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(emptyActiveWsHtml).toContain('新会话');
    expect(emptyActiveWsHtml).toContain('aria-label="新建会话"');
    expect(emptyActiveWsHtml).not.toContain('aria-label="关闭标签页"');

    const itemHtml = renderToStaticMarkup(
      <SessionTabItem
        title="Tab 1"
        active
        session={ses1}
        isWaitingInput
        canClose
        hasOtherOpenTabs
        hasRightOpenTabs={false}
        onSelect={vi.fn()}
        onClose={vi.fn()}
        onRename={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(itemHtml).toContain('aria-label="等待回答"');
    expect(itemHtml).toContain('aria-label="关闭标签页"');

    const workflowNodeSes = makeSession('ses_wf_node', 150, { kind: 'workflow_node' });
    const workflowNodeHtml = renderToStaticMarkup(
      <SessionTabItem
        title="Node Tab"
        active={false}
        session={workflowNodeSes}
        onSelect={vi.fn()}
      />,
    );
    expect(workflowNodeHtml).toContain('data-workflow-node-icon=""');
    expect(workflowNodeHtml).toContain('aria-label="工作流节点"');
    expect(workflowNodeHtml).toContain('text-workflow-text');
    const iconSpan =
      workflowNodeHtml.match(/<span[^>]*data-workflow-node-icon=""[^>]*>.*?<\/span>/)?.[0] ?? '';
    expect(iconSpan).not.toContain('rounded-full');
    expect(workflowNodeHtml).not.toContain('>节点<');

    const waitingWorkflowNodeHtml = renderToStaticMarkup(
      <SessionTabItem
        title="Waiting Node"
        active={false}
        session={workflowNodeSes}
        isWaitingInput
        onSelect={vi.fn()}
      />,
    );
    expect(waitingWorkflowNodeHtml).toContain('data-workflow-node-icon=""');
    expect(waitingWorkflowNodeHtml).toContain('text-warning');
    expect(waitingWorkflowNodeHtml).not.toContain('bg-warning');

    const wfRun = makeRun('wf_1', { status: 'waiting_input' });
    const wfBarHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[]}
        closedTabs={[]}
        workflowRuns={[wfRun]}
        activeWorkflowRunId="wf_1"
        activeMainSessionId={null}
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    const wfTabStart = wfBarHtml.indexOf('data-workflow-run-tab="wf_1"');
    const wfTabEnd = wfBarHtml.indexOf('</button>', wfTabStart);
    const wfTabHtml = wfBarHtml.slice(wfTabStart, wfTabEnd);
    expect(wfTabStart).toBeGreaterThan(-1);
    const wfTabIcon = wfTabHtml.match(/<svg[^>]*lucide-workflow[^>]*>/)?.[0] ?? '';
    expect(wfTabIcon).toContain('text-warning');
    expect(wfTabIcon).not.toContain('rounded-full');

    const draftWithWfOnlyHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[]}
        closedTabs={[]}
        workflowRuns={[wfRun]}
        activeWorkflowRunId={null}
        activeMainSessionId={null}
        draftTabOpen
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    const draftTabStart = draftWithWfOnlyHtml.indexOf('data-session-tab="draft"');
    const draftTabHtml = draftWithWfOnlyHtml.slice(draftTabStart);
    expect(draftTabStart).toBeGreaterThan(-1);
    expect(draftTabHtml).toContain('aria-label="关闭标签页"');

    const activeMenuHtml = renderToStaticMarkup(
      <TabContextMenu
        session={ses1}
        isArchived={false}
        sideChatOpen={false}
        hasOtherOpenTabs
        hasRightOpenTabs={false}
        onCopySessionId={vi.fn()}
        onStartRename={vi.fn()}
        onToggleSideChat={vi.fn()}
        onClose={vi.fn()}
      >
        <span>Trigger</span>
      </TabContextMenu>,
    );
    expect(activeMenuHtml).toContain('Trigger');
  });

  it('computes scroll edge fades cleanly across non-overflowing and scrolled states', () => {
    expect(computeTabScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 360 })).toEqual({
      left: false,
      right: false,
    });
    expect(computeTabScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 401 })).toEqual({
      left: false,
      right: false,
    });
    expect(computeTabScrollEdges({ scrollLeft: 0, clientWidth: 400, scrollWidth: 620 })).toEqual({
      left: false,
      right: true,
    });
    expect(computeTabScrollEdges({ scrollLeft: 80, clientWidth: 400, scrollWidth: 620 })).toEqual({
      left: true,
      right: true,
    });
    expect(computeTabScrollEdges({ scrollLeft: 220, clientWidth: 400, scrollWidth: 620 })).toEqual({
      left: true,
      right: false,
    });
  });

  it('resolves workflow run tab runtime actions, icon classes, and archived close guards', () => {
    const cases: Array<[WorkflowRun['status'], boolean, 'start' | 'pause' | 'resume' | null]> = [
      ['draft', false, 'start'],
      ['running', false, 'pause'],
      ['waiting_input', false, 'pause'],
      ['paused', false, 'resume'],
      ['paused_limit', false, 'pause'],
      ['error', false, 'pause'],
      ['stopped_without_handoff', false, 'pause'],
      ['completed', false, null],
      ['running', true, null],
    ];
    for (const [status, isArchived, expected] of cases) {
      expect(getWorkflowRunRuntimeAction(status, isArchived)).toBe(expected);
    }
    expect(getWorkflowRunTabIconClass('draft')).toBe('text-muted-foreground');
    expect(getWorkflowRunTabIconClass('running')).toBe('text-primary animate-pulse');
    expect(getWorkflowRunTabIconClass('waiting_input')).toBe('text-warning');
    expect(getWorkflowRunTabIconClass('paused_limit')).toBe('text-warning');
    expect(getWorkflowRunTabIconClass('error')).toBe('text-destructive');
    expect(getWorkflowRunTabIconClass('completed')).toBe('text-success');
    expect(getWorkflowRunTabIconClass('stopped_without_handoff')).toBe('text-warning');
    expect(getWorkflowRunTabIconClass('paused')).toBe('text-muted-foreground');

    const run = makeRun('wfr_1');
    const itemHtml = renderToStaticMarkup(
      <WorkflowRunTabItem run={run} active canClose onSelect={vi.fn()} onClose={vi.fn()} />,
    );
    expect(itemHtml).toContain('data-workflow-run-tab="wfr_1"');
    expect(itemHtml).toContain('data-active="true"');
    expect(itemHtml).toContain('aria-label="关闭工作流标签页"');
    expect(itemHtml).toContain('Release Flow');

    const archivedBarHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived
        openTabs={[]}
        closedTabs={[]}
        workflowRuns={[run]}
        activeWorkflowRunId="wfr_1"
        activeMainSessionId={null}
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onCloseWorkflowRun={vi.fn()}
        onSelectSession={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(archivedBarHtml).toContain('data-workflow-run-tab="wfr_1"');
    expect(archivedBarHtml).not.toContain('aria-label="关闭工作流标签页"');

    const menuHtml = renderToStaticMarkup(
      <WorkflowRunTabContextMenu
        run={run}
        isArchived={false}
        hasOtherOpenTabs
        hasRightOpenTabs={false}
        onCopyRunId={vi.fn()}
        onClose={vi.fn()}
      >
        <span>Workflow Trigger</span>
      </WorkflowRunTabContextMenu>,
    );
    expect(menuHtml).toContain('Workflow Trigger');
  });

  it('renders grouped workflow trays, collapsed badges, dashed preview Pin/Close, and single active tab', () => {
    const r1 = makeRun('wf_1', { name: 'Flow 1' });
    const r2 = makeRun('wf_2', { name: 'Flow 2', status: 'waiting_input', createdAt: 200 });
    const n1 = makeSession('ses_n1', 100, { kind: 'workflow_node', workflowNodeRunId: 'wf_1:a' });
    const nPrev = makeSession('ses_prev', 200, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_1:b',
      closedAt: 300,
    });
    const n2 = makeSession('ses_n2', 150, { kind: 'workflow_node', workflowNodeRunId: 'wf_2:a' });
    const free = makeSession('ses_free', 50);
    const html = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[n1, nPrev, n2, free]}
        closedTabs={[]}
        workflowRuns={[r1, r2]}
        workflowTabGroupByRoot={{ wf_1: { previewSessionId: 'ses_prev' } }}
        activeWorkflowRunId={null}
        activeMainSessionId="ses_prev"
        draftTabOpen={false}
        pendingUserInputsBySession={{}}
        unreadCompletedSessionIds={{}}
        sideChatOpenBySession={{}}
        onSelectSession={vi.fn()}
        onPinNodeTab={vi.fn()}
        onCloseNodeTab={vi.fn()}
        onOpenDraftTab={vi.fn()}
        onCloseDraftTab={vi.fn()}
        onCloseSession={vi.fn()}
        onReopenSession={vi.fn()}
        onRenameSession={vi.fn()}
        onToggleSideChat={vi.fn()}
      />,
    );
    expect(html.indexOf('data-workflow-group="wf_1"')).toBeLessThan(
      html.indexOf('data-workflow-group="wf_2"'),
    );
    expect(html.indexOf('data-workflow-group="wf_2"')).toBeLessThan(
      html.indexOf('data-tab-anchor="free:ses_free"'),
    );
    expect(html).toContain('data-preview="true"');
    expect(html).toContain('data-pin-node-tab="ses_prev"');
    expect(html).toContain('data-close-node-tab="ses_prev"');
    expect(html).toContain('data-collapsed-badge="1"');
    expect(html.match(/data-active="true"/g)).toHaveLength(1);
  });
});
