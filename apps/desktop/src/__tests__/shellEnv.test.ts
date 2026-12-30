import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { mergePathEntries, parseMarkedNullEnv, resolveMacGuiShellEnv } from '../shellEnv';

describe('parseMarkedNullEnv', () => {
  it('ignores noisy output outside markers and preserves multiline values', () => {
    const stdout = [
      'welcome banner\n',
      '__IZZY_ENV_START__',
      'FOO=bar\0MULTILINE=line1\nline2\0EMPTY=\0INVALID\0',
      '__IZZY_ENV_END__',
      '\ntrailing noise',
    ].join('');

    assert.deepEqual(parseMarkedNullEnv(stdout, '__IZZY_ENV_START__', '__IZZY_ENV_END__'), {
      FOO: 'bar',
      MULTILINE: 'line1\nline2',
      EMPTY: '',
    });
  });

  it('returns empty object when markers are missing', () => {
    assert.deepEqual(parseMarkedNullEnv('FOO=bar\0', '__IZZY_ENV_START__', '__IZZY_ENV_END__'), {});
  });
});

describe('mergePathEntries', () => {
  it('deduplicates entries while preserving first-seen order', () => {
    const merged = mergePathEntries([
      '/opt/homebrew/bin:/usr/bin: ',
      '/usr/bin:/Users/me/.local/bin:/opt/homebrew/bin',
      undefined,
      '/usr/local/bin',
    ]);
    assert.equal(merged, '/opt/homebrew/bin:/usr/bin:/Users/me/.local/bin:/usr/local/bin');
  });
});

describe('resolveMacGuiShellEnv', () => {
  it('augments stripped PATH with fallback tool dirs and preserves existing IZZY_* vars', async () => {
    const homeDir = '/Users/izzy-test';
    const resolved = await resolveMacGuiShellEnv({
      platform: 'darwin',
      homeDir,
      timeoutMs: 2000,
      baseEnv: {
        PATH: '/usr/bin:/bin',
        SHELL: '/bin/sh',
        IZZY_HOME: '/tmp/keep-me',
        IZZY_CUSTOM_FLAG: 'yes',
      },
    });

    const entries = (resolved.PATH ?? '').split(':');
    assert.ok(entries.includes('/opt/homebrew/bin'));
    assert.ok(entries.includes(path.join(homeDir, '.local', 'bin')));
    assert.ok(entries.includes('/usr/bin'));
    assert.equal(resolved.IZZY_HOME, '/tmp/keep-me');
    assert.equal(resolved.IZZY_CUSTOM_FLAG, 'yes');
  });

  it('returns a shallow copy without modifying PATH on non-darwin platforms', async () => {
    const baseEnv = { PATH: '/usr/bin', FOO: '1' };
    const resolved = await resolveMacGuiShellEnv({ platform: 'linux', baseEnv });
    assert.deepEqual(resolved, baseEnv);
    assert.notEqual(resolved, baseEnv);
  });
});
