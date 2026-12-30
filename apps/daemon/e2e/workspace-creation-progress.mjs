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

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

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
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Demo Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createFakeProvisioningCodex() {
  let blockOpenSession = false;
  let openGate = null;
  let openStarted = null;
  let closedHandlesCount = 0;

  const adapter = {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSteer: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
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
      openStarted?.resolve();
      if (blockOpenSession) {
        openGate = Promise.withResolvers();
        await openGate.promise;
      }
      return {
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(_handle, input) {
      const q = createAsyncEventQueue();
      void (async () => {
        q.push({
          type: 'assistant_delta',
          itemId: 'msg_1',
          delta: `Reply: ${input.text}`,
        });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {
      closedHandlesCount += 1;
    },
  };

  return {
    adapter,
    enableOpenGate() {
      blockOpenSession = true;
      openStarted = Promise.withResolvers();
      openGate = null;
    },
    waitForOpenStarted() {
      return openStarted?.promise ?? Promise.resolve();
    },
    releaseOpen() {
      blockOpenSession = false;
      openGate?.resolve();
      openGate = null;
    },
    getClosedHandlesCount: () => closedHandlesCount,
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ws-creation-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const pngPath = path.join(tmpRoot, 'trace.png');
  await fs.writeFile(pngPath, VALID_1X1_PNG);

  const token = 'e2e-ws-creation-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeProvisioningCodex();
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

    const sidebar = page.locator('aside').first();
    const mainChat = page.locator('main [data-main-chat="true"]');
    const tabBar = page.locator('[data-session-tab-bar="true"]');
    const draftTextarea = mainChat.locator('[data-composer-input="true"]');

    // 1. Draft initial state: demo-repo directory exists, zero tab bar
    await sidebar.getByText('demo-repo').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await tabBar.count(), 0, 'Session tab bar must stay hidden in initial draft state');
    await draftTextarea.waitFor({ state: 'visible', timeout: 5_000 });

    const promptText = 'Investigate worktree setup and cancel rollback';
    await mainChat.locator('input[type="file"]').setInputFiles(pngPath);
    await mainChat.locator('img[alt="trace.png"]').waitFor({ state: 'visible', timeout: 5_000 });
    await draftTextarea.fill(promptText);

    // 2. Send with provider openSession gated so steps are cleanly observable
    fake.enableOpenGate();
    await mainChat.getByRole('button', { name: '发送消息' }).click();

    // Immediate provisioning UX: sidebar shows 新工作区, tab bar shows 新会话 (NOT 新工作区)
    await sidebar.getByText('新工作区').waitFor({ state: 'visible', timeout: 5_000 });
    await tabBar.waitFor({ state: 'visible', timeout: 5_000 });
    const activeTab = tabBar.locator('[role="tab"]').first();
    assert.equal((await activeTab.innerText()).trim(), '新会话');

    const creationView = mainChat.locator('[data-workspace-creation-view="true"]');
    await creationView.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await draftTextarea.count(), 0, 'Centered draft composer must be replaced immediately');
    await creationView.getByText(promptText).waitFor({ state: 'visible', timeout: 5_000 });
    await creationView.locator('img[alt="trace.png"]').waitFor({ state: 'visible', timeout: 5_000 });

    const progressCard = creationView.locator('[data-step-progress-card="true"]');
    await progressCard.waitFor({ state: 'visible', timeout: 5_000 });
    const cancelBtn = progressCard.getByRole('button', { name: '取消' });

    const beforeCardBox = await progressCard.boundingBox();
    const beforeCancelBox = await cancelBtn.boundingBox();
    assert.ok(beforeCardBox && beforeCancelBox, 'Progress card and cancel button boxes must exist');

    await page.evaluate(() => {
      const node = document.querySelector('[data-step-key="session_connect"] .ds-step-node');
      window.__izzyStepNodeRef = node;
    });

    // Wait for worktree_create:done & session_connect:running
    await progressCard
      .locator('[data-step-key="worktree_create"][data-state="done"]')
      .waitFor({ state: 'attached', timeout: 10_000 });
    await progressCard
      .locator('[data-step-key="session_connect"][data-state="running"]')
      .waitFor({ state: 'attached', timeout: 10_000 });
    await fake.waitForOpenStarted();

    const afterCardBox = await progressCard.boundingBox();
    const afterCancelBox = await cancelBtn.boundingBox();
    assert.ok(afterCardBox && afterCancelBox);
    assert.ok(
      Math.abs(afterCardBox.height - beforeCardBox.height) < 0.5,
      `Card height must not shift (${beforeCardBox.height} -> ${afterCardBox.height})`,
    );
    assert.ok(
      Math.abs(afterCancelBox.y - beforeCancelBox.y) < 0.5,
      `Cancel button Y must not shift (${beforeCancelBox.y} -> ${afterCancelBox.y})`,
    );

    const sameStepNode = await page.evaluate(
      () => document.querySelector('[data-step-key="session_connect"] .ds-step-node') === window.__izzyStepNodeRef,
    );
    assert.equal(sameStepNode, true, 'Step node DOM instance must persist across transitions');

    // 3. Cancel mid-creation -> verify rollback across UI, DB, disk, and lossless draft restoration
    await cancelBtn.click();
    await draftTextarea.waitFor({ state: 'visible', timeout: 8_000 });

    assert.equal(await sidebar.getByText('新工作区').count(), 0, 'Sidebar 新工作区 must disappear after cancel');
    assert.equal(await tabBar.count(), 0, 'Session tab bar must disappear after cancel');
    assert.equal(container.workspaceRepo.listAll().length, 0, 'DB workspaces must be rolled back');
    assert.equal(container.sessionRepo.listAll().length, 0, 'DB sessions must be rolled back');

    await container.worktreeService.flushPendingRemovals();
    const attachEntries = await fs.readdir(config.attachmentsDir).catch(() => []);
    assert.equal(attachEntries.length, 0, 'Attachment directory must be cleaned on disk');
    const wtEntries = (await fs.readdir(config.worktreesDir).catch(() => [])).filter((e) => e !== '.trash');
    assert.equal(wtEntries.length, 0, 'Worktrees directory must have no leftover checkout');

    assert.equal(await draftTextarea.textContent(), promptText, 'User prompt text must be restored');
    await mainChat.locator('img[alt="trace.png"]').waitFor({ state: 'visible', timeout: 5_000 });
    const restoredImgLoaded = await mainChat.locator('img[alt="trace.png"]').evaluate(
      (el) => el instanceof HTMLImageElement && el.complete && el.naturalWidth > 0,
    );
    assert.equal(restoredImgLoaded, true, 'Restored PNG attachment preview must remain valid');

    // Release cancelled open gate -> late handle closes cleanly
    fake.releaseOpen();
    await page.waitForTimeout(30);
    assert.equal(fake.getClosedHandlesCount(), 1, 'Cancelled late provider handle must be closed');

    // 4. Second send completes cleanly WITHOUT re-typing or re-attaching
    fake.enableOpenGate();
    await mainChat.getByRole('button', { name: '发送消息' }).click();
    await creationView.waitFor({ state: 'visible', timeout: 5_000 });
    await fake.waitForOpenStarted();
    fake.releaseOpen();

    await creationView.waitFor({ state: 'detached', timeout: 8_000 });
    await mainChat.getByText(`Reply: ${promptText}`).waitFor({ state: 'visible', timeout: 8_000 });
    await mainChat.locator('[data-composer-input="true"]').waitFor({ state: 'visible', timeout: 5_000 });

    const workspaces = container.workspaceRepo.listAll();
    const sessions = container.sessionRepo.listAll();
    assert.equal(workspaces.length, 1);
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].turnCount, 1);
    const turns = container.turnRepo.listBySessionCursor(sessions[0].id).turns;
    assert.equal(turns.length, 1);
    assert.equal(turns[0].status, 'completed');
    assert.equal(turns[0].userAttachments.length, 1);
    assert.equal(turns[0].userAttachments[0].name, 'trace.png');

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('\n')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('\n')}`);
    console.log('[e2e] Full-stack Workspace Creation Progress & Cancel Rollback Playwright E2E PASSED');
  } finally {
    await browser.close();
    wss.close();
    server.close();
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

await main();
