import type { SpeechClientControlMessage, SpeechServerEvent } from '@izzy/shared';
import { daemonClient } from '@/api/daemonClient';

const MAX_PENDING_CHUNKS = 64;
const FINISH_TIMEOUT_MS = 15_000;

function buildSpeechWsUrl(): string {
  const conn = daemonClient.getConnection();
  const base = conn.baseUrl.trim();
  const httpOrigin = base
    ? base.replace(/\/+$/, '')
    : typeof window !== 'undefined'
      ? window.location.origin
      : 'http://127.0.0.1:41931';
  const wsOrigin = httpOrigin.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
  const tokenQuery = conn.token ? `?token=${encodeURIComponent(conn.token)}` : '';
  return `${wsOrigin}/api/speech/stream${tokenQuery}`;
}

export interface SpeechStreamStartOptions {
  readonly language?: string;
  readonly hotwords?: readonly string[];
  readonly onEvent: (event: SpeechServerEvent) => void;
}

export class SpeechStreamClient {
  private ws: WebSocket | null = null;
  private pendingChunks: ArrayBuffer[] = [];
  private finishRequested = false;
  private closed = false;
  private lastText = '';
  private finishResolve: ((text: string) => void) | null = null;
  private finishReject: ((err: Error) => void) | null = null;
  private finishTimer: number | null = null;

  openAndStart(opts: SpeechStreamStartOptions): void {
    this.close();
    this.closed = false;
    this.finishRequested = false;
    this.pendingChunks = [];
    this.lastText = '';

    const socket = new WebSocket(buildSpeechWsUrl());
    socket.binaryType = 'arraybuffer';
    this.ws = socket;

    const sendControl = (msg: SpeechClientControlMessage) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify(msg));
      }
    };

    socket.onopen = () => {
      if (this.closed || this.ws !== socket) return;
      sendControl({
        type: 'start',
        ...(opts.language ? { language: opts.language } : {}),
        ...(opts.hotwords && opts.hotwords.length > 0 ? { hotwords: [...opts.hotwords] } : {}),
      });
      for (const chunk of this.pendingChunks) {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(chunk);
        }
      }
      this.pendingChunks = [];
      if (this.finishRequested) {
        sendControl({ type: 'finish' });
      }
    };

    socket.onmessage = (evt) => {
      if (this.closed || this.ws !== socket || typeof evt.data !== 'string') return;
      let parsed: SpeechServerEvent;
      try {
        parsed = JSON.parse(evt.data) as SpeechServerEvent;
      } catch {
        return;
      }

      if (parsed.type === 'partial') {
        this.lastText = parsed.text;
        opts.onEvent(parsed);
        return;
      }
      if (parsed.type === 'final') {
        this.lastText = parsed.text;
        opts.onEvent(parsed);
        this.settleFinish(parsed.text);
        this.close();
        return;
      }
      if (parsed.type === 'canceled') {
        opts.onEvent(parsed);
        this.settleFinish(this.lastText);
        this.close();
        return;
      }
      if (parsed.type === 'error') {
        opts.onEvent(parsed);
        this.rejectFinish(new Error(parsed.message));
        if (
          parsed.code === 'SPEECH_UNAVAILABLE' ||
          parsed.code === 'START_FAILED' ||
          parsed.code === 'FINISH_FAILED' ||
          parsed.code === 'WORKER_EXITED' ||
          parsed.code === 'WORKER_SPAWN_FAILED' ||
          parsed.code === 'WORKER_WRITE_FAILED'
        ) {
          this.close();
        }
        return;
      }
      opts.onEvent(parsed);
    };

    socket.onerror = () => {
      if (this.closed || this.ws !== socket) return;
      opts.onEvent({
        type: 'error',
        code: 'WS_ERROR',
        message: 'Speech stream connection error',
      });
      this.rejectFinish(new Error('Speech stream connection error'));
    };

    socket.onclose = () => {
      if (this.ws === socket) {
        this.ws = null;
      }
      if (this.finishResolve) {
        this.rejectFinish(new Error('Speech stream closed before final result'));
      }
    };
  }

  sendPcm16(buffer: ArrayBuffer): void {
    if (this.closed || this.finishRequested) return;
    const socket = this.ws;
    if (!socket) return;
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(buffer);
      return;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
      if (this.pendingChunks.length >= MAX_PENDING_CHUNKS) {
        this.pendingChunks.shift();
      }
      this.pendingChunks.push(buffer);
    }
  }

  finish(): Promise<string> {
    if (this.closed || !this.ws) {
      return Promise.resolve(this.lastText);
    }
    if (this.finishRequested) {
      return new Promise<string>((resolve, reject) => {
        const prevResolve = this.finishResolve;
        const prevReject = this.finishReject;
        this.finishResolve = (text) => {
          prevResolve?.(text);
          resolve(text);
        };
        this.finishReject = (err) => {
          prevReject?.(err);
          reject(err);
        };
      });
    }
    this.finishRequested = true;
    const socket = this.ws;
    return new Promise<string>((resolve, reject) => {
      this.finishResolve = resolve;
      this.finishReject = reject;
      this.finishTimer = window.setTimeout(() => {
        this.rejectFinish(new Error('Speech finalization timed out'));
        this.close();
      }, FINISH_TIMEOUT_MS);
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'finish' } satisfies SpeechClientControlMessage));
      }
    });
  }

  cancel(): void {
    const socket = this.ws;
    this.pendingChunks = [];
    if (socket && socket.readyState === WebSocket.OPEN) {
      try {
        socket.send(JSON.stringify({ type: 'cancel' } satisfies SpeechClientControlMessage));
      } catch {
        // Ignore send errors on cancel
      }
    }
    this.settleFinish(this.lastText);
    this.close();
  }

  close(): void {
    this.closed = true;
    this.pendingChunks = [];
    this.clearFinishTimer();
    const socket = this.ws;
    this.ws = null;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN) {
        try {
          socket.close();
        } catch {
          // Ignore close errors
        }
      }
    }
  }

  private settleFinish(text: string): void {
    this.clearFinishTimer();
    const resolve = this.finishResolve;
    this.finishResolve = null;
    this.finishReject = null;
    resolve?.(text);
  }

  private rejectFinish(err: Error): void {
    this.clearFinishTimer();
    const reject = this.finishReject;
    this.finishResolve = null;
    this.finishReject = null;
    reject?.(err);
  }

  private clearFinishTimer(): void {
    if (this.finishTimer !== null) {
      window.clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
  }
}
