import { renderToStaticMarkup } from 'react-dom/server';
import type { Session, Task, Workspace } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { TooltipProvider } from '@/components/ui/tooltip';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MainHeader } from '../MainHeader';

function renderHeader(): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <MainHeader />
    </TooltipProvider>,
  );
}

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const now = 1_760_000_000_000;
  return {
    id: 'ws_hdr_1',
    directoryId: 'dir_1',
    primarySessionId: 'ses_hdr_1',
    activeSessionId: 'ses_hdr_1',
    title: 'Header Test Workspace',
    kind: 'git',
    status: 'active',
    sourcePath: '/tmp/repo',
    repoRoot: '/tmp/repo',
    defaultRef: 'main',
    worktreePath: '/tmp/wt/ws_hdr_1',
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
    ...overrides,
  };
}

function makeTask(overrides: Partial<Task> = {}): Task {
  const now = 1_760_000_000_000;
  return {
    id: 'tsk_1',
    title: 'Linked Task Title',
    description: '',
    status: 'in_progress',
    priority: 'medium',
    dueDate: null,
    sortOrder: 1000,
    workspaceIds: ['ws_hdr_1'],
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('MainHeader', () => {
  afterEach(() => {
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      activeWorkspaceId: null,
      workspacesById: {},
      activeTaskIdsByWorkspace: {},
      tasksById: {},
      taskOrder: [],
      artifactIdsByWorkspace: {},
      sessionsById: {},
      primarySessionIdsByWorkspace: {},
      activeSessionIdByWorkspace: {},
      activeWorkflowRunIdByWorkspace: {},
      workflowRunsById: {},
    });
  });

  it('renders task and archive buttons as circular icon buttons and responsive tabs inside a container header', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      activeWorkspaceId: 'ws_hdr_1',
      workspacesById: { ws_hdr_1: makeWorkspace() },
      artifactIdsByWorkspace: { ws_hdr_1: ['art_1', 'art_2'] },
    });

    const html = renderHeader();
    expect(html).toContain('@container/header');
    expect(html).toContain('data-header-task-capsule');
    expect(html).toContain('aria-label="任务"');
    expect(html).toContain('aria-label="归档"');
    expect(html).not.toContain('title="任务"');
    expect(html).not.toContain('title="归档"');
    expect(html).toMatch(/data-size="icon-circle"[^>]*aria-label="任务"/);
    expect(html).toMatch(/data-size="icon-circle"[^>]*aria-label="归档"/);
    expect(html).toContain('aria-label="产物 2"');
    expect(html).toContain('aria-label="浏览器"');
    expect(html).toContain('@min-[500px]/header:inline');
  });

  it('shows a status dot on the circular task button without inline task title text, and renders restore as icon-circle when archived', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      activeWorkspaceId: 'ws_hdr_1',
      workspacesById: { ws_hdr_1: makeWorkspace({ status: 'archived' }) },
      activeTaskIdsByWorkspace: { ws_hdr_1: ['tsk_1'] },
      tasksById: { tsk_1: makeTask() },
      taskOrder: ['tsk_1'],
    });

    const html = renderHeader();
    expect(html).toContain('aria-label="任务：Linked Task Title"');
    expect(html).not.toContain('>Linked Task Title<');
    expect(html).toContain('ring-2 ring-card');
    expect(html).toContain('aria-label="恢复"');
    expect(html).not.toContain('title="Linked Task Title"');
    expect(html).not.toContain('title="恢复"');
    expect(html).toMatch(/data-size="icon-circle"[^>]*aria-label="恢复"/);
  });

  it('omits legacy header workflow capsule and adopt button when active session is a workflow node', () => {
    const now = 1_760_000_000_000;
    const nodeSession: Session = {
      id: 'ses_wf_node_1',
      workspaceId: 'ws_hdr_1',
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_hdr_1:n_1',
      title: '聊方案',
      provider: 'antigravity',
      providerLocked: true,
      modelId: 'gemini-3-pro',
      thinkingLevel: 'high',
      status: 'running',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      activeWorkspaceId: 'ws_hdr_1',
      workspacesById: { ws_hdr_1: makeWorkspace({ activeSessionId: nodeSession.id }) },
      sessionsById: { [nodeSession.id]: nodeSession },
      activeSessionIdByWorkspace: { ws_hdr_1: nodeSession.id },
      activeWorkflowRunIdByWorkspace: { ws_hdr_1: null },
      workflowRunsById: {
        wfr_hdr_1: {
          id: 'wfr_hdr_1',
          workspaceId: 'ws_hdr_1',
          templateId: 'wf_dev',
          seedSessionId: null,
          parentRunId: null,
          parentNodeId: null,
          parentSessionId: null,
          depth: 0,
          roundInParent: null,
          completedExitId: null,
          name: '标准研发流 #1',
          goal: 'test goal',
          status: 'running',
          currentNodeId: 'n_1',
          graph: {
            nodes: [
              {
                id: 'n_1',
                kind: 'agent',
                title: '聊方案',
                mode: 'manual',
                reentry: 'reuse',
                provider: 'antigravity',
                modelId: 'gemini-3-pro',
                thinkingLevel: 'high',
                sop: 'test sop',
              },
            ],
            edges: [],
          },
          edgeTraversals: {},
          lastTraversedEdgeId: null,
          nodeStates: {
            n_1: {
              status: 'running',
              round: 1,
              summary: '',
              artifactIds: [],
              sessionIds: [nodeSession.id],
            },
          },
          limitEdgeId: null,
          errorMessage: null,
          pendingQuestionPrompt: null,
          tabOpen: true,
          createdAt: now,
          updatedAt: now,
          completedAt: null,
        },
      },
    });

    const html = renderHeader();
    expect(html).not.toContain('data-header-workflow-capsule');
    expect(html).not.toContain('data-header-adopt-workflow');
    expect(html).toContain('data-header-task-capsule');
    expect(html).toContain('aria-label="归档"');
    expect(html).toContain('aria-label="浏览器"');
  });

  it('omits legacy header workflow capsule when viewing a historical round of a running node', () => {
    const now = 1_760_000_000_000;
    const rev1Session: Session = {
      id: 'ses_rev_1',
      workspaceId: 'ws_hdr_1',
      kind: 'workflow_node',
      workflowNodeRunId: 'wfr_hdr_2:n_review',
      title: 'Reviewer · 第 1 轮',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-5.3-codex',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      activeWorkspaceId: 'ws_hdr_1',
      workspacesById: { ws_hdr_1: makeWorkspace({ activeSessionId: rev1Session.id }) },
      sessionsById: { [rev1Session.id]: rev1Session },
      activeSessionIdByWorkspace: { ws_hdr_1: rev1Session.id },
      activeWorkflowRunIdByWorkspace: { ws_hdr_1: null },
      workflowRunsById: {
        wfr_hdr_2: {
          id: 'wfr_hdr_2',
          workspaceId: 'ws_hdr_1',
          templateId: 'wf_dev',
          seedSessionId: null,
          parentRunId: null,
          parentNodeId: null,
          parentSessionId: null,
          depth: 0,
          roundInParent: null,
          completedExitId: null,
          name: '标准研发流 #1',
          goal: 'test goal',
          status: 'running',
          currentNodeId: 'n_review',
          graph: {
            nodes: [
              {
                id: 'n_review',
                kind: 'agent',
                title: 'Reviewer',
                mode: 'auto',
                reentry: 'new',
                provider: 'codex',
                modelId: 'gpt-5.3-codex',
                thinkingLevel: 'high',
                sop: 'test sop',
              },
            ],
            edges: [],
          },
          edgeTraversals: {},
          lastTraversedEdgeId: null,
          nodeStates: {
            n_review: {
              status: 'running',
              round: 2,
              summary: '',
              artifactIds: [],
              sessionIds: ['ses_rev_1', 'ses_rev_2'],
            },
          },
          limitEdgeId: null,
          errorMessage: null,
          pendingQuestionPrompt: null,
          tabOpen: true,
          createdAt: now,
          updatedAt: now,
          completedAt: null,
        },
      },
    });

    const html = renderHeader();
    expect(html).not.toContain('data-header-workflow-capsule');
    expect(html).not.toContain('data-header-adopt-workflow');
    expect(html).toContain('aria-label="产物 0"');
    expect(html).toContain('aria-label="浏览器"');
  });

  it('renders adopt workflow button on cold start from workspace.activeSessionId and disables it while running', () => {
    const now = 1_760_000_000_000;
    const primarySession: Session = {
      id: 'ses_hdr_1',
      workspaceId: 'ws_hdr_1',
      kind: 'primary',
      title: 'Primary Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-5.3-codex',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: now,
      createdAt: now,
      updatedAt: now,
    };
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      activeWorkspaceId: 'ws_hdr_1',
      workspacesById: { ws_hdr_1: makeWorkspace({ activeSessionId: primarySession.id }) },
      sessionsById: { [primarySession.id]: primarySession },
      primarySessionIdsByWorkspace: { ws_hdr_1: [primarySession.id] },
      activeSessionIdByWorkspace: {},
      activeWorkflowRunIdByWorkspace: { ws_hdr_1: null },
    });

    const idleHtml = renderHeader();
    expect(idleHtml).toContain('data-slot="tooltip-trigger"');
    expect(idleHtml).toContain('data-header-adopt-workflow');
    expect(idleHtml).toMatch(/data-size="icon-circle"[^>]*data-header-adopt-workflow/);
    expect(idleHtml).toContain('aria-label="接入工作流…"');
    expect(idleHtml).not.toContain('title="接入工作流…"');
    expect(idleHtml).not.toContain('>接入工作流…<');

    useWorkbenchStore.setState({
      sessionsById: { [primarySession.id]: { ...primarySession, status: 'running' } },
    });

    const runningHtml = renderHeader();
    expect(runningHtml).toContain('data-slot="tooltip-trigger"');
    expect(runningHtml).toContain('data-header-adopt-workflow');
    expect(runningHtml).toContain('disabled=""');
    expect(runningHtml).toContain('tabindex="0"');
    expect(runningHtml).toContain('aria-label="会话运行中，完成后可接入工作流"');
    expect(runningHtml).not.toContain('title="会话运行中，完成后可接入工作流"');
  });
});
