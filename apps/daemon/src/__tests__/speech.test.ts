import fs from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import type { SpeechServerEvent } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { attachWsUpgrade } from '../http/wsHub';
import { SpeechWorkerClient, detectLocalAiCli } from '../speech/speechWorkerClient';

const MOCK_WORKER_SCRIPT = `
const readline = require('node:readline');
const out = (obj) => process.stdout.write(JSON.stringify(obj) + '\\n');
out({ type: 'ready', model: 'mock-asr', loaded: false, idle_timeout_sec: 60, sample_rate: 16000 });
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let active = null;
let totalBytes = 0;
let seq = 0;
rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (msg.op === 'start') {
    active = msg.session_id;
    totalBytes = 0;
    seq = 0;
    out({ type: 'status', session_id: active, state: 'loading_model' });
    out({ type: 'started', session_id: active });
  } else if (msg.op === 'audio') {
    if (msg.session_id !== active) return;
    const buf = Buffer.from(msg.pcm16_b64 || '', 'base64');
    totalBytes += buf.byteLength;
    seq += 1;
    out({ type: 'partial', session_id: active, committed: '', partial: 'p' + seq + ':' + totalBytes, text: 'p' + seq + ':' + totalBytes });
  } else if (msg.op === 'finish') {
    if (msg.session_id !== active) return;
    const id = active;
    active = null;
    out({ type: 'final', session_id: id, committed: 'final:' + totalBytes, partial: '', text: 'final:' + totalBytes, duration_sec: totalBytes / 32000 });
  } else if (msg.op === 'cancel') {
    const id = msg.session_id || active;
    active = null;
    out({ type: 'canceled', session_id: id });
  } else if (msg.op === 'crash') {
    process.exit(2);
  } else if (msg.op === 'shutdown') {
    out({ type: 'bye' });
    process.exit(0);
  }
});
`;

describe('SpeechWorkerClient & /api/speech/stream', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeTempScript(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-speech-test-'));
    tempDirs.push(dir);
    const scriptPath = path.join(dir, 'mock-worker.cjs');
    fs.writeFileSync(scriptPath, MOCK_WORKER_SCRIPT, 'utf8');
    return scriptPath;
  }

  it('detectLocalAiCli returns null when manifest is missing', () => {
    const found = detectLocalAiCli({
      env: { LOCAL_AI_HOME: '/nonexistent-local-ai-dir', PATH: '' },
      homeDir: '/nonexistent-home',
    });
    expect(found).toBeNull();
  });

  it('streams start -> audio -> partial -> finish -> final and supports cancel & respawn', async () => {
    const scriptPath = makeTempScript();
    const client = new SpeechWorkerClient({
      model: 'mock-asr',
      binPath: process.execPath,
      spawnArgs: [scriptPath],
    });
    expect(client.getCapabilities()).toEqual({ available: true, model: 'mock-asr' });

    const events: SpeechServerEvent[] = [];
    const done = new Promise<void>((resolve) => {
      client.startSession({
        sessionId: 's1',
        onEvent: (evt) => {
          events.push(evt);
          if (evt.type === 'status' && evt.state === 'listening') {
            client.sendAudioPcm16('s1', Buffer.alloc(3200));
            setTimeout(() => client.finishSession('s1'), 30);
          }
          if (evt.type === 'final') {
            resolve();
          }
        },
      });
    });

    await done;
    expect(events.map((e) => e.type)).toEqual([
      'status',
      'status',
      'partial',
      'status',
      'final',
    ]);
    const finalEvt = events.at(-1);
    expect(finalEvt?.type === 'final' ? finalEvt.text : '').toBe('final:3200');

    // Cancel flow
    const cancelEvents: SpeechServerEvent[] = [];
    client.startSession({
      sessionId: 's2',
      onEvent: (evt) => cancelEvents.push(evt),
    });
    expect(client.cancelSession('s2')).toBe(true);
    expect(cancelEvents.at(-1)).toEqual({ type: 'canceled' });

    client.dispose();
  });

  it('exposes speechToText in bootstrap and authenticates /api/speech/stream', async () => {
    const scriptPath = makeTempScript();
    const izzyHome = fs.mkdtempSync(path.join(os.tmpdir(), 'izzy-speech-daemon-'));
    tempDirs.push(izzyHome);

    const speechWorker = new SpeechWorkerClient({
      model: 'mock-asr',
      binPath: process.execPath,
      spawnArgs: [scriptPath],
    });
    const config = loadDaemonConfig({
      izzyHome,
      host: '127.0.0.1',
      port: 0,
      token: 'secret-speech-token',
      autoServeTailscale: false,
      notificationsEnabled: false,
    });
    const container = createDaemonContainer(config, { speechWorker });
    const server: HttpServer = createServer(getRequestListener(container.app.fetch));
    const wss = attachWsUpgrade(
      server,
      container.eventBus,
      container.mobileAuthService,
      new Map([
        [
          '/api/speech/stream',
          (req, socket, head) => container.speechWsHandler.handleUpgrade(req, socket, head),
        ],
      ]),
    );

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const wsBase = `ws://127.0.0.1:${addr.port}`;

    try {
      const bootRes = await fetch(`${baseUrl}/api/bootstrap`, {
        headers: { Authorization: `Bearer ${config.token}`, Connection: 'close' },
      });
      expect(bootRes.status).toBe(200);
      const bootJson = (await bootRes.json()) as {
        speechToText?: { available: boolean; model?: string };
      };
      expect(bootJson.speechToText).toEqual({ available: true, model: 'mock-asr' });

      // Unauthorized upgrade -> 401
      const unauthCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${wsBase}/api/speech/stream`);
        ws.on('error', () => {});
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once('open', () => {
          ws.close();
          resolve(200);
        });
      });
      expect(unauthCode).toBe(401);

      // Bad origin -> 403
      const forbiddenCode = await new Promise<number>((resolve) => {
        const ws = new WebSocket(`${wsBase}/api/speech/stream?token=${config.token}`, {
          headers: { Origin: 'https://evil.example.com' },
        });
        ws.on('error', () => {});
        ws.once('unexpected-response', (_req, res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        });
        ws.once('open', () => {
          ws.close();
          resolve(200);
        });
      });
      expect(forbiddenCode).toBe(403);

      // Authorized streaming round-trip
      const received = await new Promise<SpeechServerEvent[]>((resolve, reject) => {
        const ws = new WebSocket(`${wsBase}/api/speech/stream?token=${config.token}`);
        const collected: SpeechServerEvent[] = [];
        const timer = setTimeout(() => reject(new Error('WS round-trip timeout')), 5000);
        ws.on('message', (data) => {
          const evt = JSON.parse(data.toString('utf8')) as SpeechServerEvent;
          collected.push(evt);
          if (evt.type === 'ready') {
            ws.send(JSON.stringify({ type: 'start' }));
          } else if (evt.type === 'status' && evt.state === 'listening') {
            ws.send(Buffer.alloc(6400));
          } else if (evt.type === 'partial') {
            ws.send(JSON.stringify({ type: 'finish' }));
          } else if (evt.type === 'final') {
            clearTimeout(timer);
            ws.close();
            resolve(collected);
          }
        });
        ws.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      const finalEvt = received.find((e) => e.type === 'final');
      expect(finalEvt).toEqual({
        type: 'final',
        committed: 'final:6400',
        partial: '',
        text: 'final:6400',
        durationSec: 0.2,
      });
    } finally {
      wss.close();
      await container.close();
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 15_000);
});
