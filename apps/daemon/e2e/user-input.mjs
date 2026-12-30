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
            path.join(pwRoot, entry, arch, 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'),
          );
        }
      }
    }
  } catch {
    /* fallback */
  }
  for (const candidate of candidates) {
    try {
      await fs.access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('No Chromium binary found');
}

async function initTempRepo(baseDir) {
  const repoDir = path.join(baseDir, 'e2e-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# UserInput E2E\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createInteractiveProviders() {
  const waiters = new Map();
  let seq = 0;

  const makeAdapter = (id, modelId) => ({
    id,
    capabilities: {
      nativeFork: id === 'codex',
      nativeSteer: true,
      nativeSystemPromptAppend: true,
      mcpInjection: true,
      nativeImageInput: true,
    },
    checkHealth: async () => ({ provider: id, available: true, authenticated: true }),
    listModels: async () => [
      {
        id: modelId,
        provider: id,
        label: id === 'codex' ? 'GPT-6.3-Astra' : 'Alpha Dynamic',
        familyLabel: id === 'codex' ? 'Codex' : 'Antigravity',
        thinkingOptions: [{ id: 'high', label: 'High' }],
        defaultThinking: 'high',
        supportsVision: false,
      },
    ],
    openSession: async (input) => ({
      provider: id,
      providerSessionId: `${id}_ses_${input.productSessionId}`,
      cwd: input.cwd,
      modelId: input.modelId,
      thinkingLevel: input.thinkingLevel,
      accessMode: input.accessMode,
    }),
    sendTurn(_handle, input, signal) {
      const q = createAsyncEventQueue();
      const requestId = `req_e2e_${++seq}`;
      let done = false;
      const finishAbort = () => {
        if (done) return;
        done = true;
        waiters.delete(requestId);
        q.push({ type: 'turn_interrupted' });
        q.finish();
      };
      signal?.addEventListener('abort', finishAbort, { once: true });

      setTimeout(() => {
        if (done) return;
        if (input.text.includes('ASYNC_FLOW')) {
          q.push({ type: 'assistant_delta', itemId: `m_${seq}`, delta: '初稿完成，可选择后续步骤。' });
          q.push({
            type: 'async_user_input_suggested',
            requestId,
            questions: [
              {
                id: 'next',
                question: '接下来做什么？',
                kind: 'single_select',
                required: true,
                allowCustomInput: true,
                options: [{ id: 'add_test', label: '补充单测' }],
              },
            ],
          });
          done = true;
          q.push({ type: 'turn_completed' });
          q.finish();
          return;
        }

        if (input.text.includes('MULTI_Q') || input.text.includes('SINGLE_Q')) {
          const questions = input.text.includes('MULTI_Q')
            ? [
                {
                  id: 'db',
                  question: '使用哪种数据库？',
                  kind: 'single_select',
                  required: true,
                  allowCustomInput: true,
                  options: [
                    { id: 'pg', label: 'PostgreSQL' },
                    { id: 'sqlite', label: 'SQLite' },
                  ],
                },
                {
                  id: 'cache',
                  question: '需要缓存方案吗？',
                  kind: 'single_select',
                  required: true,
                  allowCustomInput: true,
                  options: [{ id: 'redis', label: 'Redis' }],
                },
              ]
            : [
                {
                  id: 'env',
                  question: '选择目标环境？',
                  kind: 'single_select',
                  required: true,
                  allowCustomInput: true,
                  options: [
                    { id: 'staging', label: 'Staging' },
                    { id: 'prod', label: 'Production' },
                  ],
                },
              ];

          q.push({ type: 'assistant_delta', itemId: `pre_${seq}`, delta: '请先确认配置。' });
          q.push({
            type: 'user_input_requested',
            requestId,
            origin: id === 'codex' ? 'codex_request_user_input' : 'antigravity_elicitation',
            questions,
          });
          waiters.set(requestId, (resolution) => {
            if (done) return;
            const summary =
              resolution.action === 'skip'
                ? 'SKIPPED'
                : resolution.questions
                    .map((qn) => {
                      const a = resolution.answers[qn.id];
                      return (a?.selectedOptionIds || []).join(',') || a?.customText || '';
                    })
                    .join('+');
            setTimeout(() => {
              if (done) return;
              q.push({ type: 'assistant_delta', itemId: `fin_${seq}`, delta: `Final Answer: ${summary}` });
              done = true;
              q.push({ type: 'turn_completed' });
              q.finish();
            }, 30);
          });
          return;
        }

        q.push({ type: 'assistant_delta', itemId: `ok_${seq}`, delta: `Continued: ${input.text}` });
        done = true;
        q.push({ type: 'turn_completed' });
        q.finish();
      }, 20);
      return q;
    },
    resolveUserInput: async (_handle, requestId, resolution) => {
      const fn = waiters.get(requestId);
      if (fn) {
        waiters.delete(requestId);
        fn(resolution);
      }
    },
    steerTurn: async () => {},
    interruptTurn: async () => {},
    closeSession: async () => {},
  });

  return {
    codex: makeAdapter('codex', 'gpt-6.3-astra'),
    antigravity: makeAdapter('antigravity', 'alpha-model'),
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-ui-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-user-input-token';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const adapters = createInteractiveProviders();
  const container = createDaemonContainer(config, { adapters });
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
  const browser = await chromium.launch({ executablePath: await findBrowserExecutable(), headless: true });

  const consoleErrors = [];
  const pageErrors = [];

  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 860 } });
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });
    const mainPane = page.locator('main');
    const mainChat = mainPane.locator('[data-main-chat="true"]');
    const mainComposer = mainChat.locator('[data-composer-input="true"]');
    const sidebar = page.locator('aside').first();
    await mainComposer.waitFor({ state: 'visible', timeout: 10_000 });

    // 1. Multi-question docked card + keyboard navigation + custom input + fold into 执行过程
    await mainComposer.fill('MULTI_Q');
    await mainChat.getByRole('button', { name: '发送消息' }).click();

    const card = mainChat.locator('[data-user-input-card]');
    await card.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await card.getByRole('tab').count(), 2, 'Header must render 2 step dots');
    assert.equal(await card.getByText(/1\s*\/\s*2/).count(), 0, 'Must not show 1 / 2 counter');
    assert.equal(await card.getByText('其他').count(), 0, 'Must not render literal 其他 label');
    assert.equal(await card.getByRole('button', { name: '上一题' }).count(), 0, 'Step 1 hides 上一题');
    assert.equal(await card.getByRole('button', { name: '下一题' }).count(), 1, 'Step 1 shows 下一题');

    // Amber waiting dot visible in sidebar & turn header while waiting
    await sidebar.locator('[aria-label="等待回答"]').waitFor({ state: 'visible', timeout: 5_000 });
    await mainChat.locator('[aria-label="等待回答"]').waitFor({ state: 'visible', timeout: 5_000 });

    // Focus card and drive entirely via keyboard: ArrowDown selects PostgreSQL, ArrowRight -> Q2
    await card.focus();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await card.getByText('需要缓存方案吗？').waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await card.getByRole('button', { name: '上一题' }).count(), 1, 'Step 2 shows 上一题');
    assert.equal(await card.getByRole('button', { name: '下一题' }).count(), 0, 'Last step hides 下一题');

    // Custom input on Q2 -> Escape blurs back to card -> Enter submits valid form
    const customBox = card.getByPlaceholder('输入自定义回答...');
    await customBox.fill('Memcached');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Enter');

    await card.waitFor({ state: 'hidden', timeout: 10_000 });
    await mainChat.getByText('Final Answer: pg+Memcached').waitFor({ state: 'visible', timeout: 10_000 });

    // Capsule folded into 执行过程 on completion; expanding 执行过程 -> expanding capsule reveals answers without 其他/已选 badges
    const procBtn = mainChat.getByRole('button', { name: /执行过程/ });
    await procBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await procBtn.click();
    const capsuleBtn = mainChat.getByRole('button', { name: /已回答 2 题 · PostgreSQL \/ Memcached/ });
    await capsuleBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await capsuleBtn.click();
    await mainChat.getByText('Memcached', { exact: true }).first().waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await mainChat.getByText('已选').count(), 0);

    // 2. Unified Composer 1B button & steer-while-waiting -> 已跳过提问 + user_steer
    await mainComposer.fill('SINGLE_Q steer test');
    await mainChat.getByRole('button', { name: '发送消息' }).click();
    await card.waitFor({ state: 'visible', timeout: 10_000 });

    // Empty composer while waiting shows Stop button; typing switches immediately to Send
    const stopBtn = mainChat.getByRole('button', { name: '停止生成' });
    await stopBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await mainComposer.fill('跳过问卷直接按 SQLite 做');
    const steerSendBtn = mainChat.getByRole('button', { name: '发送消息' });
    await steerSendBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await steerSendBtn.click();

    await card.waitFor({ state: 'hidden', timeout: 10_000 });
    await mainChat.getByRole('button', { name: /已跳过提问/ }).first().waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat.getByText('跳过问卷直接按 SQLite 做').waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat.getByText('Final Answer: SKIPPED').waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat.getByRole('button', { name: '发送消息' }).waitFor({ state: 'visible', timeout: 10_000 });

    // 3. Interrupt while waiting -> 提问已中断
    await mainComposer.fill('SINGLE_Q interrupt test');
    await mainChat.getByRole('button', { name: '发送消息' }).click();
    await card.waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat.getByRole('button', { name: '停止生成' }).click();
    await card.waitFor({ state: 'hidden', timeout: 10_000 });
    await mainChat.getByRole('button', { name: /提问已中断/ }).waitFor({ state: 'visible', timeout: 10_000 });

    // 4. Codex async questions: card persists after turn_completed, submit starts continuation turn
    await mainComposer.fill('ASYNC_FLOW');
    await mainChat.getByRole('button', { name: '发送消息' }).click();
    await mainChat.getByText('初稿完成，可选择后续步骤。').waitFor({ state: 'visible', timeout: 10_000 });
    await card.waitFor({ state: 'visible', timeout: 5_000 });
    await card.getByRole('button', { name: /补充单测/ }).click();
    await card.getByRole('button', { name: '提交' }).click();
    await card.waitFor({ state: 'hidden', timeout: 10_000 });
    await mainChat.getByRole('button', { name: /已回答 · 补充单测/ }).waitFor({ state: 'visible', timeout: 10_000 });
    await mainChat.getByText(/Continued:[\s\S]*补充单测/).waitFor({ state: 'visible', timeout: 10_000 });

    // 5. Antigravity + SideChat parity (compact card, submit, and nativeSteer inside per-tab SideChat panel)
    const sideHandle = mainPane.getByRole('button', { name: '展开侧边聊天' });
    await sideHandle.hover();
    await sideHandle.click();
    const rightDrawer = mainPane.locator('[data-tab-sidechat="true"][data-state="open"]');
    await rightDrawer.waitFor({ state: 'visible', timeout: 5_000 });
    await rightDrawer.getByRole('button', { name: /GPT-6\.3-Astra/ }).click();
    await page.getByRole('button', { name: /Alpha Dynamic/ }).click();

    const sideComposer = rightDrawer.locator('textarea[placeholder*="输入消息"]');
    await sideComposer.fill('SINGLE_Q side');
    await rightDrawer.getByRole('button', { name: '发送消息' }).click();
    const sideCard = rightDrawer.locator('[data-user-input-card]');
    await sideCard.waitFor({ state: 'visible', timeout: 10_000 });
    await sideCard.getByRole('button', { name: /Staging/ }).click();
    await sideCard.getByRole('button', { name: '提交' }).click();
    await sideCard.waitFor({ state: 'hidden', timeout: 10_000 });
    await rightDrawer.getByText('Final Answer: staging').waitFor({ state: 'visible', timeout: 10_000 });

    // SideChat steer-while-waiting with Antigravity nativeSteer
    await sideComposer.fill('SINGLE_Q agy steer');
    await rightDrawer.getByRole('button', { name: '发送消息' }).click();
    await sideCard.waitFor({ state: 'visible', timeout: 10_000 });
    await sideComposer.fill('直接切 Production');
    await rightDrawer.getByRole('button', { name: '发送消息' }).click();
    await sideCard.waitFor({ state: 'hidden', timeout: 10_000 });
    await rightDrawer.getByRole('button', { name: /已跳过提问/ }).waitFor({ state: 'visible', timeout: 10_000 });
    await rightDrawer.getByText('直接切 Production').waitFor({ state: 'visible', timeout: 10_000 });
    await rightDrawer.getByText('Final Answer: SKIPPED').waitFor({ state: 'visible', timeout: 10_000 });

    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join('; ')}`);
    console.log('PASSED all user-input Playwright E2E checks cleanly!');
  } finally {
    await browser.close();
    wss.close();
    server.close();
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

await main();
