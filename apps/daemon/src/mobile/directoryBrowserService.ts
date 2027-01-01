import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DirectoryBreadcrumb, DirectoryBrowseEntry } from '@izzy/shared';
import type { DirectoryRepo } from '../db/repos/directoryRepo';
import { AppError } from '../http/errors';

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 200;
const STAT_CONCURRENCY = 8;

const SENSITIVE_DIR_NAMES = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.kube',
  '.docker',
  '.codex',
  '.izzy',
  '.trash',
  'library',
  'node_modules',
  '.git',
]);

export const MAC_TCC_PROTECTED_HOME_DIRS: ReadonlySet<string> = new Set([
  'desktop',
  'documents',
  'downloads',
  'movies',
  'music',
  'pictures',
]);

export interface DirectoryBrowserOptions {
  readonly platform?: NodeJS.Platform;
  readonly homeDir?: string;
}

function isPermissionError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return code === 'EACCES' || code === 'EPERM';
}

function isBlockedDirName(name: string, queryLower: string): boolean {
  const lower = name.toLowerCase();
  if (SENSITIVE_DIR_NAMES.has(lower)) return true;
  if (name.startsWith('.') && (!queryLower || !lower.includes(queryLower))) {
    return true;
  }
  return false;
}

async function isGitRepoDir(dirPath: string): Promise<boolean> {
  try {
    await fs.lstat(path.join(dirPath, '.git'));
    return true;
  } catch {
    return false;
  }
}

