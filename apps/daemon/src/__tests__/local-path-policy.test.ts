import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildLocalPathPolicyConfig,
  cleanLocalPathInput,
  isRealPathAllowedInContainment,
  resolveLocalPath,
} from '../artifacts/localPathPolicy';

describe('localPathPolicy', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  async function makeFixture() {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-lpp-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    const homeDir = path.join(tmp, 'home');
    const izzyHome = path.join(homeDir, '.izzy');
    const artifactsDir = path.join(izzyHome, 'artifacts');
    const worktreeDir = path.join(izzyHome, 'worktrees', 'ws_1');
    const otherWorktreeDir = path.join(izzyHome, 'worktrees', 'ws_2');
    const mainRepo = path.join(homeDir, 'Projects', 'studio');
    const nestedProject = path.join(mainRepo, 'packages', 'video');
    const desktopDir = path.join(homeDir, 'Desktop', 'delivery');
    const sshDir = path.join(homeDir, '.ssh');
    const awsDir = path.join(homeDir, '.aws');
    const libraryDir = path.join(homeDir, 'Library', 'Keychains');
    const codexDir = path.join(homeDir, '.codex');
    const agyBrainDir = path.join(homeDir, '.gemini', 'antigravity-cli', 'brain');
    const claudeDir = path.join(homeDir, '.claude');
    const tempDir = path.join(tmp, 'sys-tmp');

    await Promise.all([
      fs.mkdir(worktreeDir, { recursive: true }),
      fs.mkdir(otherWorktreeDir, { recursive: true }),
      fs.mkdir(artifactsDir, { recursive: true }),
      fs.mkdir(nestedProject, { recursive: true }),
      fs.mkdir(desktopDir, { recursive: true }),
      fs.mkdir(sshDir, { recursive: true }),
      fs.mkdir(awsDir, { recursive: true }),
      fs.mkdir(libraryDir, { recursive: true }),
      fs.mkdir(codexDir, { recursive: true }),
      fs.mkdir(agyBrainDir, { recursive: true }),
      fs.mkdir(claudeDir, { recursive: true }),
      fs.mkdir(tempDir, { recursive: true }),
    ]);

    const realHome = await fs.realpath(homeDir);
    const realMainRepo = await fs.realpath(mainRepo);
    const realNestedProject = await fs.realpath(nestedProject);
    const realDesktopDir = await fs.realpath(desktopDir);
    const realWorktree = await fs.realpath(worktreeDir);
    const realTemp = await fs.realpath(tempDir);

    const config = await buildLocalPathPolicyConfig({
      workspaceRoot: worktreeDir,
      izzyHome,
      artifactsDir,
      workspaceId: 'ws_1',
      homeDir,
      tempRoots: [tempDir],
      knownProjectRoots: [mainRepo, nestedProject],
    });

    return {
      tmp,
      homeDir: realHome,
      izzyHome: await fs.realpath(izzyHome),
      worktreeDir: realWorktree,
      otherWorktreeDir: await fs.realpath(otherWorktreeDir),
      mainRepo: realMainRepo,
      nestedProject: realNestedProject,
      desktopDir: realDesktopDir,
      sshDir: await fs.realpath(sshDir),
      awsDir: await fs.realpath(awsDir),
      libraryDir: await fs.realpath(libraryDir),
      codexDir: await fs.realpath(codexDir),
      agyBrainDir: await fs.realpath(agyBrainDir),
      claudeDir: await fs.realpath(claudeDir),
      tempDir: realTemp,
      config,
    };
  }

  it('expands tilde and file:// inputs while rejecting other URI schemes and NUL bytes', () => {
    expect(cleanLocalPathInput('~/Desktop/a.mp4?t=1#L2', '/Users/alice')).toBe(
      '/Users/alice/Desktop/a.mp4',
    );
    expect(cleanLocalPathInput('~', '/Users/alice')).toBe('/Users/alice');
    expect(cleanLocalPathInput('file:///tmp/my%20file.html#top', '/Users/alice')).toBe(
      '/tmp/my file.html',
    );
    expect(cleanLocalPathInput('https://example.com/a.html', '/Users/alice')).toBeNull();
    expect(cleanLocalPathInput('/tmp/bad\0file', '/Users/alice')).toBeNull();
  });

  it('keeps relative paths strictly bound to liveWorkspaceRoot and handles inactive worktrees', async () => {
    const f = await makeFixture();
    const doc = path.join(f.worktreeDir, 'docs', 'note.md');
    const outsideTarget = path.join(f.mainRepo, 'docs', 'note.md');
    await fs.mkdir(path.dirname(doc), { recursive: true });
    await fs.mkdir(path.dirname(outsideTarget), { recursive: true });
    await Promise.all([
      fs.writeFile(doc, '# Worktree'),
      fs.writeFile(outsideTarget, '# Main'),
      fs.symlink(outsideTarget, path.join(f.worktreeDir, 'link-out.md')),
    ]);

    const okRel = await resolveLocalPath('docs/note.md', f.config);
    expect(okRel.ok).toBe(true);
    if (okRel.ok) {
      expect(okRel.resolved.scope).toBe('workspace');
      expect(okRel.resolved.canonicalSourcePath).toBe('docs/note.md');
      expect(okRel.resolved.containmentRoot).toBe(f.worktreeDir);
    }

    expect(await resolveLocalPath('../ws_2/secret.md', f.config)).toEqual({
      ok: false,
      reason: 'blocked',
    });
    expect(await resolveLocalPath('link-out.md', f.config)).toEqual({
      ok: false,
      reason: 'blocked',
    });

    const inactiveConfig = { ...f.config, liveWorkspaceRoot: '' };
    expect(await resolveLocalPath('docs/note.md', inactiveConfig)).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });

  it('allows user_space paths with longest-prefix containment and hard-blocks sensitive directories', async () => {
    const f = await makeFixture();
    const mainFile = path.join(f.mainRepo, 'deliveries', 'ADE.html');
    const nestedFile = path.join(f.nestedProject, 'index.html');
    const desktopFile = path.join(f.desktopDir, 'demo.html');
    const sshKey = path.join(f.sshDir, 'id_rsa');
    const awsCreds = path.join(f.awsDir, 'credentials');
    const keychain = path.join(f.libraryDir, 'login.keychain-db');
    const izzyDb = path.join(f.izzyHome, 'izzy.db');
    const otherWsFile = path.join(f.otherWorktreeDir, 'doc.md');
    const codexFile = path.join(f.codexDir, 'out.png');
    const agyFile = path.join(f.agyBrainDir, 'walkthrough.md');
    const claudeFile = path.join(f.claudeDir, 'plan.md');
    const tempFile = path.join(f.tempDir, 'shot.png');

    await Promise.all([
      fs.mkdir(path.dirname(mainFile), { recursive: true }),
      fs.writeFile(nestedFile, '<h1>nested</h1>'),
      fs.writeFile(desktopFile, '<h1>desk</h1>'),
      fs.writeFile(sshKey, 'KEY'),
      fs.writeFile(awsCreds, 'AWS'),
      fs.writeFile(keychain, 'KC'),
      fs.writeFile(izzyDb, 'DB'),
      fs.writeFile(otherWsFile, '# other'),
      fs.writeFile(codexFile, 'png'),
      fs.writeFile(agyFile, '# walk'),
      fs.writeFile(claudeFile, '# plan'),
      fs.writeFile(tempFile, 'png'),
    ]);
    await fs.writeFile(mainFile, '<h1>ADE</h1>');

    const resMain = await resolveLocalPath(mainFile, f.config);
    expect(resMain.ok).toBe(true);
    if (resMain.ok) {
      expect(resMain.resolved.scope).toBe('user_space');
      expect(resMain.resolved.containmentRoot).toBe(f.mainRepo);
    }

    const resNested = await resolveLocalPath('~/Projects/studio/packages/video/index.html', f.config);
    expect(resNested.ok).toBe(true);
    if (resNested.ok) {
      expect(resNested.resolved.scope).toBe('user_space');
      expect(resNested.resolved.containmentRoot).toBe(f.nestedProject);
    }

    const resDesktop = await resolveLocalPath(desktopFile, f.config);
    expect(resDesktop.ok).toBe(true);
    if (resDesktop.ok) {
      expect(resDesktop.resolved.scope).toBe('user_space');
      expect(resDesktop.resolved.containmentRoot).toBe(f.desktopDir);
    }

    // Provider and temp roots allowed
    expect((await resolveLocalPath(codexFile, f.config)).ok).toBe(true);
    expect((await resolveLocalPath(agyFile, f.config)).ok).toBe(true);
    expect((await resolveLocalPath(claudeFile, f.config)).ok).toBe(true);
    expect((await resolveLocalPath(tempFile, f.config)).ok).toBe(true);

    // Sensitive & system paths hard-blocked
    for (const blocked of ['/etc/hosts', sshKey, awsCreds, keychain, izzyDb, otherWsFile]) {
      expect(await resolveLocalPath(blocked, f.config), blocked).toEqual({
        ok: false,
        reason: 'blocked',
      });
    }

    // Containment helper blocks sensitive paths even inside $HOME
    expect(isRealPathAllowedInContainment(sshKey, f.homeDir, f.config)).toBe(false);
    expect(isRealPathAllowedInContainment(keychain, f.homeDir, f.config)).toBe(false);
    expect(isRealPathAllowedInContainment(izzyDb, f.homeDir, f.config)).toBe(false);
    expect(isRealPathAllowedInContainment(otherWsFile, f.homeDir, f.config)).toBe(false);
    expect(isRealPathAllowedInContainment(desktopFile, f.desktopDir, f.config)).toBe(true);

    // Sensitive provider credentials/configs/sessions inside ~/.codex and ~/.claude are blocked
    const codexAuth = path.join(f.codexDir, 'auth.json');
    const codexConfig = path.join(f.codexDir, 'config.toml');
    const codexSession = path.join(f.codexDir, 'sessions', 's1.jsonl');
    const claudeCreds = path.join(f.claudeDir, '.credentials.json');
    const claudeSettings = path.join(f.claudeDir, 'settings.json');
    await fs.mkdir(path.dirname(codexSession), { recursive: true });
    await Promise.all([
      fs.writeFile(codexAuth, '{}'),
      fs.writeFile(codexConfig, ''),
      fs.writeFile(codexSession, ''),
      fs.writeFile(claudeCreds, '{}'),
      fs.writeFile(claudeSettings, '{}'),
    ]);
    for (const [blocked, root] of [
      [codexAuth, f.codexDir],
      [codexConfig, f.codexDir],
      [codexSession, f.codexDir],
      [claudeCreds, f.claudeDir],
      [claudeSettings, f.claudeDir],
    ] as const) {
      expect(await resolveLocalPath(blocked, f.config), blocked).toEqual({
        ok: false,
        reason: 'blocked',
      });
      expect(isRealPathAllowedInContainment(blocked, root, f.config), blocked).toBe(false);
    }
  });
});
