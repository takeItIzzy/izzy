import type { Workspace } from '@izzy/shared';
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

import { clearWorktreeDiffStatCache, writeDiffStatCache } from '@/features/chat/WorktreeDiffBadge';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileWorkspaceMoreSheet } from '../MobileWorkspaceMoreSheet';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(id: string, overrides: Partial<Workspace> = {}): Workspace {
  return {
    id,
    directoryId: 'dir_1',
    primarySessionId: `ses_${id}`,
    activeSessionId: `ses_${id}`,
    title: `WS ${id}`,
    kind: 'git',
    status: 'active',
    sourcePath: `/tmp/${id}`,
    repoRoot: `/tmp/${id}`,
    defaultRef: 'main',
    worktreePath: `/tmp/wt/${id}`,
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 0,
    lastUsedAt: 100,
    createdAt: 100,
    ...overrides,
  };
}

afterEach(() => {
  clearWorktreeDiffStatCache();
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileWorkspaceMoreSheet', () => {
  it('renders cached diff stat synchronously when available and does not leak across workspaces', () => {
    const wsA = makeWorkspace('ws_a');
    const wsB = makeWorkspace('ws_b');
    writeDiffStatCache('ws_a', { available: true, additions: 12, deletions: 3 });

    useWorkbenchStore.setState({
      workspacesById: { ws_a: wsA, ws_b: wsB },
    });

    const htmlA = renderToStaticMarkup(
      <MobileWorkspaceMoreSheet
        open
        workspaceId="ws_a"
        activeSessionId="ses_a"
        onClose={vi.fn()}
      />,
    );
    expect(htmlA).toContain('Diff');
    expect(htmlA).toContain('+12');
    expect(htmlA).toContain('-3');

    const htmlB = renderToStaticMarkup(
      <MobileWorkspaceMoreSheet
        open
        workspaceId="ws_b"
        activeSessionId="ses_b"
        onClose={vi.fn()}
      />,
    );
    expect(htmlB).not.toContain('+12');
    expect(htmlB).not.toContain('Diff');
  });

  it('omits diff card when unavailable or workspace is non-git or archived', () => {
    const wsUnavailable = makeWorkspace('ws_unavail');
    const wsScratch = makeWorkspace('ws_scratch', { kind: 'scratch', worktreeState: 'none' });
    const wsArchived = makeWorkspace('ws_arch', { status: 'archived', worktreeState: 'cleaned' });
    writeDiffStatCache('ws_unavail', { available: false, additions: 4, deletions: 1 });
    writeDiffStatCache('ws_scratch', { available: true, additions: 4, deletions: 1 });
    writeDiffStatCache('ws_arch', { available: true, additions: 4, deletions: 1 });

    useWorkbenchStore.setState({
      workspacesById: {
        ws_unavail: wsUnavailable,
        ws_scratch: wsScratch,
        ws_arch: wsArchived,
      },
    });

    for (const id of ['ws_unavail', 'ws_scratch', 'ws_arch']) {
      const html = renderToStaticMarkup(
        <MobileWorkspaceMoreSheet
          open
          workspaceId={id}
          activeSessionId="ses_x"
          onClose={vi.fn()}
        />,
      );
      expect(html).not.toContain('Diff');
    }
  });
});
