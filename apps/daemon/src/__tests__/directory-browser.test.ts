import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { BrowseDirectoriesResponseSchema } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';

describe('Controlled Host Directory Browser', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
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
});
