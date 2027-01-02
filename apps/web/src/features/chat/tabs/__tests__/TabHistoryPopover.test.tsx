import type { Session, WorkflowRun } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { SessionTabBarView } from '../SessionTabBar';
import {
  buildTabHistoryItems,
  filterTabHistoryItems,
  selectClosedWorkflowRuns,
  TabHistoryPopover,
} from '../TabHistoryPopover';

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

function makeRun(id: string, updatedAt: number, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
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
    name: `Workflow ${id}`,
    goal: '',
    status: 'paused',
    currentNodeId: null,
    graph: { nodes: [], edges: [] },
    edgeTraversals: {},
    lastTraversedEdgeId: null,
    nodeStates: {},
    limitEdgeId: null,
    errorMessage: null,
    pendingQuestionPrompt: null,
    tabOpen: false,
    createdAt: updatedAt,
    updatedAt,
    completedAt: null,
    ...overrides,
  };
}

describe('TabHistoryPopover workflow run history', () => {
  it('selects closed workflow runs excluding open ids and tabOpen runs sorted by updatedAt DESC', () => {
    const rOpenFlag = makeRun('wf_open_flag', 500, { tabOpen: true });
    const rOpenList = makeRun('wf_open_list', 400, { tabOpen: false });
    const rOld = makeRun('wf_old', 200, { tabOpen: false });
    const rNew = makeRun('wf_new', 350, { tabOpen: false });
    const rTieA = makeRun('wf_a', 300, { tabOpen: false });
    const rTieB = makeRun('wf_b', 300, { tabOpen: false });

    const closed = selectClosedWorkflowRuns(
      ['wf_open_flag', 'wf_open_list', 'wf_old', 'wf_new', 'wf_b', 'wf_a', 'wf_missing'],
      ['wf_open_list'],
      {
        wf_open_flag: rOpenFlag,
        wf_open_list: rOpenList,
        wf_old: rOld,
        wf_new: rNew,
        wf_a: rTieA,
        wf_b: rTieB,
      },
    );

    expect(closed.map((r) => r.id)).toEqual(['wf_new', 'wf_a', 'wf_b', 'wf_old']);
  });

  it('interleaves closed primary sessions and closed workflow runs in descending timestamp order', () => {
    const s1 = makeSession('ses_1', 100, { closedAt: 400 });
    const s2 = makeSession('ses_2', 120, { closedAt: undefined, updatedAt: 200 });
    const r1 = makeRun('wf_1', 500);
    const r2 = makeRun('wf_2', 300);

    const items = buildTabHistoryItems([s1, s2], [r1, r2]);
    expect(
      items.map((item) =>
        item.kind === 'session' ? `ses:${item.session.id}` : `wf:${item.run.id}`,
      ),
    ).toEqual(['wf:wf_1', 'ses:ses_1', 'wf:wf_2', 'ses:ses_2']);
  });

  it('filters combined history items by session title and workflow run name case-insensitively', () => {
    const items = buildTabHistoryItems(
      [makeSession('ses_1', 100, { title: 'Debug SQLite Lock', closedAt: 400 })],
      [makeRun('wf_1', 500, { name: 'Release Pipeline' })],
    );

    expect(filterTabHistoryItems(items, 'pipeline')).toHaveLength(1);
    expect(filterTabHistoryItems(items, 'pipeline')[0]?.kind).toBe('workflow_run');
    expect(filterTabHistoryItems(items, 'sqlite')).toHaveLength(1);
    expect(filterTabHistoryItems(items, 'sqlite')[0]?.kind).toBe('session');
    expect(filterTabHistoryItems(items, 'missing')).toEqual([]);
  });

  it('shows History trigger when only closedWorkflowRuns is non-empty and sums combined counts', () => {
    const emptyHtml = renderToStaticMarkup(
      <TabHistoryPopover
        closedSessions={[]}
        closedWorkflowRuns={[]}
        pendingUserInputsBySession={{}}
        onSelectHistorySession={vi.fn()}
        onSelectHistoryWorkflowRun={vi.fn()}
      />,
    );
    expect(emptyHtml).toContain('grid-cols-[0fr]');
    expect(emptyHtml).toContain('inert=""');

    const wfOnlyHtml = renderToStaticMarkup(
      <TabHistoryPopover
        closedSessions={[]}
        closedWorkflowRuns={[makeRun('wf_1', 500)]}
        pendingUserInputsBySession={{}}
        onSelectHistorySession={vi.fn()}
        onSelectHistoryWorkflowRun={vi.fn()}
      />,
    );
    expect(wfOnlyHtml).toContain('grid-cols-[1fr]');
    expect(wfOnlyHtml).not.toContain('inert=""');
    expect(wfOnlyHtml).toContain('历史');
    expect(wfOnlyHtml).toContain('>1<');

    const combinedHtml = renderToStaticMarkup(
      <TabHistoryPopover
        closedSessions={[makeSession('ses_1', 100, { closedAt: 400 })]}
        closedWorkflowRuns={[makeRun('wf_1', 500), makeRun('wf_2', 300)]}
        pendingUserInputsBySession={{}}
        onSelectHistorySession={vi.fn()}
        onSelectHistoryWorkflowRun={vi.fn()}
      />,
    );
    expect(combinedHtml).toContain('grid-cols-[1fr]');
    expect(combinedHtml).toContain('>3<');
  });

  it('renders active History trigger in SessionTabBarView when all tabs are closed and a workflow run is closed', () => {
    const closedRun = makeRun('wf_closed', 500);

    const activeDraftHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[]}
        closedTabs={[]}
        closedWorkflowRuns={[closedRun]}
        workflowRuns={[]}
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
    expect(activeDraftHtml).toContain('新会话');
    expect(activeDraftHtml).toContain('grid-cols-[1fr]');
    expect(activeDraftHtml).not.toContain('inert=""');
    expect(activeDraftHtml).toContain('>1<');

    const archivedHtml = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived
        openTabs={[]}
        closedTabs={[]}
        closedWorkflowRuns={[closedRun]}
        workflowRuns={[]}
        activeWorkflowRunId={null}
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
    expect(archivedHtml).toContain('grid-cols-[1fr]');
    expect(archivedHtml).not.toContain('inert=""');
    expect(archivedHtml).toContain('>1<');
  });

  it('preserves closed workflow run history alongside an active grouped root workflow and preview node', () => {
    const openRun = makeRun('wf_open', 200, { tabOpen: true });
    const closedRun = makeRun('wf_closed', 500, { tabOpen: false });
    const prevNode = makeSession('ses_prev', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_open:n1',
      closedAt: 300,
    });
    const html = renderToStaticMarkup(
      <SessionTabBarView
        workspaceId="ws_1"
        isArchived={false}
        openTabs={[prevNode]}
        closedTabs={[]}
        closedWorkflowRuns={[closedRun]}
        workflowRuns={[openRun]}
        workflowTabGroupByRoot={{ wf_open: { previewSessionId: 'ses_prev' } }}
        activeWorkflowRunId={null}
        activeMainSessionId="ses_prev"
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
    expect(html).toContain('data-workflow-group="wf_open"');
    expect(html).toContain('data-preview="true"');
    expect(html).toContain('grid-cols-[1fr]');
    expect(html).toContain('>1<');
  });
});
