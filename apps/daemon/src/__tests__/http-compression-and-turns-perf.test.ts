import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { brotliDecompressSync, gunzipSync } from 'node:zlib';
import { getRequestListener } from '@hono/node-server';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { createCompressionMiddleware, parsePreferredEncoding } from '../http/compressionMiddleware';
import { mountStaticAssetHost } from '../mobile/staticAssetHost';

describe('HTTP compression & turns payload compaction', () => {
  const tempDirs: string[] = [];
  const containers: DaemonContainer[] = [];

  afterEach(async () => {
    for (const c of containers.splice(0)) {
      c.db.close();
    }
    for (const d of tempDirs.splice(0)) {
      await fs.rm(d, { recursive: true, force: true });
    }
  });

  it('parses Accept-Encoding quality weights and prefers br on ties', () => {
    expect(parsePreferredEncoding('gzip, br')).toBe('br');
    expect(parsePreferredEncoding('gzip, deflate')).toBe('gzip');
    expect(parsePreferredEncoding('br;q=0, gzip;q=0.8')).toBe('gzip');
    expect(parsePreferredEncoding('gzip;q=0.5, br;q=0.9')).toBe('br');
    expect(parsePreferredEncoding('gzip;q=1, br;q=0.5')).toBe('gzip');
    expect(parsePreferredEncoding('identity')).toBeNull();
    expect(parsePreferredEncoding(undefined)).toBeNull();
  });

  it('compresses large JSON with br/gzip and skips small, binary, and 206 responses', async () => {
    const app = new Hono();
    app.use('*', createCompressionMiddleware());
    const bigPayload = { text: 'izzy-remote-loading-'.repeat(200) };

    app.get('/big', (c) => c.json(bigPayload));
    app.get('/small', (c) => c.json({ ok: true }));
    app.get('/binary', () => new Response(new Uint8Array(2048).fill(7), { headers: { 'Content-Type': 'image/png' } }));
    app.get(
      '/partial',
      () =>
        new Response('a'.repeat(2048), {
          status: 206,
          headers: { 'Content-Type': 'text/plain', 'Content-Range': 'bytes 0-2047/4096' },
        }),
    );

    const brRes = await app.request('/big', { headers: { 'Accept-Encoding': 'gzip, br' } });
    expect(brRes.status).toBe(200);
    expect(brRes.headers.get('content-encoding')).toBe('br');
    expect(brRes.headers.get('vary')).toContain('Accept-Encoding');
    const brRaw = Buffer.from(await brRes.arrayBuffer());
    expect(JSON.parse(brotliDecompressSync(brRaw).toString('utf8'))).toEqual(bigPayload);

    const gzRes = await app.request('/big', { headers: { 'Accept-Encoding': 'gzip' } });
    expect(gzRes.status).toBe(200);
    expect(gzRes.headers.get('content-encoding')).toBe('gzip');
    expect(gzRes.headers.get('vary')).toContain('Accept-Encoding');
    const gzRaw = Buffer.from(await gzRes.arrayBuffer());
    expect(JSON.parse(gunzipSync(gzRaw).toString('utf8'))).toEqual(bigPayload);

    const smallRes = await app.request('/small', { headers: { 'Accept-Encoding': 'br' } });
    expect(smallRes.status).toBe(200);
    expect(smallRes.headers.get('content-encoding')).toBeNull();
    expect(await smallRes.json()).toEqual({ ok: true });

    const binRes = await app.request('/binary', { headers: { 'Accept-Encoding': 'br' } });
    expect(binRes.status).toBe(200);
    expect(binRes.headers.get('content-encoding')).toBeNull();

    const partRes = await app.request('/partial', { headers: { 'Accept-Encoding': 'br' } });
    expect(partRes.status).toBe(206);
    expect(partRes.headers.get('content-encoding')).toBeNull();
  });

  it('compacts oversized tool_call previews on GET /api/sessions/:id/turns while preserving assistant_text', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-turns-compact-'));
    tempDirs.push(tmp);
    const config = loadDaemonConfig({ izzyHome: tmp, token: 'tok-compact' });
    const container = createDaemonContainer(config);
    containers.push(container);

    container.workspaceRepo.insert({
      id: 'ws_1',
      directoryId: null,
      primarySessionId: 'ses_1',
      activeSessionId: 'ses_1',
      title: 'Perf WS',
      kind: 'scratch',
      status: 'active',
      sourcePath: tmp,
      worktreeState: 'none',
      dirtyFilesCount: 0,
      unreferencedCommits: 0,
      lastUsedAt: 1,
      createdAt: 1,
    });
    container.sessionRepo.insert({
      id: 'ses_1',
      workspaceId: 'ws_1',
      kind: 'primary',
      title: 'Perf Session',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 1,
      openedAt: 1,
      createdAt: 1,
      updatedAt: 1,
    });

    const hugeSummary = `python3 - <<'PY'\n${'print("hello world")\n'.repeat(850)}PY`;
    const hugeArgs = `arg_key=${'a'.repeat(2048)}`;
    const hugeOutput = `line1\n${'output-chunk-'.repeat(650)}`;
    const fullAssistantText = '完整回复内容。'.repeat(600);

    container.turnRepo.insertTurn({
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: 'check perf',
      userAttachments: [],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'completed',
      items: [
        {
          id: 'it_tool',
          seq: 1,
          type: 'tool_call',
          tool: {
            id: 't_1',
            name: 'execute',
            summary: hugeSummary,
            argsPreview: hugeArgs,
            outputPreview: hugeOutput,
            status: 'done',
          },
        },
        {
          id: 'it_asst',
          seq: 2,
          type: 'assistant_text',
          text: fullAssistantText,
        },
      ],
      createdAt: 1,
      completedAt: 2,
    });

    const res = await container.app.request('http://127.0.0.1/api/sessions/ses_1/turns?limit=50', {
      headers: {
        authorization: 'Bearer tok-compact',
        'accept-encoding': 'br',
      },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-encoding')).toBe('br');
    expect(res.headers.get('vary')).toContain('Accept-Encoding');

    const decoded = JSON.parse(brotliDecompressSync(Buffer.from(await res.arrayBuffer())).toString('utf8')) as {
      turns: Array<{ items: Array<{ type: string; tool?: { summary: string; argsPreview?: string; outputPreview?: string }; text?: string }> }>;
    };
    const items = decoded.turns[0]!.items;
    const toolItem = items.find((it) => it.type === 'tool_call')!;
    const asstItem = items.find((it) => it.type === 'assistant_text')!;

    expect(toolItem.tool!.summary.length).toBeLessThanOrEqual(160);
    expect(toolItem.tool!.summary).not.toContain('\n');
    expect(toolItem.tool!.argsPreview!.length).toBeLessThanOrEqual(200);
    expect(toolItem.tool!.argsPreview).not.toContain('\n');
    expect(toolItem.tool!.outputPreview!.length).toBeLessThanOrEqual(200);
    expect(toolItem.tool!.outputPreview).not.toContain('\n');
    expect(asstItem.text).toBe(fullAssistantText);
  });

  it('overrides explicit upstream Content-Length and weakens ETag after replacing c.res', async () => {
    const app = new Hono();
    app.use('*', createCompressionMiddleware());
    const html = `<!doctype html><html><body>${'<p>izzy-compression-check</p>'.repeat(80)}</body></html>`;
    const rawBytes = Buffer.byteLength(html);

    app.get(
      '/page',
      () =>
        new Response(html, {
          status: 200,
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Content-Length': String(rawBytes),
            ETag: '"v1"',
          },
        }),
    );

    const cases = [
      { acceptEncoding: 'gzip, br', expected: 'br', decompress: brotliDecompressSync },
      { acceptEncoding: 'gzip', expected: 'gzip', decompress: gunzipSync },
    ] as const;

    for (const { acceptEncoding, expected, decompress } of cases) {
      const res = await app.request('/page', { headers: { 'Accept-Encoding': acceptEncoding } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-encoding')).toBe(expected);
      expect(res.headers.get('vary')).toContain('Accept-Encoding');
      expect(res.headers.get('etag')).toBe('W/"v1"');

      const body = Buffer.from(await res.arrayBuffer());
      const contentLength = Number(res.headers.get('content-length'));
      expect(contentLength).toBe(body.byteLength);
      expect(contentLength).toBeLessThan(rawBytes);
      expect(decompress(body).toString('utf8')).toBe(html);
    }
  });

  it('serves static index.html over real HTTP/1.1 with accurate compressed Content-Length', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-static-compress-'));
    tempDirs.push(tmp);
    const html = `<!doctype html><html lang="zh-CN"><head><title>Izzy</title></head><body>${'<div>izzy-static-payload</div>'.repeat(80)}</body></html>`;
    await fs.writeFile(path.join(tmp, 'index.html'), html, 'utf8');

    const app = new Hono();
    app.use('*', createCompressionMiddleware());
    mountStaticAssetHost(app, tmp);

    const server = http.createServer(getRequestListener(app.fetch));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        throw new Error('Failed to get test server port');
      }

      const fetchWire = (acceptEncoding: string) =>
        new Promise<{ headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port: addr.port,
              path: '/',
              method: 'GET',
              headers: {
                'Accept-Encoding': acceptEncoding,
                Connection: 'close',
              },
            },
            (res) => {
              const chunks: Buffer[] = [];
              res.on('data', (chunk: Buffer) => chunks.push(chunk));
              res.on('aborted', () => reject(new Error('Response aborted prematurely')));
              res.on('error', reject);
              res.on('end', () => {
                resolve({ headers: res.headers, body: Buffer.concat(chunks) });
              });
            },
          );
          req.on('error', reject);
          req.end();
        });

      const rawBytes = Buffer.byteLength(html);
      const brRes = await fetchWire('gzip, br');
      expect(brRes.headers['content-encoding']).toBe('br');
      expect(brRes.headers.vary).toContain('Accept-Encoding');
      expect(Number(brRes.headers['content-length'])).toBe(brRes.body.byteLength);
      expect(brRes.body.byteLength).toBeLessThan(rawBytes);
      expect(brotliDecompressSync(brRes.body).toString('utf8')).toBe(html);

      const gzRes = await fetchWire('gzip');
      expect(gzRes.headers['content-encoding']).toBe('gzip');
      expect(gzRes.headers.vary).toContain('Accept-Encoding');
      expect(Number(gzRes.headers['content-length'])).toBe(gzRes.body.byteLength);
      expect(gzRes.body.byteLength).toBeLessThan(rawBytes);
      expect(gunzipSync(gzRes.body).toString('utf8')).toBe(html);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
