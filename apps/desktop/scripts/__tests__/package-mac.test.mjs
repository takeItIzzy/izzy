import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCleanLaunchEnv,
  copySharpRuntimeDeps,
  resolvePackageArch,
  runInstallWithReopen,
  waitForInstalledAppExit,
} from '../package-mac.mjs';

describe('waitForInstalledAppExit', () => {
  it('returns false and skips requestQuit when app is not running', async () => {
    let quitCalled = false;
    const wasRunning = await waitForInstalledAppExit({
      isRunning: async () => false,
      requestQuit: async () => {
        quitCalled = true;
      },
    });

    assert.equal(wasRunning, false);
    assert.equal(quitCalled, false);
  });

  it('requests quit, polls until exit, and returns true', async () => {
    const runningChecks = [true, true, false];
    let quitCalled = 0;
    let sleepCalls = 0;
    let time = 0;

    const wasRunning = await waitForInstalledAppExit({
      isRunning: async () => runningChecks.shift() ?? false,
      requestQuit: async () => {
        quitCalled += 1;
      },
      sleep: async (ms) => {
        sleepCalls += 1;
        time += ms;
      },
      now: () => time,
      timeoutMs: 1000,
      pollIntervalMs: 250,
    });

    assert.equal(wasRunning, true);
    assert.equal(quitCalled, 1);
    assert.equal(sleepCalls, 1);
  });

  it('ignores requestQuit errors and returns true when final post-loop check sees exit', async () => {
    // Call 1: initial check (true)
    // Call 2: inside loop at t=0 (true)
    // Sleep advances t to 250 (>= timeoutMs=250), exiting loop
    // Call 3: final post-loop check (false)
    const runningChecks = [true, true, false];
    let time = 0;

    const wasRunning = await waitForInstalledAppExit({
      isRunning: async () => runningChecks.shift() ?? false,
      requestQuit: async () => {
        throw new Error('AppleScript failed');
      },
      sleep: async (ms) => {
        time += ms;
      },
      now: () => time,
      timeoutMs: 250,
      pollIntervalMs: 250,
    });

    assert.equal(wasRunning, true);
  });

  it('throws when the app stays running past timeoutMs', async () => {
    let time = 0;

    await assert.rejects(
      () =>
        waitForInstalledAppExit({
          isRunning: async () => true,
          requestQuit: async () => {},
          sleep: async (ms) => {
            time += ms;
          },
          now: () => time,
          timeoutMs: 500,
          pollIntervalMs: 250,
        }),
      /\/Applications\/Izzy\.app is still running/,
    );
  });
});

describe('runInstallWithReopen', () => {
  it('runs waitForExit -> install -> reopen in order when app was running', async () => {
    const order = [];
    const result = await runInstallWithReopen({
      waitForExit: async () => {
        order.push('waitForExit');
        return true;
      },
      install: async () => {
        order.push('install');
      },
      reopen: async () => {
        order.push('reopen');
      },
    });

    assert.deepEqual(order, ['waitForExit', 'install', 'reopen']);
    assert.deepEqual(result, { reopened: true });
  });

  it('skips reopen when app was not running', async () => {
    const order = [];
    const result = await runInstallWithReopen({
      waitForExit: async () => {
        order.push('waitForExit');
        return false;
      },
      install: async () => {
        order.push('install');
      },
      reopen: async () => {
        order.push('reopen');
      },
    });

    assert.deepEqual(order, ['waitForExit', 'install']);
    assert.deepEqual(result, { reopened: false });
  });

  it('does not reopen when install throws', async () => {
    let reopenCalled = false;

    await assert.rejects(
      () =>
        runInstallWithReopen({
          waitForExit: async () => true,
          install: async () => {
            throw new Error('copy failed');
          },
          reopen: async () => {
            reopenCalled = true;
          },
        }),
      /copy failed/,
    );

    assert.equal(reopenCalled, false);
  });
});

describe('buildCleanLaunchEnv', () => {
  it('keeps standard GUI env vars with clean system PATH and strips inherited dev/pkg vars', () => {
    const env = buildCleanLaunchEnv({
      HOME: '/Users/tester',
      USER: 'tester',
      LOGNAME: 'tester',
      SHELL: '/bin/zsh',
      TMPDIR: '/var/folders/tmp',
      LANG: 'en_US.UTF-8',
      LC_ALL: '',
      LC_CTYPE: undefined,
      PATH: '/opt/custom/bin:/usr/bin',
      ELECTRON_RUN_AS_NODE: '1',
      IZZY_HOME: '/tmp/custom-izzy',
      IZZY_PORT: '41932',
      npm_package_name: 'izzy',
      PNPM_HOME: '/Users/tester/.local/share/pnpm',
    });

    assert.deepEqual(env, {
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      HOME: '/Users/tester',
      USER: 'tester',
      LOGNAME: 'tester',
      SHELL: '/bin/zsh',
      TMPDIR: '/var/folders/tmp',
      LANG: 'en_US.UTF-8',
    });
  });
});

describe('resolvePackageArch', () => {
  it('defaults to arm64 when --arch is omitted', () => {
    assert.equal(resolvePackageArch(['node', 'package-mac.mjs'], 'arm64'), 'arm64');
    assert.equal(resolvePackageArch(['node', 'package-mac.mjs'], 'x64'), 'arm64');
  });

  it('parses --arch=arm64 and --arch arm64 forms', () => {
    assert.equal(resolvePackageArch(['node', 'package-mac.mjs', '--arch=arm64'], 'arm64'), 'arm64');
    assert.equal(resolvePackageArch(['node', 'package-mac.mjs', '--arch', 'arm64'], 'x64'), 'arm64');
  });

  it('throws on x64, invalid, or missing --arch value', () => {
    for (const args of [
      ['node', 'package-mac.mjs', '--arch=x64'],
      ['node', 'package-mac.mjs', '--arch', 'x64'],
      ['node', 'package-mac.mjs', '--arch=universal'],
      ['node', 'package-mac.mjs', '--arch'],
      ['node', 'package-mac.mjs', '--arch='],
    ]) {
      assert.throws(() => resolvePackageArch(args, 'arm64'), /only supports arm64/);
    }
  });
});

describe('copySharpRuntimeDeps', () => {
  it('copies sharp and darwin-arm64 runtime deps from apps/daemon while skipping other platforms', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-sharp-bundle-'));
    try {
      const scriptDir = path.dirname(fileURLToPath(import.meta.url));
      const daemonDir = path.resolve(scriptDir, '../../../daemon');
      const destNodeModulesDir = path.join(tmp, 'node_modules');

      const copied = await copySharpRuntimeDeps({
        daemonDir,
        destNodeModulesDir,
        arch: 'arm64',
        platform: 'darwin',
      });

      assert.ok(copied.includes('sharp'));
      assert.ok(copied.includes('@img/sharp-darwin-arm64'));
      assert.ok(copied.includes('@img/sharp-libvips-darwin-arm64'));
      assert.ok(!copied.some((name) => name.includes('linux') || name.includes('win32') || name.includes('x64')));

      await fs.access(path.join(destNodeModulesDir, 'sharp/package.json'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-darwin-arm64/package.json'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/package.json'));
      const stat = await fs.lstat(path.join(destNodeModulesDir, 'sharp'));
      assert.equal(stat.isSymbolicLink(), false);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
