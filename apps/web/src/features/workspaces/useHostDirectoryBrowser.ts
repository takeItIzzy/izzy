import { useCallback, useEffect, useRef, useState } from 'react';
import type { BrowseDirectoriesResponse } from '@izzy/shared';
import { mobileApi } from '@/api/mobileApi';
import { notifyToast } from '@/components/patterns/notifyToast';

const ROOT_CACHE_KEY = '__root__';
const MAX_BROWSE_CACHE_ENTRIES = 20;
const browseResultCache = new Map<string, BrowseDirectoriesResponse>();

function writeBrowseCache(key: string, res: BrowseDirectoriesResponse): void {
  if (browseResultCache.has(key)) {
    browseResultCache.delete(key);
  }
  browseResultCache.set(key, res);
  while (browseResultCache.size > MAX_BROWSE_CACHE_ENTRIES) {
    const oldestKey = browseResultCache.keys().next().value;
    if (oldestKey === undefined) break;
    browseResultCache.delete(oldestKey);
  }
}

export function clearDirectoryBrowseCache(): void {
  browseResultCache.clear();
}

export function resolveHostDirectoryBrowseState(opts: {
  readonly currentPath: string | undefined;
  readonly trimmedQuery: string;
  readonly fetched: {
    readonly key: string;
    readonly data: BrowseDirectoriesResponse;
  } | null;
  readonly cachedForCurrent: BrowseDirectoriesResponse | null;
}): {
  readonly displayResult: BrowseDirectoriesResponse | null;
  readonly confirmPath: string | null;
} {
  const requestKey = `${opts.currentPath ?? ROOT_CACHE_KEY}::${opts.trimmedQuery}`;
  const exact = opts.fetched?.key === requestKey ? opts.fetched.data : null;
  const fetchedMatchesPath =
    opts.fetched !== null &&
    (opts.currentPath === undefined
      ? opts.fetched.data.currentPath === opts.fetched.data.rootPath
      : opts.fetched.data.currentPath === opts.currentPath)
      ? opts.fetched.data
      : null;
  const syncedForPath = exact ?? opts.cachedForCurrent ?? fetchedMatchesPath;
  return {
    displayResult: syncedForPath ?? opts.fetched?.data ?? null,
    confirmPath: syncedForPath?.currentPath ?? null,
  };
}

export function useHostDirectoryBrowser({ open }: { readonly open: boolean }) {
  const [currentPath, setCurrentPath] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [fetched, setFetched] = useState<{
    readonly key: string;
    readonly data: BrowseDirectoriesResponse;
  } | null>(null);
  const lastSyncedPathRef = useRef<string | undefined>(undefined);

  const trimmedQuery = query.trim();
  const requestKey = `${currentPath ?? ROOT_CACHE_KEY}::${trimmedQuery}`;
  const cachedForCurrent = !trimmedQuery
    ? (browseResultCache.get(currentPath ?? ROOT_CACHE_KEY) ?? null)
    : null;
  const { displayResult, confirmPath } = resolveHostDirectoryBrowseState({
    currentPath,
    trimmedQuery,
    fetched,
    cachedForCurrent,
  });

  useEffect(() => {
    if (confirmPath !== null) {
      lastSyncedPathRef.current = confirmPath;
    }
  }, [confirmPath]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const run = () => {
      void mobileApi
        .browseDirectories({
          ...(currentPath ? { path: currentPath } : {}),
          ...(trimmedQuery ? { q: trimmedQuery } : {}),
          limit: 100,
        })
        .then((res) => {
          if (!trimmedQuery) {
            writeBrowseCache(currentPath ?? ROOT_CACHE_KEY, res);
            if (currentPath === undefined) {
              writeBrowseCache(res.currentPath, res);
            }
          }
          if (active) {
            lastSyncedPathRef.current = res.currentPath;
            setFetched({ key: requestKey, data: res });
          }
        })
        .catch((err) => {
          if (!active) return;
          notifyToast('error', err instanceof Error ? err.message : '读取宿主机目录失败');
          if (!trimmedQuery && currentPath !== undefined) {
            const fallbackPath = lastSyncedPathRef.current;
            if (fallbackPath !== undefined) {
              setCurrentPath((prev) =>
                prev === currentPath && prev !== fallbackPath ? fallbackPath : prev,
              );
            }
          }
        });
    };
    if (!trimmedQuery) {
      run();
      return () => {
        active = false;
      };
    }
    const timer = window.setTimeout(run, 180);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open, currentPath, trimmedQuery, requestKey]);

  const navigateTo = useCallback((nextPath: string | undefined) => {
    setCurrentPath(nextPath);
    setQuery('');
  }, []);

  return {
    currentPath,
    query,
    setQuery,
    displayResult,
    confirmPath,
    navigateTo,
  };
}
