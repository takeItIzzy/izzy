import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Session, WorkflowRun, Workspace } from '@izzy/shared';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileSessionTabBar } from '../MobileSessionTabBar';
import { MobileTabSheet } from '../MobileTabSheet';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(id = 'ws_tab'): Workspace {
  return {
    id,
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Tab WS',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
  };
}

function makeSession(id: string, openedAt: number, overrides: Partial<Session> = {}): Session {
  return {
    id,
    workspaceId: 'ws_tab',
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

function makeWorkflowRun(id: string, overrides: Partial<WorkflowRun> = {}): WorkflowRun {
  return {
    id,
    workspaceId: 'ws_tab',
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

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileSessionTabBar', () => {
  it('renders nothing when fewer than two tabs are open', () => {
    const s1 = makeSession('ses_1', 100);
    useWorkbenchStore.setState({
      sessionsById: { [s1.id]: s1 },
      primarySessionIdsByWorkspace: { ws_tab: [s1.id] },
      activeSessionIdByWorkspace: { ws_tab: s1.id },
      openWorkflowRunTabsByWorkspace: {},
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: {},
    });

    const html = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(html).toBe('');
  });

  it('adds shadow padding, locks horizontal scroll, and exposes tab aria state', () => {
    const s1 = makeSession('ses_1', 100);
    const s2 = makeSession('ses_2', 200);
    const wf = makeWorkflowRun('wfr_1');

    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [s1.id]: s1, [s2.id]: s2 },
      primarySessionIdsByWorkspace: { ws_tab: [s1.id, s2.id] },
      activeSessionIdByWorkspace: { ws_tab: s1.id },
      openWorkflowRunTabsByWorkspace: { ws_tab: [wf.id] },
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: { [wf.id]: wf },
    });

    const html = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );

    const outerTag = html.match(/<div[^>]*data-mobile-tab-bar="true"[^>]*>/)?.[0] ?? '';
    expect(outerTag).toContain('touch-pan-x');

    const tablistTag = html.match(/<div[^>]*role="tablist"[^>]*>/)?.[0] ?? '';
    expect(tablistTag).toContain('py-1.5');
    expect(tablistTag).toContain('overflow-x-auto');
    expect(tablistTag).toContain('overflow-y-hidden');
    expect(tablistTag).toContain('touch-pan-x');
    expect(tablistTag).toContain('overscroll-x-contain');
    expect(tablistTag).toContain('overscroll-y-none');

    const innerGroupTag =
      html.match(/<div[^>]*class="inline-flex shrink-0 items-center gap-1 [^"]*"[^>]*>/)?.[0] ?? '';
    expect(innerGroupTag).toContain('px-1');

    const s1Tag = html.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    const s2Tag = html.match(/<button[^>]*data-mobile-tab="ses:ses_2"[^>]*>/)?.[0] ?? '';
    const wfTag = html.match(/<button[^>]*data-mobile-tab="wf:wfr_1"[^>]*>/)?.[0] ?? '';

    expect(s1Tag).toContain('role="tab"');
    expect(s1Tag).toContain('aria-selected="true"');
    expect(s1Tag).toContain('forced-colors:border');

    expect(s2Tag).toContain('role="tab"');
    expect(s2Tag).toContain('aria-selected="false"');

    expect(wfTag).toContain('role="tab"');
    expect(wfTag).toContain('aria-selected="false"');
  });

  it('highlights active workflow tab from store in single-layer workspace mode', () => {
    const s1 = makeSession('ses_1', 100);
    const wf = makeWorkflowRun('wfr_1');

    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [s1.id]: s1 },
      primarySessionIdsByWorkspace: { ws_tab: [s1.id] },
      activeSessionIdByWorkspace: { ws_tab: s1.id },
      openWorkflowRunTabsByWorkspace: { ws_tab: [wf.id] },
      activeWorkflowRunIdByWorkspace: { ws_tab: wf.id },
      workflowRunsById: { [wf.id]: wf },
    });

    const tabBarHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    const s1Tab = tabBarHtml.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    const wfTab = tabBarHtml.match(/<button[^>]*data-mobile-tab="wf:wfr_1"[^>]*>/)?.[0] ?? '';
    expect(s1Tab).toContain('aria-selected="false"');
    expect(wfTab).toContain('aria-selected="true"');

    const sheetHtml = renderToStaticMarkup(
      <MobileTabSheet open workspaceId="ws_tab" onClose={vi.fn()} />,
    );
    const sesRowStart = sheetHtml.indexOf('Session ses_1');
    expect(sesRowStart).toBeGreaterThan(-1);
    const sesRowOpenIdx = sheetHtml.lastIndexOf('<div', sesRowStart);
    const sesRowContainer = sheetHtml.slice(sesRowOpenIdx, sesRowStart);
    expect(sesRowContainer).not.toContain('bg-primary-soft/50');
    const wfRowStart = sheetHtml.indexOf('Release Flow');
    expect(wfRowStart).toBeGreaterThan(-1);
    const wfBtnOpenIdx = sheetHtml.lastIndexOf('<button', wfRowStart);
    const wfBtnTag = sheetHtml.slice(wfBtnOpenIdx, wfRowStart);
    expect(wfBtnTag).toContain('<button');
    expect(wfBtnTag).toContain('bg-primary-soft/50');
  });

  it('shows tab bar for a single root workflow when a preview or pinned child node is present', () => {
    const wf = makeWorkflowRun('wfr_1');
    const nodePreview = makeSession('ses_node_prev', 120, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_1:n1',
      closedAt: 200,
    });
    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [nodePreview.id]: nodePreview },
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: { ws_tab: nodePreview.id },
      openWorkflowRunTabsByWorkspace: { ws_tab: [wf.id] },
      activeWorkflowRunIdByWorkspace: { ws_tab: null },
      workflowTabGroupByWorkspace: { ws_tab: { wfr_1: { previewSessionId: nodePreview.id } } },
      workflowRunsById: { [wf.id]: wf },
    });

    const html = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(html).toContain('data-mobile-tab-bar="true"');
    expect(html).toContain('data-mobile-tab="wf:wfr_1"');
    expect(html).toContain('data-mobile-tab="ses:ses_node_prev"');
    expect(html).toContain('data-preview="true"');
  });

  it('uses shared status icon colors for paused and stopped_without_handoff open workflow runs', () => {
    const pausedRun = makeWorkflowRun('wfr_paused', { name: 'Paused Flow', status: 'paused' });
    const stoppedRun = makeWorkflowRun('wfr_stopped', {
      name: 'Stopped Flow',
      status: 'stopped_without_handoff',
    });

    useWorkbenchStore.setState({
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
      openWorkflowRunTabsByWorkspace: { ws_tab: [pausedRun.id, stoppedRun.id] },
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: { [pausedRun.id]: pausedRun, [stoppedRun.id]: stoppedRun },
    });

    const tabBarHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    const pausedTab =
      tabBarHtml.match(/<button[^>]*data-mobile-tab="wf:wfr_paused"[^>]*>.*?<\/button>/)?.[0] ?? '';
    const stoppedTab =
      tabBarHtml.match(/<button[^>]*data-mobile-tab="wf:wfr_stopped"[^>]*>.*?<\/button>/)?.[0] ??
      '';
    expect(pausedTab).toContain('text-muted-foreground');
    expect(pausedTab).not.toContain('text-workflow-text');
    expect(stoppedTab).toContain('text-warning');
    expect(stoppedTab).not.toContain('text-workflow-text');

    const sheetHtml = renderToStaticMarkup(
      <MobileTabSheet open workspaceId="ws_tab" onClose={vi.fn()} />,
    );
    const pausedStart = sheetHtml.indexOf('Paused Flow');
    expect(pausedStart).toBeGreaterThan(-1);
    const pausedBtn = sheetHtml.slice(sheetHtml.lastIndexOf('<button', pausedStart), pausedStart);
    const stoppedStart = sheetHtml.indexOf('Stopped Flow');
    expect(stoppedStart).toBeGreaterThan(-1);
    const stoppedBtn = sheetHtml.slice(
      sheetHtml.lastIndexOf('<button', stoppedStart),
      stoppedStart,
    );
    expect(pausedBtn).toContain('text-muted-foreground');
    expect(pausedBtn).not.toContain('text-workflow-text');
    expect(stoppedBtn).toContain('text-warning');
    expect(stoppedBtn).not.toContain('text-workflow-text');
  });

  it('does not highlight tab 1 when activeSessionIdByWorkspace is explicitly null, and falls back to open workflow_node', () => {
    const s1 = makeSession('ses_1', 100);
    const wf = makeWorkflowRun('wfr_1');

    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [s1.id]: s1 },
      primarySessionIdsByWorkspace: { ws_tab: [s1.id] },
      activeSessionIdByWorkspace: { ws_tab: null },
      openWorkflowRunTabsByWorkspace: { ws_tab: [wf.id] },
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: { [wf.id]: wf },
    });
    const nullHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    const nullS1 = nullHtml.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    expect(nullS1).toContain('aria-selected="false"');

    const adopted = makeSession('ses_1', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_1:n1',
    });
    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [adopted.id]: adopted },
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
      openWorkflowRunTabsByWorkspace: { ws_tab: [wf.id] },
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: { [wf.id]: wf },
    });
    const adoptedHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    const adoptedTab =
      adoptedHtml.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    expect(adoptedTab).toContain('aria-selected="true"');
  });

  it('orders workflow groups, divider, free sessions, collapsed badge, and store preview identically to desktop', () => {
    const r1 = makeWorkflowRun('wf_root_1', { name: 'Alpha Flow', createdAt: 100 });
    const r2 = makeWorkflowRun('wf_root_2', { name: 'Beta Flow', createdAt: 200 });
    const nPrev = makeSession('ses_prev', 100, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_root_1:n1',
      closedAt: 300,
    });
    const n2 = makeSession('ses_n2', 120, {
      kind: 'workflow_node',
      workflowNodeRunId: 'wf_root_2:n1',
    });
    const free = makeSession('ses_free', 50);

    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: { [nPrev.id]: nPrev, [n2.id]: n2, [free.id]: free },
      primarySessionIdsByWorkspace: { ws_tab: [free.id] },
      workflowRunsById: { [r1.id]: r1, [r2.id]: r2 },
      openWorkflowRunTabsByWorkspace: { ws_tab: [r1.id, r2.id] },
      workflowTabGroupByWorkspace: { ws_tab: { wf_root_1: { previewSessionId: 'ses_prev' } } },
      activeSessionIdByWorkspace: { ws_tab: 'ses_prev' },
      activeWorkflowRunIdByWorkspace: {},
    });

    const barHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(barHtml.indexOf('data-workflow-group="wf_root_1"')).toBeLessThan(
      barHtml.indexOf('data-workflow-group="wf_root_2"'),
    );
    expect(barHtml.indexOf('data-workflow-group="wf_root_2"')).toBeLessThan(
      barHtml.indexOf('data-tab-anchor="sep"'),
    );
    expect(barHtml.indexOf('data-tab-anchor="sep"')).toBeLessThan(
      barHtml.indexOf('data-tab-anchor="free:ses_free"'),
    );
    expect(barHtml).toContain('data-preview="true"');
    expect(barHtml).toContain('data-mobile-pin-tab="ses_prev"');
    expect(barHtml).toContain('data-collapsed-badge="1"');
    const prevBtn = barHtml.match(/<button[^>]*data-mobile-tab="ses:ses_prev"[^>]*>/)?.[0] ?? '';
    expect(prevBtn).toContain('aria-selected="true"');

    const sheetHtml = renderToStaticMarkup(
      <MobileTabSheet open workspaceId="ws_tab" onClose={vi.fn()} />,
    );
    expect(sheetHtml.indexOf('data-mobile-sheet-group="wf_root_1"')).toBeLessThan(
      sheetHtml.indexOf('data-mobile-sheet-group="wf_root_2"'),
    );
    expect(sheetHtml.indexOf('data-mobile-sheet-group="wf_root_2"')).toBeLessThan(
      sheetHtml.indexOf('Session ses_free'),
    );
    expect(sheetHtml).toContain('data-preview="true"');
  });

  it('keeps tab bar visible with + button for a single completed workflow and renders draft tab', () => {
    const completedWf = makeWorkflowRun('wfr_done', { status: 'completed', name: '已完成流' });
    useWorkbenchStore.setState({
      workspacesById: { ws_tab: makeWorkspace('ws_tab') },
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
      openWorkflowRunTabsByWorkspace: { ws_tab: [completedWf.id] },
      activeWorkflowRunIdByWorkspace: { ws_tab: completedWf.id },
      draftTabByWorkspace: {},
      workflowRunsById: { [completedWf.id]: completedWf },
    });

    const singleWfHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(singleWfHtml).toContain('data-mobile-tab-bar="true"');
    expect(singleWfHtml).toContain('aria-label="新建对话"');
    expect(singleWfHtml).toContain('rounded-full');
    expect(singleWfHtml).not.toContain('rounded-[13px]');

    useWorkbenchStore.setState({
      draftTabByWorkspace: {
        ws_tab: {
          open: true,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
        },
      },
      activeWorkflowRunIdByWorkspace: { ws_tab: null },
    });
    const draftHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(draftHtml).toContain('data-mobile-tab="draft"');
    expect(draftHtml).toContain('新会话');
    expect(draftHtml).toContain('data-mobile-close-draft=""');
    expect(draftHtml).toContain('data-tab-anchor="sep"');

    useWorkbenchStore.setState({
      workspacesById: { ws_tab: { ...makeWorkspace('ws_tab'), status: 'archived' } },
      activeWorkflowRunIdByWorkspace: { ws_tab: completedWf.id },
      draftTabByWorkspace: {},
    });
    const archivedHtml = renderToStaticMarkup(
      <MobileSessionTabBar workspaceId="ws_tab" onNewTab={vi.fn()} />,
    );
    expect(archivedHtml).not.toContain('aria-label="新建对话"');
  });
});
