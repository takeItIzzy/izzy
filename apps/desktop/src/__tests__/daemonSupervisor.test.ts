import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildDaemonSpawnEnv } from '../daemonSupervisor';

describe('buildDaemonSpawnEnv', () => {
  it('enables ELECTRON_RUN_AS_NODE and ELECTRON_NO_ASAR when using Electron binary', () => {
    const env = buildDaemonSpawnEnv({
      baseEnv: { PATH: '/usr/bin', FOO: 'base' },
      extraEnv: { FOO: 'extra', IZZY_PORT: '41931' },
      nodeExec: '/Applications/Izzy.app/Contents/MacOS/Izzy',
      execPath: '/Applications/Izzy.app/Contents/MacOS/Izzy',
      token: 'secret-token',
    });

    assert.equal(env.ELECTRON_RUN_AS_NODE, '1');
    assert.equal(env.ELECTRON_NO_ASAR, '1');
    assert.equal(env.PATH, '/usr/bin');
    assert.equal(env.FOO, 'extra');
    assert.equal(env.IZZY_PORT, '41931');
    assert.equal(env.IZZY_DAEMON_TOKEN, 'secret-token');
  });

  it('omits Electron runtime flags when using a custom node executable', () => {
    const env = buildDaemonSpawnEnv({
      baseEnv: { PATH: '/usr/local/bin', CUSTOM: '1' },
      extraEnv: { IZZY_HOST: '127.0.0.1' },
      nodeExec: '/opt/homebrew/bin/node',
      execPath: '/Applications/Izzy.app/Contents/MacOS/Izzy',
      token: 'secret-token',
    });

    assert.equal(env.ELECTRON_RUN_AS_NODE, undefined);
    assert.equal(env.ELECTRON_NO_ASAR, undefined);
    assert.equal(env.CUSTOM, '1');
    assert.equal(env.IZZY_HOST, '127.0.0.1');
    assert.equal(env.IZZY_DAEMON_TOKEN, 'secret-token');
  });

  it('ensures generated daemon token overrides baseEnv and extraEnv', () => {
    const env = buildDaemonSpawnEnv({
      baseEnv: { IZZY_DAEMON_TOKEN: 'stale-base' },
      extraEnv: { IZZY_DAEMON_TOKEN: 'stale-extra' },
      nodeExec: '/opt/homebrew/bin/node',
      execPath: '/Applications/Izzy.app/Contents/MacOS/Izzy',
      token: 'fresh-token',
    });

    assert.equal(env.IZZY_DAEMON_TOKEN, 'fresh-token');
  });
});
