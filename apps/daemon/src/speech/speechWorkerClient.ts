import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import type { SpeechCapabilities, SpeechServerEvent } from '@izzy/shared';

export interface LocalAiCliLocation {
  readonly binPath: string;
  readonly localAiHome: string;
}

export function detectLocalAiCli(opts?: {
  readonly env?: NodeJS.ProcessEnv;
  readonly homeDir?: string;
  readonly existsSync?: (filePath: string) => boolean;
  readonly isExecutable?: (filePath: string) => boolean;
}): LocalAiCliLocation | null {
  const env = opts?.env ?? process.env;
  const homeDir = opts?.homeDir ?? os.homedir();
  const existsSync = opts?.existsSync ?? fs.existsSync;
  const isExecutable =
    opts?.isExecutable ??
    ((filePath: string) => {
      try {
        fs.accessSync(filePath, fs.constants.X_OK);
        return true;
      } catch {
        return false;
      }
    });

  const localAiHome = env.LOCAL_AI_HOME?.trim() || path.join(homeDir, '.local', 'share', 'ai');
  const manifestPath = path.join(localAiHome, 'manifest.json');
  if (!existsSync(manifestPath)) {
    return null;
  }

  const candidates: string[] = [];
  const envBin = env.IZZY_LOCAL_AI_BIN?.trim();
  if (envBin) candidates.push(envBin);

  const pathVar = env.PATH ?? '';
  for (const dir of pathVar.split(path.delimiter)) {
    const trimmed = dir.trim();
    if (trimmed) candidates.push(path.join(trimmed, 'ai'));
  }

  candidates.push(path.join(homeDir, '.local', 'bin', 'ai'));

  for (const candidate of candidates) {
    if (existsSync(candidate) && isExecutable(candidate)) {
      return { binPath: candidate, localAiHome };
    }
  }
  return null;
}

interface ActiveSpeechSession {
  readonly sessionId: string;
  readonly onEvent: (event: SpeechServerEvent) => void;
  finishing: boolean;
}

export interface SpeechWorkerClientOptions {
  readonly model?: string;
  readonly idleTimeoutSec?: number;
  readonly binPath?: string | null;
  readonly localAiHome?: string;
  readonly spawnArgs?: readonly string[];
  readonly spawnFn?: (
    command: string,
    args: readonly string[],
    options: {
      env: NodeJS.ProcessEnv;
      stdio: ['pipe', 'pipe', 'pipe'];
    },
  ) => ChildProcessWithoutNullStreams;
  readonly env?: NodeJS.ProcessEnv;
}

const FATAL_SESSION_ERROR_CODES = new Set(['START_FAILED', 'FINISH_FAILED', 'MODEL_LOAD_FAILED']);

export class SpeechWorkerClient {
  private readonly model: string;
  private readonly idleTimeoutSec: number;
  private readonly location: LocalAiCliLocation | null;
  private readonly spawnArgs: readonly string[];
  private readonly spawnFn: NonNullable<SpeechWorkerClientOptions['spawnFn']>;
  private readonly baseEnv: NodeJS.ProcessEnv;

  private child: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private activeSession: ActiveSpeechSession | null = null;
  private lastStderr = '';
  private disposed = false;

  constructor(options: SpeechWorkerClientOptions = {}) {
    this.model = options.model ?? 'qwen3-asr';
    this.idleTimeoutSec = options.idleTimeoutSec ?? 600;
    this.baseEnv = options.env ?? process.env;
    this.spawnFn =
      options.spawnFn ??
      ((command, args, spawnOpts) => spawn(command, [...args], spawnOpts));

    if (options.binPath === null) {
      this.location = null;
    } else if (typeof options.binPath === 'string' && options.binPath.trim()) {
      this.location = {
        binPath: options.binPath.trim(),
        localAiHome:
          options.localAiHome?.trim() ||
          this.baseEnv.LOCAL_AI_HOME?.trim() ||
          path.join(os.homedir(), '.local', 'share', 'ai'),
      };
    } else {
      this.location = detectLocalAiCli({ env: this.baseEnv });
    }

    this.spawnArgs = options.spawnArgs ?? [
      'asr-worker',
      '--model',
      this.model,
      '--idle-timeout',
      String(this.idleTimeoutSec),
    ];
  }

