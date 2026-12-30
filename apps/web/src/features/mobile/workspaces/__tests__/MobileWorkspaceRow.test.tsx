import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Workspace } from '@izzy/shared';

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

import { SwipeRevealGroup } from '@/components/patterns/SwipeRevealRow';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileWorkspaceRow } from '../MobileWorkspaceRow';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_mobile_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: '测试工作区',
    kind: 'scratch',
    status: 'active',
    sourcePath: '',
    worktreeState: 'none',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 1,
    createdAt: 1,
    ...overrides,
  };
}

const idleSummary = {
  info: { level: 'idle' as const, rank: 99, label: '' },
  targetSessionId: 'ses_1',
  targetWorkflowRunId: null,
  preview: '',
  sessionCount: 1,
};

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileWorkspaceRow', () => {
  it('wraps active non-provisioning workspaces in SwipeRevealRow with destructive-soft archive button', () => {
    const ws = makeWorkspace();
    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <MobileWorkspaceRow
          workspace={ws}
          summary={idleSummary}
          showTopBorder
          canArchive
          onOpen={vi.fn()}
        />
      </SwipeRevealGroup>,
    );

    expect(html).toContain('data-swipe-reveal-row="ws_mobile_1"');
    const backdropTag = html.match(/<div[^>]*data-swipe-overscroll-backdrop=""[^>]*>/)?.[0] ?? '';
    expect(backdropTag).toContain('bg-destructive-soft');
    const archiveTag =
      html.match(/<button[^>]*aria-label="归档工作区 测试工作区"[^>]*>/)?.[0] ?? '';
    expect(archiveTag).toContain('data-variant="destructive-soft"');
    expect(archiveTag).toContain('tabindex="-1"');
    expect(html).toContain('归档');
  });

  it('omits SwipeRevealRow and archive button for archived workspaces', () => {
    const ws = makeWorkspace({ status: 'archived' });
    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <MobileWorkspaceRow
          workspace={ws}
          summary={idleSummary}
          directoryLabel="临时项目"
          showTopBorder={false}
          canArchive={false}
          onOpen={vi.fn()}
        />
      </SwipeRevealGroup>,
    );

    expect(html).not.toContain('data-swipe-reveal-row');
    expect(html).not.toContain('归档工作区');
    expect(html).toContain('临时项目');
  });

  it('omits SwipeRevealRow and archive button when canArchive is false for provisioning rows', () => {
    const ws = makeWorkspace({ id: '__provisioning__' });
    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <MobileWorkspaceRow
          workspace={ws}
          summary={idleSummary}
          showTopBorder={false}
          canArchive={false}
          onOpen={vi.fn()}
        />
      </SwipeRevealGroup>,
    );

    expect(html).not.toContain('data-swipe-reveal-row');
    expect(html).not.toContain('归档工作区');
  });

  it('marks the archive button disabled and aria-busy while archiving is in flight', () => {
    const ws = makeWorkspace();
    useWorkbenchStore.setState({
      archivingWorkspaceIds: { [ws.id]: true },
    });

    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <MobileWorkspaceRow
          workspace={ws}
          summary={idleSummary}
          showTopBorder={false}
          canArchive
          onOpen={vi.fn()}
        />
      </SwipeRevealGroup>,
    );

    const archiveTag =
      html.match(/<button[^>]*aria-label="归档工作区 测试工作区"[^>]*>/)?.[0] ?? '';
    expect(archiveTag).toContain('disabled=""');
    expect(archiveTag).toContain('aria-busy="true"');
  });
});
