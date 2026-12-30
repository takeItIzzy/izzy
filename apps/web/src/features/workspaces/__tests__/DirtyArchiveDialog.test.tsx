import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DirtyArchiveConflictDetails, Workspace } from '@izzy/shared';

vi.mock('radix-ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('radix-ui')>();
  const PassthroughPortal = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return {
    ...actual,
    AlertDialog: { ...actual.AlertDialog, Portal: PassthroughPortal },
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

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { DirtyArchiveDialog } from '../DirtyArchiveDialog';

const initialState = useWorkbenchStore.getState();

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws_dirty_1',
    directoryId: null,
    primarySessionId: 'ses_1',
    activeSessionId: 'ses_1',
    title: '现在移动端“最新产物”左右滑可以切换产物，但...',
    kind: 'git',
    status: 'active',
    sourcePath: '/repo',
    worktreeState: 'active',
    dirtyFilesCount: 0,
    unreferencedCommits: 1,
    lastUsedAt: 100,
    createdAt: 100,
    ...overrides,
  };
}

function setConflictState(conflict: DirtyArchiveConflictDetails | null, workspace?: Workspace) {
  const ws = workspace ?? makeWorkspace();
  useWorkbenchStore.setState({
    dirtyArchiveConflict: conflict,
    workspacesById: { [ws.id]: ws },
    archivingWorkspaceIds: {},
  });
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('DirtyArchiveDialog', () => {
  it('renders unreferenced commits without an empty dirty files container', () => {
    setConflictState({
      workspaceId: 'ws_dirty_1',
      dirtyFiles: [],
      unreferencedCommits: 1,
    });

    const html = renderToStaticMarkup(<DirtyArchiveDialog />);

    expect(html).toContain('Worktree 存在未提交改动');
    expect(html).toContain('现在移动端“最新产物”左右滑可以切换产物，但...');
    expect(html).toContain('data-testid="dirty-archive-commits"');
    expect(html).toContain('包含 ');
    expect(html).toContain('>1<');
    expect(html).toContain(' 个离头未挂载提交');
    expect(html).not.toContain('data-testid="dirty-archive-files"');

    const commitsTag = html.match(/<div[^>]*data-testid="dirty-archive-commits"[^>]*>/)?.[0] ?? '';
    expect(commitsTag).not.toContain('border-b');

    expect(html).toContain('丢弃并归档');
    expect(html).toContain('data-variant="destructive"');
    expect(html).not.toContain('data-variant="warning"');
  });

  it('renders dirty files with split paths and semantic status codes when no unreferenced commits exist', () => {
    setConflictState({
      workspaceId: 'ws_dirty_1',
      unreferencedCommits: 0,
      dirtyFiles: [
        { path: 'apps/web/src/App.tsx', status: 'modified' },
        { path: 'apps/web/src/new.ts', status: 'added' },
        { path: 'apps/web/src/old.ts', status: 'deleted' },
        { path: 'apps/web/src/moved.ts', status: 'renamed' },
        { path: 'README.md', status: 'untracked' },
      ],
    });

    const html = renderToStaticMarkup(<DirtyArchiveDialog />);

    expect(html).not.toContain('data-testid="dirty-archive-commits"');
    expect(html).toContain('data-testid="dirty-archive-files"');

    expect(html).toContain('>App.tsx<');
    expect(html).toContain('>apps/web/src<');
    expect(html).toContain('>README.md<');

    expect(html).toMatch(/aria-label="modified"[^>]*>M</);
    expect(html).toMatch(/aria-label="added"[^>]*>A</);
    expect(html).toMatch(/aria-label="deleted"[^>]*>D</);
    expect(html).toMatch(/aria-label="renamed"[^>]*>R</);
    expect(html).toMatch(/aria-label="untracked"[^>]*>U</);
  });

  it('renders both commits row (with divider) and dirty files list when both exist', () => {
    setConflictState({
      workspaceId: 'ws_dirty_1',
      unreferencedCommits: 2,
      dirtyFiles: [{ path: 'src/index.ts', status: 'modified' }],
    });

    const html = renderToStaticMarkup(<DirtyArchiveDialog />);

    expect(html).toContain('data-testid="dirty-archive-commits"');
    expect(html).toContain('data-testid="dirty-archive-files"');

    const commitsTag = html.match(/<div[^>]*data-testid="dirty-archive-commits"[^>]*>/)?.[0] ?? '';
    expect(commitsTag).toContain('border-b');
  });

  it('renders only workspace identity row without dangling border when conflict has no entries', () => {
    setConflictState({
      workspaceId: 'ws_dirty_1',
      unreferencedCommits: 0,
      dirtyFiles: [],
    });

    const html = renderToStaticMarkup(<DirtyArchiveDialog />);

    expect(html).toContain('data-testid="dirty-archive-summary"');
    expect(html).not.toContain('data-testid="dirty-archive-commits"');
    expect(html).not.toContain('data-testid="dirty-archive-files"');
    expect(html).not.toContain('border-b border-border/65');
  });

  it('does not render open dialog content when conflict is null', () => {
    setConflictState(null);

    const html = renderToStaticMarkup(<DirtyArchiveDialog />);

    expect(html).not.toContain('Worktree 存在未提交改动');
    expect(html).not.toContain('data-testid="dirty-archive-summary"');
  });
});
