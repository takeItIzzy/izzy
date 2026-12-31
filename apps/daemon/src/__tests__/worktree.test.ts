import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DirtyLruConflictDetails, ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';
import { getDirtySummary, runGit } from '../worktree/gitCli';

async function initTempGitRepo(baseDir: string, name = 'repo'): Promise<string> {
  const repoDir = path.join(baseDir, name);
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'test@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy Test'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createStubCodex(delayMs = 5): ProviderAdapter {
  const model: ModelDescriptor = {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT-6.3-Astra',
    familyLabel: 'ChatGPT / Codex',
    thinkingOptions: [{ id: 'high', label: 'High' }],
    defaultThinking: 'high',
    supportsVision: false,
  };
  return {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [model],
    openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle, input, signal) {
      const q = createAsyncEventQueue<CanonicalProviderEvent>();
      const timer = setTimeout(() => {
        q.push({ type: 'assistant_delta', itemId: 'it_1', delta: `ok:${input.text}` });
        q.push({ type: 'turn_completed' });
        q.finish();
      }, delayMs);
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(timer);
          q.push({ type: 'turn_interrupted' });
          q.finish();
        },
        { once: true },
      );
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

describe('Worktree lifecycle, 15-cap LRU, dirty checks, and archive/restore', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function setupEnv(delayMs = 5): Promise<{ container: DaemonContainer; repoDir: string; token: string }> {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-wt-'));
    const repoDir = await initTempGitRepo(tmp, 'sample-repo');
    const token = 'tok-wt';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy-home'), token }),
      { adapters: { codex: createStubCodex(delayMs) } },
    );
    cleanups.push(() => container.close());
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    return { container, repoDir, token };
  }

  async function apiJson(
    container: DaemonContainer,
    token: string,
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown }> {
    const res = await container.app.request(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: await res.json() };
  }

  it('creates detached worktree lazily on first turn', async () => {
    const { container, repoDir, token } = await setupEnv();
    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace, session } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    expect(workspace.worktreeState).toBe('none');
    expect(workspace.worktreePath).toBeUndefined();

    const res = await apiJson(container, token, 'POST', `/api/sessions/${session.id}/turns`, {
      text: 'Inspect repo and initialize worktree',
    });
    expect(res.status).toBe(202);
    const turnBody = res.json as { workspace: { worktreeState: string; worktreePath: string; headCommitSha: string } };
    expect(turnBody.workspace.worktreeState).toBe('active');
    expect(turnBody.workspace.worktreePath).toBeTruthy();

    const symRef = await runGit(['symbolic-ref', '-q', 'HEAD'], turnBody.workspace.worktreePath).catch(
      () => 'DETACHED',
    );
    expect(symRef).toBe('DETACHED');
    await container.orchestrator.waitForIdle(session.id);
  });

  it('enforces 15-worktree global cap by evicting oldest clean LRU and skips running workspaces', async () => {
    const { container, repoDir } = await setupEnv(40);
    const dir = await container.directoryService.addDirectory(repoDir);

    const created: Array<{ wsId: string; sesId: string }> = [];
    for (let i = 0; i < 15; i++) {
      const { workspace, session } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
      await container.worktreeService.ensureActiveWorktree(workspace);
      container.workspaceRepo.updateLastUsed(workspace.id, 1_000 + i * 10);
      created.push({ wsId: workspace.id, sesId: session.id });
    }
    expect(container.workspaceRepo.countActiveWorktrees()).toBe(15);

    // Mark the oldest workspace as currently running so LRU skips it and picks the 2nd oldest
    container.sessionRepo.setStatus(created[0]!.sesId, 'running', Date.now());

    const ws16 = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    const res16 = await container.worktreeService.ensureActiveWorktree(ws16.workspace);
    expect(res16.evictedWorkspace?.id).toBe(created[1]!.wsId);
    expect(container.workspaceRepo.countActiveWorktrees()).toBe(15);
    expect(container.workspaceRepo.findById(created[0]!.wsId)?.worktreeState).toBe('active');
    expect(container.workspaceRepo.findById(created[1]!.wsId)?.worktreeState).toBe('evicted');

    // Re-activating an evicted workspace rebuilds its worktree cleanly
    container.sessionRepo.setStatus(created[0]!.sesId, 'idle', Date.now());
    const reactivated = await container.worktreeService.activateWorkspace(created[1]!.wsId);
    expect(reactivated.workspace.worktreeState).toBe('active');
    expect(reactivated.evictedWorkspace?.id).toBe(created[0]!.wsId);
    expect(container.workspaceRepo.countActiveWorktrees()).toBe(15);
  });

  it('blocks LRU eviction with 409 when all 15 worktrees are dirty and allows explicit forceEvictWorkspaceId', async () => {
    const { container, repoDir, token } = await setupEnv();
    const dir = await container.directoryService.addDirectory(repoDir);

    const wsIds: string[] = [];
    for (let i = 0; i < 15; i++) {
      const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
      const ensured = await container.worktreeService.ensureActiveWorktree(workspace);
      const wtPath = ensured.workspace.worktreePath!;
      if (i % 2 === 0) {
        await fs.writeFile(path.join(wtPath, `dirty_${i}.txt`), 'unsaved', 'utf8');
      } else {
        await fs.writeFile(path.join(wtPath, `commit_${i}.txt`), 'committed', 'utf8');
        await runGit(['add', '.'], wtPath);
        await runGit(['commit', '-m', `detached commit ${i}`], wtPath);
      }
      container.workspaceRepo.updateLastUsed(workspace.id, 1_000 + i * 10);
      wsIds.push(workspace.id);
    }

    const ws16 = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    const blocked = await apiJson(container, token, 'POST', `/api/sessions/${ws16.session.id}/turns`, {
      text: 'try running on 16th',
    });
    expect(blocked.status).toBe(409);
    const errBody = blocked.json as { error: { code: string; details: DirtyLruConflictDetails } };
    expect(errBody.error.code).toBe('WORKTREE_LRU_DIRTY_BLOCKED');
    expect(errBody.error.details.dirtyCandidates.length).toBe(15);

    const forced = await apiJson(container, token, 'POST', `/api/sessions/${ws16.session.id}/turns`, {
      text: 'force evict oldest',
      forceEvictWorkspaceId: wsIds[0],
    });
    expect(forced.status).toBe(202);
    expect(container.workspaceRepo.findById(wsIds[0]!)?.worktreeState).toBe('evicted');
    await container.orchestrator.waitForIdle(ws16.session.id);
  });

  it('rejects dirty archive unless forced, cleans worktree on archive, and restores at headCommitSha or defaultRef fallback', async () => {
    const { container, repoDir, token } = await setupEnv();
    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace, session } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });

    await apiJson(container, token, 'POST', `/api/sessions/${session.id}/turns`, {
      text: 'Create detached workspace',
    });
    await container.orchestrator.waitForIdle(session.id);
    const active = container.workspaceRepo.findById(workspace.id)!;
    const wtPath = active.worktreePath!;

    // 1. Uncommitted change blocks archive with 409 WORKTREE_ARCHIVE_DIRTY
    await fs.writeFile(path.join(wtPath, 'scratch.txt'), 'dirty file', 'utf8');
    const dirtyRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/archive`, {});
    expect(dirtyRes.status).toBe(409);
    expect((dirtyRes.json as { error: { code: string } }).error.code).toBe('WORKTREE_ARCHIVE_DIRTY');

    // 2. Commit detached change -> unreferenced commit also blocks non-forced archive
    await runGit(['add', 'scratch.txt'], wtPath);
    await runGit(['commit', '-m', 'detached work'], wtPath);
    const unrefRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/archive`, {});
    expect(unrefRes.status).toBe(409);

    // 3. Forced archive succeeds, cleans worktree dir, records headCommitSha
    const cleanRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/archive`, {
      forceDiscardDirty: true,
    });
    expect(cleanRes.status).toBe(200);
    const archivedWs = (cleanRes.json as { workspace: { status: string; worktreeState: string; headCommitSha: string } }).workspace;
    expect(archivedWs.status).toBe('archived');
    expect(archivedWs.worktreeState).toBe('cleaned');
    expect(archivedWs.headCommitSha).toBeTruthy();
    await expect(fs.stat(wtPath)).rejects.toThrow();

    // 4. Unarchive restores synchronously at recorded headCommitSha (including scratch.txt)
    const unarchRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/unarchive`, {});
    expect(unarchRes.status).toBe(200);
    const restored = (unarchRes.json as { workspace: { status: string; worktreeState: string; worktreePath: string; headCommitSha: string }; fallbackWarning?: string });
    expect(restored.workspace.status).toBe('active');
    expect(restored.workspace.worktreeState).toBe('active');
    expect(restored.workspace.headCommitSha).toBe(archivedWs.headCommitSha);
    expect(restored.fallbackWarning).toBeUndefined();
    const restoredFile = await fs.readFile(path.join(restored.workspace.worktreePath, 'scratch.txt'), 'utf8');
    expect(restoredFile).toBe('dirty file');

    // 5. Archive again (forced since unreferenced commit still exists), prune dangling commit, and verify fallback to defaultRef
    const secondArchive = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/archive`, {
      forceDiscardDirty: true,
    });
    expect(secondArchive.status).toBe(200);
    await runGit(['reflog', 'expire', '--expire=now', '--all'], repoDir);
    await runGit(['gc', '--prune=now'], repoDir);

    const gcUnarchRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/unarchive`, {});
    expect(gcUnarchRes.status).toBe(200);
    const gcBody = gcUnarchRes.json as { workspace: { worktreeState: string; worktreePath: string }; fallbackWarning?: string };
    expect(gcBody.workspace.worktreeState).toBe('active');
    expect(gcBody.fallbackWarning).toBeTruthy();
    await expect(fs.stat(path.join(gcBody.workspace.worktreePath, 'scratch.txt'))).rejects.toThrow();
  });

  it('detaches clean worktree to trash synchronously, prunes git metadata, and flushes background deletion', async () => {
    const { container, repoDir, token } = await setupEnv();
    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace, session } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });

    await apiJson(container, token, 'POST', `/api/sessions/${session.id}/turns`, {
      text: 'Initialize clean worktree',
    });
    await container.orchestrator.waitForIdle(session.id);

    const active = container.workspaceRepo.findById(workspace.id)!;
    const wtPath = active.worktreePath!;

    const archiveRes = await apiJson(container, token, 'POST', `/api/workspaces/${workspace.id}/archive`, {});
    expect(archiveRes.status).toBe(200);
    await expect(fs.stat(wtPath)).rejects.toThrow();

    const worktreeList = await runGit(['worktree', 'list', '--porcelain'], repoDir);
    expect(worktreeList).not.toContain(wtPath);

    await container.worktreeService.flushPendingRemovals();
    const trashDir = path.join(container.config.worktreesDir, '.trash');
    const leftover = await fs.readdir(trashDir).catch(() => []);
    expect(leftover).toEqual([]);
  });

  it('sweeps orphaned directories left inside worktrees .trash directory', async () => {
    const { container } = await setupEnv();
    const orphanDir = path.join(container.config.worktreesDir, '.trash', 'ws_orphan-123');
    await fs.mkdir(orphanDir, { recursive: true });
    await fs.writeFile(path.join(orphanDir, 'stale.txt'), 'stale', 'utf8');

    await container.worktreeService.sweepTrash();

    await expect(fs.stat(orphanDir)).rejects.toThrow();
  });

  it('sweeps orphaned .trash directories containing nested .asar files', async () => {
    const { container } = await setupEnv();
    const orphanDir = path.join(container.config.worktreesDir, '.trash', 'ws_orphan-asar-123');
    const asarDir = path.join(
      orphanDir,
      'node_modules',
      '.pnpm',
      'electron@45.8.3',
      'node_modules',
      'electron',
      'dist',
      'Electron.app',
      'Contents',
      'Resources',
    );
    await fs.mkdir(asarDir, { recursive: true });
    await fs.writeFile(path.join(asarDir, 'default_app.asar'), 'asar-placeholder', 'utf8');

    await container.worktreeService.sweepTrash();

    await expect(fs.stat(orphanDir)).rejects.toThrow();
  });

  it('counts unreferenced commits accurately via direct-ref fast path and rev-list fallback', async () => {
    const { container, repoDir } = await setupEnv();
    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: dir.id });
    const ensured = await container.worktreeService.ensureActiveWorktree(workspace);
    const wtPath = ensured.workspace.worktreePath!;

    // Fast path: detached HEAD matches main
    const atMain = await getDirtySummary(wtPath);
    expect(atMain.unreferencedCommits).toBe(0);
    expect(atMain.isDirty).toBe(false);

    // Fallback path: main advances ahead of detached HEAD (still 0 unreferenced commits)
    await fs.writeFile(path.join(repoDir, 'main-advance.txt'), 'advance\n', 'utf8');
    await runGit(['add', 'main-advance.txt'], repoDir);
    await runGit(['commit', '-m', 'advance main'], repoDir);
    const behindMain = await getDirtySummary(wtPath);
    expect(behindMain.unreferencedCommits).toBe(0);
    expect(behindMain.isDirty).toBe(false);

    // Detached commit created in worktree: 1 unreferenced commit
    await fs.writeFile(path.join(wtPath, 'detached.txt'), 'work\n', 'utf8');
    await runGit(['add', 'detached.txt'], wtPath);
    await runGit(['commit', '-m', 'detached commit'], wtPath);
    const withDetached = await getDirtySummary(wtPath);
    expect(withDetached.unreferencedCommits).toBe(1);
    expect(withDetached.isDirty).toBe(true);
  });

  it('computes worktree diff stat against merge-base including committed, staged, unstaged, and untracked text files', async () => {
    const { container, repoDir, token } = await setupEnv();

    // Seed initial tracked file & gitignore rule before adding directory
    await fs.writeFile(path.join(repoDir, 'tracked.txt'), 'line1\nline2\nline3\n', 'utf8');
    await fs.writeFile(path.join(repoDir, '.gitignore'), '*.ignored\n', 'utf8');
    await runGit(['add', 'tracked.txt', '.gitignore'], repoDir);
    await runGit(['commit', '-m', 'seed tracked and gitignore'], repoDir);

    const gitDir = await container.directoryService.addDirectory(repoDir);
    const { workspace: gitWs } = container.workspaceService.createDraftWorkspace({
      directoryId: gitDir.id,
    });

    const plainParent = path.dirname(repoDir);
    const plainPath = path.join(plainParent, 'plain-dir');
    await fs.mkdir(plainPath, { recursive: true });
    const plainDir = await container.directoryService.addDirectory(plainPath);
    const { workspace: plainWs } = container.workspaceService.createDraftWorkspace({
      directoryId: plainDir.id,
    });

    // Draft (unactivated) and non-git workspaces -> available: false; missing -> 404
    const draftRes = await apiJson(container, token, 'GET', `/api/workspaces/${gitWs.id}/diff-stat`);
    expect(draftRes.status).toBe(200);
    expect(draftRes.json).toEqual({ available: false, additions: 0, deletions: 0 });

    const plainRes = await apiJson(container, token, 'GET', `/api/workspaces/${plainWs.id}/diff-stat`);
    expect(plainRes.status).toBe(200);
    expect(plainRes.json).toEqual({ available: false, additions: 0, deletions: 0 });

    const missingRes = await apiJson(container, token, 'GET', '/api/workspaces/ws_missing/diff-stat');
    expect(missingRes.status).toBe(404);

    // Activate git worktree -> clean -> available: true, +0 -0
    const ensured = await container.worktreeService.ensureActiveWorktree(gitWs);
    const wtPath = ensured.workspace.worktreePath!;
    const cleanRes = await apiJson(container, token, 'GET', `/api/workspaces/${gitWs.id}/diff-stat`);
    expect(cleanRes.status).toBe(200);
    expect(cleanRes.json).toEqual({ available: true, additions: 0, deletions: 0 });

    // Committed change in worktree: +2 lines in committed.txt
    await fs.writeFile(path.join(wtPath, 'committed.txt'), 'c1\nc2\n', 'utf8');
    await runGit(['add', 'committed.txt'], wtPath);
    await runGit(['commit', '-m', 'worktree commit'], wtPath);

    // Staged change: replace line2 in tracked.txt (+1 -1), then unstaged change: replace line3 (+1 -1) -> +2 -2 net
    await fs.writeFile(path.join(wtPath, 'tracked.txt'), 'line1\nline2_staged\nline3\n', 'utf8');
    await runGit(['add', 'tracked.txt'], wtPath);
    await fs.writeFile(path.join(wtPath, 'tracked.txt'), 'line1\nline2_staged\nline3_unstaged\n', 'utf8');

    // Untracked text files (with and without trailing newline), plus ignored & binary files
    await fs.writeFile(path.join(wtPath, 'new-trailing.txt'), 'a\nb\n', 'utf8'); // +2
    await fs.writeFile(path.join(wtPath, 'new-no-nl.txt'), 'single_line', 'utf8'); // +1
    await fs.writeFile(path.join(wtPath, 'skip.ignored'), '1\n2\n3\n', 'utf8'); // ignored
    await fs.writeFile(path.join(wtPath, 'bin.dat'), Buffer.from([0x41, 0x00, 0x42, 0x0a])); // binary -> 0

    // Expected totals: additions = 2 + 2 + 2 + 1 = 7, deletions = 2
    const dirtyRes = await apiJson(container, token, 'GET', `/api/workspaces/${gitWs.id}/diff-stat`);
    expect(dirtyRes.status).toBe(200);
    expect(dirtyRes.json).toEqual({ available: true, additions: 7, deletions: 2 });

    // Advance main in primary repo -> merge-base keeps worktree diff unaffected
    await fs.writeFile(path.join(repoDir, 'main-extra.txt'), 'm1\nm2\nm3\n', 'utf8');
    await runGit(['add', 'main-extra.txt'], repoDir);
    await runGit(['commit', '-m', 'advance main branch'], repoDir);

    const afterMainAdvanceRes = await apiJson(container, token, 'GET', `/api/workspaces/${gitWs.id}/diff-stat`);
    expect(afterMainAdvanceRes.status).toBe(200);
    expect(afterMainAdvanceRes.json).toEqual({ available: true, additions: 7, deletions: 2 });

    // Forced archive -> available: false
    const archivedRes = await apiJson(container, token, 'POST', `/api/workspaces/${gitWs.id}/archive`, {
      forceDiscardDirty: true,
    });
    expect(archivedRes.status).toBe(200);
    const afterArchiveRes = await apiJson(container, token, 'GET', `/api/workspaces/${gitWs.id}/diff-stat`);
    expect(afterArchiveRes.status).toBe(200);
    expect(afterArchiveRes.json).toEqual({ available: false, additions: 0, deletions: 0 });
  });
});
