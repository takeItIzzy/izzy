import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { getRequestListener } from '@hono/node-server';
import { chromium } from 'playwright-core';
import { createDaemonContainer } from '../src/app';
import { ensureLayoutDirs, loadDaemonConfig } from '../src/config';
import { attachWsUpgrade } from '../src/http/wsHub';
import { createAsyncEventQueue } from '../src/providers/asyncEventQueue';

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

function createFakeMobileCodex() {
  let blockOpenSession = false;
  let openGate = null;
  let openStarted = null;

  const adapter = {
    id: 'codex',
    capabilities: {
      nativeFork: false,
      nativeSystemPromptAppend: true,
      mcpInjection: false,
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
        if (input.text.includes('LONG_SUMMARY')) {
          const toolId = `tool_${Date.now()}`;
          q.push({
            type: 'tool_start',
            itemId: toolId,
            tool: {
              id: toolId,
              name: 'read_file',
              summary: '读取长文档',
              status: 'running',
            },
          });
          await new Promise((resolve) => setTimeout(resolve, 30));
          q.push({
            type: 'tool_end',
            itemId: toolId,
            tool: {
              id: toolId,
              name: 'read_file',
              summary: '读取长文档',
              status: 'done',
              outputPreview: 'ok',
            },
          });
          const msgId = `m_long_${Date.now()}`;
          for (let i = 1; i <= 18; i += 1) {
            const chunk =
              `### 第 ${i} 节\n\n` +
              `这是移动端长总结第 ${i} 段的详细说明内容，用于确保最终回复明显超出 390x844 视口高度，从而验证自动滚动在长总结阶段锁定顶部并在完成后保持工具折叠锚定。\n\n`;
            q.push({
              type: 'assistant_delta',
              itemId: msgId,
              delta: chunk,
            });
            await new Promise((resolve) => setTimeout(resolve, 15));
          }
          q.push({ type: 'turn_completed' });
          q.finish();
          return;
        }
        q.push({
          type: 'assistant_delta',
          itemId: `m_${Date.now()}`,
          delta: `MobileReply: ${input.text}`,
        });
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
    enableOpenGate() {
      blockOpenSession = true;
      openStarted = Promise.withResolvers();
      openGate = null;
    },
    disableOpenGate() {
      blockOpenSession = false;
      openGate?.resolve();
      openGate = null;
    },
    waitForOpenStarted() {
      return openStarted?.promise ?? Promise.resolve();
    },
  };
}

async function assertNoHorizontalOverflow(page, label) {
  const { scrollWidth, innerWidth } = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  assert.ok(
    scrollWidth <= innerWidth + 1,
    `${label}: horizontal overflow detected (scrollWidth=${scrollWidth}, innerWidth=${innerWidth})`,
  );
}

async function main() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mobile-e2e-'));
  const izzyHome = path.join(tempRoot, 'izzy-home');
  const browseRoot = path.join(tempRoot, 'projects');
  const sampleDir = path.join(browseRoot, 'alpha-mobile-app');
  const webDistDir = path.resolve(import.meta.dirname, '..', '..', 'web', 'dist');
  const token = 'mobile-e2e-host-token';

  await fs.mkdir(sampleDir, { recursive: true });
  await fs.writeFile(path.join(sampleDir, 'README.md'), '# Sample\n', 'utf8');
  await fs.access(path.join(webDistDir, 'index.html'));

  const config = loadDaemonConfig({ izzyHome, browseRoot, webDistDir, token, port: 0 });
  await ensureLayoutDirs(config);

  const fakeCodex = createFakeMobileCodex();
  const container = createDaemonContainer(config, {
    adapters: { codex: fakeCodex.adapter },
    tailscaleDetector: { detectHttpsOrigin: async () => null },
    sendPush: async () => {},
  });

  const server = createServer(getRequestListener(container.app.fetch));
  attachWsUpgrade(server, container.eventBus, container.mobileAuthService);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const executablePath = await findBrowserExecutable();
  const browser = await chromium.launch({ headless: true, executablePath });
  const consoleErrors = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    // 1. Unauthenticated visit renders MobilePairingGate with zero horizontal overflow
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: '配对 Izzy 桌面端' }).waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(page, 'MobilePairingGate');

    // 2. Host starts pairing session and mobile auto-exchanges via /pair?code=...
    const startRes = await fetch(`${baseUrl}/api/mobile/pair/start`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(startRes.status, 200);
    const { pairing } = await startRes.json();
    assert.match(pairing.code, /^\d{6}$/);

    await page.goto(`${baseUrl}/pair?code=${pairing.code}`, { waitUntil: 'networkidle' });
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(page, 'MobileHome');

    // 3. Reload persists HttpOnly paired device cookie
    await page.reload({ waitUntil: 'networkidle' });
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    // 3b. Rotating a touch phone between landscape (932x430) and portrait (430x932) stays in mobile shell
    await page.setViewportSize({ width: 932, height: 430 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(
      await page.getByRole('navigation', { name: '主导航' }).isVisible(),
      true,
      'Expected mobile navigation to stay visible in phone landscape (932x430)',
    );
    assert.equal(
      await page.locator('[data-main-shell="center"]').count(),
      0,
      'Expected desktop shell not to mount in phone landscape (932x430)',
    );

    await page.setViewportSize({ width: 430, height: 932 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(
      await page.getByRole('navigation', { name: '主导航' }).isVisible(),
      true,
      'Expected mobile navigation to remain visible after rotating back to portrait (430x932)',
    );
    assert.equal(
      await page.locator('[data-main-shell="center"]').count(),
      0,
      'Expected desktop shell not to mount after rotating back to portrait (430x932)',
    );

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    // 4. Create workspace via '+' -> verify directory browser lists sampleDir -> send streamed turn
    await page.getByRole('button', { name: '新建工作区' }).click();
    const composer = page.locator('[data-mobile-composer-input]');
    await composer.waitFor({ state: 'visible' });
    assert.equal(
      await page.locator('[data-mobile-edge-swipe]').count(),
      0,
      'Expected no custom JS edge-swipe strip on real mobile chat screen',
    );
    await assertNoHorizontalOverflow(page, 'MobileChatDraft');

    // Verify controlled host directory browser API and UI sheet on draft screen
    await page.getByRole('button', { name: '临时项目', exact: true }).click();
    const dirDialog = page.getByRole('dialog', { name: '选择宿主机目录' });
    await dirDialog.waitFor({ state: 'visible' });
    await dirDialog.getByText('alpha-mobile-app').waitFor({ state: 'visible', timeout: 10_000 });
    await dirDialog.getByRole('button', { name: '临时项目', exact: true }).click();
    await dirDialog.waitFor({ state: 'hidden' });

    const browseData = await page.evaluate(async () => {
      const res = await fetch('/api/directories/browse');
      return { status: res.status, json: await res.json() };
    });
    assert.equal(browseData.status, 200);
    assert.ok(
      browseData.json.entries.some((entry) => entry.name === 'alpha-mobile-app'),
      'Expected controlled browseRoot directory entry to appear',
    );

    // Verify immediate workspace creation progress card and cancel/rollback on mobile
    const cancelPrompt = 'Cancelable mobile setup prompt';
    fakeCodex.enableOpenGate();
    await composer.fill(cancelPrompt);
    await page.locator('[data-mobile-action-wrap] button').click();

    const creationView = page.locator('[data-workspace-creation-view="true"]');
    await creationView.waitFor({ state: 'visible', timeout: 5_000 });
    const progressCard = creationView.locator('[data-step-progress-card="true"]');
    await progressCard.waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await composer.count(), 0, 'Mobile composer must hide while workspace is provisioning');
    await creationView.getByText(cancelPrompt).waitFor({ state: 'visible', timeout: 5_000 });
    await progressCard
      .locator('[data-step-key="session_connect"][data-state="running"]')
      .waitFor({ state: 'attached', timeout: 10_000 });
    await fakeCodex.waitForOpenStarted();
    await assertNoHorizontalOverflow(page, 'MobileWorkspaceCreation');

    await progressCard.getByRole('button', { name: '取消' }).click();
    await composer.waitFor({ state: 'visible', timeout: 8_000 });
    assert.equal(await composer.inputValue(), cancelPrompt, 'Cancel must restore draft prompt');
    assert.equal(await creationView.count(), 0, 'Creation view must unmount after cancel');
    assert.equal(container.workspaceRepo.listAll().length, 0, 'DB workspaces must be rolled back');
    assert.equal(container.sessionRepo.listAll().length, 0, 'DB sessions must be rolled back');
    fakeCodex.disableOpenGate();

    await composer.fill('Hello from mobile E2E');
    await page.locator('[data-mobile-action-wrap] button').click();
    await page.getByText('MobileReply: Hello from mobile E2E').waitFor({
      state: 'visible',
      timeout: 10_000,
    });

    // Verify long summary auto-scroll locking, collapse anchoring, and ScrollToBottomButton
    await composer.fill('LONG_SUMMARY');
    await page.locator('[data-mobile-action-wrap] button').click();
    await page.getByText('第 18 节').waitFor({
      state: 'visible',
      timeout: 15_000,
    });
    await page.waitForFunction(
      () => document.querySelectorAll('button[aria-label="复制回复"]').length >= 2,
      undefined,
      { timeout: 10_000 },
    );
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));

    const scrollMetrics = await page.evaluate(() => {
      const scroller = document.querySelector('[data-mobile-chat-scroll="true"]');
      const bodies = document.querySelectorAll('[data-turn-agent-body]');
      const lastBody = bodies.item(bodies.length - 1);
      const btn = document.querySelector('[data-scroll-to-bottom="true"]');
      if (!(scroller instanceof HTMLElement) || !(lastBody instanceof HTMLElement) || !(btn instanceof HTMLElement)) {
        return null;
      }
      const scrollerRect = scroller.getBoundingClientRect();
      const bodyRect = lastBody.getBoundingClientRect();
      const btnStyle = window.getComputedStyle(btn);
      return {
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        scrollTop: scroller.scrollTop,
        distanceFromBottom: scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight,
        bodyTopRel: bodyRect.top - scrollerRect.top,
        btnVisibility: btnStyle.visibility,
        btnPointerEvents: btnStyle.pointerEvents,
      };
    });
    assert.ok(scrollMetrics, 'Expected mobile chat scroll container, agent body, and scroll-to-bottom button');
    assert.ok(
      scrollMetrics.scrollHeight > scrollMetrics.clientHeight + 200,
      `Expected long summary to overflow viewport: ${JSON.stringify(scrollMetrics)}`,
    );
    assert.ok(
      scrollMetrics.bodyTopRel >= -30 && scrollMetrics.bodyTopRel <= scrollMetrics.clientHeight * 0.6,
      `Expected completed turn agent body top anchored near viewport top: ${JSON.stringify(scrollMetrics)}`,
    );
    assert.ok(
      scrollMetrics.distanceFromBottom > 48,
      `Expected content to extend below viewport when summary-top-locked: ${JSON.stringify(scrollMetrics)}`,
    );
    assert.equal(
      scrollMetrics.btnVisibility,
      'visible',
      `Expected scroll-to-bottom button visible: ${JSON.stringify(scrollMetrics)}`,
    );
    assert.equal(
      scrollMetrics.btnPointerEvents,
      'auto',
      `Expected scroll-to-bottom button clickable: ${JSON.stringify(scrollMetrics)}`,
    );

    // Verify settled mobile chat scroll ancestors stay free of transform/filter/backdrop-filter
    await page.waitForFunction(
      () => {
        const layer = document.querySelector('[data-stack-layer][data-stack-phase="entered"]');
        return layer instanceof HTMLElement && window.getComputedStyle(layer).transform === 'none';
      },
      undefined,
      { timeout: 10_000 },
    );
    const chatAncestorViolations = await page.evaluate(() => {
      const scroller = document.querySelector('[data-mobile-chat-scroll="true"]');
      if (!(scroller instanceof HTMLElement)) return ['missing [data-mobile-chat-scroll]'];
      const issues = [];
      let curr = scroller.parentElement;
      while (curr && curr !== document.documentElement) {
        const cs = window.getComputedStyle(curr);
        if (cs.filter !== 'none' || cs.backdropFilter !== 'none' || cs.transform !== 'none') {
          issues.push(
            `${curr.tagName}.${curr.className.toString().slice(0, 40)} filter=${cs.filter} backdrop=${cs.backdropFilter} transform=${cs.transform}`,
          );
        }
        curr = curr.parentElement;
      }
      return issues;
    });
    assert.deepEqual(
      chatAncestorViolations,
      [],
      `Expected clean compositing ancestors for mobile chat scroller: ${chatAncestorViolations.join('; ')}`,
    );

    const markedParagraphOk = await page.evaluate(() => {
      const p = document.querySelector('[data-turn-agent-body] p');
      if (!(p instanceof HTMLElement)) return false;
      window.__izzyMarkedParagraph = p;
      return true;
    });
    assert.ok(markedParagraphOk, 'Expected at least one paragraph inside [data-turn-agent-body]');

    await page.locator('[data-scroll-to-bottom="true"]').click();
    await page.waitForFunction(
      () => {
        const scroller = document.querySelector('[data-mobile-chat-scroll="true"]');
        const btn = document.querySelector('[data-scroll-to-bottom="true"]');
        if (!(scroller instanceof HTMLElement) || !(btn instanceof HTMLElement)) return false;
        const dist = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
        return dist <= 48 && window.getComputedStyle(btn).visibility === 'hidden';
      },
      undefined,
      { timeout: 10_000 },
    );

    await page.evaluate(() => {
      const scroller = document.querySelector('[data-mobile-chat-scroll="true"]');
      if (scroller instanceof HTMLElement) scroller.scrollTop = 0;
    });
    await page.waitForFunction(
      () => {
        const btn = document.querySelector('[data-scroll-to-bottom="true"]');
        return btn instanceof HTMLElement && window.getComputedStyle(btn).visibility === 'visible';
      },
      undefined,
      { timeout: 10_000 },
    );
    const sameParagraphAfterScrollToggle = await page.evaluate(
      () => document.querySelector('[data-turn-agent-body] p') === window.__izzyMarkedParagraph,
    );
    assert.equal(
      sameParagraphAfterScrollToggle,
      true,
      'Expected Markdown DOM paragraph node to stay mounted across scroll-to-bottom toggles',
    );
    await assertNoHorizontalOverflow(page, 'MobileChatLongSummary');

    // Verify open MobileBottomSheet keeps settled scroll ancestors free of transform/filter/backdrop-filter
    await page.getByRole('button', { name: '更多操作' }).click();
    await page.waitForFunction(
      () => {
        const sheet = document.querySelector('[data-sheet-state="open"]');
        return sheet instanceof HTMLElement && window.getComputedStyle(sheet).transform === 'none';
      },
      undefined,
      { timeout: 10_000 },
    );
    const sheetAncestorViolations = await page.evaluate(() => {
      const sheet = document.querySelector('[data-sheet-state="open"]');
      const scroller = sheet?.querySelector('.overflow-y-auto');
      if (!(scroller instanceof HTMLElement)) return ['missing sheet scroll container'];
      const issues = [];
      let curr = scroller.parentElement;
      while (curr && curr !== document.documentElement) {
        const cs = window.getComputedStyle(curr);
        if (cs.filter !== 'none' || cs.backdropFilter !== 'none' || cs.transform !== 'none') {
          issues.push(
            `${curr.tagName}.${curr.className.toString().slice(0, 40)} filter=${cs.filter} backdrop=${cs.backdropFilter} transform=${cs.transform}`,
          );
        }
        curr = curr.parentElement;
      }
      return issues;
    });
    assert.deepEqual(
      sheetAncestorViolations,
      [],
      `Expected clean compositing ancestors for MobileBottomSheet scroller: ${sheetAncestorViolations.join('; ')}`,
    );
    await page.getByRole('button', { name: '关闭' }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-sheet-state="open"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );

    // Return to primary shell, verify artifact preview carousel & code-block horizontal scroll isolation,
    // then verify swipe-to-archive on active workspace row, butler native back navigation, and tabs
    await page.getByRole('button', { name: '返回' }).click();
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    const [activeWorkspace] = container.workspaceRepo.listAll();
    const [activeSession] = container.sessionRepo.listAll();
    assert.ok(activeWorkspace && activeSession, 'Expected active workspace and session for artifacts');
    const artifactDir = activeWorkspace.worktreePath ?? activeWorkspace.sourcePath;
    const olderFile = path.join(artifactDir, 'older-doc.md');
    const newerFile = path.join(artifactDir, 'latest-code-doc.md');
    await fs.writeFile(olderFile, '# Older\n\nOlder Artifact Body\n', 'utf8');
    const olderArtifact = await container.artifactService.registerFromFile({
      workspaceId: activeWorkspace.id,
      sessionId: activeSession.id,
      filePath: olderFile,
      title: 'older-doc.md',
    });
    await new Promise((resolve) => setTimeout(resolve, 40));
    await fs.writeFile(
      newerFile,
      [
        '# Latest Code',
        '',
        'Prose line for horizontal swipe testing across the mobile artifact preview body.',
        '',
        '```ts',
        'const veryLongVariableNameForHorizontalScrollIsolationTest = "abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789abcdefghijklmnopqrstuvwxyz0123456789";',
        '```',
        '',
      ].join('\n'),
      'utf8',
    );
    const newerArtifact = await container.artifactService.registerFromFile({
      workspaceId: activeWorkspace.id,
      sessionId: activeSession.id,
      filePath: newerFile,
      title: 'latest-code-doc.md',
    });

    assert.equal(
      await page.locator('[aria-label="查看最新产物"]').count(),
      0,
      'Expected removed recent artifact card to be absent from mobile home',
    );
    const trendCard = page.locator('[data-mobile-session-trend-card="true"]');
    await trendCard.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(
      await trendCard.locator('canvas').count(),
      1,
      'Expected smooth trend card to render a canvas sparkline',
    );
    await trendCard.locator('[data-session-activity-today="1"]').waitFor({
      state: 'visible',
      timeout: 10_000,
    });

    // Open artifact preview carousel via workspace -> artifacts list (since home artifact card was removed)
    await page.locator('[data-swipe-reveal-row]').first().click();
    const artifactsBtn = page.locator('button[aria-label="产物 2"]');
    await artifactsBtn.waitFor({ state: 'visible', timeout: 10_000 });
    await artifactsBtn.click();

    const artifactsListLayer = page.locator(
      '[data-stack-layer^="artifacts:"][data-stack-phase="entered"]',
    );
    await artifactsListLayer.waitFor({ state: 'visible', timeout: 10_000 });
    await artifactsListLayer.getByText('latest-code-doc.md').click();

    const previewLayer = page.locator(
      '[data-stack-layer="artifact-preview-slot-2"][data-stack-phase="entered"]',
    );
    await previewLayer.waitFor({ state: 'visible', timeout: 10_000 });
    await previewLayer.locator('header').getByText('latest-code-doc.md').waitFor({
      state: 'visible',
      timeout: 10_000,
    });
    await assertNoHorizontalOverflow(page, 'MobileArtifactPreview');

    await previewLayer.evaluate((el) => {
      el.__izzyShellMarker = true;
    });

    // Wait for Shiki-highlighted wide code block scroller inside the active slide to overflow horizontally
    const codeScrollerHandle = await page.waitForFunction(
      (slideId) => {
        const slide = document.querySelector(`[data-artifact-slide-id="${slideId}"]`);
        if (!slide) return null;
        const candidates = slide.querySelectorAll('.overflow-x-auto.overscroll-x-contain');
        for (const el of candidates) {
          if (
            el instanceof HTMLElement &&
            el.querySelector('pre.shiki') &&
            el.scrollWidth > el.clientWidth + 20
          ) {
            return el;
          }
        }
        return null;
      },
      newerArtifact.id,
      { timeout: 10_000 },
    );
    const codeBox = await codeScrollerHandle.asElement().boundingBox();
    assert.ok(codeBox, 'Expected wide code block bounding box');

    await page.mouse.move(codeBox.x + codeBox.width / 2, codeBox.y + codeBox.height / 2);
    for (let i = 0; i < 6; i += 1) {
      await page.mouse.wheel(180, 0);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(200);

    const codeScrollCheck = await page.evaluate(
      ({ slideId, expectedArtId, cx, cy }) => {
        const slide = document.querySelector(`[data-artifact-slide-id="${slideId}"]`);
        const track = document.querySelector('[data-artifact-carousel-track="true"]');
        const scroller = Array.from(
          slide?.querySelectorAll('.overflow-x-auto.overscroll-x-contain') ?? [],
        ).find((el) => el instanceof HTMLElement && el.scrollWidth > el.clientWidth + 20);
        const headerText =
          document.querySelector('[data-stack-layer="artifact-preview-slot-2"] header')
            ?.textContent ?? '';
        const urlArt = new URL(window.location.href).searchParams.get('art');
        const hitEl = document.elementFromPoint(cx, cy);
        return {
          codeScrollLeft: scroller instanceof HTMLElement ? scroller.scrollLeft : -1,
          codeScrollWidth: scroller instanceof HTMLElement ? scroller.scrollWidth : -1,
          codeClientWidth: scroller instanceof HTMLElement ? scroller.clientWidth : -1,
          scrollerTag: scroller ? `${scroller.tagName}.${scroller.className}` : null,
          hitTag: hitEl ? `${hitEl.tagName}.${hitEl.className}` : null,
          hitInsideScroller: Boolean(scroller && hitEl && scroller.contains(hitEl)),
          trackScrollLeft: track instanceof HTMLElement ? track.scrollLeft : -1,
          headerText,
          urlArt,
          expectedArtId,
        };
      },
      {
        slideId: newerArtifact.id,
        expectedArtId: newerArtifact.id,
        cx: codeBox.x + codeBox.width / 2,
        cy: codeBox.y + codeBox.height / 2,
      },
    );
    assert.ok(
      codeScrollCheck.codeScrollLeft > 0,
      `Expected code block to scroll horizontally: ${JSON.stringify(codeScrollCheck)}`,
    );
    assert.equal(
      codeScrollCheck.trackScrollLeft,
      0,
      `Expected carousel track to remain stationary while scrolling code block: ${JSON.stringify(codeScrollCheck)}`,
    );
    assert.equal(codeScrollCheck.urlArt, newerArtifact.id);
    assert.ok(codeScrollCheck.headerText.includes('latest-code-doc.md'));

    // Click 下一个 -> body track slides to older-doc.md while shell layer stays mounted
    await previewLayer.getByRole('button', { name: '下一个' }).click();
    await page.waitForFunction(
      (expectedArtId) => {
        const track = document.querySelector('[data-artifact-carousel-track="true"]');
        const header = document.querySelector(
          '[data-stack-layer="artifact-preview-slot-2"] header',
        );
        const urlArt = new URL(window.location.href).searchParams.get('art');
        return (
          track instanceof HTMLElement &&
          track.scrollLeft >= track.clientWidth - 2 &&
          urlArt === expectedArtId &&
          (header?.textContent ?? '').includes('older-doc.md')
        );
      },
      olderArtifact.id,
      { timeout: 10_000 },
    );
    const afterNextShell = await page.evaluate(() => {
      const layer = document.querySelector('[data-stack-layer="artifact-preview-slot-2"]');
      return {
        sameShell: Boolean(layer && layer.__izzyShellMarker === true),
        exitingCount: document.querySelectorAll('[data-stack-phase="exiting"]').length,
      };
    });
    assert.deepEqual(afterNextShell, { sameShell: true, exitingCount: 0 });

    // Scroll track horizontally back to slide 0 over non-code prose
    const trackBox = await page.locator('[data-artifact-carousel-track="true"]').boundingBox();
    assert.ok(trackBox, 'Expected carousel track bounding box');
    await page.mouse.move(trackBox.x + trackBox.width / 2, trackBox.y + 44);
    for (let i = 0; i < 4; i += 1) {
      await page.mouse.wheel(-180, 0);
      await page.waitForTimeout(40);
    }
    await page.waitForFunction(
      (expectedArtId) => {
        const track = document.querySelector('[data-artifact-carousel-track="true"]');
        const header = document.querySelector(
          '[data-stack-layer="artifact-preview-slot-2"] header',
        );
        const layer = document.querySelector('[data-stack-layer="artifact-preview-slot-2"]');
        const urlArt = new URL(window.location.href).searchParams.get('art');
        return (
          track instanceof HTMLElement &&
          track.scrollLeft <= 2 &&
          urlArt === expectedArtId &&
          (header?.textContent ?? '').includes('latest-code-doc.md') &&
          Boolean(layer && layer.__izzyShellMarker === true)
        );
      },
      newerArtifact.id,
      { timeout: 10_000 },
    );

    await previewLayer.getByRole('button', { name: '返回' }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-stack-layer="artifact-preview-slot-2"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
    await artifactsListLayer.getByRole('button', { name: '返回' }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-stack-layer^="artifacts:"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
    await page
      .locator('[data-stack-layer="workspace-slot-0"][data-stack-phase="entered"]')
      .getByRole('button', { name: '返回' })
      .click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-stack-layer="workspace-slot-0"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    const swipeRow = page.locator('[data-swipe-reveal-row]').first();
    await swipeRow.waitFor({ state: 'visible', timeout: 10_000 });
    await assertNoHorizontalOverflow(page, 'MobileHomeWithSwipeRow');

    const swipeRowBox = await swipeRow.boundingBox();
    assert.ok(swipeRowBox, 'Expected active workspace swipe row bounding box');

    const revealSwipeRow = async () => {
      await swipeRow.evaluate((el) => {
        el.scrollTo({ left: el.scrollWidth, behavior: 'instant' });
      });
      await page.waitForFunction(
        () => {
          const row = document.querySelector('[data-swipe-reveal-row]');
          if (!(row instanceof HTMLElement)) return false;
          const btn = row.querySelector('button[aria-label^="归档工作区 "]');
          return (
            row.getAttribute('data-swipe-revealed') === 'true' &&
            btn instanceof HTMLButtonElement &&
            btn.tabIndex === 0
          );
        },
        undefined,
        { timeout: 5_000 },
      );
    };

    const waitSwipeRowClosed = async () => {
      await page.waitForFunction(
        () => {
          const row = document.querySelector('[data-swipe-reveal-row]');
          return (
            row instanceof HTMLElement &&
            row.getAttribute('data-swipe-revealed') === 'false' &&
            row.scrollLeft === 0
          );
        },
        undefined,
        { timeout: 5_000 },
      );
    };

    // Swipe left via horizontal wheel/scroll -> archive button revealed in viewport
    await page.mouse.move(swipeRowBox.x + swipeRowBox.width / 2, swipeRowBox.y + swipeRowBox.height / 2);
    await page.mouse.wheel(180, 0);
    await page.waitForFunction(
      () => {
        const row = document.querySelector('[data-swipe-reveal-row]');
        if (!(row instanceof HTMLElement)) return false;
        const btn = row.querySelector('button[aria-label^="归档工作区 "]');
        if (!(btn instanceof HTMLButtonElement)) return false;
        const rect = btn.getBoundingClientRect();
        return (
          row.getAttribute('data-swipe-revealed') === 'true' &&
          btn.tabIndex === 0 &&
          rect.right <= window.innerWidth + 1 &&
          rect.width > 40
        );
      },
      undefined,
      { timeout: 5_000 },
    );

    // Swipe right back to 0 -> collapsed
    await swipeRow.evaluate((el) => {
      el.scrollTo({ left: 0, behavior: 'instant' });
    });
    await waitSwipeRowClosed();

    // Swipe left again, tap shifted row content -> collapses without navigating
    await revealSwipeRow();
    const revealedRowBox = await swipeRow.boundingBox();
    assert.ok(revealedRowBox, 'Expected revealed workspace swipe row bounding box');
    await page.touchscreen.tap(
      revealedRowBox.x + 80,
      revealedRowBox.y + revealedRowBox.height / 2,
    );
    await waitSwipeRowClosed();
    assert.equal(await page.locator('[data-mobile-composer-input]').count(), 0);
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    // Swipe left again, tap outside row (新建工作区 header button) -> collapses without navigating
    await revealSwipeRow();
    await page.getByRole('button', { name: '新建工作区' }).click();
    await waitSwipeRowClosed();
    assert.equal(await page.locator('[data-mobile-composer-input]').count(), 0);
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    // Swipe left again, tap 归档 button -> workspace moves to 已归档 · 1 without swipe wrapper
    await revealSwipeRow();
    await swipeRow.getByRole('button', { name: /^归档工作区 / }).click();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-swipe-reveal-row]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
    const archivedTrigger = page.getByRole('button', { name: /已归档 · 1/ });
    await archivedTrigger.waitFor({ state: 'visible', timeout: 5_000 });
    await archivedTrigger.click();
    await page.getByText('Hello from mobile E2E').first().waitFor({ state: 'visible', timeout: 5_000 });
    assert.equal(await page.locator('[data-swipe-reveal-row]').count(), 0);

    await page.locator('[data-mobile-butler-btn]').click();
    await page
      .locator('[data-stack-layer="butler"][data-stack-phase="entered"]')
      .waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(
      await page.locator('[data-mobile-edge-swipe]').count(),
      0,
      'Expected no custom JS edge-swipe strip on real mobile butler screen',
    );
    await page.goBack();
    await page.waitForFunction(
      () => document.querySelectorAll('[data-stack-layer="butler"]').length === 0,
      undefined,
      { timeout: 10_000 },
    );
    await page.getByRole('navigation', { name: '主导航' }).waitFor({ state: 'visible' });

    const seedTask = async (title, status) => {
      const res = await fetch(`${baseUrl}/api/tasks`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ title, status }),
      });
      assert.ok(res.ok, `Expected ok status creating task ${title}, got ${res.status}`);
    };
    await seedTask('移动端待办任务', 'todo');
    await seedTask('移动端已完成任务', 'done');

    await page.getByRole('button', { name: '任务' }).click();
    await page.getByRole('heading', { name: '任务' }).waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(page, 'MobileTasks');

    const readDoneTabSnapshot = () =>
      page.evaluate(() => {
        const snap = document.querySelector('[data-mobile-tasks-snap="true"]');
        const donePanel = document.querySelector('[data-task-status-panel="done"]');
        const doneTab = Array.from(document.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('已完成'),
        );
        if (
          !(snap instanceof HTMLElement) ||
          !(donePanel instanceof HTMLElement) ||
          !(doneTab instanceof HTMLElement)
        ) {
          return null;
        }
        const snapRect = snap.getBoundingClientRect();
        const doneRect = donePanel.getBoundingClientRect();
        return {
          ariaSelected: doneTab.getAttribute('aria-selected'),
          scrollLeft: snap.scrollLeft,
          clientWidth: snap.clientWidth,
          snapLeft: snapRect.left,
          doneLeft: doneRect.left,
        };
      });

    const assertDoneTabAligned = async (label) => {
      const snap = await readDoneTabSnapshot();
      assert.ok(snap, `${label}: expected snap container, done panel, and done tab`);
      assert.equal(snap.ariaSelected, 'true', `${label}: expected 已完成 tab selected`);
      assert.ok(snap.clientWidth > 0, `${label}: expected positive snap container width`);
      assert.ok(
        Math.abs(snap.scrollLeft - 3 * snap.clientWidth) <= 2,
        `${label}: expected scrollLeft aligned to done panel: ${JSON.stringify(snap)}`,
      );
      assert.ok(
        Math.abs(snap.doneLeft - snap.snapLeft) <= 2,
        `${label}: expected done panel aligned with snap viewport: ${JSON.stringify(snap)}`,
      );
      await page.getByText('移动端已完成任务').waitFor({ state: 'visible', timeout: 5_000 });
      const doneTaskBox = await page.getByText('移动端已完成任务').boundingBox();
      assert.ok(
        doneTaskBox &&
          doneTaskBox.x >= snap.snapLeft - 2 &&
          doneTaskBox.x + doneTaskBox.width <= snap.snapLeft + snap.clientWidth + 2,
        `${label}: expected done task inside viewport: ${JSON.stringify({ doneTaskBox, snap })}`,
      );
    };

    const doneTab = page.getByRole('tab', { name: /已完成\s*1/ });
    await doneTab.waitFor({ state: 'visible', timeout: 10_000 });
    await doneTab.click();
    await page.waitForFunction(
      () => {
        const snap = document.querySelector('[data-mobile-tasks-snap="true"]');
        const doneTabEl = Array.from(document.querySelectorAll('[role="tab"]')).find((el) =>
          el.textContent?.includes('已完成'),
        );
        return (
          snap instanceof HTMLElement &&
          doneTabEl instanceof HTMLElement &&
          doneTabEl.getAttribute('aria-selected') === 'true' &&
          snap.clientWidth > 0 &&
          Math.abs(snap.scrollLeft - 3 * snap.clientWidth) <= 2
        );
      },
      undefined,
      { timeout: 10_000 },
    );
    await assertDoneTabAligned('after selecting 已完成 tab');

    const archivedBtn = page.getByRole('button', { name: '已归档' });
    await archivedBtn.click();
    await page.getByText('暂无已归档任务').waitFor({ state: 'visible', timeout: 5_000 });
    await archivedBtn.click();
    await page.locator('[data-mobile-tasks-snap="true"]').waitFor({ state: 'visible' });
    await assertDoneTabAligned('after exiting archive view');

    await page.getByRole('button', { name: '工作流' }).click();
    await page.getByRole('heading', { name: '工作流' }).waitFor({ state: 'visible' });
    await assertNoHorizontalOverflow(page, 'MobileWorkflows');

    await page.getByRole('button', { name: '任务' }).click();
    await page.getByRole('heading', { name: '任务' }).waitFor({ state: 'visible' });
    await page.locator('[data-mobile-tasks-snap="true"]').waitFor({ state: 'visible' });
    await assertDoneTabAligned('after switching back from 工作流 tab');

    // Verify MobileHeroAuraCarousel preserves scroll position across bottom tabs
    // and keeps indicator dots synced when slide membership changes at equal length
    const seedUnreadWorkspace = async (text) => {
      const wsRes = await fetch(`${baseUrl}/api/workspaces`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          directoryId: null,
          provider: 'codex',
          modelId: 'gpt-6.3-astra',
          thinkingLevel: 'high',
        }),
      });
      assert.equal(wsRes.status, 201, `Expected 201 creating workspace for ${text}`);
      const { workspace, session } = await wsRes.json();
      const turnRes = await fetch(`${baseUrl}/api/sessions/${session.id}/turns`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ text }),
      });
      assert.ok(turnRes.ok, `Expected ok sending turn for ${text}, got ${turnRes.status}`);
      const turnData = await turnRes.json();
      return { workspace: turnData.workspace ?? workspace, session: turnData.session ?? session };
    };

    const waitHeroDotActive = async (expectedIdx) => {
      await page.waitForFunction(
        (idx) => {
          const dots = Array.from(document.querySelectorAll('[data-hero-dot-active]'));
          return (
            dots.length >= idx + 1 &&
            dots[idx]?.getAttribute('data-hero-dot-active') === 'true' &&
            dots.every(
              (dot, i) => dot.getAttribute('data-hero-dot-active') === (i === idx ? 'true' : 'false'),
            )
          );
        },
        expectedIdx,
        { timeout: 10_000 },
      );
    };

    await page.getByRole('button', { name: '工作区' }).click();
    const heroWsA = await seedUnreadWorkspace('Hero carousel ping A');
    await seedUnreadWorkspace('Hero carousel ping B');

    const heroCarousel = page.locator('[data-mobile-hero-carousel="true"]');
    await heroCarousel.waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForFunction(
      () => document.querySelectorAll('[data-hero-dot-active]').length === 2,
      undefined,
      { timeout: 10_000 },
    );

    await heroCarousel.evaluate((el) => {
      el.scrollTo({ left: el.scrollWidth - el.clientWidth, behavior: 'instant' });
    });
    await waitHeroDotActive(1);

    await page.getByRole('button', { name: '任务' }).click();
    await page.getByRole('heading', { name: '任务' }).waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '工作区' }).click();
    await heroCarousel.waitFor({ state: 'visible', timeout: 10_000 });

    const heroAfterReturn = await heroCarousel.evaluate((el) => ({
      scrollLeft: el.scrollLeft,
      maxScroll: el.scrollWidth - el.clientWidth,
      dots: Array.from(document.querySelectorAll('[data-hero-dot-active]')).map((d) =>
        d.getAttribute('data-hero-dot-active'),
      ),
    }));
    assert.ok(
      heroAfterReturn.scrollLeft > 100 &&
        Math.abs(heroAfterReturn.scrollLeft - heroAfterReturn.maxScroll) <= 2,
      `Expected hero carousel scrollLeft preserved after tab switch: ${JSON.stringify(heroAfterReturn)}`,
    );
    assert.deepEqual(
      heroAfterReturn.dots,
      ['false', 'true'],
      `Expected hero carousel active dot preserved after tab switch: ${JSON.stringify(heroAfterReturn)}`,
    );

    // Replace slide membership while keeping length = 2 (archive A, add C)
    const heroWsC = await seedUnreadWorkspace('Hero carousel ping C');
    const archiveWsARes = await fetch(`${baseUrl}/api/workspaces/${heroWsA.workspace.id}/archive`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ forceDiscardDirty: true }),
    });
    assert.ok(archiveWsARes.ok, `Expected ok archiving heroWsA, got ${archiveWsARes.status}`);

    await page.waitForFunction(
      ({ addedTitle, removedTitle }) => {
        const track = document.querySelector('[data-mobile-hero-carousel="true"]');
        const dots = document.querySelectorAll('[data-hero-dot-active]');
        if (!(track instanceof HTMLElement) || dots.length !== 2) return false;
        const text = track.textContent ?? '';
        return text.includes(addedTitle) && !text.includes(removedTitle);
      },
      { addedTitle: heroWsC.workspace.title, removedTitle: heroWsA.workspace.title },
      { timeout: 10_000 },
    );

    await heroCarousel.evaluate((el) => {
      el.scrollTo({ left: 0, behavior: 'instant' });
    });
    await waitHeroDotActive(0);

    await heroCarousel.evaluate((el) => {
      el.scrollTo({ left: el.scrollWidth - el.clientWidth, behavior: 'instant' });
    });
    await waitHeroDotActive(1);

    // 5. Host revokes paired device -> WS 4001 forces return to MobilePairingGate
    const listRes = await fetch(`${baseUrl}/api/mobile/devices`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(listRes.status, 200);
    const { devices } = await listRes.json();
    assert.equal(devices.length, 1);

    const revokeRes = await fetch(`${baseUrl}/api/mobile/devices/${devices[0].id}`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(revokeRes.status, 204);

    await page
      .getByRole('heading', { name: '配对 Izzy 桌面端' })
      .waitFor({ state: 'visible', timeout: 10_000 });

    assert.equal(consoleErrors.length, 0, `Unexpected page errors: ${consoleErrors.join('; ')}`);
    console.log('E2E mobile-pwa suite passed!');
  } finally {
    await browser.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
