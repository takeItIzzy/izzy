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

function createFakeMentionCodex() {
  const receivedPrompts = [];
  const adapter = {
    id: 'codex',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: false,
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
        supportsVision: false,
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
    sendTurn(_handle, input) {
      receivedPrompts.push(input.text);
      const q = createAsyncEventQueue();
      void (async () => {
        q.push({
          type: 'assistant_delta',
          itemId: `m_${Date.now()}_${receivedPrompts.length}`,
          delta: `ACK turn ${receivedPrompts.length}`,
        });
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };

  return { adapter, receivedPrompts };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-task-mention-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const token = 'e2e-task-mention-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeMentionCodex();
  const container = createDaemonContainer(config, { adapters: { codex: fake.adapter } });
  await container.mcpBridge.start();
  await container.modelCatalogService.refreshAll();

  const todoTask = container.taskService.createTask({
    title: '修复登录重定向',
    description: 'OAuth 回调跳回错误路径',
    status: 'todo',
    priority: 'high',
  });
  const inProgressTask = container.taskService.createTask({
    title: '重构附件上传队列',
    description: '并发上限控制与失败重试',
    status: 'in_progress',
    priority: 'low',
  });
  const doneTask = container.taskService.createTask({
    title: '清理旧缓存键',
    description: '移除过期 Redis key',
    status: 'done',
    priority: 'none',
  });
  const archivedTask = container.taskService.createTask({
    title: '归档测试任务',
    description: '不应出现在候选列表',
    status: 'todo',
    priority: 'none',
  });
  container.taskService.archiveTask(archivedTask.id);

  const honoListener = getRequestListener(container.app.fetch);
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
    if (pathname.startsWith('/api/') || pathname === '/healthz') {
      await honoListener(req, res);
      return;
    }
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const filePath = path.resolve(webDistDir, rel);
    const safePath = filePath.startsWith(webDistDir)
      ? filePath
      : path.join(webDistDir, 'index.html');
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });

    const mainChat = page.locator('main [data-main-chat="true"]');
    const composer = mainChat.locator('[data-composer-input="true"]');
    const sendBtn = mainChat.getByRole('button', { name: '发送消息' });
    const popover = page.locator('[data-mention-popover]');
    const listbox = popover.getByRole('listbox');

    await composer.waitFor({ state: 'visible', timeout: 10_000 });
    await page.locator('aside [data-badge-kind="tasks"]').waitFor({ state: 'visible', timeout: 10_000 });

    // 1. Draft flow: trigger popover with '@', verify order, exclusion, and transparent footer
    await composer.click();
    await page.keyboard.type('@');
    await listbox.waitFor({ state: 'visible', timeout: 5_000 });

    const optionIds = await listbox
      .locator('[data-mention-option]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-mention-option')));
    assert.deepEqual(
      optionIds,
      [inProgressTask.id, todoTask.id, doneTask.id],
      'Popover must exclude archived tasks and sort in_progress -> todo -> done',
    );

    const footerBg = await popover
      .locator('[data-mention-footer]')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(footerBg, 'rgba(0, 0, 0, 0)', 'Mention popover footer must have no background fill');

    // 2. Live filter and Enter selection -> inline white pill without task ID suffix
    await page.keyboard.type('登录');
    await page.waitForTimeout(100);
    const filteredIds = await listbox
      .locator('[data-mention-option]')
      .evaluateAll((els) => els.map((el) => el.getAttribute('data-mention-option')));
    assert.deepEqual(filteredIds, [todoTask.id], 'Filter must narrow popover to matching task');

    await page.keyboard.press('Enter');
    await popover.waitFor({ state: 'hidden', timeout: 5_000 });

    const composerPill = composer.locator(`[data-inline-task-pill="${todoTask.id}"]`);
    await composerPill.waitFor({ state: 'visible', timeout: 5_000 });
    const pillText = (await composerPill.innerText()).trim();
    assert.equal(pillText, todoTask.title, 'Inline pill must show task title without ID suffix');
    assert.equal(
      await composerPill.getByRole('button', { name: `移除引用 ${todoTask.title}` }).count(),
      1,
      'Editable composer pill must show remove button',
    );

    // 3. Backspace deletes trailing space then removes atomic pill slot
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await composerPill.waitFor({ state: 'detached', timeout: 5_000 });
    assert.equal(await composer.locator('[data-inline-task-pill]').count(), 0);

    // 4. Re-add via toolbar '@' icon button; directory bar stays 临时项目
    await mainChat.getByRole('button', { name: '引用任务' }).click();
    await listbox.waitFor({ state: 'visible', timeout: 5_000 });
    await listbox.locator(`[data-mention-option="${todoTask.id}"]`).click();
    await composerPill.waitFor({ state: 'visible', timeout: 5_000 });

    const draftBarText = await mainChat.innerText();
    assert.equal(draftBarText.includes('临时项目'), true, 'Draft directory bar must stay 临时项目');

    // 5. Mention-only send -> materializes titled workspace, auto-links task, sends expanded prompt
    await sendBtn.click();
    await mainChat.getByText('ACK turn 1').waitFor({ state: 'visible', timeout: 10_000 });
    await sendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    const workspaces = container.workspaceRepo.listAll();
    assert.equal(workspaces.length, 1);
    const ws = workspaces[0];
    assert.equal(ws.title.includes('@[task:'), false, 'Workspace title must not leak raw mention token');
    assert.equal(ws.title.includes(todoTask.title), true, 'Workspace title must use task title');

    const capsule = page.locator('[data-header-task-capsule]');
    await capsule.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(((await capsule.getAttribute('aria-label')) ?? '').includes(todoTask.title), true);
    assert.equal(await capsule.getAttribute('title'), null);
    await capsule.hover();
    const tooltip = page.getByRole('tooltip').filter({ hasText: todoTask.title });
    await tooltip.waitFor({ state: 'visible', timeout: 5_000 });
    await page.mouse.move(0, 0);

    assert.equal(fake.receivedPrompts.length, 1);
    assert.equal(
      fake.receivedPrompts[0].includes('[Referenced Izzy Tasks]'),
      true,
      'Wire prompt must include [Referenced Izzy Tasks] context block',
    );
    assert.equal(
      fake.receivedPrompts[0].includes(todoTask.description),
      true,
      'Wire prompt must include referenced task description',
    );
    assert.equal(
      fake.receivedPrompts[0].includes('@[task:'),
      false,
      'Wire prompt must expand raw mention token to readable title',
    );

    // User bubble renders clickable white pill without close button
    const turn1 = mainChat.locator('[id^="turn-"]').first();
    const bubblePill = turn1.locator(`[data-inline-task-pill="${todoTask.id}"]`);
    await bubblePill.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      await bubblePill.getByRole('button', { name: /移除引用/ }).count(),
      0,
      'Sent bubble pill must not render close button',
    );

    await bubblePill.getByRole('button', { name: todoTask.title }).click();
    const drawer = page.locator(`[data-task-detail-drawer="${todoTask.id}"]`);
    await drawer.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(
      (await drawer.innerText()).includes(ws.title),
      true,
      'Task detail drawer must display auto-linked workspace',
    );
    await drawer.getByRole('button', { name: '关闭任务详情' }).click();
    await drawer.waitFor({ state: 'hidden', timeout: 5_000 });

    // 6. Existing workspace flow: inline mention with surrounding text auto-links second task
    await composer.click();
    await page.keyboard.type('补充处理 @');
    await listbox.waitFor({ state: 'visible', timeout: 5_000 });
    await listbox.locator(`[data-mention-option="${inProgressTask.id}"]`).click();
    await sendBtn.click();
    await mainChat.getByText('ACK turn 2').waitFor({ state: 'visible', timeout: 10_000 });
    await sendBtn.waitFor({ state: 'visible', timeout: 10_000 });

    assert.equal(
      ((await capsule.getAttribute('aria-label')) ?? '').includes('等 2 个任务'),
      true,
      'Header task capsule must reflect both auto-linked tasks',
    );
    assert.equal(fake.receivedPrompts.length, 2);
    assert.equal(fake.receivedPrompts[1].includes(inProgressTask.description), true);

    // 7. Reload persistence & left turn timeline readable preview
    await page.reload({ waitUntil: 'networkidle' });
    await mainChat
      .locator('[id^="turn-"]')
      .first()
      .locator(`[data-inline-task-pill="${todoTask.id}"]`)
      .waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat
      .locator('[id^="turn-"]')
      .nth(1)
      .locator(`[data-inline-task-pill="${inProgressTask.id}"]`)
      .waitFor({ state: 'visible', timeout: 10_000 });

    const bodyText = await page.locator('main').innerText();
    assert.equal(bodyText.includes('@[task:'), false, 'Rendered UI must never leak raw mention tokens');

    const timeline = mainChat.getByRole('navigation', { name: '对话时间线' });
    await timeline.waitFor({ state: 'visible', timeout: 5_000 });
    const timelineLabels = await timeline
      .locator('button')
      .evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
    assert.equal(timelineLabels.length, 2, 'Timeline must list both turns');
    assert.equal(
      timelineLabels[0].includes(todoTask.title),
      true,
      'Turn 1 timeline preview must include first referenced task title',
    );
    assert.equal(
      timelineLabels[1].includes(inProgressTask.title),
      true,
      'Turn 2 timeline preview must include second referenced task title',
    );
    assert.equal(
      timelineLabels.some((label) => label.includes('@[task:')),
      false,
      'Timeline previews must never leak raw mention tokens',
    );

    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
    console.log('Task mention E2E passed.');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
