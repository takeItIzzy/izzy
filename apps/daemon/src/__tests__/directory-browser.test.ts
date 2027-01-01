import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BrowseDirectoriesResponseSchema } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { AppError } from '../http/errors';
import { DirectoryBrowserService, MAC_TCC_PROTECTED_HOME_DIRS } from '../mobile/directoryBrowserService';

describe('Controlled Host Directory Browser', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    vi.restoreAllMocks();
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('lists subdirectories with git/children/added metadata and filters sensitive dirs', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browse-'));
    const root = path.join(tmp, 'home');
    const outside = path.join(tmp, 'outside');
    tempDirs.push(tmp);

    await fs.mkdir(path.join(root, 'alpha', '.git'), { recursive: true });
    await fs.mkdir(path.join(root, 'alpha', 'nested'), { recursive: true });
    await fs.mkdir(path.join(root, 'beta'), { recursive: true });
    await fs.mkdir(path.join(root, '.ssh'), { recursive: true });
    await fs.mkdir(path.join(root, 'Library'), { recursive: true });
    await fs.mkdir(path.join(root, 'node_modules'), { recursive: true });
    await fs.mkdir(path.join(root, '.hidden'), { recursive: true });
    await fs.mkdir(outside, { recursive: true });
    await fs.symlink(outside, path.join(root, 'escape-link'));

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok', browseRoot: root });
    const container = createDaemonContainer(config);
    containers.push(container);

    const realAlpha = await fs.realpath(path.join(root, 'alpha'));
    container.directoryRepo.insert({
      id: 'dir_alpha',
      name: 'alpha',
      path: realAlpha,
      kind: 'git',
      collapsed: false,
      createdAt: Date.now(),
    });

    const authHeaders = { authorization: 'Bearer tok' };
    const res = await container.app.request('http://127.0.0.1/api/directories/browse', {
      headers: authHeaders,
    });
    expect(res.status).toBe(200);
    const data = BrowseDirectoriesResponseSchema.parse(await res.json());
    expect(data.entries.map((e) => e.name)).toEqual(['alpha', 'beta']);
    expect(data.entries[0]).toMatchObject({
      name: 'alpha',
      isGitRepo: true,
      hasChildren: true,
      alreadyAdded: true,
    });
    expect(data.entries[1]).toMatchObject({
      name: 'beta',
      isGitRepo: false,
      hasChildren: false,
      alreadyAdded: false,
    });
    expect(data.parentPath).toBeNull();

    // Keyword filter and limit truncation
    const qRes = await container.app.request('http://127.0.0.1/api/directories/browse?q=be', {
      headers: authHeaders,
    });
    expect(BrowseDirectoriesResponseSchema.parse(await qRes.json()).entries.map((e) => e.name)).toEqual(['beta']);

    const limitRes = await container.app.request('http://127.0.0.1/api/directories/browse?limit=1', {
      headers: authHeaders,
    });
    const limitData = BrowseDirectoriesResponseSchema.parse(await limitRes.json());
    expect(limitData.entries).toHaveLength(1);
    expect(limitData.truncated).toBe(true);

    // Block traversal, symlink escape, and direct access to sensitive dirs
    for (const badPath of [outside, path.join(root, '..', 'outside'), path.join(root, '.ssh'), path.join(root, 'escape-link')]) {
      const blocked = await container.app.request(
        `http://127.0.0.1/api/directories/browse?path=${encodeURIComponent(badPath)}`,
        { headers: authHeaders },
      );
      expect(blocked.status).toBe(403);
    }
  });

  it('skips internal probing for macOS TCC protected home directories and symlinks pointing to them', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browse-tcc-'));
    const root = path.join(tmp, 'home');
    tempDirs.push(tmp);

    const protectedNames = ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures'];
    expect(new Set(protectedNames.map((n) => n.toLowerCase()))).toEqual(MAC_TCC_PROTECTED_HOME_DIRS);

    for (const dirName of protectedNames) {
      await fs.mkdir(path.join(root, dirName), { recursive: true });
    }
    // Put .git inside Documents to prove it is NOT probed on darwin
    await fs.mkdir(path.join(root, 'Documents', '.git'), { recursive: true });
    // Regular dirs + nested same-named Documents dir + symlink back to ~/Documents
    await fs.mkdir(path.join(root, 'projects', '.git'), { recursive: true });
    await fs.mkdir(path.join(root, 'projects', 'nested'), { recursive: true });
    await fs.mkdir(path.join(root, 'projects', 'Documents', '.git'), { recursive: true });
    await fs.mkdir(path.join(root, 'empty'), { recursive: true });
    const realDocuments = await fs.realpath(path.join(root, 'Documents'));
    await fs.symlink(realDocuments, path.join(root, 'projects', 'docs-link'));

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok', browseRoot: root });
    const container = createDaemonContainer(config);
    containers.push(container);
    container.directoryRepo.insert({
      id: 'dir_docs',
      name: 'Documents',
      path: realDocuments,
      kind: 'dir',
      collapsed: false,
      createdAt: Date.now(),
    });

    const realHome = await fs.realpath(root);
    const protectedRealPaths = protectedNames.map((name) => path.join(realHome, name));
    const isInsideProtected = (target: unknown): boolean => {
      if (typeof target !== 'string') return false;
      return protectedRealPaths.some((dir) => target === dir || target.startsWith(dir + path.sep));
    };

    const lstatSpy = vi.spyOn(fs, 'lstat');
    const opendirSpy = vi.spyOn(fs, 'opendir');

    const darwinService = new DirectoryBrowserService(root, container.directoryRepo, {
      platform: 'darwin',
      homeDir: root,
    });

    lstatSpy.mockClear();
    opendirSpy.mockClear();
    const homeRes = await darwinService.browse({});
    const byName = new Map(homeRes.entries.map((e) => [e.name, e]));

    for (const dirName of protectedNames) {
      expect(byName.get(dirName)).toMatchObject({
        name: dirName,
        path: path.join(realHome, dirName),
        isGitRepo: false,
        hasChildren: true,
        alreadyAdded: dirName === 'Documents',
      });
    }
    expect(byName.get('projects')).toMatchObject({
      name: 'projects',
      isGitRepo: true,
      hasChildren: true,
    });
    expect(byName.get('empty')).toMatchObject({
      name: 'empty',
      isGitRepo: false,
      hasChildren: false,
    });

    expect(lstatSpy.mock.calls.some(([p]) => isInsideProtected(p))).toBe(false);
    expect(opendirSpy.mock.calls.some(([p]) => isInsideProtected(p))).toBe(false);

    // Symlink to ~/Documents is skipped, while nested ~/projects/Documents is probed normally
    lstatSpy.mockClear();
    opendirSpy.mockClear();
    const projectsRes = await darwinService.browse({ path: path.join(root, 'projects') });
    const projectsByName = new Map(projectsRes.entries.map((e) => [e.name, e]));

    expect(projectsByName.get('docs-link')).toMatchObject({
      name: 'docs-link',
      path: realDocuments,
      isGitRepo: false,
      hasChildren: true,
      alreadyAdded: true,
    });
    expect(projectsByName.get('Documents')).toMatchObject({
      name: 'Documents',
      isGitRepo: true,
      hasChildren: false,
    });
    expect(lstatSpy.mock.calls.some(([p]) => isInsideProtected(p))).toBe(false);
    expect(opendirSpy.mock.calls.some(([p]) => isInsideProtected(p))).toBe(false);
  });

  it('probes home subdirectories normally on non-macOS platforms', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browse-linux-'));
    const root = path.join(tmp, 'home');
    tempDirs.push(tmp);

    await fs.mkdir(path.join(root, 'Documents', '.git'), { recursive: true });
    await fs.mkdir(path.join(root, 'Downloads'), { recursive: true });

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok', browseRoot: root });
    const container = createDaemonContainer(config);
    containers.push(container);

    const linuxService = new DirectoryBrowserService(root, container.directoryRepo, {
      platform: 'linux',
      homeDir: root,
    });
    const res = await linuxService.browse({});
    const byName = new Map(res.entries.map((e) => [e.name, e]));

    expect(byName.get('Documents')).toMatchObject({ isGitRepo: true, hasChildren: false });
    expect(byName.get('Downloads')).toMatchObject({ isGitRepo: false, hasChildren: false });
  });

  it('returns 403 FORBIDDEN when reading a directory fails with EPERM or EACCES', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browse-perm-'));
    const root = path.join(tmp, 'home');
    const target = path.join(root, 'Documents');
    tempDirs.push(tmp);

    await fs.mkdir(target, { recursive: true });

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok', browseRoot: root });
    const container = createDaemonContainer(config);
    containers.push(container);

    const service = new DirectoryBrowserService(root, container.directoryRepo, {
      platform: 'darwin',
      homeDir: root,
    });
    const authHeaders = { authorization: 'Bearer tok' };

    for (const code of ['EPERM', 'EACCES'] as const) {
      const err = Object.assign(new Error(`${code}: operation not permitted`), { code });
      const readdirSpy = vi.spyOn(fs, 'readdir').mockRejectedValueOnce(err);

      await expect(service.browse({ path: target })).rejects.toMatchObject({
        name: AppError.name,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Directory access denied by system permissions',
      });

      readdirSpy.mockRejectedValueOnce(err);
      const httpRes = await container.app.request(
        `http://127.0.0.1/api/directories/browse?path=${encodeURIComponent(target)}`,
        { headers: authHeaders },
      );
      expect(httpRes.status).toBe(403);
      expect(await httpRes.json()).toEqual({
        error: {
          code: 'FORBIDDEN',
          message: 'Directory access denied by system permissions',
        },
      });
      readdirSpy.mockRestore();
    }
  });

  it('returns 403 FORBIDDEN when fs.realpath fails with EPERM or EACCES inside browse root', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browse-realpath-perm-'));
    const root = path.join(tmp, 'home');
    const target = path.join(root, 'Documents', 'project');
    tempDirs.push(tmp);

    await fs.mkdir(root, { recursive: true });

    const config = loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok', browseRoot: root });
    const container = createDaemonContainer(config);
    containers.push(container);

    const service = new DirectoryBrowserService(root, container.directoryRepo, {
      platform: 'darwin',
      homeDir: root,
    });
    const authHeaders = { authorization: 'Bearer tok' };

    const realRoot = await fs.realpath(root);
    const realpathOrig = fs.realpath.bind(fs);

    for (const code of ['EPERM', 'EACCES'] as const) {
      const err = Object.assign(new Error(`${code}: operation not permitted`), { code });
      const realpathSpy = vi.spyOn(fs, 'realpath').mockImplementation(async (p, opts) => {
        if (p === target) throw err;
        if (p === path.resolve(root)) return realRoot;
        return realpathOrig(p, opts);
      });

      await expect(service.browse({ path: target })).rejects.toMatchObject({
        name: AppError.name,
        status: 403,
        code: 'FORBIDDEN',
        message: 'Directory access denied by system permissions',
      });

      const httpRes = await container.app.request(
        `http://127.0.0.1/api/directories/browse?path=${encodeURIComponent(target)}`,
        { headers: authHeaders },
      );
      expect(httpRes.status).toBe(403);
      expect(await httpRes.json()).toEqual({
        error: {
          code: 'FORBIDDEN',
          message: 'Directory access denied by system permissions',
        },
      });
      realpathSpy.mockRestore();
    }
  });
});
