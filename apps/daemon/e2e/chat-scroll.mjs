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
  const repoDir = path.join(baseDir, 'scroll-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Chat Scroll Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

function createFakeScrollCodex() {
  let seq = 0;
  return {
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
    sendTurn(_handle, input) {
      const q = createAsyncEventQueue();
      const callSeq = (seq += 1);
      void (async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        if (input.text.includes('TRACE_TURN')) {
          for (const [idx, toolName] of ['read_file', 'grep', 'read_file'].entries()) {
            const toolId = `tool_${callSeq}_${idx}`;
            const summary = `Step ${idx + 1} (${toolName}) for ${input.text}`;
            q.push({
              type: 'tool_start',
              itemId: toolId,
              tool: { id: toolId, name: toolName, summary, status: 'running' },
            });
            q.push({
              type: 'tool_end',
              itemId: toolId,
              tool: {
                id: toolId,
                name: toolName,
                summary,
                status: 'done',
                argsPreview: `arg_${idx}`,
                outputPreview: `Line 1\nLine 2\nLine 3\nResult ${idx + 1}`,
              },
            });
          }
          q.push({
            type: 'assistant_delta',
            itemId: `m_${callSeq}`,
            delta: `Trace done: ${input.text}`,
          });
        } else if (input.text.includes('LONG_TURN')) {
          const paragraphs = Array.from(
            { length: 40 },
            (_, i) =>
              `Paragraph ${i + 1} for ${input.text}: detailed scroll verification content filling vertical height consistently.`,
          ).join('\n\n');
          q.push({
            type: 'assistant_delta',
            itemId: `m_${callSeq}`,
            delta: `${paragraphs}\n\nEND:${input.text}`,
          });
        } else {
          q.push({
            type: 'assistant_delta',
            itemId: `m_${callSeq}`,
            delta: `Short reply for: ${input.text}`,
          });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
}

async function waitSettle(page, delayMs = 0) {
  await page.evaluate(
    (ms) =>
      new Promise((resolve) => {
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            if (ms > 0) {
              window.setTimeout(resolve, ms);
            } else {
              resolve();
            }
          }),
        );
      }),
    delayMs,
  );
}

async function getScrollMetrics(scroller) {
  return scroller.evaluate((el) => ({
    scrollTop: el.scrollTop,
    scrollHeight: el.scrollHeight,
    clientHeight: el.clientHeight,
    distanceFromBottom: el.scrollHeight - el.scrollTop - el.clientHeight,
  }));
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-chat-scroll-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-scroll-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const container = createDaemonContainer(config, {
    adapters: { codex: createFakeScrollCodex() },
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
    const mainChat = page.locator('main [data-main-chat="true"]');
    const composer = mainChat.locator('[data-composer-input="true"]');
    const sendBtn = mainChat.getByRole('button', { name: '发送消息' });
    const scroller = mainChat.locator('[data-chat-scroll="true"]');

    const sendAndWait = async (prompt, expectedText) => {
      await composer.waitFor({ state: 'visible', timeout: 10_000 });
      await composer.fill(prompt);
      await sendBtn.click();
      await mainChat.getByText(expectedText).waitFor({ state: 'visible', timeout: 10_000 });
      await sendBtn.waitFor({ state: 'visible', timeout: 10_000 });
      await waitSettle(page, 50);
    };

    // 1. Leave session & return: Tab 1 (5 LONG + 1 SHORT at bottom), Tab 2 (5 LONG scrolled deep)
    for (let i = 1; i <= 5; i += 1) {
      await sendAndWait(`LONG_TURN_T1_${i}`, `END:LONG_TURN_T1_${i}`);
    }
    await sendAndWait('SHORT_TURN_T1_END', 'Short reply for: SHORT_TURN_T1_END');

    const workspaces = container.workspaceRepo.listAll();
    assert.equal(workspaces.length, 1);
    const ses1 = container.sessionRepo
      .listByWorkspace(workspaces[0].id)
      .find((s) => s.kind === 'primary');
    assert.ok(ses1);

    const t1Before = await getScrollMetrics(scroller);
    assert.ok(t1Before.scrollTop > 2000, `Tab 1 should be tall, got scrollTop=${t1Before.scrollTop}`);
    assert.ok(
      t1Before.distanceFromBottom <= 4,
      `Tab 1 should start at bottom, got dist=${t1Before.distanceFromBottom}`,
    );

    await tabBar.getByRole('button', { name: '新建会话' }).click();
    await tabBar.locator('[data-session-tab="draft"]').waitFor({ state: 'visible', timeout: 5_000 });
    for (let i = 1; i <= 5; i += 1) {
      await sendAndWait(`LONG_TURN_T2_${i}`, `END:LONG_TURN_T2_${i}`);
    }
    const t2Metrics = await getScrollMetrics(scroller);
    assert.ok(t2Metrics.scrollTop > 2000, `Tab 2 should be scrolled deep, got ${t2Metrics.scrollTop}`);

    // Switch back to Tab 1 and verify it stays at the real bottom
    await tabBar.locator(`[data-session-tab="${ses1.id}"]`).click();
    await mainChat
      .getByText('Short reply for: SHORT_TURN_T1_END')
      .waitFor({ state: 'visible', timeout: 10_000 });
    await waitSettle(page, 150);

    const t1Return = await getScrollMetrics(scroller);
    assert.ok(t1Return.scrollTop > 0, `Tab 1 return scrollTop must be > 0, got ${t1Return.scrollTop}`);
    assert.ok(
      t1Return.distanceFromBottom <= 4,
      `Tab 1 return must stay at bottom, got ${JSON.stringify(t1Return)}`,
    );

    // 2. Send message from bottom (short tail after tall turn)
    await sendAndWait('SHORT_TURN_T1_AFTER', 'Short reply for: SHORT_TURN_T1_AFTER');
    await waitSettle(page, 150);
    const afterSend = await getScrollMetrics(scroller);
    assert.ok(
      afterSend.distanceFromBottom <= 4,
      `After sending short turn, must stay at bottom, got ${JSON.stringify(afterSend)}`,
    );
    const scrollerBox = await scroller.boundingBox();
    const msgBox = await mainChat.getByText('Short reply for: SHORT_TURN_T1_AFTER').boundingBox();
    assert.ok(scrollerBox && msgBox, 'Scroller and new message bounding boxes must exist');
    assert.ok(
      msgBox.y >= scrollerBox.y && msgBox.y + msgBox.height <= scrollerBox.y + scrollerBox.height + 4,
      `New message must remain inside viewport (msg=${JSON.stringify(msgBox)}, scroller=${JSON.stringify(scrollerBox)})`,
    );

    // 3. Async content growth in follow-bottom mode re-pins to bottom
    await scroller.evaluate((el) => {
      const turns = el.querySelectorAll('[data-turn-id]:not([data-annotatable])');
      const block = document.createElement('div');
      block.dataset.e2eAsyncGrowth = 'follow';
      block.style.height = '400px';
      turns[turns.length - 1].appendChild(block);
    });
    await waitSettle(page);
    const afterFollowGrowth = await getScrollMetrics(scroller);
    assert.ok(
      afterFollowGrowth.distanceFromBottom <= 4,
      `Async growth in follow-bottom mode must re-pin to bottom, got ${JSON.stringify(afterFollowGrowth)}`,
    );

    // 4. Expanding collapsed ProcessDisclosure at bottom keeps trigger visible
    await sendAndWait('TRACE_TURN_T1', 'Trace done: TRACE_TURN_T1');
    const lastTurn = scroller.locator('[data-turn-id]:not([data-annotatable])').last();
    const trigger = lastTurn.locator(
      '[data-slot="collapsible"][data-state="closed"] [aria-expanded="false"]',
    );
    await trigger.waitFor({ state: 'visible', timeout: 5_000 });
    await trigger.click();
    const expandedTrigger = lastTurn.locator(
      '[data-slot="collapsible"][data-state="open"] [aria-expanded="true"]',
    );
    await expandedTrigger.waitFor({ state: 'visible', timeout: 5_000 });
    await waitSettle(page);
    const triggerBox = await expandedTrigger.boundingBox();
    assert.ok(triggerBox && scrollerBox, 'Trigger and scroller bounding boxes must exist');
    assert.ok(
      triggerBox.y >= scrollerBox.y,
      `Expanded ProcessDisclosure trigger must remain visible (triggerY=${triggerBox.y}, scrollerY=${scrollerBox.y})`,
    );

    // 5. Manual scroll mode preserved on async growth
    await scroller.evaluate((el) => {
      el.scrollTop = Math.max(0, el.scrollTop - 1500);
    });
    await waitSettle(page);
    const beforeManualGrowth = await getScrollMetrics(scroller);
    assert.ok(
      beforeManualGrowth.distanceFromBottom > 1000,
      `Expected manual scroll position well above bottom, got ${JSON.stringify(beforeManualGrowth)}`,
    );
    await scroller.evaluate((el) => {
      const turns = el.querySelectorAll('[data-turn-id]:not([data-annotatable])');
      const block = document.createElement('div');
      block.dataset.e2eAsyncGrowth = 'manual';
      block.style.height = '400px';
      turns[turns.length - 1].appendChild(block);
    });
    await waitSettle(page);
    const afterManualGrowth = await getScrollMetrics(scroller);
    assert.ok(
      Math.abs(afterManualGrowth.scrollTop - beforeManualGrowth.scrollTop) <= 4,
      `Manual scrollTop must be preserved on async growth (before=${beforeManualGrowth.scrollTop}, after=${afterManualGrowth.scrollTop})`,
    );

    // 6. 90-turn session: upward infinite scroll without manual button + bounded scrollable timeline
    const longSessionId = 'ses_long_90';
    const baseTime = Date.now() + 1000;
    container.sessionRepo.insert({
      id: longSessionId,
      workspaceId: workspaces[0].id,
      kind: 'primary',
      title: 'Long History 90',
      provider: 'codex',
      providerLocked: true,
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'idle',
      turnCount: 90,
      lastCompletedTurnSeq: 90,
      lastReadTurnSeq: 90,
      openedAt: baseTime,
      createdAt: baseTime,
      updatedAt: baseTime,
    });
    for (let seq = 1; seq <= 90; seq += 1) {
      container.turnRepo.insertTurn({
        id: `trn_long_${seq}`,
        sessionId: longSessionId,
        seq,
        userText: `Long history prompt #${seq}`,
        userAttachments: [],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [
          {
            id: `itm_long_${seq}`,
            seq: 1,
            type: 'assistant_text',
            text: `Response #${seq} paragraph 1 for vertical overflow.\n\nResponse #${seq} paragraph 2 for scroll anchor stability.`,
          },
        ],
        createdAt: baseTime + seq * 10,
        completedAt: baseTime + seq * 10 + 5,
      });
    }

    await page.reload({ waitUntil: 'networkidle' });
    await tabBar.locator(`[data-session-tab="${longSessionId}"]`).click();
    await scroller
      .locator('[data-turn-id="trn_long_90"]:not([data-annotatable])')
      .waitFor({ state: 'visible', timeout: 10_000 });
    await waitSettle(page, 150);

    const turnLocator = scroller.locator('[data-turn-id]:not([data-annotatable])');
    assert.equal(await turnLocator.count(), 20, 'Initial load should fetch latest 20 turns only');
    assert.equal(
      await mainChat.getByText('加载更早消息').count(),
      0,
      'Manual load-earlier button must be removed',
    );
    const longInitialMetrics = await getScrollMetrics(scroller);
    assert.ok(
      longInitialMetrics.distanceFromBottom <= 4,
      `90-turn session should open pinned at bottom, got ${JSON.stringify(longInitialMetrics)}`,
    );

    // Trigger first auto-load by scrolling near the top and verify anchor turn stays stable
    const anchorBefore = await scroller.evaluate(() => {
      const el = document.querySelector('[data-chat-scroll="true"]');
      el.scrollTop = 120;
      const anchor = el.querySelector('[data-turn-id="trn_long_71"]:not([data-annotatable])');
      return anchor.getBoundingClientRect().top;
    });
    await scroller
      .locator('[data-turn-id="trn_long_70"]:not([data-annotatable])')
      .waitFor({ state: 'attached', timeout: 10_000 });
    await waitSettle(page, 150);
    assert.ok((await turnLocator.count()) >= 40, 'First auto-load should prepend earlier page');
    const anchorAfter = await scroller
      .locator('[data-turn-id="trn_long_71"]:not([data-annotatable])')
      .evaluate((el) => el.getBoundingClientRect().top);
    assert.ok(
      Math.abs(anchorAfter - anchorBefore) <= 4,
      `Anchor turn jumped on prepend (before=${anchorBefore}, after=${anchorAfter})`,
    );

    // Keep scrolling up until all 90 turns load automatically
    for (let step = 0; step < 8; step += 1) {
      if ((await turnLocator.count()) >= 90) break;
      const prevCount = await turnLocator.count();
      await scroller.evaluate((el) => {
        el.scrollTop = 80;
      });
      await page.waitForFunction(
        (expected) =>
          document.querySelectorAll('[data-chat-scroll="true"] [data-turn-id]:not([data-annotatable])')
            .length > expected,
        prevCount,
        { timeout: 10_000 },
      );
      await waitSettle(page, 120);
    }
    assert.equal(await turnLocator.count(), 90, 'All 90 turns should load via infinite scroll');
    assert.equal(
      await mainChat.locator('[data-load-earlier-sentinel="true"]').count(),
      0,
      'Top sentinel should unmount once turn 1 is loaded',
    );

    // Verify bounded scrollable timeline rail + active tick visibility + unclipped tooltip
    const timelineNav = mainChat.locator('nav[aria-label="对话时间线"]');
    const railScroller = timelineNav.locator('[data-timeline-scroller="true"]');
    await railScroller.waitFor({ state: 'visible', timeout: 5_000 });
    const navBox = await timelineNav.boundingBox();
    const railBox = await railScroller.boundingBox();
    assert.ok(navBox && railBox, 'Timeline nav and scroller boxes must exist');
    assert.ok(
      railBox.y >= navBox.y - 1 && railBox.y + railBox.height <= navBox.y + navBox.height + 1,
      `Timeline rail overflowed nav bounds (nav=${JSON.stringify(navBox)}, rail=${JSON.stringify(railBox)})`,
    );
    const railMetrics = await railScroller.evaluate((el) => ({
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }));
    assert.ok(
      railMetrics.scrollHeight > railMetrics.clientHeight,
      `90-turn timeline rail must be scrollable, got ${JSON.stringify(railMetrics)}`,
    );

    await scroller.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await waitSettle(page, 150);
    const bottomActiveBox = await railScroller.locator('button[aria-current="true"]').boundingBox();
    assert.ok(
      bottomActiveBox &&
        bottomActiveBox.y >= railBox.y - 1 &&
        bottomActiveBox.y + bottomActiveBox.height <= railBox.y + railBox.height + 1,
      `Bottom active tick must remain visible inside rail (tick=${JSON.stringify(bottomActiveBox)}, rail=${JSON.stringify(railBox)})`,
    );

    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await waitSettle(page, 150);
    const topActiveBox = await railScroller.locator('button[aria-current="true"]').boundingBox();
    assert.ok(
      topActiveBox &&
        topActiveBox.y >= railBox.y - 1 &&
        topActiveBox.y + topActiveBox.height <= railBox.y + railBox.height + 1,
      `Top active tick must remain visible inside rail (tick=${JSON.stringify(topActiveBox)}, rail=${JSON.stringify(railBox)})`,
    );

    await railScroller.locator('button[aria-label^="跳转到第 1 轮"]').hover();
    const timelineTooltip = mainChat.getByRole('tooltip');
    await timelineTooltip.waitFor({ state: 'visible', timeout: 5_000 });
    const tooltipBox = await timelineTooltip.boundingBox();
    assert.ok(
      tooltipBox && tooltipBox.x >= railBox.x + railBox.width,
      `Timeline tooltip must render unclipped to the right of the rail (tooltip=${JSON.stringify(tooltipBox)}, rail=${JSON.stringify(railBox)})`,
    );

    // Regression: clicking first and last timeline ticks must never scroll the outer ChatView wrapper
    await railScroller.locator('button').first().click();
    await waitSettle(page, 800);
    await railScroller.locator('button').last().click();
    await waitSettle(page, 800);
    const outerLayout = await scroller.evaluate((el) => {
      const root = el.parentElement;
      const rootRect = root.getBoundingClientRect();
      const scrollerRect = el.getBoundingClientRect();
      return {
        rootScrollTop: root.scrollTop,
        rootScrollHeight: root.scrollHeight,
        rootClientHeight: root.clientHeight,
        bottomGap: Math.abs(scrollerRect.bottom - rootRect.bottom),
      };
    });
    assert.equal(
      outerLayout.rootScrollTop,
      0,
      `Outer ChatView wrapper must never scroll, got ${JSON.stringify(outerLayout)}`,
    );
    assert.equal(
      outerLayout.rootScrollHeight,
      outerLayout.rootClientHeight,
      `Outer ChatView wrapper scrollHeight must match clientHeight, got ${JSON.stringify(outerLayout)}`,
    );
    assert.ok(
      outerLayout.bottomGap <= 1,
      `Inner chat scroller bottom must stay flush with ChatView root, got ${JSON.stringify(outerLayout)}`,
    );

    assert.equal(consoleErrors.length, 0, `Unexpected console.error: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected pageerror: ${pageErrors.join('; ')}`);
    console.log('[e2e] Chat Scroll regression Playwright E2E PASSED');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[e2e] chat-scroll FAILED:', err);
  process.exit(1);
});
