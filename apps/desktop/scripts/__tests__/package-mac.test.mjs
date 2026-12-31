import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildCleanLaunchEnv,
  copySharpRuntimeDeps,
  copyThirdPartyLicenses,
  REQUIRED_THIRD_PARTY_LICENSE_FILES,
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
  it('copies sharp and darwin-arm64 deps from a mock pnpm symlink fixture while skipping other platforms', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-sharp-fixture-'));
    const writePkg = async (dir, pkgJson, files = {}) => {
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, 'package.json'), JSON.stringify(pkgJson, null, 2));
      for (const [relPath, content] of Object.entries(files)) {
        const full = path.join(dir, relPath);
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, content);
      }
    };
    try {
      const storePkgsDir = path.join(tmp, 'store/pkgs');
      const sharpHolderNm = path.join(tmp, 'store/sharp-pkg/node_modules');
      const sharpPkgDir = path.join(sharpHolderNm, 'sharp');
      await writePkg(
        sharpPkgDir,
        {
          name: 'sharp',
          version: '0.34.0',
          main: 'index.js',
          dependencies: { 'mock-color': '1.0.0' },
          optionalDependencies: {
            '@img/sharp-darwin-arm64': '1.0.0',
            '@img/sharp-libvips-darwin-arm64': '1.0.0',
            '@img/sharp-linux-x64': '1.0.0',
            '@img/sharp-win32-x64': '1.0.0',
            '@img/sharp-darwin-x64': '1.0.0',
          },
        },
        {
          'index.js': 'module.exports = {};\n',
          'node_modules/nested-skip/index.js': 'module.exports = {};\n',
        },
      );
      await writePkg(
        path.join(sharpHolderNm, 'mock-color'),
        { name: 'mock-color', version: '1.0.0', main: 'index.js' },
        { 'index.js': 'module.exports = {};\n' },
      );

      const optionalSpecs = [
        {
          name: '@img/sharp-darwin-arm64',
          os: ['darwin'],
          cpu: ['arm64'],
          files: { 'lib/sharp-darwin-arm64.node': 'mock-node' },
        },
        {
          name: '@img/sharp-libvips-darwin-arm64',
          os: ['darwin'],
          cpu: ['arm64'],
          files: {
            'lib/libvips.dylib': 'mock-dylib',
            'README.md': '# @img/sharp-libvips-darwin-arm64\n\nLGPLv3\n',
            'versions.json': '{"vips":"8.18.8"}\n',
          },
        },
        {
          name: '@img/sharp-linux-x64',
          os: ['linux'],
          cpu: ['x64'],
          files: { 'lib/sharp-linux-x64.node': 'mock-linux' },
        },
        {
          name: '@img/sharp-win32-x64',
          os: ['win32'],
          cpu: ['x64'],
          files: { 'lib/sharp-win32-x64.node': 'mock-win' },
        },
        {
          name: '@img/sharp-darwin-x64',
          os: ['darwin'],
          cpu: ['x64'],
          files: { 'lib/sharp-darwin-x64.node': 'mock-darwin-x64' },
        },
      ];
      await fs.mkdir(path.join(sharpHolderNm, '@img'), { recursive: true });
      for (const spec of optionalSpecs) {
        const slug = spec.name.replace('@img/', '');
        const realDir = path.join(storePkgsDir, slug);
        await writePkg(realDir, { name: spec.name, version: '1.0.0', os: spec.os, cpu: spec.cpu }, spec.files);
        await fs.symlink(realDir, path.join(sharpHolderNm, '@img', slug), 'dir');
      }

      const daemonDir = path.join(tmp, 'daemon');
      await writePkg(daemonDir, { name: 'mock-daemon', version: '1.0.0', dependencies: { sharp: '0.34.0' } });
      await fs.mkdir(path.join(daemonDir, 'node_modules'), { recursive: true });
      await fs.symlink(sharpPkgDir, path.join(daemonDir, 'node_modules/sharp'), 'dir');

      const destNodeModulesDir = path.join(tmp, 'dest/node_modules');
      const copied = await copySharpRuntimeDeps({
        daemonDir,
        destNodeModulesDir,
        arch: 'arm64',
        platform: 'darwin',
      });

      assert.ok(copied.includes('sharp'));
      assert.ok(copied.includes('mock-color'));
      assert.ok(copied.includes('@img/sharp-darwin-arm64'));
      assert.ok(copied.includes('@img/sharp-libvips-darwin-arm64'));
      assert.ok(!copied.some((name) => name.includes('linux') || name.includes('win32') || name.includes('x64')));

      await fs.access(path.join(destNodeModulesDir, 'sharp/package.json'));
      await fs.access(path.join(destNodeModulesDir, 'mock-color/package.json'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-darwin-arm64/lib/sharp-darwin-arm64.node'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/lib/libvips.dylib'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/README.md'));
      await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/versions.json'));

      assert.equal((await fs.lstat(path.join(destNodeModulesDir, 'sharp'))).isSymbolicLink(), false);
      assert.equal(
        (await fs.lstat(path.join(destNodeModulesDir, '@img/sharp-darwin-arm64'))).isSymbolicLink(),
        false,
      );
      await assert.rejects(() => fs.access(path.join(destNodeModulesDir, 'sharp/node_modules')));
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it(
    'copies real sharp and darwin-arm64 runtime deps from apps/daemon on Apple Silicon macOS',
    { skip: !(process.platform === 'darwin' && process.arch === 'arm64') },
    async () => {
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
        await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/README.md'));
        await fs.access(path.join(destNodeModulesDir, '@img/sharp-libvips-darwin-arm64/versions.json'));
        const stat = await fs.lstat(path.join(destNodeModulesDir, 'sharp'));
        assert.equal(stat.isSymbolicLink(), false);
      } finally {
        await fs.rm(tmp, { recursive: true, force: true });
      }
    },
  );
});

describe('copyThirdPartyLicenses', () => {
  it('copies verbatim GPL-3.0 and LGPL-3.0 license texts into THIRD-PARTY-LICENSES', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-licenses-'));
    try {
      const destLicensesDir = path.join(tmp, 'daemon/THIRD-PARTY-LICENSES');
      const copied = await copyThirdPartyLicenses({ destLicensesDir });

      assert.deepEqual(copied, REQUIRED_THIRD_PARTY_LICENSE_FILES);
      assert.ok(copied.includes('GPL-3.0.txt'));
      assert.ok(copied.includes('LGPL-3.0.txt'));

      const gpl = await fs.readFile(path.join(destLicensesDir, 'GPL-3.0.txt'), 'utf8');
      assert.match(gpl, /GNU GENERAL PUBLIC LICENSE/);
      assert.match(gpl, /Version 3, 29 June 2007/);

      const lgpl = await fs.readFile(path.join(destLicensesDir, 'LGPL-3.0.txt'), 'utf8');
      assert.match(lgpl, /GNU LESSER GENERAL PUBLIC LICENSE/);
      assert.match(lgpl, /Version 3, 29 June 2007/);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });

  it('rejects when a required third-party license file is missing', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-licenses-missing-'));
    try {
      const licensesDir = path.join(tmp, 'licenses');
      await fs.mkdir(licensesDir, { recursive: true });
      await fs.writeFile(path.join(licensesDir, 'GPL-3.0.txt'), 'mock gpl\n');

      await assert.rejects(
        () =>
          copyThirdPartyLicenses({
            licensesDir,
            destLicensesDir: path.join(tmp, 'dest'),
          }),
        /Missing required artifact/,
      );
    } finally {
      await fs.rm(tmp, { recursive: true, force: true });
    }
  });
});
