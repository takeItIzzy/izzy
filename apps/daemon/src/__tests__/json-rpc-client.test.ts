import { afterEach, describe, expect, it } from 'vitest';
import { buildSanitizedChildEnv, JsonRpcStdioClient } from '../providers/codex/jsonRpcClient';

const ECHO_SERVER_SCRIPT = `
const readline = require('node:readline');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'slow') {
    setTimeout(() => {
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { ok: true } }) + '\\n');
    }, 80);
    return;
  }
  if (msg.method === 'echo_env') {
    const out = {};
    for (const key of msg.params.keys) {
      out[key] = process.env[key];
    }
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: out }) + '\\n');
    return;
  }
  if (msg.method === 'hang') {
    return;
  }
});
`;

describe('JsonRpcStdioClient request timeouts', () => {
  const clients: JsonRpcStdioClient[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.dispose();
    }
  });

  it('rejects requests with a finite timeoutMs when exceeded', async () => {
    const client = new JsonRpcStdioClient(process.execPath, ['-e', ECHO_SERVER_SCRIPT]);
    clients.push(client);

    await expect(client.request('slow', {}, 20)).rejects.toThrow('timed out after 20ms');
  });

  it('waits without timeout when timeoutMs is null and resolves when the reply arrives', async () => {
    const client = new JsonRpcStdioClient(process.execPath, ['-e', ECHO_SERVER_SCRIPT]);
    clients.push(client);

    await expect(client.request<{ ok: boolean }>('slow', {}, null)).resolves.toEqual({ ok: true });
  });

  it('rejects pending null-timeout requests cleanly on dispose', async () => {
    const client = new JsonRpcStdioClient(process.execPath, ['-e', ECHO_SERVER_SCRIPT]);
    clients.push(client);

    const assertion = expect(client.request('hang', {}, null)).rejects.toThrow(
      'JSON-RPC client disposed',
    );
    await client.dispose();

    await assertion;
  });
});

describe('buildSanitizedChildEnv and provider subprocess env isolation', () => {
  const clients: JsonRpcStdioClient[] = [];
  const savedEnv = new Map<string, string | undefined>();

  function setEnv(key: string, value: string | undefined) {
    if (!savedEnv.has(key)) {
      savedEnv.set(key, process.env[key]);
    }
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.dispose();
    }
    for (const [key, value] of savedEnv.entries()) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    savedEnv.clear();
  });

  it('strips IZZY_* and ELECTRON_RUN_AS_NODE while preserving normal vars and applying overrides', () => {
    const result = buildSanitizedChildEnv(
      {
        PATH: '/usr/bin',
        CUSTOM_KEEP: 'yes',
        IZZY_DAEMON_TOKEN: 'secret-daemon',
        IZZY_DESKTOP_BROWSER_BRIDGE_URL: 'http://127.0.0.1:9999',
        IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN: 'secret-bridge',
        IZZY_HOME: '/tmp/izzy',
        ELECTRON_RUN_AS_NODE: '1',
      },
      {
        CUSTOM_KEEP: undefined,
        EXPLICIT_OVERRIDE: 'ok',
        IZZY_CUSTOM_TEST: 'allowed',
      },
    );

    expect(result.PATH).toBe('/usr/bin');
    expect(result.CUSTOM_KEEP).toBeUndefined();
    expect(result.EXPLICIT_OVERRIDE).toBe('ok');
    expect(result.IZZY_CUSTOM_TEST).toBe('allowed');
    expect('IZZY_DAEMON_TOKEN' in result).toBe(false);
    expect('IZZY_DESKTOP_BROWSER_BRIDGE_URL' in result).toBe(false);
    expect('IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN' in result).toBe(false);
    expect('IZZY_HOME' in result).toBe(false);
    expect('ELECTRON_RUN_AS_NODE' in result).toBe(false);
  });

  it('does not leak host Izzy control env vars into spawned JsonRpcStdioClient children', async () => {
    setEnv('IZZY_DAEMON_TOKEN', 'host-daemon-tok');
    setEnv('IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN', 'host-bridge-tok');
    setEnv('ELECTRON_RUN_AS_NODE', '1');
    setEnv('IZZY_ENV_TEST_KEEP', 'normal-value');

    const client = new JsonRpcStdioClient(process.execPath, ['-e', ECHO_SERVER_SCRIPT], {
      env: { EXPLICIT_CHILD_VAR: 'from-override' },
    });
    clients.push(client);

    const env = await client.request<Record<string, string | undefined>>('echo_env', {
      keys: [
        'IZZY_DAEMON_TOKEN',
        'IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN',
        'ELECTRON_RUN_AS_NODE',
        'IZZY_ENV_TEST_KEEP',
        'PATH',
        'EXPLICIT_CHILD_VAR',
      ],
    });

    expect(env.IZZY_DAEMON_TOKEN).toBeUndefined();
    expect(env.IZZY_DESKTOP_BROWSER_BRIDGE_TOKEN).toBeUndefined();
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.IZZY_ENV_TEST_KEEP).toBeUndefined();
    expect(env.EXPLICIT_CHILD_VAR).toBe('from-override');
    expect(env.PATH).toBe(process.env.PATH);
  });
});
