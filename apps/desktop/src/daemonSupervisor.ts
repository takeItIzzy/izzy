import { type ChildProcess, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import type { DaemonConnectionInfo } from '@izzy/shared';

export interface DaemonStartOptions {
  readonly daemonEntryPath: string;
  readonly baseEnv?: NodeJS.ProcessEnv;
  readonly extraEnv?: Readonly<Record<string, string>>;
}

export function buildDaemonSpawnEnv(opts: {
  readonly baseEnv: NodeJS.ProcessEnv;
  readonly extraEnv?: Readonly<Record<string, string>>;
  readonly nodeExec: string;
  readonly execPath?: string;
  readonly token: string;
}): NodeJS.ProcessEnv {
  const useElectronRuntime = opts.nodeExec === (opts.execPath ?? process.execPath);
  return {
    ...opts.baseEnv,
    ...(opts.extraEnv ?? {}),
    ...(useElectronRuntime ? { ELECTRON_RUN_AS_NODE: '1', ELECTRON_NO_ASAR: '1' } : {}),
    IZZY_DAEMON_TOKEN: opts.token,
  };
}

export class DaemonSupervisor {
  private readonly token = crypto.randomBytes(32).toString('hex');
  private child: ChildProcess | null = null;
  private connection: DaemonConnectionInfo | null = null;
  private stopPromise: Promise<void> | null = null;

  getConnection(): DaemonConnectionInfo {
    if (!this.connection) {
      throw new Error('Izzy daemon is not started yet');
    }
    return this.connection;
  }

  async start(opts: DaemonStartOptions): Promise<DaemonConnectionInfo> {
    if (this.connection) return this.connection;

    const baseEnv = opts.baseEnv ?? process.env;
    const nodeExec = baseEnv.IZZY_NODE_BIN?.trim() || process.execPath;

    const child = spawn(nodeExec, [opts.daemonEntryPath], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: buildDaemonSpawnEnv({
        baseEnv,
        extraEnv: opts.extraEnv,
        nodeExec,
        token: this.token,
      }),
    });
    this.child = child;

    const baseUrl = await new Promise<string>((resolve, reject) => {
      let stdoutBuf = '';
      let stderrTail = '';
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for daemon startup: ${stderrTail}`));
      }, 15_000);

      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        stdoutBuf += chunk;
        let nl: number;
        while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
          const line = stdoutBuf.slice(0, nl).trim();
          stdoutBuf = stdoutBuf.slice(nl + 1);
          if (!line) continue;
          try {
            const parsed = JSON.parse(line) as { ready?: boolean; baseUrl?: string };
            if (parsed.ready && typeof parsed.baseUrl === 'string') {
              clearTimeout(timer);
              resolve(parsed.baseUrl);
              return;
            }
          } catch {
            // Ignore non-JSON log lines
          }
        }
      });

      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        stderrTail = (stderrTail + chunk).slice(-2000);
        process.stderr.write(`[daemon] ${chunk}`);
      });

      child.once('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });

      child.once('exit', (code, signal) => {
        if (!this.connection) {
          clearTimeout(timer);
          reject(new Error(`Daemon exited before ready (code=${String(code)}): ${stderrTail}`));
        } else if (this.child === child) {
          console.error(
            `[desktop] daemon exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
          );
          this.child = null;
          this.connection = null;
        }
      });
    });

    this.connection = { baseUrl, token: this.token };
    return this.connection;
  }

  async stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    const proc = this.child;
    this.child = null;
    this.connection = null;
    if (!proc || proc.exitCode !== null || proc.killed) return;

    this.stopPromise = new Promise<void>((resolve) => {
      const force = setTimeout(() => {
        if (proc.exitCode === null) proc.kill('SIGKILL');
        resolve();
      }, 2000);
      proc.once('exit', () => {
        clearTimeout(force);
        resolve();
      });
      proc.kill('SIGTERM');
    }).finally(() => {
      this.stopPromise = null;
    });
    return this.stopPromise;
  }
}
