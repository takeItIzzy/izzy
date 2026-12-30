import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DirtyFileEntry,
  DirtyFileStatus,
  DirectoryKind,
  WorktreeDirtySummary,
} from '@izzy/shared';

const execFileAsync = promisify(execFile);

export interface InspectedDirectory {
  readonly path: string;
  readonly name: string;
  readonly kind: DirectoryKind;
  readonly repoRoot?: string;
  readonly defaultRef?: string;
}

export async function runGitRaw(
  args: readonly string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<string> {
  const { stdout } = await execFileAsync('git', [...args], {
    cwd,
    maxBuffer: 8 * 1024 * 1024,
    ...(signal ? { signal } : {}),
  });
  return stdout;
}

export async function runGit(
  args: readonly string[],
  cwd: string,
  signal?: AbortSignal,
): Promise<string> {
  return (await runGitRaw(args, cwd, signal)).trim();
}

async function tryGit(args: readonly string[], cwd: string): Promise<string | null> {
  try {
    return await runGit(args, cwd);
  } catch {
    return null;
  }
}

export async function resolveDefaultRef(repoRoot: string): Promise<string> {
  const originSym = await tryGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], repoRoot);
  if (originSym) return originSym;

  for (const candidate of ['main', 'master']) {
    const exists = await tryGit(
      ['rev-parse', '--verify', '--quiet', `refs/heads/${candidate}`],
      repoRoot,
    );
    if (exists) return candidate;
  }

  const currentBranch = await tryGit(['symbolic-ref', '--short', 'HEAD'], repoRoot);
  if (currentBranch) return currentBranch;

  return 'HEAD';
}

export async function inspectDirectory(rawPath: string): Promise<InspectedDirectory> {
  const realPath = await fs.realpath(rawPath);
  const stat = await fs.stat(realPath);
  if (!stat.isDirectory()) {
    throw new Error(`Path is not a directory: ${rawPath}`);
  }

  const name = path.basename(realPath) || 'workspace';
  const topLevel = await tryGit(['rev-parse', '--show-toplevel'], realPath);
  if (!topLevel) {
    return { path: realPath, name, kind: 'dir' };
  }

  const repoRoot = await fs.realpath(topLevel);
  const defaultRef = await resolveDefaultRef(repoRoot);
  return {
    path: realPath,
    name,
    kind: 'git',
    repoRoot,
    defaultRef,
  };
}

export async function getHeadCommit(cwd: string): Promise<string | undefined> {
  const sha = await tryGit(['rev-parse', '--verify', 'HEAD'], cwd);
  return sha || undefined;
}

export async function commitExists(repoRoot: string, commitSha: string): Promise<boolean> {
  const out = await tryGit(['cat-file', '-t', `${commitSha}^{commit}`], repoRoot);
  return out === 'commit';
}

export async function addDetachedWorktree(
  repoRoot: string,
  targetPath: string,
  ref: string,
  signal?: AbortSignal,
): Promise<string | undefined> {
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await runGit(['worktree', 'add', '--detach', targetPath, ref], repoRoot, signal);
  return getHeadCommit(targetPath);
}

export async function pruneWorktrees(repoRoot: string): Promise<void> {
  await tryGit(['worktree', 'prune', '--expire', 'now'], repoRoot);
}

export async function removeWorktree(
  repoRoot: string,
  targetPath: string,
  force: boolean,
): Promise<void> {
  const exists = await fs
    .stat(targetPath)
    .then(() => true)
    .catch(() => false);

  if (exists) {
    try {
      const args = force ? ['worktree', 'remove', '--force', targetPath] : ['worktree', 'remove', targetPath];
      await runGit(args, repoRoot);
    } catch (err) {
      if (!force) throw err;
      await fs.rm(targetPath, { recursive: true, force: true });
    }
  }
  await pruneWorktrees(repoRoot);
}

function mapPorcelainStatus(xy: string): DirtyFileStatus {
  if (xy === '??') return 'untracked';
  if (xy.includes('R')) return 'renamed';
  if (xy.includes('D')) return 'deleted';
  if (xy.includes('A')) return 'added';
  return 'modified';
}

