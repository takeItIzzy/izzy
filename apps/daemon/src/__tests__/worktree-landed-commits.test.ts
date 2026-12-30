import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { getDirtySummary, runGit } from '../worktree/gitCli';

async function initGitRepo(repoDir: string): Promise<void> {
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'dev@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy Dev'], repoDir);
  await fs.writeFile(path.join(repoDir, 'app.txt'), 'line1\nline2\nline3\n', 'utf8');
  await runGit(['add', 'app.txt'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
}

async function apiPost(container: DaemonContainer, token: string, urlPath: string, body: unknown) {
  const res = await container.app.request(
    new Request(`http://127.0.0.1${urlPath}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

describe('Worktree landed-commit detection (cherry-pick, rebase, squash merge)', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupWorktree() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-landed-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);
    const token = 'tok-landed';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'home'), token }),
    );
    cleanups.push(() => container.close());

    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    const ensured = await container.worktreeService.ensureActiveWorktree(workspace);
    const wtPath = ensured.workspace.worktreePath!;
    return { container, token, repoDir, workspace: ensured.workspace, wtPath };
  }

  it('treats detached commits cherry-picked onto unpushed local main (even after divergence) as clean and archivable', async () => {
    const { container, token, repoDir, workspace, wtPath } = await setupWorktree();

    // Advance main first so cherry-pick produces a different parent/SHA
    await fs.writeFile(path.join(repoDir, 'app.txt'), 'main-header\nline1\nline2\nline3\n', 'utf8');
    await runGit(['add', 'app.txt'], repoDir);
    await runGit(['commit', '-m', 'main header'], repoDir);

    // Create detached commit modifying a separate region of the same file
    await fs.writeFile(path.join(wtPath, 'app.txt'), 'line1\nline2\nline3\nwt-footer\n', 'utf8');
    await runGit(['add', 'app.txt'], wtPath);
    await runGit(['commit', '-m', 'wt footer'], wtPath);
    const detachedSha = await runGit(['rev-parse', 'HEAD'], wtPath);

    // Before landing: blocked
    const before = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(before.unreferencedCommits).toBe(1);
    expect(before.isDirty).toBe(true);

    // Cherry-pick onto local main (unpushed) and add another unrelated commit on main
    await runGit(['cherry-pick', detachedSha], repoDir);
    await fs.writeFile(path.join(repoDir, 'extra.txt'), 'extra\n', 'utf8');
    await runGit(['add', 'extra.txt'], repoDir);
    await runGit(['commit', '-m', 'extra on main'], repoDir);

    const after = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(after.unreferencedCommits).toBe(0);
    expect(after.isDirty).toBe(false);

    const archiveRes = await apiPost(container, token, `/api/workspaces/${workspace.id}/archive`, {});
    expect(archiveRes.status).toBe(200);
  });

  it('recognizes commits cherry-picked onto a non-default local branch checked out in repoRoot', async () => {
    const { repoDir, wtPath } = await setupWorktree();

    await runGit(['checkout', '-b', 'feature/handoff'], repoDir);
    await fs.writeFile(path.join(wtPath, 'feature.txt'), 'feature work\n', 'utf8');
    await runGit(['add', 'feature.txt'], wtPath);
    await runGit(['commit', '-m', 'feature work'], wtPath);
    const detachedSha = await runGit(['rev-parse', 'HEAD'], wtPath);

    await runGit(['cherry-pick', detachedSha], repoDir);

    const withRepoRoot = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(withRepoRoot.unreferencedCommits).toBe(0);
    expect(withRepoRoot.isDirty).toBe(false);

    // Also works via auto-detected main worktree HEAD from `git worktree list --porcelain`
    const autoDetected = await getDirtySummary(wtPath);
    expect(autoDetected.unreferencedCommits).toBe(0);
    expect(autoDetected.isDirty).toBe(false);
  });

  it('recognizes multiple detached commits squash-merged onto main via merge-tree check', async () => {
    const { container, token, repoDir, workspace, wtPath } = await setupWorktree();

    await fs.writeFile(path.join(wtPath, 'one.txt'), 'first\n', 'utf8');
    await runGit(['add', 'one.txt'], wtPath);
    await runGit(['commit', '-m', 'commit one'], wtPath);

    await fs.writeFile(path.join(wtPath, 'two.txt'), 'second\n', 'utf8');
    await runGit(['add', 'two.txt'], wtPath);
    await runGit(['commit', '-m', 'commit two'], wtPath);
    const detachedHead = await runGit(['rev-parse', 'HEAD'], wtPath);

    // Squash merge onto main (patch-ids differ from individual commits)
    await runGit(['merge', '--squash', detachedHead], repoDir);
    await runGit(['commit', '-m', 'squash wt work'], repoDir);

    const summary = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(summary.unreferencedCommits).toBe(0);
    expect(summary.isDirty).toBe(false);

    const archiveRes = await apiPost(container, token, `/api/workspaces/${workspace.id}/archive`, {});
    expect(archiveRes.status).toBe(200);
  });

  it('still blocks when only part of the detached commits were cherry-picked', async () => {
    const { container, token, repoDir, workspace, wtPath } = await setupWorktree();

    await fs.writeFile(path.join(wtPath, 'a.txt'), 'a\n', 'utf8');
    await runGit(['add', 'a.txt'], wtPath);
    await runGit(['commit', '-m', 'commit a'], wtPath);
    const shaA = await runGit(['rev-parse', 'HEAD'], wtPath);

    await fs.writeFile(path.join(wtPath, 'b.txt'), 'b\n', 'utf8');
    await runGit(['add', 'b.txt'], wtPath);
    await runGit(['commit', '-m', 'commit b'], wtPath);

    await runGit(['cherry-pick', shaA], repoDir);

    const summary = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(summary.unreferencedCommits).toBe(1);
    expect(summary.isDirty).toBe(true);

    const archiveRes = await apiPost(container, token, `/api/workspaces/${workspace.id}/archive`, {});
    expect(archiveRes.status).toBe(409);
    const err = archiveRes.json.error as { code: string; details: { unreferencedCommits: number } };
    expect(err.code).toBe('WORKTREE_ARCHIVE_DIRTY');
    expect(err.details.unreferencedCommits).toBe(1);
  });

  it('still blocks for uncommitted files even after all detached commits have landed', async () => {
    const { container, token, repoDir, workspace, wtPath } = await setupWorktree();

    await fs.writeFile(path.join(wtPath, 'done.txt'), 'done\n', 'utf8');
    await runGit(['add', 'done.txt'], wtPath);
    await runGit(['commit', '-m', 'done'], wtPath);
    const detachedSha = await runGit(['rev-parse', 'HEAD'], wtPath);

    // Unlanded commit blocks archive
    const unlanded = await apiPost(container, token, `/api/workspaces/${workspace.id}/archive`, {});
    expect(unlanded.status).toBe(409);

    // Land commit on main, then add uncommitted file
    await runGit(['cherry-pick', detachedSha], repoDir);
    await fs.writeFile(path.join(wtPath, 'wip.txt'), 'unsaved\n', 'utf8');

    const summary = await getDirtySummary(wtPath, { repoRoot: repoDir, defaultRef: 'main' });
    expect(summary.unreferencedCommits).toBe(0);
    expect(summary.dirtyFiles).toEqual([{ path: 'wip.txt', status: 'untracked' }]);
    expect(summary.isDirty).toBe(true);

    const blocked = await apiPost(container, token, `/api/workspaces/${workspace.id}/archive`, {});
    expect(blocked.status).toBe(409);
    const err = blocked.json.error as { code: string; details: { unreferencedCommits: number } };
    expect(err.code).toBe('WORKTREE_ARCHIVE_DIRTY');
    expect(err.details.unreferencedCommits).toBe(0);
  });
});
