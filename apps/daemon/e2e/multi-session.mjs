import { createServer } from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { getRequestListener } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { createDaemonContainer } from '../src/app';
import { ensureLayoutDirs, loadDaemonConfig } from '../src/config';
import { attachWsUpgrade } from '../src/http/wsHub';
import { createAsyncEventQueue } from '../src/providers/asyncEventQueue';
import { runGit } from '../src/worktree/gitCli';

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

async function initTempRepo(baseDir) {
  const repoDir = path.join(baseDir, 'multi-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Multi-Session Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createFakeMultiSessionCodex() {
  const slowGates = new Map();

  const adapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
      nativeSteer: false,
    },
    checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
    listModels: async () => [
      {
        id: 'gpt-6.3-astra',
        provider: 'codex',
        label: 'GPT-6.3-Astra',
        familyLabel: 'ChatGPT / Codex',
        thinkingOptions: [{ id: 'high', label: 'High' }],
        defaultThinking: 'high',
        supportsVision: true,
      },
    ],
    openSession: async (input) => ({
      provider: 'codex',
      providerSessionId: `thr_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle, input, signal) {
      const q = createAsyncEventQueue();
      void (async () => {
        if (input.text.includes('SLOW_TAB')) {
          q.push({ type: 'reasoning_delta', itemId: `r_${Date.now()}`, delta: 'Slow task running...' });
          const gateKey = input.text.trim();
          const aborted = await new Promise((resolve) => {
            if (signal?.aborted) {
              resolve(true);
              return;
            }
            const onAbort = () => {
              slowGates.delete(gateKey);
              resolve(true);
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            slowGates.set(gateKey, () => {
              signal?.removeEventListener('abort', onAbort);
              slowGates.delete(gateKey);
              resolve(false);
            });
          });
          if (aborted) {
            q.push({ type: 'turn_interrupted' });
            q.finish();
            return;
          }
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Completed gate: ${gateKey}` });
        } else if (input.text.includes('TAB2_ARTIFACT')) {
          const reportPath = path.join(_handle.cwd, 'tab2-report.md');
          await fs.writeFile(reportPath, '# Preview from tab2\n\nWorkspace artifact content\n', 'utf8');
          q.push({ type: 'artifact_candidate', filePath: 'tab2-report.md', title: 'tab2-report.md', kind: 'markdown' });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Created tab2-report.md artifact.' });
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Reply for: ${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return {
    adapter,
    releaseGate: (key) => {
      const fn = slowGates.get(key);
      if (fn) fn();
    },
    hasGate: (key) => slowGates.has(key),
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-multi-session-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-multi-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeMultiSessionCodex();
  const container = createDaemonContainer(config, { adapters: { codex: fake.adapter } });
  await container.mcpBridge.start();
  await container.modelCatalogService.refreshAll();
  await container.directoryService.addDirectory(repoDir);

  const honoListener = getRequestListener(container.app.fetch);
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname === '/page-a') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1 id="page-title">Fixture Page A</h1></body></html>');
      return;
    }
    if (pathname === '/page-b') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<!doctype html><html><body><h1 id="page-title">Fixture Page B</h1></body></html>');
      return;
    }
    if (pathname.startsWith('/api/') || pathname === '/healthz') {
      await honoListener(req, res);
      return;
    }
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(webDistDir, rel);
    const safePath = filePath.startsWith(webDistDir) ? filePath : path.join(webDistDir, 'index.html');
    const target = await fs
      .readFile(safePath)
      .then((buf) => ({ path: safePath, buf }))
      .catch(async () => ({
        path: path.join(webDistDir, 'index.html'),
        buf: await fs.readFile(path.join(webDistDir, 'index.html')),
      }));
    const ext = path.extname(target.path);
    res.writeHead(200, { 'Content-Type': MIME_MAP[ext] || 'application/octet-stream' });
    res.end(target.buf);
  });
  const wss = attachWsUpgrade(server, container.eventBus, token);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const browser = await chromium.launch({
    executablePath: await findBrowserExecutable(),
    headless: true,
    args: ['--no-sandbox'],
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });

    const tabBar = page.locator('[data-session-tab-bar="true"]');
    const mainPane = page.locator('main');
    const mainChat = mainPane.locator('[data-main-chat="true"]');
    const mainComposer = mainChat.locator('[data-composer-input="true"]');
    const mainSendBtn = mainChat.getByRole('button', { name: '发送消息' });
    const sidebar = page.locator('aside').first();

    // 1. Draft workspace hides session tab bar; materializing Workspace 1 auto-creates Tab 1; clicking + opens lazy draft tab
    await mainComposer.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await tabBar.count(), 0, 'Session tab bar must not render in draft workspace state');

    await mainComposer.fill('First message in tab 1');
    await mainSendBtn.click();
    await mainChat.getByText('Reply for: First message in tab 1').waitFor({ state: 'visible', timeout: 10_000 });
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    const workspacesAfterWs1 = container.workspaceRepo.listAll();
    assert.equal(workspacesAfterWs1.length, 1);
    const ws1 = workspacesAfterWs1[0];
    const ws1Primary = container.sessionRepo
      .listByWorkspace(ws1.id)
      .filter((s) => s.kind === 'primary');
    assert.equal(ws1Primary.length, 1);
    const ses1 = ws1Primary[0];
    await tabBar.locator(`[data-session-tab="${ses1.id}"]`).waitFor({ state: 'visible', timeout: 5_000 });

    await tabBar.getByRole('button', { name: '新建会话' }).click();
    await tabBar.locator('[data-session-tab="draft"]').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      container.sessionRepo.listByWorkspace(ws1.id).filter((s) => s.kind === 'primary').length,
      1,
      'Lazy draft tab must not persist a session row before send',
    );

    await mainComposer.fill('TAB2_ARTIFACT generate report');
    await mainSendBtn.click();
    await mainChat.getByText('Created tab2-report.md artifact.').waitFor({ state: 'visible', timeout: 10_000 });
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    const ws1SessionsAfterTab2 = container.sessionRepo
      .listByWorkspace(ws1.id)
      .filter((s) => s.kind === 'primary');
    assert.equal(ws1SessionsAfterTab2.length, 2);
    const ses2 = ws1SessionsAfterTab2.find((s) => s.id !== ses1.id);
    assert.ok(ses2);

    const tab1El = tabBar.locator(`[data-session-tab="${ses1.id}"]`);
    const tab2El = tabBar.locator(`[data-session-tab="${ses2.id}"]`);

    // 2. Concurrent execution across Tab 2 (slow) and Tab 1 (fast) -> background completion badge
    await mainComposer.fill('SLOW_TAB2_GATE');
    await mainSendBtn.click();
    await mainChat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible', timeout: 10_000 });

    await tab1El.click();
    await tab2El.locator('[aria-label="执行中"]').waitFor({ state: 'visible', timeout: 5_000 });
    await mainChat.getByText('Reply for: First message in tab 1').waitFor({ state: 'visible', timeout: 5_000 });
    await mainComposer.fill('Tab 1 concurrent turn');
    await mainSendBtn.click();
    await mainChat.getByText('Reply for: Tab 1 concurrent turn').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(fake.hasGate('SLOW_TAB2_GATE'), true, 'Tab 2 must still be running concurrently');

    fake.releaseGate('SLOW_TAB2_GATE');
    await tab2El.locator('[aria-label="已完成"]').waitFor({ state: 'visible', timeout: 10_000 });
    await tab2El.click();
    await mainChat.getByText('Completed gate: SLOW_TAB2_GATE').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await tab2El.locator('[aria-label="已完成"]').count(), 0);

    // 3. Context menu, rename, close/history animation & reopen, filter (>2 closed), close-right, last-tab fallback
    const historyContainer = tabBar.locator('[data-tab-history-container="true"]');
    assert.notEqual(
      await historyContainer.getAttribute('inert'),
      null,
      'History trigger container must start inert when zero closed tabs exist',
    );

    await tab2El.click({ button: 'right' });
    for (const label of ['复制会话 ID', '重命名会话', '打开侧边聊天', '关闭标签页', '关闭其他标签页', '关闭右侧标签页']) {
      await page.getByRole('menuitem', { name: new RegExp(label) }).waitFor({ state: 'visible', timeout: 5_000 });
    }
    await page.getByRole('menuitem', { name: /重命名会话/ }).click();
    const renameInput = tabBar.locator('input');
    await renameInput.waitFor({ state: 'visible', timeout: 5_000 });
    await renameInput.fill('排查库存超卖');
    await renameInput.press('Enter');
    await tab2El.getByText('排查库存超卖').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(container.sessionRepo.findById(ses2.id)?.title, '排查库存超卖');

    await tab2El.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /关闭标签页/ }).click();
    await tab2El.waitFor({ state: 'hidden', timeout: 5_000 });
    assert.equal(
      await historyContainer.getAttribute('inert'),
      null,
      'History container must become interactive when closed tabs exist',
    );
    const historyBtn = tabBar.getByRole('button', { name: /历史/ });
    await historyBtn.waitFor({ state: 'visible', timeout: 5_000 });

    await historyBtn.click();
    const historyPopover = page.locator('[data-slot="popover-content"]');
    await historyPopover.waitFor({ state: 'visible', timeout: 5_000 });
    await historyPopover.getByText('排查库存超卖').click();
    await tab2El.waitFor({ state: 'visible', timeout: 5_000 });
    assert.notEqual(
      await historyContainer.getAttribute('inert'),
      null,
      'History container must animate back to inert once all closed tabs reopen',
    );

    // Create a 3rd tab quickly so closing all 3 tests close-right, last-tab fallback, and >2 filter input
    await tabBar.getByRole('button', { name: '新建会话' }).click();
    await tabBar.locator('[data-session-tab="draft"]').waitFor({ state: 'visible', timeout: 5_000 });
    await mainComposer.fill('Tab 3 quick message');
    await mainSendBtn.click();
    await mainChat.getByText('Reply for: Tab 3 quick message').waitFor({ state: 'visible', timeout: 10_000 });
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    await tab1El.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /关闭右侧标签页/ }).click();
    await tab2El.waitFor({ state: 'hidden', timeout: 5_000 });

    // Close last remaining open tab -> falls back to clean 新会话 draft tab (3 sessions now closed)
    await tab1El.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /关闭标签页/ }).click();
    await tabBar.locator('[data-session-tab="draft"]').waitFor({ state: 'visible', timeout: 5_000 });

    // Reopen Tab 2 via filter search (>2 closed sessions) and Tab 1 from History
    await historyBtn.click();
    await historyPopover.waitFor({ state: 'visible', timeout: 5_000 });
    await historyPopover.getByPlaceholder('筛选历史会话...').fill('超卖');
    await historyPopover.getByText('排查库存超卖').click();
    await tab2El.waitFor({ state: 'visible', timeout: 5_000 });
    await historyBtn.click();
    await historyPopover.waitFor({ state: 'visible', timeout: 5_000 });
    await historyPopover.getByText(ses1.title).click();
    await tab1El.waitFor({ state: 'visible', timeout: 5_000 });

    // 4. Per-tab SideChat isolation + right-edge pull handle
    await tab1El.click();
    const expandHandle = mainPane.getByRole('button', { name: '展开侧边聊天' });
    await expandHandle.hover();
    const idleBox = await expandHandle.boundingBox();
    assert.ok(idleBox, 'SideChat handle boundingBox must exist');
    await page.mouse.move(idleBox.x + idleBox.width / 2, idleBox.y + idleBox.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(120);
    const pressedBox = await expandHandle.boundingBox();
    assert.ok(pressedBox, 'SideChat handle pressed boundingBox must exist');
    assert.ok(
      Math.abs(pressedBox.y - idleBox.y) < 0.5,
      `SideChat handle must not shift vertically on active press (idle=${idleBox.y}, pressed=${pressedBox.y})`,
    );
    await page.mouse.up();
    const sidePanelOpen = mainPane.locator('[data-tab-sidechat="true"][data-state="open"]');
    await sidePanelOpen.waitFor({ state: 'visible', timeout: 5_000 });
    await sidePanelOpen.getByText('新侧边会话').waitFor({ state: 'visible', timeout: 5_000 });

    await sidePanelOpen.locator('textarea[placeholder*="输入消息"]').fill('Tab 1 side question');
    await sidePanelOpen.getByRole('button', { name: '发送消息' }).click();
    await sidePanelOpen.getByText('Reply for: Tab 1 side question').waitFor({ state: 'visible', timeout: 10_000 });

    // Switch to Tab 2 -> SideChat must be closed; opening Tab 2 SideChat has zero leakage from Tab 1
    await tab2El.click();
    await mainPane.locator('[data-tab-sidechat="true"][data-state="closed"]').waitFor({ state: 'attached', timeout: 5_000 });
    const expandHandle2 = mainPane.getByRole('button', { name: '展开侧边聊天' });
    await expandHandle2.hover();
    await expandHandle2.click();
    await sidePanelOpen.getByText('新侧边会话').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await sidePanelOpen.getByText('Tab 1 side question').count(), 0);

    // Returning to Tab 1 preserves Tab 1 SideChat open with its own session
    await tab1El.click();
    await sidePanelOpen.getByText('Reply for: Tab 1 side question').waitFor({ state: 'visible', timeout: 5_000 });

    // 5. Cross-session workspace Artifacts + provenance jump reopens closed Tab 2
    await tab2El.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /关闭标签页/ }).click();
    await tab2El.waitFor({ state: 'hidden', timeout: 5_000 });

    await mainPane.getByRole('button', { name: /产物/ }).click();
    const rightAside = page.locator('aside[data-drawer-shell="right"]');
    await rightAside.waitFor({ state: 'visible', timeout: 5_000 });
    const tab2Card = rightAside.getByRole('button', { name: /tab2-report\.md/ });
    await tab2Card.waitFor({ state: 'visible', timeout: 5_000 });
    await tab2Card.getByText('Preview from tab2').waitFor({ state: 'visible', timeout: 5_000 });
    await tab2Card.click();
    const previewSheet = rightAside.locator('[data-stacked-layer="sheet"]');
    await previewSheet.getByText('Preview from tab2').waitFor({ state: 'visible', timeout: 5_000 });
    const jumpOriginBtn = previewSheet.getByRole('button', { name: '定位到来源会话' });
    await jumpOriginBtn.getByText('排查库存超卖').waitFor({ state: 'visible', timeout: 5_000 });
    await jumpOriginBtn.click();
    await tab2El.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await tab2El.getByRole('tab').getAttribute('aria-selected'), 'true');

    // 6. Workspace keep-alive Browser pool (A2)
    await mainPane.getByRole('button', { name: '浏览器' }).click();
    const urlInput = rightAside.getByPlaceholder('输入 URL...');
    await urlInput.fill(`${baseUrl}/page-a`);
    await urlInput.press('Enter');
    const ws1Iframe = rightAside.locator(`iframe[data-browser-workspace="${ws1.id}"][data-active="true"]`);
    await ws1Iframe.waitFor({ state: 'attached', timeout: 5_000 });
    await rightAside
      .frameLocator(`iframe[data-browser-workspace="${ws1.id}"]`)
      .getByText('Fixture Page A')
      .waitFor({ state: 'visible', timeout: 10_000 });

    // Mark DOM node inside ws1 iframe to prove zero reload across workspace switching
    await ws1Iframe.evaluate((el) => {
      const iframe = el;
      if (iframe.contentDocument?.body) {
        iframe.contentDocument.body.dataset.keepaliveProbe = 'ws1-alive';
      }
    });

    // Create Workspace 2 and navigate to /page-b
    await sidebar.getByRole('button', { name: '工作区', exact: true }).click();
    await mainComposer.fill('Workspace 2 boot');
    await mainSendBtn.click();
    await mainChat.getByText('Reply for: Workspace 2 boot').waitFor({ state: 'visible', timeout: 10_000 });
    const ws2 = container.workspaceRepo.listAll().find((w) => w.id !== ws1.id);
    assert.ok(ws2);

    assert.equal(
      await rightAside.getAttribute('inert'),
      '',
      'New workspace right drawer must start closed',
    );
    await mainPane.getByRole('button', { name: '浏览器' }).click();

    await urlInput.fill(`${baseUrl}/page-b`);
    await urlInput.press('Enter');
    await rightAside
      .frameLocator(`iframe[data-browser-workspace="${ws2.id}"]`)
      .getByText('Fixture Page B')
      .waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(
      await rightAside.locator(`iframe[data-browser-workspace="${ws1.id}"]`).getAttribute('data-active'),
      'false',
    );

    // Switch back to Workspace 1 -> ws1 iframe stays active & preserved DOM probe without reloading
    await sidebar.getByText(ws1.title, { exact: true }).first().click();
    await rightAside
      .locator(`iframe[data-browser-workspace="${ws1.id}"][data-active="true"]`)
      .waitFor({ state: 'attached', timeout: 5_000 });
    const probeVal = await rightAside
      .locator(`iframe[data-browser-workspace="${ws1.id}"]`)
      .evaluate((el) => el.contentDocument?.body?.dataset.keepaliveProbe ?? null);
    assert.equal(probeVal, 'ws1-alive', 'Workspace 1 browser iframe must stay alive without reloading');
    assert.equal(
      await rightAside.locator(`iframe[data-browser-workspace="${ws2.id}"]`).getAttribute('data-active'),
      'false',
    );

    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected pageerror: ${pageErrors.join('; ')}`);
    console.log('[e2e] Full-stack Multi-Session & Browser Pool Playwright E2E PASSED');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e] multi-session FAILED:', err);
  process.exit(1);
});