export interface DirtySummaryOptions {
  readonly repoRoot?: string;
  readonly defaultRef?: string;
}

async function resolveMainWorktreeHead(
  worktreePath: string,
  repoRoot?: string,
): Promise<string | null> {
  if (repoRoot) {
    const sha = await tryGit(
      ['--no-optional-locks', 'rev-parse', '--verify', 'HEAD^{commit}'],
      repoRoot,
    );
    if (sha) return sha;
  }

  const listOut = await tryGit(
    ['--no-optional-locks', 'worktree', 'list', '--porcelain'],
    worktreePath,
  );
  if (!listOut) return null;
  const firstStanza = listOut.split('\n\n')[0] ?? '';
  for (const line of firstStanza.split('\n')) {
    if (line.startsWith('HEAD ')) {
      return line.slice(5).trim() || null;
    }
  }
  return null;
}

async function collectLandedTargetCommits(
  worktreePath: string,
  headSha: string | null,
  opts?: DirtySummaryOptions,
): Promise<string[]> {
  const unique = new Set<string>();
  const addSha = (sha: string | null) => {
    if (sha && sha !== headSha) {
      unique.add(sha);
    }
  };

  addSha(await resolveMainWorktreeHead(worktreePath, opts?.repoRoot));

  const refs = new Set<string>(['refs/heads/main', 'refs/heads/master', 'refs/remotes/origin/HEAD']);
  if (opts?.defaultRef) {
    refs.add(opts.defaultRef);
    if (opts.defaultRef.startsWith('origin/')) {
      refs.add(`refs/heads/${opts.defaultRef.slice('origin/'.length)}`);
    }
  }

  for (const ref of refs) {
    const sha = await tryGit(
      ['--no-optional-locks', 'rev-parse', '--verify', `${ref}^{commit}`],
      worktreePath,
    );
    addSha(sha);
  }
  return [...unique];
}

async function isTreeAlreadyLanded(worktreePath: string, targetSha: string): Promise<boolean> {
  const mergedTree = await tryGit(
    ['--no-optional-locks', 'merge-tree', '--write-tree', '--no-messages', targetSha, 'HEAD'],
    worktreePath,
  );
  if (!mergedTree) return false;
  const firstLine = mergedTree.split('\n')[0]?.trim();
  if (!firstLine) return false;
  const targetTree = await tryGit(
    ['--no-optional-locks', 'rev-parse', '--verify', `${targetSha}^{tree}`],
    worktreePath,
  );
  return Boolean(targetTree && firstLine === targetTree);
}

async function countUnreferencedCommits(
  worktreePath: string,
  opts?: DirtySummaryOptions,
): Promise<number> {
  // Fast path: when HEAD is directly referenced by any branch, tag, or remote, 0 commits are unreferenced.
  const directRef = await tryGit(
    ['--no-optional-locks', 'for-each-ref', '--points-at=HEAD', '--count=1', 'refs/heads', 'refs/tags', 'refs/remotes'],
    worktreePath,
  );
  if (directRef) {
    return 0;
  }

  const unrefOut = await tryGit(
    ['--no-optional-locks', 'rev-list', 'HEAD', '--not', '--branches', '--tags', '--remotes'],
    worktreePath,
  );
  const unrefShas = unrefOut
    ? unrefOut
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  if (unrefShas.length === 0) {
    return 0;
  }

  const headSha = (await getHeadCommit(worktreePath)) ?? null;
  const targetShas = await collectLandedTargetCommits(worktreePath, headSha, opts);
  if (targetShas.length === 0) {
    return unrefShas.length;
  }

  const remaining = new Set(unrefShas);
  for (const targetSha of targetShas) {
    const cherryOut = await tryGit(
      ['--no-optional-locks', 'cherry', targetSha, 'HEAD'],
      worktreePath,
    );
    if (!cherryOut) continue;
    for (const line of cherryOut.split('\n')) {
      if (line.startsWith('- ')) {
        remaining.delete(line.slice(2).trim());
      }
    }
    if (remaining.size === 0) {
      return 0;
    }
  }

  for (const targetSha of targetShas) {
    if (await isTreeAlreadyLanded(worktreePath, targetSha)) {
      return 0;
    }
  }

  return remaining.size;
}

