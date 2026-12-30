import { renderToStaticMarkup } from 'react-dom/server';
import type { Workspace } from '@izzy/shared';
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

vi.mock('@/store/butlerStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/butlerStore')>();
  const mockUseButlerStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useButlerStore.getState>) => T) => {
      const state = actual.useButlerStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useButlerStore,
  );
  return { ...actual, useButlerStore: mockUseButlerStore };
});

import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import type { WorkspaceCreationJob } from '@/store/workspaceCreationSteps';
import { SidebarShaderBadges } from '../SidebarShaderBadges';

function renderBadges(): string {
  return renderToStaticMarkup(<SidebarShaderBadges />);
}

function getBadgeTag(html: string, kind: 'workspace' | 'bot' | 'tasks' | 'workflows'): string {
  const match = html.match(new RegExp(`<button[^>]*data-badge-kind="${kind}"[^>]*>`));
  expect(match, `expected button for badge "${kind}"`).not.toBeNull();
  return match![0];
}

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  const now = 1_760_000_000_000;
  return {
    id: 'ws_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: 'Test Workspace',
    kind: 'scratch',
    status: 'active',
    sourcePath: '/tmp/scratch',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: now,
    createdAt: now,
    ...overrides,
  };
}

function makeDraftCreationJob(overrides: Partial<WorkspaceCreationJob> = {}): WorkspaceCreationJob {
  return {
    clientJobId: 'job_1',
    workspaceId: null,
    sessionId: null,
    createdDirectoryId: null,
    uploadedAttachmentIds: [],
    phase: 'provisioning',
    startedAt: 1_760_000_000_000,
    targetLabel: '临时项目',
    targetFooterContext: '临时项目',
    promptText: 'Hello',
    rollback: {
      text: 'Hello',
      attachments: [],
      directoryId: null,
      model: { provider: 'codex', modelId: 'gpt-5', thinkingLevel: 'medium' },
    },
    steps: [],
    ...overrides,
  };
}

describe('SidebarShaderBadges', () => {
  afterEach(() => {
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });
    useButlerStore.setState({ hasUnread: false });
  });

  it('activates only the workspace badge when ready on draft composer', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    const wsTag = getBadgeTag(html, 'workspace');
    const botTag = getBadgeTag(html, 'bot');
    const tasksTag = getBadgeTag(html, 'tasks');
    const wfTag = getBadgeTag(html, 'workflows');

    expect(wsTag).toContain('aria-pressed="true"');
    expect(wsTag).toContain('is-active');
    expect(html).toContain('data-badge-active-glow="workspace"');

    expect(botTag).toContain('aria-pressed="false"');
    expect(tasksTag).toContain('aria-pressed="false"');
    expect(wfTag).toContain('aria-pressed="false"');
    expect(html).not.toContain('data-badge-active-glow="bot"');
    expect(html).not.toContain('data-badge-active-glow="tasks"');
    expect(html).not.toContain('data-badge-active-glow="workflows"');
  });

  it('renders four badges in a 2x2 square order with bot to the right of workspace', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    const order = [...html.matchAll(/data-badge-kind="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual(['workspace', 'bot', 'tasks', 'workflows']);
    expect(html).toContain('grid-cols-2');
  });

  it('activates only the bot badge when mainView is butler', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'butler',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'bot')).toContain('aria-pressed="true"');
    expect(getBadgeTag(html, 'tasks')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'workflows')).toContain('aria-pressed="false"');
    expect(html).toContain('data-badge-active-glow="bot"');
  });

  it('leaves all four badges inactive when an existing workspace is selected', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: 'ws_1',
      workspacesById: { ws_1: makeWorkspace() },
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'bot')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'tasks')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'workflows')).toContain('aria-pressed="false"');
    expect(html).not.toContain('data-badge-active-glow=');
  });

  it('leaves the workspace badge inactive while provisioning a draft workspace row', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: makeDraftCreationJob({ workspaceId: null }),
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(html).not.toContain('data-badge-active-glow=');
  });

  it('leaves the workspace badge inactive while daemon is not ready', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(html).not.toContain('data-badge-active-glow=');
  });

  it('activates only the tasks badge when mainView is tasks', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'tasks',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'tasks')).toContain('aria-pressed="true"');
    expect(getBadgeTag(html, 'workflows')).toContain('aria-pressed="false"');
    expect(html).toContain('data-badge-active-glow="tasks"');
    expect(html).not.toContain('data-badge-active-glow="workspace"');
    expect(html).not.toContain('data-badge-active-glow="workflows"');
  });

  it('activates only the workflows badge when mainView is workflows', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workflows',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });

    const html = renderBadges();
    expect(getBadgeTag(html, 'workspace')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'tasks')).toContain('aria-pressed="false"');
    expect(getBadgeTag(html, 'workflows')).toContain('aria-pressed="true"');
    expect(html).toContain('data-badge-active-glow="workflows"');
    expect(html).not.toContain('data-badge-active-glow="workspace"');
    expect(html).not.toContain('data-badge-active-glow="tasks"');
  });

  it('marks the bot badge as unread without adding a duplicate DOM glow overlay', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'ready',
      mainView: 'workspace',
      activeWorkspaceId: null,
      workspacesById: {},
      workspaceCreationJob: null,
    });
    useButlerStore.setState({ hasUnread: true });

    const unreadHtml = renderBadges();
    const botTag = getBadgeTag(unreadHtml, 'bot');
    expect(botTag).toContain('data-bot-unread="true"');
    expect(botTag).toContain('aria-label="管家（有新消息）"');
    expect(unreadHtml).not.toContain('data-badge-unread-glow="bot"');

    useButlerStore.setState({ hasUnread: false });
    const readHtml = renderBadges();
    expect(getBadgeTag(readHtml, 'bot')).not.toContain('data-bot-unread=');
    expect(readHtml).not.toContain('data-badge-unread-glow="bot"');
  });
});
