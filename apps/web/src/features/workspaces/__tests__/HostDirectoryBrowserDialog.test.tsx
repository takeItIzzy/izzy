import type { ReactNode } from 'react';
import type { BrowseDirectoriesResponse } from '@izzy/shared';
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

import { HostDirectoryBrowserDialog } from '../HostDirectoryBrowserDialog';
import * as hostBrowserHook from '../useHostDirectoryBrowser';

function makeBrowseRes(
  currentPath: string,
  entries: BrowseDirectoriesResponse['entries'] = [],
  rootPath = '/Users/dev',
): BrowseDirectoriesResponse {
  return {
    rootPath,
    currentPath,
    parentPath: currentPath === rootPath ? null : rootPath,
    breadcrumbs:
      currentPath === rootPath
        ? [{ name: 'dev', path: rootPath }]
        : [
            { name: 'dev', path: rootPath },
            { name: currentPath.split('/').pop() ?? 'dir', path: currentPath },
          ],
    entries,
    truncated: false,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  hostBrowserHook.clearDirectoryBrowseCache();
});

describe('HostDirectoryBrowserDialog', () => {
  it('prevents confirming a stale directory while an uncached subfolder request is in flight', () => {
    const rootRes = makeBrowseRes('/Users/dev');
    const subRes = makeBrowseRes('/Users/dev/project-b');
    const rootFetched = { key: '__root__::', data: rootRes };
    const subFetched = { key: '/Users/dev/project-b::', data: subRes };

    expect(
      hostBrowserHook.resolveHostDirectoryBrowseState({
        currentPath: undefined,
        trimmedQuery: '',
        fetched: null,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: null, confirmPath: null });

    expect(
      hostBrowserHook.resolveHostDirectoryBrowseState({
        currentPath: undefined,
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: rootRes, confirmPath: '/Users/dev' });

    expect(
      hostBrowserHook.resolveHostDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: rootRes, confirmPath: null });

    expect(
      hostBrowserHook.resolveHostDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: subRes,
      }),
    ).toEqual({ displayResult: subRes, confirmPath: '/Users/dev/project-b' });

    expect(
      hostBrowserHook.resolveHostDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: 'foo',
        fetched: subFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: subRes, confirmPath: '/Users/dev/project-b' });
  });

  it('renders loading state, title, search input, and disabled confirm button without cache', () => {
    const html = renderToStaticMarkup(
      <HostDirectoryBrowserDialog open onClose={vi.fn()} onSelectPath={vi.fn()} />,
    );

    expect(html).toContain('选择宿主机目录');
    expect(html).toContain('placeholder="筛选目录"');
    expect(html).toContain('读取中...');
    expect(html).not.toContain('无子目录');
    expect(html).toMatch(/disabled=""[^>]*>选择当前目录/);
  });

  it('renders host directory entries and enables confirm when populated', () => {
    const res = makeBrowseRes('/Users/dev', [
      {
        name: 'my-repo',
        path: '/Users/dev/my-repo',
        isGitRepo: true,
        hasChildren: true,
        alreadyAdded: true,
      },
      {
        name: 'notes',
        path: '/Users/dev/notes',
        isGitRepo: false,
        hasChildren: false,
        alreadyAdded: false,
      },
    ]);
    vi.spyOn(hostBrowserHook, 'useHostDirectoryBrowser').mockReturnValue({
      currentPath: '/Users/dev',
      query: '',
      setQuery: vi.fn(),
      displayResult: res,
      confirmPath: res.currentPath,
      navigateTo: vi.fn(),
    });

    const html = renderToStaticMarkup(
      <HostDirectoryBrowserDialog open onClose={vi.fn()} onSelectPath={vi.fn()} />,
    );

    expect(html).toContain('my-repo');
    expect(html).toContain('notes');
    expect(html).toContain('/Users/dev');
    expect(html).not.toMatch(/disabled=""[^>]*>选择当前目录/);
  });
});
