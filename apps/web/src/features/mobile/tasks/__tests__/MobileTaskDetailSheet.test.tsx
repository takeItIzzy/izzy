import type { ArtifactMeta, BootstrapResponse, Task, Workspace } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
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

import { INITIAL_ENTITIES_STATE, reduceBootstrap } from '@/store/entitiesSlice';
import { hydrateTasksState } from '@/store/taskStoreSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileTaskDetailSheet } from '../MobileTaskDetailSheet';

const initialState = useWorkbenchStore.getState();

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileTaskDetailSheet', () => {
  it('renders linked artifacts synchronously on initial open when hydrated from bootstrap', () => {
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
      description: '',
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

    const html = renderToStaticMarkup(
      <MobileTaskDetailSheet
        taskId="tsk_1"
        onClose={vi.fn()}
        onOpenWorkspace={vi.fn()}
        onOpenSession={vi.fn()}
        onOpenArtifact={vi.fn()}
      />,
    );

    expect(html).toContain('关联产物 (1)');
    expect(html).toContain('Architecture Spec');
  });
});
