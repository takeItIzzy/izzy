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
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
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

function createFakeE2ECodex(tempShotPath) {
  let releaseSlowTurn = null;
  const ONE_BY_ONE_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64',
  );
  return {
    id: 'codex',
    capabilities: {
      nativeFork: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
      nativeSteer: true,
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
    sendTurn(handle, input, signal) {
      const q = createAsyncEventQueue();
      void (async () => {
        if (input.text.includes('SLOW_QUEUE_TEST')) {
          q.push({ type: 'reasoning_delta', itemId: 'r_slow', delta: 'Waiting gate...' });
          const aborted = await new Promise((resolve) => {
            if (signal?.aborted) {
              resolve(true);
              return;
            }
            const onAbort = () => {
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
        } else if (input.text.includes('TEMP_MEDIA_E2E_FIRST')) {
          await fs.writeFile(tempShotPath, ONE_BY_ONE_PNG);
          q.push({
            type: 'assistant_delta',
            itemId: 'm_media_1',
            delta: `Captured screenshot:\n\n[Live Shot](file://${tempShotPath})\n`,
          });
          await new Promise((resolve) => setTimeout(resolve, 250));
          q.push({ type: 'turn_completed' });
          q.finish();
          return;
        } else if (input.text.includes('TEMP_MEDIA_E2E_REPEAT')) {
          q.push({
            type: 'assistant_delta',
            itemId: 'm_media_2',
            delta: `Re-checking:\n\n![Live Shot Again](file://${tempShotPath})\n`,
          });
          q.push({ type: 'turn_completed' });
          q.finish();
          return;
        } else {
          const reportPath = path.join(handle.cwd, 'preview.md');
          await fs.writeFile(reportPath, '# Preview Report\n\nLive CoW Snapshot Works\n', 'utf8');
          q.push({ type: 'reasoning_delta', itemId: 'r1', delta: 'Inspecting workspace...' });
          q.push({ type: 'reasoning_done', itemId: 'r1', durationMs: 12 });
          q.push({ type: 'artifact_candidate', filePath: 'preview.md', title: 'preview.md', kind: 'markdown' });
        }
        const summary =
          input.messages && input.messages.length > 1
            ? input.messages.map((m) => m.text).join(' + ')
            : input.text;
        q.push({ type: 'assistant_delta', itemId: 'm1', delta: `E2E streamed response for: ${summary}` });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    steerTurn: async () => {},
    interruptTurn: async () => {},
    closeSession: async () => {},
    releaseSlowTurn: () => releaseSlowTurn?.(),
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-secret-token';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const tempShotPath = path.join(tmpRoot, 'external-shot.png');
  const fakeCodex = createFakeE2ECodex(tempShotPath);
  const container = createDaemonContainer(config, {
    adapters: { codex: fakeCodex },
  });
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

  const executablePath = await findBrowserExecutable();
  const browser = await chromium.launch({ executablePath, headless: true });

  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 840 } });
    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });

    // 1. Directory & quota rendered, and launch opens directly into draft composer
    await page.locator('aside').getByText('demo-repo').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('0/15').waitFor({ state: 'visible' });

    const composer = page.locator('main [data-composer-input="true"]');
    await composer.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(container.workspaceRepo.listAll().length, 0);
    assert.equal(await page.getByRole('button', { name: '归档', exact: true }).count(), 0);

    // 2. Opening draft from top button and directory '+' keeps workspace unpersisted until first message
    await page.locator('aside').getByRole('button', { name: '工作区', exact: true }).click();
    await composer.waitFor({ state: 'visible' });
    assert.equal(container.workspaceRepo.listAll().length, 0);

    await page.locator('aside').getByText('demo-repo').hover();
    await page.getByRole('button', { name: '在 demo-repo 中新建工作区' }).click();
    await composer.waitFor({ state: 'visible' });
    assert.equal(container.workspaceRepo.listAll().length, 0);

    // 3. Send prompt -> materializes workspace, live streamed answer + auto-rename + detached git worktree + CoW artifact
    await composer.fill('Build E2E streaming preview pipeline and verify snapshot');
    await page.getByRole('button', { name: '发送消息' }).click();

    await page.getByText('E2E streamed response for: Build E2E streaming preview pipeline').waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    await page.getByText('1/15').waitFor({ state: 'visible' });

    // Verify workspace was materialized and detached worktree exists on disk
    assert.equal(container.workspaceRepo.listAll().length, 1);
    const activeWorkspaces = container.workspaceRepo.listAll().filter((w) => w.kind === 'git' && w.worktreePath);
    assert.equal(activeWorkspaces.length, 1);
    const wsId = activeWorkspaces[0].id;
    const wtPath = activeWorkspaces[0].worktreePath;
    await fs.access(wtPath);

    // 3b. Send second turn and verify left-edge ChatTurnTimeline hover preview + click navigation
    const sendBtn = page.getByRole('button', { name: '发送消息' });
    await sendBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await composer.fill('Verify turn timeline jump navigation');
    await sendBtn.click();
    await page.getByText('E2E streamed response for: Verify turn timeline jump navigation').waitFor({
      state: 'visible',
      timeout: 10_000,
    });

    const timelineNav = page.locator('nav[aria-label="对话时间线"]');
    await timelineNav.waitFor({ state: 'visible', timeout: 10_000 });
    const timelineTicks = timelineNav.locator('button');
    assert.equal(await timelineTicks.count(), 2);

    await timelineTicks.first().hover();
    const tooltip = page.getByRole('tooltip');
    await tooltip.waitFor({ state: 'visible', timeout: 10_000 });
    const tooltipText = await tooltip.textContent();
    assert.ok(tooltipText?.includes('Build E2E streaming preview pipeline'));

    await timelineTicks.first().click();
    assert.equal(await timelineTicks.first().getAttribute('aria-current'), 'true');

    // 3c. Direct-send steer (Enter), queue enqueue (Cmd/Ctrl+Enter), drag-to-group, batch dispatch, and stop->pause->resume
    await composer.fill('SLOW_QUEUE_TEST base');
    await composer.press('Enter');
    await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible', timeout: 10_000 });

    await composer.fill('Queued alpha');
    await composer.press('ControlOrMeta+Enter');
    const queueTray = page.getByLabel('排队消息列表');
    await queueTray.waitFor({ state: 'visible', timeout: 10_000 });
    await queueTray.getByText('Queued alpha').waitFor({ state: 'visible', timeout: 10_000 });

    await composer.fill('Queued beta');
    await composer.press('ControlOrMeta+Enter');
    await queueTray.getByText('Queued beta').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await queueTray.locator('[data-queue-batch-id]').count(), 2);

    // Drag 'Queued beta' onto 'Queued alpha' to form a grouped batch card
    const rowAlpha = queueTray.locator('[data-queue-item-id]').filter({ hasText: 'Queued alpha' });
    const rowBeta = queueTray.locator('[data-queue-item-id]').filter({ hasText: 'Queued beta' });
    const gripBox = await rowBeta.getByRole('button', { name: '拖拽排序或成组' }).boundingBox();
    const alphaBox = await rowAlpha.boundingBox();
    assert.ok(gripBox && alphaBox, 'Expected bounding boxes for queued items');
    await page.mouse.move(gripBox.x + gripBox.width / 2, gripBox.y + gripBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(alphaBox.x + alphaBox.width * 0.4, alphaBox.y + alphaBox.height * 0.72, {
      steps: 12,
    });
    await page.mouse.up();

    await page.waitForFunction(
      () => document.querySelectorAll('[aria-label="排队消息列表"] [data-queue-batch-id]').length === 1,
      { timeout: 5_000 },
    );

    // Direct-send steer via Enter while slow turn is still running
    await composer.fill('Direct steer note');
    await composer.press('Enter');
    await page.locator('main p', { hasText: /^Direct steer note$/ }).waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible' });

    // Releasing the slow turn completes it and auto-dispatches the grouped batch together
    fakeCodex.releaseSlowTurn();
    await page.getByText('E2E streamed response for: Queued alpha + Queued beta').waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    await page.getByRole('button', { name: '发送消息' }).waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByLabel('排队消息列表').count(), 0);

    // Stopping a turn with queued items pauses the queue instead of draining
    await composer.fill('SLOW_QUEUE_TEST pause');
    await composer.press('Enter');
    await page.getByRole('button', { name: '停止生成' }).waitFor({ state: 'visible', timeout: 10_000 });
    await composer.fill('Hold until resume');
    await composer.press('ControlOrMeta+Enter');
    await page.getByLabel('排队消息列表').getByText('Hold until resume').waitFor({ state: 'visible', timeout: 10_000 });

    await page.getByRole('button', { name: '停止生成' }).click();
    await page.getByText('队列已暂停（1 条待发送）').waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await page.getByText('E2E streamed response for: Hold until resume').count(), 0);

    await page.getByRole('button', { name: '继续发送' }).click();
    await page.getByText('E2E streamed response for: Hold until resume').waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    assert.equal(await page.getByLabel('排队消息列表').count(), 0);

    // 4. Click inline artifact card to focus ArtifactDrawer and verify CoW snapshot markdown renders
    await page.getByRole('button', { name: /preview\.md/ }).first().click();
    const previewSheet = page.locator('[data-stacked-layer="sheet"]');
    await previewSheet.getByRole('heading', { name: 'Preview Report' }).waitFor({ state: 'visible', timeout: 10_000 });
    await previewSheet.getByText('Live CoW Snapshot Works', { exact: true }).waitFor({ state: 'visible' });

    // 4b. Verify zero-prompt temp media ingestion, unified B-style MediaPreviewCard, Lightbox, and cross-turn deduplication
    await composer.fill('TEMP_MEDIA_E2E_FIRST');
    await composer.press('Enter');
    await page.getByText('Captured screenshot:').waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('main img'));
        return (
          imgs.length === 1 &&
          Boolean(imgs[0].getAttribute('src')?.includes('/api/artifacts/')) &&
          imgs[0].complete &&
          imgs[0].naturalWidth > 0
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.locator('main').getByText('Live Shot', { exact: true }).waitFor({ state: 'visible' });
    await page.locator('main').getByRole('button', { name: '在右侧预览' }).first().waitFor({ state: 'visible' });

    await page.locator('main img').first().click();
    const lightboxDialog = page.getByRole('dialog');
    await lightboxDialog.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => {
        const img = document.querySelector('[role="dialog"] img');
        return Boolean(img && img.complete && img.naturalWidth > 0);
      },
      undefined,
      { timeout: 10_000 },
    );
    await page.keyboard.press('Escape');
    await lightboxDialog.waitFor({ state: 'hidden', timeout: 10_000 });

    await page.getByRole('button', { name: '发送消息' }).waitFor({ state: 'visible', timeout: 10_000 });
    await composer.fill('TEMP_MEDIA_E2E_REPEAT');
    await composer.press('Enter');
    await page.waitForFunction(
      () => {
        const imgs = Array.from(document.querySelectorAll('main img'));
        return (
          imgs.length === 2 &&
          imgs.every(
            (img) =>
              Boolean(img.getAttribute('src')?.includes('/api/artifacts/')) &&
              img.complete &&
              img.naturalWidth > 0,
          )
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    const listArtRes = await fetch(`${baseUrl}/api/workspaces/${wsId}/artifacts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(listArtRes.status, 200);
    const { artifacts } = await listArtRes.json();
    assert.equal(artifacts.filter((a) => a.kind === 'image').length, 1);
    await expectDeleted(path.join(config.artifactsDir, wsId, 'files'));

    // 5. Dirty archive triggers DirtyArchiveDialog -> confirm discard -> read-only archived UI + artifact still intact
    await page.getByRole('button', { name: '归档', exact: true }).click();
    await page.getByText('Worktree 存在未提交改动').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '丢弃并归档' }).click();

    await page.getByText('已归档', { exact: true }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('0/15').waitFor({ state: 'visible' });
    await expectDeleted(wtPath);
    await previewSheet.getByText('Live CoW Snapshot Works', { exact: true }).waitFor({ state: 'visible' });

    // 6. Unarchive restores active workspace + worktree synchronously
    await page.locator('header').getByRole('button', { name: '恢复' }).click();
    await composer.waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByText('1/15').waitFor({ state: 'visible' });

    console.log('[e2e] Full-stack Playwright smoke test PASSED');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

async function expectDeleted(targetPath) {
  const exists = await fs
    .stat(targetPath)
    .then(() => true)
    .catch(() => false);
  assert.equal(exists, false, `Expected removed worktree at ${targetPath}`);
}

main().catch((err) => {
  console.error('[e2e] FAILED:', err);
  process.exit(1);
});