  isAvailable(): boolean {
    return !this.disposed && this.location !== null;
  }

  getCapabilities(): SpeechCapabilities {
    if (!this.isAvailable()) {
      return { available: false };
    }
    return { available: true, model: this.model };
  }

  startSession(opts: {
    readonly sessionId: string;
    readonly language?: string;
    readonly hotwords?: readonly string[];
    readonly onEvent: (event: SpeechServerEvent) => void;
  }): boolean {
    if (!this.isAvailable()) {
      opts.onEvent({
        type: 'error',
        code: 'SPEECH_UNAVAILABLE',
        message: 'Local speech service unavailable',
      });
      return false;
    }

    if (this.activeSession && this.activeSession.sessionId !== opts.sessionId) {
      const prev = this.activeSession;
      this.writeCommand({ op: 'cancel', session_id: prev.sessionId });
      this.activeSession = null;
      prev.onEvent({ type: 'canceled' });
    }

    this.activeSession = {
      sessionId: opts.sessionId,
      onEvent: opts.onEvent,
      finishing: false,
    };

    const proc = this.ensureWorker();
    if (!proc) {
      const failed = this.activeSession;
      this.activeSession = null;
      failed?.onEvent({
        type: 'error',
        code: 'WORKER_SPAWN_FAILED',
        message: 'Failed to start local speech worker',
      });
      return false;
    }

    const ok = this.writeCommand({
      op: 'start',
      session_id: opts.sessionId,
      ...(opts.language ? { language: opts.language } : {}),
      ...(opts.hotwords && opts.hotwords.length > 0 ? { hotwords: opts.hotwords } : {}),
    });
    if (!ok) {
      const failed = this.activeSession;
      this.activeSession = null;
      failed?.onEvent({
        type: 'error',
        code: 'WORKER_WRITE_FAILED',
        message: 'Failed to send start command to speech worker',
      });
      return false;
    }
    return true;
  }

  sendAudioPcm16(sessionId: string, pcmBuf: Buffer): boolean {
    if (!this.activeSession || this.activeSession.sessionId !== sessionId) return false;
    if (this.activeSession.finishing) return false;
    if (pcmBuf.byteLength === 0) return true;
    return this.writeCommand({
      op: 'audio',
      session_id: sessionId,
      pcm16_b64: pcmBuf.toString('base64'),
    });
  }

  finishSession(sessionId: string): boolean {
    const active = this.activeSession;
    if (!active || active.sessionId !== sessionId) {
      return false;
    }
    active.finishing = true;
    active.onEvent({ type: 'status', state: 'finalizing' });
    return this.writeCommand({ op: 'finish', session_id: sessionId });
  }

  cancelSession(sessionId: string): boolean {
    const active = this.activeSession;
    if (!active || active.sessionId !== sessionId) {
      return false;
    }
    this.activeSession = null;
    this.writeCommand({ op: 'cancel', session_id: sessionId });
    active.onEvent({ type: 'canceled' });
    return true;
  }

