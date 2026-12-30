import type { BrowseDirectoriesResponse } from '@izzy/shared';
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

import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  clearDirectoryBrowseCache,
  MobileDirectoryBrowserSheet,
  resolveMobileDirectoryBrowseState,
} from '../MobileDirectoryBrowserSheet';

const initialState = useWorkbenchStore.getState();

function makeBrowseRes(currentPath: string, rootPath = '/Users/dev'): BrowseDirectoriesResponse {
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
    entries: [],
    truncated: false,
  };
}

afterEach(() => {
  clearDirectoryBrowseCache();
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileDirectoryBrowserSheet', () => {
  it('renders loading state instead of flashing empty message, reserves layout height, and disables confirm', () => {
    const html = renderToStaticMarkup(
      <MobileDirectoryBrowserSheet
        open
        onClose={vi.fn()}
        onSelectExistingDirectory={vi.fn()}
        onSelectScratch={vi.fn()}
        onSelectHostPath={vi.fn()}
      />,
    );

    expect(html).toContain('读取中...');
    expect(html).not.toContain('无子目录');
    expect(html).toContain('h-6 shrink-0');
    expect(html).toContain('h-[44dvh]');
    expect(html).toContain('min-h-[240px]');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>选择当前目录<\/button>/);
  });

  it('prevents confirming a stale directory while an uncached subfolder request is in flight', () => {
    const rootRes = makeBrowseRes('/Users/dev');
    const subRes = makeBrowseRes('/Users/dev/project-b');
    const rootFetched = { key: '__root__::', data: rootRes };
    const subFetched = { key: '/Users/dev/project-b::', data: subRes };

    // Initial loading
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: undefined,
        trimmedQuery: '',
        fetched: null,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: null, confirmPath: null });

    // Root loaded
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: undefined,
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: rootRes, confirmPath: '/Users/dev' });

    // Navigating into uncached subfolder: display keeps previous result, confirm is disabled
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: rootRes, confirmPath: null });

    // Navigating into cached subfolder: immediately displays & confirms cached subfolder
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: '',
        fetched: rootFetched,
        cachedForCurrent: subRes,
      }),
    ).toEqual({ displayResult: subRes, confirmPath: '/Users/dev/project-b' });

    // Filtering within the same directory keeps confirmPath valid
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: '/Users/dev/project-b',
        trimmedQuery: 'foo',
        fetched: subFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: subRes, confirmPath: '/Users/dev/project-b' });

    // Navigating back to root breadcrumb (explicit root path matches cached root)
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: '/Users/dev',
        trimmedQuery: '',
        fetched: subFetched,
        cachedForCurrent: rootRes,
      }),
    ).toEqual({ displayResult: rootRes, confirmPath: '/Users/dev' });

    // Navigating back to root without cache while subfolder response is still in fetched
    expect(
      resolveMobileDirectoryBrowseState({
        currentPath: undefined,
        trimmedQuery: '',
        fetched: subFetched,
        cachedForCurrent: null,
      }),
    ).toEqual({ displayResult: subRes, confirmPath: null });
  });
});