export async function getDirtySummary(
  worktreePath: string,
  opts?: DirtySummaryOptions,
): Promise<WorktreeDirtySummary> {
  const [rawStatus, unreferencedCommits, headCommitSha] = await Promise.all([
    runGitRaw(['--no-optional-locks', 'status', '--porcelain=v1', '-z', '-uall'], worktreePath),
    countUnreferencedCommits(worktreePath, opts),
    getHeadCommit(worktreePath),
  ]);

  const tokens = rawStatus.split('\0').filter((t) => t.length > 0);
  const dirtyFiles: DirtyFileEntry[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.length < 4) continue;
    const xy = token.slice(0, 2);
    const filePath = token.slice(3);
    dirtyFiles.push({
      path: filePath,
      status: mapPorcelainStatus(xy),
    });
    if (xy.includes('R') || xy.includes('C')) {
      i += 1;
    }
  }

  return {
    isDirty: dirtyFiles.length > 0 || unreferencedCommits > 0,
    dirtyFiles,
    unreferencedCommits,
    headCommitSha,
  };
}

export interface WorktreeDiffStat {
  readonly additions: number;
  readonly deletions: number;
}

async function countTextFileLines(absPath: string): Promise<number> {
  const stat = await fs.lstat(absPath).catch(() => null);
  if (!stat || !stat.isFile() || stat.size === 0) return 0;

  const buf = await fs.readFile(absPath).catch(() => null);
  if (!buf || buf.length === 0) return 0;

  if (buf.subarray(0, Math.min(buf.length, 8000)).includes(0)) {
    return 0;
  }

  let count = 0;
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x0a) count++;
  }
  if (buf[buf.length - 1] !== 0x0a) {
    count++;
  }
  return count;
}

async function resolveDiffBaseCommit(worktreePath: string, baseRef?: string): Promise<string | null> {
  if (baseRef) {
    const mergeBase = await tryGit(['--no-optional-locks', 'merge-base', baseRef, 'HEAD'], worktreePath);
    if (mergeBase) return mergeBase;

    const directRef = await tryGit(
      ['--no-optional-locks', 'rev-parse', '--verify', `${baseRef}^{commit}`],
      worktreePath,
    );
    if (directRef) return directRef;
  }

  return tryGit(['--no-optional-locks', 'rev-parse', '--verify', 'HEAD'], worktreePath);
}

export async function getWorktreeDiffStat(
  worktreePath: string,
  baseRef?: string,
): Promise<WorktreeDiffStat> {
  const baseCommit = await resolveDiffBaseCommit(worktreePath, baseRef);
  if (!baseCommit) {
    return { additions: 0, deletions: 0 };
  }

  const [numstatRaw, untrackedRaw] = await Promise.all([
    runGitRaw(['--no-optional-locks', 'diff', '--no-ext-diff', '--numstat', baseCommit], worktreePath),
    runGitRaw(['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '-z'], worktreePath),
  ]);

  let additions = 0;
  let deletions = 0;

  for (const line of numstatRaw.split('\n')) {
    if (!line) continue;
    const [addStr, delStr] = line.split('\t');
    if (!addStr || !delStr || addStr === '-' || delStr === '-') continue;
    const add = Number.parseInt(addStr, 10);
    const del = Number.parseInt(delStr, 10);
    if (Number.isFinite(add)) additions += add;
    if (Number.isFinite(del)) deletions += del;
  }

  const untrackedFiles = untrackedRaw.split('\0').filter((p) => p.length > 0);
  for (const rel of untrackedFiles) {
    additions += await countTextFileLines(path.join(worktreePath, rel));
  }

  return { additions, deletions };
}
