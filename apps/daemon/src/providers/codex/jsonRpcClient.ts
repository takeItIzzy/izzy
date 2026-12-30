import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';

export interface JsonRpcNotification {
  readonly method: string;
  readonly params: unknown;
}

export interface JsonRpcServerRequest {
  readonly id: number | string;
  readonly method: string;
  readonly params: unknown;
}

type NotificationListener = (msg: JsonRpcNotification) => void;
type ServerRequestHandler = (req: JsonRpcServerRequest) => Promise<unknown>;
type CloseListener = (error?: Error) => void;

export function buildSanitizedChildEnv(
  baseEnv: NodeJS.ProcessEnv = process.env,
  overrides?: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (key.startsWith('IZZY_') || key === 'ELECTRON_RUN_AS_NODE') continue;
    sanitized[key] = value;
  }
  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) {
        delete sanitized[key];
      } else {
        sanitized[key] = value;
      }
    }
  }
  return sanitized;
}

export class JsonRpcStdioClient {
  private readonly proc: ChildProcessWithoutNullStreams;
  private nextId = 1;
  private lineBuffer = '';
  private stderrTail = '';
  private closed = false;
  private readonly pending = new Map<
    number,
    {
      resolve: (value: unknown) => void;
      reject: (err: Error) => void;
      timer: NodeJS.Timeout | null;
    }
  >();
  private readonly notificationListeners = new Set<NotificationListener>();
  private readonly closeListeners = new Set<CloseListener>();
  private serverRequestHandler: ServerRequestHandler | null = null;

  constructor(
    command: string,
    args: readonly string[],
    opts: { readonly env?: NodeJS.ProcessEnv; readonly defaultTimeoutMs?: number } = {},
  ) {
    this.proc = spawn(command, [...args], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: buildSanitizedChildEnv(process.env, opts.env),
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => this.handleStdoutChunk(chunk));

    this.proc.stderr.setEncoding('utf8');
    this.proc.stderr.on('data', (chunk: string) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-4000);
    });

    this.proc.on('error', (err) => {
      this.shutdownWithError(err);
    });

    this.proc.on('exit', (code, signal) => {
      if (!this.closed) {
        const suffix = this.stderrTail.trim() ? `: ${this.stderrTail.trim()}` : '';
        this.shutdownWithError(
          new Error(`CLI process exited unexpectedly (code=${String(code)}, signal=${String(signal)})${suffix}`),
        );
      }
    });
  }

  get isClosed(): boolean {
    return this.closed;
  }

  onNotification(listener: NotificationListener): () => void {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  onClose(listener: CloseListener): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  setServerRequestHandler(handler: ServerRequestHandler): void {
    this.serverRequestHandler = handler;
  }

  request<TResult = unknown>(
    method: string,
    params: unknown,
    timeoutMs: number | null = 60_000,
  ): Promise<TResult> {
    if (this.closed) {
      return Promise.reject(new Error(`Cannot send "${method}": JSON-RPC transport is closed`));
    }

    const id = this.nextId++;
    return new Promise<TResult>((resolve, reject) => {
      const timer =
        timeoutMs !== null && Number.isFinite(timeoutMs) && timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id);
              reject(new Error(`JSON-RPC request "${method}" timed out after ${timeoutMs}ms`));
            }, timeoutMs)
          : null;

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      this.writeLine({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    if (this.closed) return;
    this.writeLine(
      params === undefined
        ? { jsonrpc: '2.0', method }
        : { jsonrpc: '2.0', method, params },
    );
  }

  async dispose(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.rejectAllPending(new Error('JSON-RPC client disposed'));
    for (const listener of this.closeListeners) {
      listener();
    }

    if (this.proc.exitCode === null && !this.proc.killed) {
      this.proc.stdin.end();
      this.proc.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const forceTimer = setTimeout(() => {
          if (this.proc.exitCode === null) this.proc.kill('SIGKILL');
          resolve();
        }, 1500);
        this.proc.once('exit', () => {
          clearTimeout(forceTimer);
          resolve();
        });
      });
    }
  }

  private writeLine(payload: unknown): void {
    if (this.closed || !this.proc.stdin.writable) return;
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private handleStdoutChunk(chunk: string): void {
    this.lineBuffer += chunk;
    while (true) {
      const idx = this.lineBuffer.indexOf('\n');
      if (idx === -1) break;
      const line = this.lineBuffer.slice(0, idx).trim();
      this.lineBuffer = this.lineBuffer.slice(idx + 1);
      if (!line) continue;
      this.handleParsedLine(line);
    }
  }

  private handleParsedLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    const hasId = msg.id !== undefined && msg.id !== null;
    const method = typeof msg.method === 'string' ? msg.method : null;

    if (hasId && !method) {
      const entry = this.pending.get(Number(msg.id));
      if (!entry) return;
      this.pending.delete(Number(msg.id));
      if (entry.timer) clearTimeout(entry.timer);
      if (msg.error) {
        const errObj = msg.error as { message?: string; code?: number };
        entry.reject(new Error(errObj.message ?? `JSON-RPC error ${String(errObj.code ?? '')}`));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (hasId && method) {
      const req: JsonRpcServerRequest = {
        id: msg.id as number | string,
        method,
        params: msg.params,
      };
      if (!this.serverRequestHandler) {
        this.writeLine({ jsonrpc: '2.0', id: req.id, result: {} });
        return;
      }
      void this.serverRequestHandler(req)
        .then((result) => this.writeLine({ jsonrpc: '2.0', id: req.id, result: result ?? {} }))
        .catch((err) =>
          this.writeLine({
            jsonrpc: '2.0',
            id: req.id,
            error: { code: -32000, message: err instanceof Error ? err.message : 'Handler error' },
          }),
        );
      return;
    }

    if (method) {
      for (const listener of this.notificationListeners) {
        listener({ method, params: msg.params });
      }
    }
  }

  private shutdownWithError(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAllPending(error);
    for (const listener of this.closeListeners) {
      listener(error);
    }
  }

  private rejectAllPending(error: Error): void {
    for (const entry of this.pending.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }
}
