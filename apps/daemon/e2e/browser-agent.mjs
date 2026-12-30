import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { getRequestListener } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { createDaemonContainer } from '../src/app';
import { HttpDesktopBrowserClient } from '../src/browser/desktopBrowserClient';
import { ensureLayoutDirs, loadDaemonConfig } from '../src/config';
import { attachWsUpgrade } from '../src/http/wsHub';

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
};

async function findBrowserExecutable() {
  const candidates = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  const pwRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  try {
    const entries = await fs.readdir(pwRoot);
    for (const entry of entries.sort().reverse()) {
      if (entry.startsWith('chromium_headless_shell-')) {
        for (const arch of ['chrome-headless-shell-mac-arm64', 'chrome-headless-shell-mac-x64']) {
          candidates.unshift(path.join(pwRoot, entry, arch, 'chrome-headless-shell'));
        }
      } else if (entry.startsWith('chromium-')) {
        for (const arch of ['chrome-mac-arm64', 'chrome-mac-x64']) {
          candidates.unshift(
            path.join(
              pwRoot,
              entry,
              arch,
              'Google Chrome for Testing.app',
              'Contents',
              'MacOS',
              'Google Chrome for Testing',
            ),
          );
        }
      }
    }
  } catch {
    // Fallback to system Chrome
  }
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('No Chromium / Chrome binary found for Playwright E2E');
}

async function callMcpRpc(endpointUrl, token, method, params, id = 1) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  return { status: res.status, json: await res.json() };
}