async function hasVisibleChildDir(dirPath: string): Promise<boolean> {
  let handle;
  try {
    handle = await fs.opendir(dirPath);
    for await (const entry of handle) {
      if (entry.isDirectory() && !isBlockedDirName(entry.name, '')) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => {});
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await fn(items[idx]!);
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function buildBreadcrumbs(realRoot: string, realCurrent: string): DirectoryBreadcrumb[] {
  const rootName = path.basename(realRoot) || realRoot;
  const crumbs: DirectoryBreadcrumb[] = [{ name: rootName, path: realRoot }];
  const rel = path.relative(realRoot, realCurrent);
  if (!rel) return crumbs;
  let acc = realRoot;
  for (const segment of rel.split(path.sep).filter(Boolean)) {
    acc = path.join(acc, segment);
    crumbs.push({ name: segment, path: acc });
  }
  return crumbs;
}

export class DirectoryBrowserService {
  private readonly platform: NodeJS.Platform;
  private readonly homeDir: string;
  private realRootPromise: Promise<string> | null = null;
  private realHomePromise: Promise<string> | null = null;

  constructor(
    private readonly browseRoot: string,
    private readonly directoryRepo: DirectoryRepo,
    options: DirectoryBrowserOptions = {},
  ) {
    this.platform = options.platform ?? process.platform;
    this.homeDir = options.homeDir ?? os.homedir();
  }

  private getRealRoot(): Promise<string> {
    if (!this.realRootPromise) {
      this.realRootPromise = fs.realpath(path.resolve(this.browseRoot));
    }
    return this.realRootPromise;
  }

  private getRealHome(): Promise<string> {
    if (!this.realHomePromise) {
      const resolved = path.resolve(this.homeDir);
      this.realHomePromise = fs.realpath(resolved).catch(() => resolved);
    }
    return this.realHomePromise;
  }

  private isMacTccProtectedDir(realEntryPath: string, realHome: string | null): boolean {
    return (
      this.platform === 'darwin' &&
      realHome !== null &&
      path.dirname(realEntryPath) === realHome &&
      MAC_TCC_PROTECTED_HOME_DIRS.has(path.basename(realEntryPath).toLowerCase())
    );
  }

  private assertContained(realRoot: string, realCandidate: string): void {
    if (realCandidate !== realRoot && !realCandidate.startsWith(realRoot + path.sep)) {
      throw new AppError(403, 'FORBIDDEN', 'Directory path is outside allowed browse root');
    }
    const rel = path.relative(realRoot, realCandidate);
    if (rel) {
      for (const segment of rel.split(path.sep)) {
        if (SENSITIVE_DIR_NAMES.has(segment.toLowerCase())) {
          throw new AppError(403, 'FORBIDDEN', 'Access to sensitive directory is denied');
        }
      }
    }
  }

  async browse(opts: {
    readonly path?: string;
    readonly q?: string;
    readonly limit?: number;
  }): Promise<{
    readonly rootPath: string;
    readonly currentPath: string;
    readonly parentPath: string | null;
    readonly breadcrumbs: DirectoryBreadcrumb[];
    readonly entries: DirectoryBrowseEntry[];
    readonly truncated: boolean;
  }> {
    const realRoot = await this.getRealRoot();
    const rawTarget = opts.path?.trim() ? path.resolve(opts.path.trim()) : realRoot;

    // Fast lexical check before hitting filesystem when target looks relative/outside root
    if (rawTarget !== realRoot && !rawTarget.startsWith(path.resolve(this.browseRoot) + path.sep) && !rawTarget.startsWith(realRoot + path.sep)) {
      // Still verify via realpath only if symlinked root aliases apply
      let resolved: string;
      try {
        resolved = await fs.realpath(rawTarget);
      } catch {
        throw new AppError(403, 'FORBIDDEN', 'Directory path is outside allowed browse root');
      }
      this.assertContained(realRoot, resolved);
    }

    let realCurrent: string;
    try {
      realCurrent = await fs.realpath(rawTarget);
    } catch (err) {
      if (isPermissionError(err)) {
        throw new AppError(403, 'FORBIDDEN', 'Directory access denied by system permissions');
      }
      throw new AppError(404, 'NOT_FOUND', `Directory not found: ${rawTarget}`);
    }
    this.assertContained(realRoot, realCurrent);

    let stat;
    try {
      stat = await fs.stat(realCurrent);
    } catch (err) {
      if (isPermissionError(err)) {
        throw new AppError(403, 'FORBIDDEN', 'Directory access denied by system permissions');
      }
      throw new AppError(404, 'NOT_FOUND', `Directory not accessible: ${realCurrent}`);
    }
    if (!stat.isDirectory()) {
      throw new AppError(400, 'VALIDATION_ERROR', 'Target path is not a directory');
    }

    const queryLower = (opts.q ?? '').trim().toLowerCase();
    const limit = Math.max(1, Math.min(MAX_LIMIT, opts.limit ?? DEFAULT_LIMIT));
    const addedPaths = new Set(this.directoryRepo.listAll().map((d) => d.path));

    let dirents;
    try {
      dirents = await fs.readdir(realCurrent, { withFileTypes: true });
    } catch (err) {
      if (isPermissionError(err)) {
        throw new AppError(403, 'FORBIDDEN', 'Directory access denied by system permissions');
      }
      throw err;
    }
    const filtered: Array<{ readonly name: string; readonly fullPath: string }> = [];

    for (const dirent of dirents) {
      if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;
      if (isBlockedDirName(dirent.name, queryLower)) continue;
      if (queryLower && !dirent.name.toLowerCase().includes(queryLower)) continue;
      filtered.push({ name: dirent.name, fullPath: path.join(realCurrent, dirent.name) });
    }

    filtered.sort((a, b) => a.name.localeCompare(b.name));

    const validEntries: Array<{ readonly name: string; readonly realPath: string }> = [];
    for (const candidate of filtered) {
      try {
        const realPath = await fs.realpath(candidate.fullPath);
        if (realPath !== realRoot && !realPath.startsWith(realRoot + path.sep)) {
          continue;
        }
        const entryStat = await fs.stat(realPath);
        if (!entryStat.isDirectory()) continue;
        validEntries.push({ name: candidate.name, realPath });
      } catch {
        // Ignore broken symlinks or unreadable entries
      }
      if (validEntries.length >= limit + 1) break;
    }

    const truncated = validEntries.length > limit;
    const sliced = truncated ? validEntries.slice(0, limit) : validEntries;

    const realHome = this.platform === 'darwin' ? await this.getRealHome() : null;
    const entries = await mapWithConcurrency(sliced, STAT_CONCURRENCY, async (item) => {
      if (this.isMacTccProtectedDir(item.realPath, realHome)) {
        return {
          name: item.name,
          path: item.realPath,
          isGitRepo: false,
          hasChildren: true,
          alreadyAdded: addedPaths.has(item.realPath),
        };
      }
      const [isGitRepo, hasChildren] = await Promise.all([
        isGitRepoDir(item.realPath),
        hasVisibleChildDir(item.realPath),
      ]);
      return {
        name: item.name,
        path: item.realPath,
        isGitRepo,
        hasChildren,
        alreadyAdded: addedPaths.has(item.realPath),
      };
    });

    const parentPath = realCurrent === realRoot ? null : path.dirname(realCurrent);
    return {
      rootPath: realRoot,
      currentPath: realCurrent,
      parentPath: parentPath && parentPath.startsWith(realRoot) ? parentPath : null,
      breadcrumbs: buildBreadcrumbs(realRoot, realCurrent),
      entries,
      truncated,
    };
  }
}
