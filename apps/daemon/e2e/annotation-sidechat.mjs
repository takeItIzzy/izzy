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
  const repoDir = path.join(baseDir, 'demo-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# E2E Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createFakeAnnotationE2ECodex() {
  let releaseSlowTurn = null;
  let interruptedCount = 0;
  const openCalls = [];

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
    openSession: async (input) => {
      openCalls.push({ productSessionId: input.productSessionId, accessMode: input.accessMode });
      return {
        provider: 'codex',
        providerSessionId: `thr_${input.accessMode}_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_handle, input, signal) {
      const q = createAsyncEventQueue();
      void (async () => {
        if (input.text.includes('SLOW_MAIN_TURN')) {
          q.push({ type: 'reasoning_delta', itemId: 'r_slow', delta: 'Working on slow main turn...' });
          const aborted = await new Promise((resolve) => {
            if (signal?.aborted) {
              interruptedCount += 1;
              resolve(true);
              return;
            }
            const onAbort = () => {
              interruptedCount += 1;
              releaseSlowTurn = null;
              resolve(true);
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            releaseSlowTurn = () => {
              signal?.removeEventListener('abort', onAbort);
              releaseSlowTurn = null;
              resolve(false);
            };
          });
          if (aborted) {
            q.push({ type: 'turn_interrupted' });
            q.finish();
            return;
          }
          q.push({ type: 'assistant_delta', itemId: 'm_slow', delta: 'Slow main turn completed cleanly.' });
        } else if (input.text.includes('ARCHITECTURE_OVERVIEW')) {
          q.push({
            type: 'assistant_delta',
            itemId: 'm_arch',
            delta:
              'Architecture overview: Izzy uses a decoupled daemon and React UI with SQLite persistence and MCP bridge for reliable coordination.',
          });
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Reply for: ${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {
      interruptedCount += 1;
    },
    closeSession: async () => {},
  };

  return {
    adapter,
    openCalls,
    releaseSlowTurn: () => releaseSlowTurn?.(),
    getInterruptedCount: () => interruptedCount,
  };
}

async function selectSubstringInBlock(page, turnIndex, needle) {
  const ok = await page.evaluate(
    ({ idx, substr }) => {
      const blocks = Array.from(document.querySelectorAll('main [data-annotatable="true"]'));
      const block = blocks[idx];
      if (!block) return false;
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let fullText = '';
      let node;
      while ((node = walker.nextNode())) {
        const text = node.textContent || '';
        if (!text) continue;
        nodes.push({ node, start: fullText.length, end: fullText.length + text.length });
        fullText += text;
      }
      const matchIndex = fullText.indexOf(substr);
      if (matchIndex === -1) return false;
      const matchEnd = matchIndex + substr.length;
      const startEntry = nodes.find((n) => n.end > matchIndex);
      const endEntry = nodes.find((n) => n.end >= matchEnd);
      if (!startEntry || !endEntry) return false;
      const range = document.createRange();
      range.setStart(startEntry.node, matchIndex - startEntry.start);
      range.setEnd(endEntry.node, matchEnd - endEntry.start);
      const sel = window.getSelection();
      if (!sel) return false;
      sel.removeAllRanges();
      sel.addRange(range);
      block.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return true;
    },
    { idx: turnIndex, substr: needle },
  );
  assert.equal(ok, true, `Failed to select substring "${needle}" in block ${turnIndex}`);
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

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ann-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-ann-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeAnnotationE2ECodex();
  const container = createDaemonContainer(config, { adapters: { codex: fake.adapter } });
  await container.mcpBridge.start();
  await container.modelCatalogService.refreshAll();
  await container.directoryService.addDirectory(repoDir);

  const honoListener = getRequestListener(container.app.fetch);
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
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
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const executablePath = await findBrowserExecutable();
  const browser = await chromium.launch({ executablePath, headless: true });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });

    const mainPane = page.locator('main');
    const mainChat = mainPane.locator('[data-main-chat="true"]');
    const rightDrawer = mainPane.locator('[data-tab-sidechat="true"][data-state="open"]');
    const mainComposer = mainChat.locator('[data-composer-input="true"]');
    const mainSendBtn = mainChat.getByRole('button', { name: '发送消息' });

    await mainComposer.waitFor({ state: 'visible', timeout: 10_000 });

    // 1. Draft workspace guard: tab-scoped SideChat panel does not mount before workspace materialization
    assert.equal(await mainPane.locator('[data-tab-sidechat="true"]').count(), 0, 'SideChat handle must not mount in draft state');

    // 2. First main turn -> reply ready for text selection
    await mainComposer.fill('ARCHITECTURE_OVERVIEW please');
    await mainSendBtn.click();
    await mainChat.getByText('SQLite persistence and MCP bridge').waitFor({ state: 'visible', timeout: 10_000 });
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    const workspaces = container.workspaceRepo.listAll();
    assert.equal(workspaces.length, 1);
    const workspace = workspaces[0];
    const initialTitle = workspace.title;

    // 3. Select fragment -> SelectionToolbar -> 标注 -> immediate highlight + autofocused AnnotationPopover (no repeated quote)
    const annQuote = 'decoupled daemon and React UI';
    await selectSubstringInBlock(page, 0, annQuote);
    const toolbar = page.locator('[data-selection-toolbar="true"]');
    await toolbar.waitFor({ state: 'visible', timeout: 5_000 });
    await toolbar.getByRole('button', { name: '标注' }).click();

    const popover = page.getByRole('dialog', { name: '批注详情' });
    await popover.waitFor({ state: 'visible', timeout: 5_000 });
    const noteBox = popover.getByPlaceholder('添加批注说明...');
    const isFocused = await noteBox.evaluate((el) => document.activeElement === el);
    assert.equal(isFocused, true, 'AnnotationPopover textarea must autofocus immediately');
    const popoverText = await popover.innerText();
    assert.equal(popoverText.includes(annQuote), false, 'AnnotationPopover must not repeat quote text');

    await noteBox.fill('Extract gateway boundary');
    await noteBox.press('Enter');
    await popover.waitFor({ state: 'hidden', timeout: 5_000 });

    // Verify PendingAnnotationTray without 打包发送 or #N numbering
    await mainChat.getByText('待提交批注 · 1 条').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await mainChat.getByRole('button', { name: /打包发送/ }).count(), 0);
    assert.equal(await mainChat.locator('text=/^#1$/').count(), 0);

    // 4. Submit with empty main composer -> annotation renders without fabricated prefix, tray hides
    await mainSendBtn.click();
    const secondTurnEl = mainChat.locator('[id^="turn-"]').nth(1);
    await secondTurnEl.waitFor({ state: 'visible', timeout: 10_000 });
    await secondTurnEl.getByText(annQuote, { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await secondTurnEl.getByText('Extract gateway boundary', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
    const turn2Text = await secondTurnEl.innerText();
    assert.equal(turn2Text.includes('请查看附带附件'), false);
    assert.equal(turn2Text.includes('请结合以下'), false);
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await mainChat.getByText('待提交批注').count(), 0, 'Pending tray must unmount when 0 pending');

    // 5. Select another fragment + user prompt ordering check + ephemeral SideChat draft -> lazy instantiation
    const sideQuote = 'SQLite persistence and MCP bridge';
    await selectSubstringInBlock(page, 0, sideQuote);
    await toolbar.waitFor({ state: 'visible', timeout: 5_000 });
    await toolbar.getByRole('button', { name: '侧边聊天' }).click();

    await rightDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await rightDrawer.getByText('新侧边会话').waitFor({ state: 'visible', timeout: 5_000 });
    await rightDrawer.getByText(sideQuote).waitFor({ state: 'visible', timeout: 5_000 });
    const drawerText = await rightDrawer.innerText();
    assert.equal(drawerText.includes('只读'), false, 'Side chat must not render 只读 badge');
    assert.equal(drawerText.includes('Turn #'), false, 'Side chat must not render Turn # badge');

    // Assert zero side sessions persisted yet in DB
    const sideBeforeSend = container.sessionRepo.listByWorkspace(workspace.id).filter((s) => s.kind === 'side');
    assert.equal(sideBeforeSend.length, 0, 'Ephemeral side draft must not create DB row');

    // Send first side chat message -> instantiates side session, auto-titles, leaves workspace.title unchanged
    const sideComposer = rightDrawer.locator('textarea[placeholder*="输入消息"]');
    const sideSendBtn = rightDrawer.getByRole('button', { name: '发送消息' });
    await sideComposer.fill('Explain MCP bridge isolation');
    await sideSendBtn.click();
    await rightDrawer.getByText('Reply for:').waitFor({ state: 'visible', timeout: 10_000 });
    await sideSendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    const sideAfterSend = container.sessionRepo.listByWorkspace(workspace.id).filter((s) => s.kind === 'side');
    assert.equal(sideAfterSend.length, 1);
    const sideSession = sideAfterSend[0];
    assert.equal(sideSession.title, 'Explain MCP bridge iso...');
    assert.equal(container.workspaceRepo.findById(workspace.id).title, initialTitle);

    const sideOpenCall = fake.openCalls.find((c) => c.productSessionId === sideSession.id);
    assert.equal(sideOpenCall?.accessMode, 'read-only');

    // Clicking + 新建 opens draft, switching back leaves zero ghost sessions
    await rightDrawer.getByRole('button', { name: '新建' }).click();
    await rightDrawer.getByRole('button', { name: '新侧边会话' }).waitFor({ state: 'visible', timeout: 5_000 });
    await rightDrawer.getByRole('button', { name: '新侧边会话' }).click();
    await page.getByRole('button', { name: sideSession.title }).click();
    await rightDrawer.getByText('Reply for:').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      container.sessionRepo.listByWorkspace(workspace.id).filter((s) => s.kind === 'side').length,
      1,
    );

    // 6. Click 跳转 on side-chat quote card -> navigates cleanly without toast error
    await rightDrawer.getByRole('button', { name: '跳转' }).first().click();
    await mainChat.locator('[id^="turn-"]').first().waitFor({ state: 'visible' });
    assert.equal(await page.getByText('未找到对应的历史消息').count(), 0);

    // 7. Queue-safe MCP send_to_session while main session runs a slow turn
    await mainComposer.fill('SLOW_MAIN_TURN stay active');
    await mainSendBtn.click();
    await mainChat.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible', timeout: 10_000 });

    const sideConn = container.mcpBridge.issueSessionConnection(
      sideSession.id,
      workspace.id,
      'side',
      workspace.primarySessionId,
    );
    const mcpRes = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: {
        targetSessionId: workspace.primarySessionId,
        message: 'Side advice: keep provider isolated',
        mode: 'wait',
      },
    });
    assert.equal(mcpRes.json.result.structuredContent.delivery, 'queued');
    assert.equal(fake.getInterruptedCount(), 0);

    const queueTray = mainChat.getByLabel('排队消息列表');
    await queueTray.waitFor({ state: 'visible', timeout: 10_000 });
    await queueTray.getByText('Side advice: keep provider isolated').waitFor({ state: 'visible' });
    await queueTray.getByText(sideSession.title).waitFor({ state: 'visible' });

    // Release slow turn -> completes uninterrupted & auto-drains queued message into Turn 4 with origin chip
    fake.releaseSlowTurn();
    await mainChat.getByText('Slow main turn completed cleanly.').waitFor({ state: 'visible', timeout: 10_000 });
    const fourthTurn = mainChat.locator('[id^="turn-"]').nth(3);
    await fourthTurn.getByText('Side advice: keep provider isolated', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await fourthTurn.getByText('Reply for:').first().waitFor({ state: 'visible', timeout: 10_000 });
    await mainSendBtn.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(fake.getInterruptedCount(), 0);
    assert.equal(await mainChat.getByLabel('排队消息列表').count(), 0);
    await fourthTurn.getByRole('button', { name: sideSession.title }).waitFor({ state: 'visible' });
    const turn4Text = await fourthTurn.innerText();
    assert.ok(
      turn4Text.indexOf(sideSession.title) < turn4Text.indexOf('Side advice: keep provider isolated'),
      'Origin chip must appear before message text',
    );

    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected pageerror: ${pageErrors.join('; ')}`);

    console.log('[e2e] Full-stack Annotation & Side Chat Playwright E2E PASSED');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e] annotation-sidechat FAILED:', err);
  process.exit(1);
});