  dispose(): void {
    this.disposed = true;
    const active = this.activeSession;
    this.activeSession = null;
    if (active) {
      active.onEvent({ type: 'canceled' });
    }

    const child = this.child;
    const rl = this.rl;
    this.child = null;
    this.rl = null;

    if (rl) {
      rl.removeAllListeners();
      rl.close();
    }
    if (!child) return;

    try {
      if (child.stdin.writable && !child.stdin.destroyed) {
        child.stdin.write(`${JSON.stringify({ op: 'shutdown' })}\n`);
        child.stdin.end();
      }
    } catch {
      // Ignore shutdown write errors
    }

    const killTimer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL');
        }
      } catch {
        // Ignore
      }
    }, 500);
    killTimer.unref();

    child.once('exit', () => {
      clearTimeout(killTimer);
    });
  }

  private ensureWorker(): ChildProcessWithoutNullStreams | null {
    if (this.disposed || !this.location) return null;
    if (this.child && this.child.exitCode === null && this.child.signalCode === null) {
      return this.child;
    }

    this.lastStderr = '';
    let child: ChildProcessWithoutNullStreams;
    try {
      child = this.spawnFn(this.location.binPath, this.spawnArgs, {
        env: {
          ...this.baseEnv,
          LOCAL_AI_HOME: this.location.localAiHome,
          HF_HUB_OFFLINE: '1',
          HF_HUB_DISABLE_TELEMETRY: '1',
          TOKENIZERS_PARALLELISM: 'false',
        },
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch {
      return null;
    }

    this.child = child;
    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.rl = rl;

    rl.on('line', (line) => {
      if (this.child !== child) return;
      this.handleWorkerLine(line);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.lastStderr = (this.lastStderr + text).slice(-1024);
    });

    child.stdin.on('error', () => {
      // Handled by exit/error listener below
    });

    const handleTermination = () => {
      if (this.child !== child) return;
      this.child = null;
      if (this.rl === rl) {
        rl.removeAllListeners();
        rl.close();
        this.rl = null;
      }
      const active = this.activeSession;
      this.activeSession = null;
      if (active) {
        active.onEvent({
          type: 'error',
          code: 'WORKER_EXITED',
          message: this.lastStderr.trim() || 'Speech worker exited unexpectedly',
        });
      }
    };

    child.once('error', handleTermination);
    child.once('exit', handleTermination);

    return child;
  }

  private writeCommand(payload: Record<string, unknown>): boolean {
    const child = this.child;
    if (!child || !child.stdin.writable || child.stdin.destroyed) {
      return false;
    }
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`);
      return true;
    } catch {
      return false;
    }
  }

  private handleWorkerLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = parsed.type;
    if (type === 'ready' || type === 'pong' || type === 'warmed' || type === 'bye') {
      return;
    }
    if (type === 'idle_exit') {
      // Allow child to exit cleanly; clear handle so next session spawns fresh
      const active = this.activeSession;
      if (!active) {
        this.child = null;
        this.rl?.removeAllListeners();
        this.rl?.close();
        this.rl = null;
      }
      return;
    }

    const sessionId = typeof parsed.session_id === 'string' ? parsed.session_id : undefined;
    const active = this.activeSession;
    if (!active) return;
    if (sessionId && sessionId !== active.sessionId) return;

    if (type === 'status' && parsed.state === 'loading_model') {
      active.onEvent({ type: 'status', state: 'loading_model' });
      return;
    }
    if (type === 'started') {
      active.onEvent({ type: 'status', state: 'listening' });
      return;
    }
    if (type === 'partial') {
      active.onEvent({
        type: 'partial',
        committed: typeof parsed.committed === 'string' ? parsed.committed : '',
        partial: typeof parsed.partial === 'string' ? parsed.partial : '',
        text: typeof parsed.text === 'string' ? parsed.text : '',
      });
      return;
    }
    if (type === 'final') {
      this.activeSession = null;
      active.onEvent({
        type: 'final',
        committed: typeof parsed.committed === 'string' ? parsed.committed : '',
        partial: '',
        text: typeof parsed.text === 'string' ? parsed.text : '',
        durationSec: typeof parsed.duration_sec === 'number' ? parsed.duration_sec : 0,
      });
      return;
    }
    if (type === 'canceled') {
      this.activeSession = null;
      active.onEvent({ type: 'canceled' });
      return;
    }
    if (type === 'error') {
      const code = typeof parsed.code === 'string' ? parsed.code : 'WORKER_ERROR';
      const message = typeof parsed.message === 'string' ? parsed.message : 'Speech worker error';
      if (FATAL_SESSION_ERROR_CODES.has(code)) {
        this.activeSession = null;
      }
      active.onEvent({ type: 'error', code, message });
    }
  }
}