async function startMockDesktopBridge() {
  const bridgeToken = 'mock-bridge-tok';
  const mountedSet = new Set();
  const clearedPartitions = [];
  const recordedOps = [];
  let releasePendingAct = null;
  let actStartedResolve = null;
  const fakePngB64 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString('base64');

  const srv = createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      if (req.url !== '/browser/rpc' || req.method !== 'POST') {
        res.writeHead(404).end();
        return;
      }
      if (req.headers.authorization !== `Bearer ${bridgeToken}`) {
        res.writeHead(401).end();
        return;
      }
      const rpc = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      recordedOps.push(rpc.op);
      const sendOk = (data) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, data }));
      };

      if (rpc.op === 'check_mounted') {
        // Simulate silent mount completion once the daemon sends waitMs
        if (rpc.waitMs && rpc.waitMs > 0) {
          mountedSet.add(rpc.workspaceId);
        }
        sendOk({
          mounted: mountedSet.has(rpc.workspaceId),
          ...(mountedSet.has(rpc.workspaceId) ? { webContentsId: 9, url: 'http://localhost:5173' } : {}),
        });
        return;
      }
      if (rpc.op === 'inspect') {
        sendOk({
          state: {
            workspaceId: rpc.workspaceId,
            mounted: true,
            url: 'http://localhost:5173/dashboard',
            title: 'Dashboard',
            isLoading: false,
            canGoBack: false,
            canGoForward: false,
            viewport: { width: 440, height: 800 },
          },
          snapshot: {
            url: 'http://localhost:5173/dashboard',
            title: 'Dashboard',
            snapshotId: 'snp_e2e',
            nodeCount: 1,
            truncated: false,
            treeText: '[e1] button "Run"',
            nodes: [{ ref: 'e1', role: 'button', name: 'Run', depth: 0 }],
          },
        });
        return;
      }
      if (rpc.op === 'screenshot') {
        sendOk({
          mimeType: 'image/png',
          dataBase64: fakePngB64,
          width: 440,
          height: 800,
          url: 'http://localhost:5173/dashboard',
          title: 'Dashboard',
        });
        return;
      }
      if (rpc.op === 'act') {
        if (actStartedResolve) {
          actStartedResolve();
          actStartedResolve = null;
        }
        const finish = () =>
          sendOk({
            ok: true,
            completedSteps: rpc.steps.length,
            state: {
              workspaceId: rpc.workspaceId,
              mounted: true,
              url: 'http://localhost:5173/done',
              title: 'Done',
              isLoading: false,
              canGoBack: true,
              canGoForward: false,
              viewport: { width: 440, height: 800 },
            },
          });
        if (releasePendingAct === 'hold') {
          releasePendingAct = finish;
          return;
        }
        finish();
        return;
      }
      if (rpc.op === 'evaluate') {
        sendOk({ ok: true, value: 'ok', truncated: false });
        return;
      }
      if (rpc.op === 'clear_partition') {
        mountedSet.delete(rpc.workspaceId);
        clearedPartitions.push(rpc.workspaceId);
        sendOk({ cleared: true });
        return;
      }
      res.writeHead(400).end(JSON.stringify({ ok: false, code: 'VALIDATION_ERROR', message: 'unknown op' }));
    });
  });

  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/browser/rpc`;
  return {
    url,
    token: bridgeToken,
    fakePngB64,
    clearedPartitions,
    recordedOps,
    holdNextAct: () => {
      releasePendingAct = 'hold';
      return new Promise((resolve) => {
        actStartedResolve = resolve;
      });
    },
    releaseHeldAct: () => {
      if (typeof releasePendingAct === 'function') {
        const fn = releasePendingAct;
        releasePendingAct = null;
        fn();
      }
    },
    close: () => new Promise((r) => srv.close(r)),
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-browser-agent-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const bridge = await startMockDesktopBridge();

  const config = loadDaemonConfig({
    izzyHome: tmpRoot,
    port: 0,
    token: 'e2e-browser-token',
    desktopBrowserBridgeUrl: bridge.url,
    desktopBrowserBridgeToken: bridge.token,
  });
  await ensureLayoutDirs(config);

  const container = createDaemonContainer(config, {
    desktopBrowserClient: new HttpDesktopBrowserClient(bridge.url, bridge.token),
  });
  const mcpEndpoint = await container.mcpBridge.start();

  const apiListener = getRequestListener(container.app.fetch);
  const server = createServer(async (req, res) => {
    const reqPath = (req.url ?? '/').split('?')[0];
    if (reqPath.startsWith('/api/') || reqPath === '/healthz') {
      return apiListener(req, res);
    }
    const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
    const candidate = path.resolve(webDistDir, rel);
    if (!candidate.startsWith(webDistDir)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    try {
      const data = await fs.readFile(candidate);
      const ext = path.extname(candidate);
      res.writeHead(200, { 'Content-Type': MIME_MAP[ext] ?? 'application/octet-stream' });
      res.end(data);
    } catch {
      const indexHtml = await fs.readFile(path.join(webDistDir, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(indexHtml);
    }
  });
  const wss = attachWsUpgrade(server, container.eventBus, config.token);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Seed one workspace + primary & side MCP connections
  const { workspace, session } = container.workspaceService.createDraftWorkspace({
    directoryId: null,
  });
  const primaryConn = container.mcpBridge.issueSessionConnection(
    session.id,
    workspace.id,
    'primary',
  );
  const sideConn = container.mcpBridge.issueSessionConnection(
    'ses_e2e_side',
    workspace.id,
    'side',
    session.id,
  );

  const browser = await chromium.launch({
    executablePath: await findBrowserExecutable(),
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1380, height: 860 } });
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto(`${baseUrl}/?token=${config.token}`, { waitUntil: 'networkidle' });

    // Right drawer starts closed on fresh workspace before the agent invokes browser tools
    await page.getByRole('button', { name: '浏览器' }).waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(
      await page.locator('aside[data-drawer-shell="right"]').getAttribute('inert'),
      '',
      'Right drawer must start closed/inert on fresh workspace',
    );

    // 1. Primary calls browser_inspect -> triggers browser_ensure_mounted silently without opening drawer
    const inspectRes = await callMcpRpc(mcpEndpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'browser_inspect',
      arguments: { include: ['state', 'snapshot'] },
    });
    assert.equal(Boolean(inspectRes.json.result.isError), false);
    assert.equal(inspectRes.json.result.structuredContent.snapshot.treeText, '[e1] button "Run"');

    // Silent keep-alive iframe mounted inside inert right aside
    const wsIframe = page.locator(`iframe[data-browser-workspace="${workspace.id}"]`);
    await wsIframe.waitFor({ state: 'attached', timeout: 5_000 });
    const rightAside = page.locator('aside[data-drawer-shell="right"]');
    assert.equal(await rightAside.getAttribute('inert'), '', 'Right drawer must remain closed/inert');

    // 2. Hold browser_act open and verify header running dot + aura running state
    const actStarted = bridge.holdNextAct();
    const actPromise = callMcpRpc(mcpEndpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'browser_act',
      arguments: {
        steps: [
          { action: 'goto', url: 'http://localhost:5173/dashboard' },
          { action: 'click', ref: 'e1' },
        ],
      },
    });
    await actStarted;
    await page.locator('[data-browser-running-orb]').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      await page.locator('[data-browser-aura]').getAttribute('data-running'),
      'true',
      'Aura canvas must reflect running state while browser_act is active',
    );
    assert.equal(await rightAside.getAttribute('inert'), '', 'Drawer stays closed during browser_act');

    bridge.releaseHeldAct();
    const actRes = await actPromise;
    assert.equal(actRes.json.result.structuredContent.ok, true);
    assert.equal(actRes.json.result.structuredContent.completedSteps, 2);

    await page.locator('[data-browser-running-orb]').waitFor({ state: 'detached', timeout: 5_000 });
    assert.equal(await page.locator('[data-browser-aura]').getAttribute('data-running'), 'false');

    // 3. browser_screenshot returns native MCP image block
    const shotRes = await callMcpRpc(mcpEndpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'browser_screenshot',
      arguments: {},
    });
    assert.equal(shotRes.json.result.content[0].type, 'image');
    assert.equal(shotRes.json.result.content[0].data, bridge.fakePngB64);

    // 4. Side session read-only enforcement
    const sideInspect = await callMcpRpc(mcpEndpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_inspect',
      arguments: { include: ['state'] },
    });
    assert.equal(Boolean(sideInspect.json.result.isError), false);
    const sideAct = await callMcpRpc(mcpEndpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_act',
      arguments: { steps: [{ action: 'reload' }] },
    });
    assert.equal(sideAct.json.result.isError, true);
    const sideEval = await callMcpRpc(mcpEndpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_eval',
      arguments: { expression: '1+1' },
    });
    assert.equal(sideEval.json.result.isError, true);

    // 5. Archiving workspace clears partition on desktop bridge and evicts silent browser frame
    await container.worktreeService.archiveWorkspace(workspace.id, true);
    assert.deepEqual(bridge.clearedPartitions, [workspace.id]);
    await wsIframe.waitFor({ state: 'detached', timeout: 5_000 });

    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected pageerror: ${pageErrors.join('; ')}`);
    console.log('[e2e] Built-in Browser Agent Full-Stack Playwright E2E PASSED');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((r) => server.close(r));
    await container.close();
    await bridge.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e] browser-agent FAILED:', err);
  process.exit(1);
});
