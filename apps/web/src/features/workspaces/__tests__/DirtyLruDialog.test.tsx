import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('radix-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('radix-ui')>();
  const PassthroughPortal = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    Dialog: { ...actual.Dialog, Portal: PassthroughPortal },
  };
});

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

import { useWorkbenchStore, type PendingDirtyLruPrompt } from '@/store/useWorkbenchStore';
import { DirtyLruDialog } from '../DirtyLruDialog';

const initialState = useWorkbenchStore.getState();

function setPendingState(pending: PendingDirtyLruPrompt | null) {
  useWorkbenchStore.setState({
    pendingDirtyLru: pending,
    maxWorktrees: 15,
  });
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('DirtyLruDialog', () => {
  it('renders candidates with split file and commit counts and destructive action chips', () => {
    setPendingState({
      action: { kind: 'unarchive', workspaceId: 'ws_archived' },
      details: {
        maxWorktrees: 15,
        dirtyCandidates: [
          {
            workspaceId: 'ws_c1',
            title: '仅离头提交的工作区',
            lastUsedAt: 100,
            dirtyFiles: [],
            unreferencedCommits: 1,
          },
          {
            workspaceId: 'ws_c2',
            title: '既有文件又有提交的工作区',
            lastUsedAt: 200,
            dirtyFiles: [
              { path: 'src/a.ts', status: 'modified' },
              { path: 'src/b.ts', status: 'modified' },
            ],
            unreferencedCommits: 1,
          },
          {
            workspaceId: 'ws_c3',
            title: '仅未提交文件的工作区',
            lastUsedAt: 300,
            dirtyFiles: [{ path: 'src/c.ts', status: 'modified' }],
            unreferencedCommits: 0,
          },
        ],
      },
    });

    const html = renderToStaticMarkup(<DirtyLruDialog />);

    expect(html).toContain('Worktree 已达 15 个上限');
    expect(html).toContain(
      '所有活跃 Worktree 均存在未提交改动或离头未挂载提交，请选择一个进行清理。',
    );
    expect(html).toContain('data-testid="dirty-lru-candidates"');
    expect(html).toContain('仅离头提交的工作区');
    expect(html).toContain('既有文件又有提交的工作区');
    expect(html).toContain('仅未提交文件的工作区');

    expect(html).not.toContain('0 文件');
    expect(html).not.toContain('0 提交');
    expect(html.match(/data-testid="dirty-lru-file-count"/g)).toHaveLength(2);
    expect(html.match(/data-testid="dirty-lru-commit-count"/g)).toHaveLength(2);
    expect(html).toContain('2 文件');
    expect(html).toContain('1 文件');
    expect(html).toContain('1 提交');

    expect(html).toContain('bg-destructive-soft');
    expect(html).toContain('text-destructive');
    expect(html).not.toContain('text-warning"');
  });

  it('omits candidate card when dirtyCandidates is empty', () => {
    setPendingState({
      action: { kind: 'unarchive', workspaceId: 'ws_archived' },
      details: {
        maxWorktrees: 15,
        dirtyCandidates: [],
      },
    });

    const html = renderToStaticMarkup(<DirtyLruDialog />);

    expect(html).toContain('Worktree 已达 15 个上限');
    expect(html).not.toContain('data-testid="dirty-lru-candidates"');
  });

  it('does not render open dialog content when pendingDirtyLru is null', () => {
    setPendingState(null);

    const html = renderToStaticMarkup(<DirtyLruDialog />);

    expect(html).not.toContain('Worktree 已达 15 个上限');
    expect(html).not.toContain('data-testid="dirty-lru-candidates"');
  });
});
