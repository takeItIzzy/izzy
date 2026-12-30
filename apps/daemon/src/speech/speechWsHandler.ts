import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { SpeechClientControlMessageSchema, type SpeechServerEvent } from '@izzy/shared';
import { WebSocket, WebSocketServer, type RawData } from 'ws';
import type { SpeechWorkerClient } from './speechWorkerClient';

const MAX_PCM_BYTES = 16_000 * 2 * 60 * 5; // 5 minutes of 16kHz Int16 mono PCM

function rawDataToBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

function sendEvent(ws: WebSocket, event: SpeechServerEvent): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(event));
  }
}

export class SpeechWsHandler {
  private readonly wss = new WebSocketServer({
    noServer: true,
    maxPayload: 1024 * 1024,
  });
  private readonly sockets = new Set<WebSocket>();

  constructor(private readonly worker: SpeechWorkerClient) {}

  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    this.wss.handleUpgrade(req, socket, head, (ws) => {
      this.attachClient(ws);
    });
  }

  close(): void {
    for (const ws of this.sockets) {
      ws.close(1001, 'Daemon shutting down');
    }
    this.sockets.clear();
    this.wss.close();
  }

  private attachClient(ws: WebSocket): void {
    this.sockets.add(ws);

    const caps = this.worker.getCapabilities();
    if (!caps.available) {
      sendEvent(ws, {
        type: 'error',
        code: 'SPEECH_UNAVAILABLE',
        message: 'Local speech service unavailable',
      });
      ws.close(1011, 'Speech unavailable');
      this.sockets.delete(ws);
      return;
    }

    sendEvent(ws, {
      type: 'ready',
      ...(caps.model ? { model: caps.model } : {}),
      sampleRate: 16_000,
    });

    let activeSessionId: string | null = null;
    let totalBytes = 0;

    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        if (!activeSessionId) return;
        const buf = rawDataToBuffer(data);
        if (totalBytes + buf.byteLength > MAX_PCM_BYTES) {
          const id = activeSessionId;
          sendEvent(ws, {
            type: 'error',
            code: 'AUDIO_LIMIT_EXCEEDED',
            message: 'Recording exceeded maximum length',
          });
          this.worker.finishSession(id);
          return;
        }
        totalBytes += buf.byteLength;
        this.worker.sendAudioPcm16(activeSessionId, buf);
        return;
      }

      let rawJson: unknown;
      try {
        rawJson = JSON.parse(rawDataToBuffer(data).toString('utf8'));
      } catch {
        sendEvent(ws, { type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON message' });
        return;
      }

      const parsed = SpeechClientControlMessageSchema.safeParse(rawJson);
      if (!parsed.success) {
        sendEvent(ws, {
          type: 'error',
          code: 'INVALID_MESSAGE',
          message: 'Invalid speech control message',
        });
        return;
      }

      const msg = parsed.data;
      if (msg.type === 'start') {
        if (activeSessionId) {
          this.worker.cancelSession(activeSessionId);
          activeSessionId = null;
        }
        const sessionId = crypto.randomUUID();
        activeSessionId = sessionId;
        totalBytes = 0;
        this.worker.startSession({
          sessionId,
          ...(msg.language ? { language: msg.language } : {}),
          ...(msg.hotwords ? { hotwords: msg.hotwords } : {}),
          onEvent: (event) => {
            if (activeSessionId === sessionId) {
              if (event.type === 'final' || event.type === 'canceled') {
                activeSessionId = null;
              } else if (
                event.type === 'error' &&
                (event.code === 'START_FAILED' ||
                  event.code === 'FINISH_FAILED' ||
                  event.code === 'WORKER_EXITED' ||
                  event.code === 'SPEECH_UNAVAILABLE' ||
                  event.code === 'WORKER_SPAWN_FAILED' ||
                  event.code === 'WORKER_WRITE_FAILED')
              ) {
                activeSessionId = null;
              }
            }
            sendEvent(ws, event);
          },
        });
        return;
      }

      if (msg.type === 'finish') {
        if (!activeSessionId) {
          sendEvent(ws, {
            type: 'final',
            committed: '',
            partial: '',
            text: '',
            durationSec: 0,
          });
          return;
        }
        const started = this.worker.finishSession(activeSessionId);
        if (!started) {
          activeSessionId = null;
          sendEvent(ws, {
            type: 'final',
            committed: '',
            partial: '',
            text: '',
            durationSec: 0,
          });
        }
        return;
      }

      if (msg.type === 'cancel') {
        if (!activeSessionId) {
          sendEvent(ws, { type: 'canceled' });
          return;
        }
        const id = activeSessionId;
        activeSessionId = null;
        this.worker.cancelSession(id);
      }
    });

    ws.on('close', () => {
      this.sockets.delete(ws);
      if (activeSessionId) {
        const id = activeSessionId;
        activeSessionId = null;
        this.worker.cancelSession(id);
      }
    });
  }
}
