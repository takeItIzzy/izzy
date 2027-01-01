import type { ComponentProps } from 'react';
import type { ArtifactMeta, BootstrapResponse, Task, Workspace } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  markdownProps: undefined as
    | { onOpenUrl?: (url: string) => void; onOpenExternalUrl?: (url: string) => void }
    | undefined,
  externalUrls: [] as string[],
}));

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

vi.mock('@/api/desktopBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/desktopBridge')>();
  return {
    ...actual,
    openExternalUrl: (url: string) => captured.externalUrls.push(url),
  };
});

vi.mock('@/components/patterns/MarkdownProse', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/patterns/MarkdownProse')>();
  return {
    ...actual,
    MarkdownProse: (props: ComponentProps<typeof actual.MarkdownProse>) => {
      captured.markdownProps = {
        onOpenUrl: props.onOpenUrl,
        onOpenExternalUrl: props.onOpenExternalUrl,
      };
      return <actual.MarkdownProse {...props} />;
    },
  };
});

import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { INITIAL_ENTITIES_STATE, reduceBootstrap } from '@/store/entitiesSlice';
import { hydrateTasksState } from '@/store/taskStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileTaskDetailSheet } from '../MobileTaskDetailSheet';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  captured.markdownProps = undefined;
  captured.externalUrls.length = 0;
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileTaskDetailSheet', () => {
  it('renders linked artifacts synchronously and wires Markdown description links to mobile navigation', () => {
    const ws: Workspace = {
      id: 'ws_1',
      directoryId: null,
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'Workspace 1',
      kind: 'scratch',
      status: 'active',
      sourcePath: '/tmp/ws_1',
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 100,
      createdAt: 100,
    };
    const artifact: ArtifactMeta = {
      id: 'art_1',
      workspaceId: 'ws_1',
      sessionId: 'ses_1',
      kind: 'markdown',
      title: 'Architecture Spec',
      mimeType: 'text/markdown',
      sizeBytes: 256,
      rawUrl: '/api/artifacts/art_1/raw',
      contentUrl: '/api/artifacts/art_1/content',
      createdAt: 100,
      updatedAt: 200,
    };
    const task: Task = {
      id: 'tsk_1',
      title: 'Verify zero pop-in',
      description: 'Preview http://localhost:5173/app and https://example.com',
      status: 'in_progress',
      priority: 'high',
      dueDate: null,
      workspaceIds: ['ws_1'],
      sortOrder: 1000,
      createdAt: 100,
      updatedAt: 200,
      archivedAt: null,
    };
    const boot: BootstrapResponse = {
      directories: [],
      workspaces: [ws],
      sessions: [],
      providers: [],
      models: [],
      activeWorktreeCount: 0,
      maxWorktrees: 15,
      tasks: [task],
      workflowTemplates: [],
      workflowRuns: [],
      artifacts: [artifact],
    };

    const entities = reduceBootstrap(INITIAL_ENTITIES_STATE, boot);
    const tasks = hydrateTasksState(boot.tasks);
    useWorkbenchStore.setState({ ...entities, ...tasks });

    const onClose = vi.fn();
    const onOpenBrowser = vi.fn();

    const html = renderToStaticMarkup(
      <MobileNavigationProvider
        getTopWorkspaceId={() => null}
        onOpenArtifactPreview={vi.fn()}
        onOpenLocalFilePreview={vi.fn()}
        onOpenWorkspace={vi.fn()}
        onOpenWorkflowRun={vi.fn()}
        onOpenWorkflowTemplate={vi.fn()}
        onOpenButler={vi.fn()}
        onOpenBrowser={onOpenBrowser}
        onOpenTask={vi.fn()}
      >
        <MobileTaskDetailSheet
          taskId="tsk_1"
          onClose={onClose}
          onOpenWorkspace={vi.fn()}
          onOpenSession={vi.fn()}
          onOpenArtifact={vi.fn()}
        />
      </MobileNavigationProvider>,
    );

    expect(html).toContain('关联产物 (1)');
    expect(html).toContain('Architecture Spec');
    expect(captured.markdownProps?.onOpenExternalUrl).toBeTypeOf('function');

    captured.markdownProps?.onOpenUrl?.('https://example.com');
    expect(onClose).not.toHaveBeenCalled();
    expect(captured.externalUrls).toEqual(['https://example.com']);

    captured.markdownProps?.onOpenUrl?.('http://localhost:5173/app');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenBrowser).toHaveBeenCalledWith('ws_1', 'http://localhost:5173/app');
  });
});
