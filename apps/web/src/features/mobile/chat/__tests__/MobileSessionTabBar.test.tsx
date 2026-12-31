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

  it('keeps current session tab highlighted in push-stack mode even when activeWorkflowRunIdByWorkspace is set', () => {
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
      <MobileSessionTabBar workspaceId="ws_tab" onSelectWorkflowRun={vi.fn()} onNewTab={vi.fn()} />,
    );
    const s1Tab = tabBarHtml.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    const wfTab = tabBarHtml.match(/<button[^>]*data-mobile-tab="wf:wfr_1"[^>]*>/)?.[0] ?? '';
    expect(s1Tab).toContain('aria-selected="true"');
    expect(wfTab).toContain('aria-selected="false"');

    const sheetHtml = renderToStaticMarkup(
      <MobileTabSheet open workspaceId="ws_tab" onOpenWorkflowRun={vi.fn()} onClose={vi.fn()} />,
    );
    const sesRowStart = sheetHtml.indexOf('Session ses_1');
    expect(sesRowStart).toBeGreaterThan(-1);
    const sesRowOpenIdx = sheetHtml.lastIndexOf('<div', sesRowStart);
    const sesRowContainer = sheetHtml.slice(sesRowOpenIdx, sesRowStart);
    expect(sesRowContainer).toContain('border-primary/40 bg-primary-soft/50');
    const wfRowStart = sheetHtml.indexOf('Release Flow');
    expect(wfRowStart).toBeGreaterThan(-1);
    const wfBtnOpenIdx = sheetHtml.lastIndexOf('<button', wfRowStart);
    const wfBtnTag = sheetHtml.slice(wfBtnOpenIdx, wfRowStart);
    expect(wfBtnTag).toContain('<button');
    expect(wfBtnTag).not.toContain('bg-primary-soft');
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
      <MobileSessionTabBar workspaceId="ws_tab" onSelectWorkflowRun={vi.fn()} onNewTab={vi.fn()} />,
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
      <MobileSessionTabBar workspaceId="ws_tab" onSelectWorkflowRun={vi.fn()} onNewTab={vi.fn()} />,
    );
    const adoptedTab =
      adoptedHtml.match(/<button[^>]*data-mobile-tab="ses:ses_1"[^>]*>/)?.[0] ?? '';
    expect(adoptedTab).toContain('aria-selected="true"');
  });
});
