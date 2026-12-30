import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { resolveDesktopRuntimeProfile } from '../runtimeProfile';

describe('resolveDesktopRuntimeProfile', () => {
  const base = {
    homeDir: '/Users/tester',
    appDataDir: '/Users/tester/Library/Application Support',
    resourcesPath: '/Applications/Izzy.app/Contents/Resources',
    desktopDistDir: '/repo/apps/desktop/dist',
  };

  it('uses production defaults and ignores IZZY_WEB_DEV_URL when packaged', () => {
    const profile = resolveDesktopRuntimeProfile({
      ...base,
      isPackaged: true,
      env: { IZZY_WEB_DEV_URL: 'http://localhost:5173' },
    });

    assert.equal(profile.appName, 'Izzy');
    assert.equal(profile.windowTitle, 'Izzy');
    assert.equal(profile.userDataDir, path.join(base.appDataDir, 'Izzy'));
    assert.equal(profile.izzyHome, '/Users/tester/.izzy');
    assert.equal(profile.daemonHost, '0.0.0.0');
    assert.equal(profile.daemonPort, '41931');
    assert.equal(profile.disableTailscaleAutoServe, true);
    assert.equal(profile.daemonEntryPath, path.join(base.resourcesPath, 'daemon', 'index.cjs'));
    assert.equal(profile.webDistDir, path.join(base.resourcesPath, 'web'));
    assert.equal(profile.webEntryPath, path.join(base.resourcesPath, 'web', 'index.html'));
    assert.equal(profile.devUrl, undefined);
  });

  it('uses isolated dev defaults when unpackaged', () => {
    const profile = resolveDesktopRuntimeProfile({
      ...base,
      isPackaged: false,
      env: { IZZY_WEB_DEV_URL: 'http://localhost:5173' },
    });

    assert.equal(profile.appName, 'Izzy Dev');
    assert.equal(profile.windowTitle, 'Izzy (Dev)');
    assert.equal(profile.userDataDir, path.join(base.appDataDir, 'Izzy Dev'));
    assert.equal(profile.izzyHome, '/Users/tester/.izzy-dev');
    assert.equal(profile.daemonHost, '127.0.0.1');
    assert.equal(profile.daemonPort, '41932');
    assert.equal(profile.disableTailscaleAutoServe, true);
    assert.equal(
      profile.daemonEntryPath,
      path.resolve(base.desktopDistDir, '../../daemon/dist/index.cjs'),
    );
    assert.equal(profile.webDistDir, path.resolve(base.desktopDistDir, '../../web/dist'));
    assert.equal(profile.webEntryPath, path.resolve(base.desktopDistDir, '../../web/dist/index.html'));
    assert.equal(profile.devUrl, 'http://localhost:5173');
  });

  it('respects explicit env overrides in both modes', () => {
    const devOverride = resolveDesktopRuntimeProfile({
      ...base,
      isPackaged: false,
      env: {
        IZZY_HOME: '/tmp/custom-izzy',
        IZZY_HOST: '0.0.0.0',
        IZZY_PORT: '42000',
        IZZY_DISABLE_TAILSCALE_AUTO_SERVE: '0',
      },
    });
    assert.equal(devOverride.izzyHome, path.resolve('/tmp/custom-izzy'));
    assert.equal(devOverride.daemonHost, '0.0.0.0');
    assert.equal(devOverride.daemonPort, '42000');
    assert.equal(devOverride.disableTailscaleAutoServe, false);

    const prodOverride = resolveDesktopRuntimeProfile({
      ...base,
      isPackaged: true,
      env: {
        IZZY_DISABLE_TAILSCALE_AUTO_SERVE: '0',
        IZZY_PORT: '41999',
      },
    });
    assert.equal(prodOverride.disableTailscaleAutoServe, false);
    assert.equal(prodOverride.daemonPort, '41999');
  });
});
