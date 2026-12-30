import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta } from '@izzy/shared';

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

import { TaskArtifactList } from '../TaskArtifactList';
import type { ProjectedTaskArtifact } from '../taskSelectors';

function makeArtifact(id: string, kind: ArtifactMeta['kind'], title: string): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    turnId: 'turn_1',
    kind,
    title,
    sourcePath: title,
    mimeType:
      kind === 'markdown'
        ? 'text/markdown'
        : kind === 'html'
          ? 'text/html'
          : kind === 'image'
            ? 'image/png'
            : 'video/mp4',
    sizeBytes: 256,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 200,
  };
}

describe('TaskArtifactList', () => {
  it('renders empty message when there are no projected artifacts', () => {
    const html = renderToStaticMarkup(
      <TaskArtifactList
        projectedArtifacts={[]}
        linkedWorkspaceCount={1}
        isVisible
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('产物');
    expect(html).toContain('暂无产物');
    expect(html).not.toContain('data-task-artifact-row');
  });

  it('renders container-query responsive visual cards and hides workspace footer for single workspace', () => {
    const items: ProjectedTaskArtifact[] = [
      { artifact: makeArtifact('a1', 'markdown', 'report.md'), workspaceTitle: 'Workspace Alpha' },
      { artifact: makeArtifact('a2', 'image', 'chart.png'), workspaceTitle: 'Workspace Alpha' },
      { artifact: makeArtifact('a3', 'video', 'demo.mp4'), workspaceTitle: 'Workspace Alpha' },
    ];

    const html = renderToStaticMarkup(
      <TaskArtifactList
        projectedArtifacts={items}
        linkedWorkspaceCount={1}
        isVisible
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('@container');
    expect(html).toContain('@[300px]:grid-cols-2');
    expect(html).toContain('@[580px]:grid-cols-3');
    expect(html).toContain('data-task-artifact-row="a1"');
    expect(html).toContain('data-task-artifact-row="a2"');
    expect(html).toContain('data-task-artifact-row="a3"');
    expect(html).toContain('role="button"');
    expect(html).toContain('aria-label="report.md"');
    expect(html).toContain('report.md');
    expect(html).toContain('chart.png');
    expect(html).toContain('demo.mp4');
    expect(html).not.toContain('Workspace Alpha');
  });

  it('shows workspace title footer when linked to multiple workspaces', () => {
    const items: ProjectedTaskArtifact[] = [
      { artifact: makeArtifact('a1', 'html', 'index.html'), workspaceTitle: 'Workspace Alpha' },
      { artifact: makeArtifact('a2', 'image', 'preview.png'), workspaceTitle: 'Workspace Beta' },
    ];

    const html = renderToStaticMarkup(
      <TaskArtifactList
        projectedArtifacts={items}
        linkedWorkspaceCount={2}
        isVisible
        onOpenArtifact={() => {}}
      />,
    );

    expect(html).toContain('Workspace Alpha');
    expect(html).toContain('Workspace Beta');
  });
});
