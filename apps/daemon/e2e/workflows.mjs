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
  const repoDir = path.join(baseDir, 'wf-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Workflows E2E\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

async function callMcpTool(endpointUrl, token, name, args) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const json = await res.json();
  if (json.result?.isError) {
    throw new Error(`MCP "${name}" error: ${json.result.content?.[0]?.text ?? 'unknown'}`);
  }
  return json.result?.structuredContent;
}

function createFakeWorkflowCodex(planArtifactPaths = []) {
  const openInputs = [];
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
    openSession: async (input) => {
      openInputs.push(input);
      return {
        provider: 'codex',
        providerSessionId: `thr_${input.productSessionId}`,
        cwd: input.cwd,
        modelId: input.modelId,
        thinkingLevel: input.thinkingLevel,
        accessMode: input.accessMode,
      };
    },
    sendTurn(handle, input) {
      const open = openInputs.findLast((o) => `thr_${o.productSessionId}` === handle.providerSessionId);
      const q = createAsyncEventQueue();
      void (async () => {
        if (
          open?.systemPromptAppend?.includes('node_id: n_plan') &&
          input.text.includes('APPROVE_HANDOFF')
        ) {
          await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'complete_workflow_node', {
            summary: '- Plan approved in E2E',
            artifactPaths: planArtifactPaths,
          });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Handed off to Exec.' });
        } else if (open?.systemPromptAppend?.includes('node_id: n_exec')) {
          await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'complete_workflow_node', {
            summary: '- Exec completed in E2E',
          });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Exec finished.' });
        } else if (input.text.includes('MAKE_ADHOC_WORKFLOW') && open?.mcpEndpointUrl) {
          const schema = await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'workflow_inspect', {
            target: 'schema',
          });
          assert.ok(Array.isArray(schema?.availableModels) && schema.availableModels.length > 0);
          const created = await callMcpTool(open.mcpEndpointUrl, open.mcpBearerToken, 'workflow_manage', {
            action: 'create_run',
            payload: {
              name: 'Ad-hoc E2E Flow',
              goal: 'Verify draft card persistence',
              graph: {
                nodes: [
                  {
                    id: 'n_plan',
                    title: 'Plan',
                    mode: 'manual',
                    reentry: 'reuse',
                    provider: 'codex',
                    modelId: 'gpt-6.3-astra',
                    thinkingLevel: 'high',
                    sop: 'Plan scope',
                  },
                  {
                    id: 'n_exec',
                    title: 'Exec',
                    mode: 'auto',
                    reentry: 'reuse',
                    provider: 'codex',
                    modelId: 'gpt-6.3-astra',
                    thinkingLevel: 'high',
                    sop: 'Execute work',
                  },
                ],
                edges: [
                  {
                    id: 'e_go',
                    from: 'n_plan',
                    to: 'n_exec',
                    label: 'Start Exec',
                    maxTraversals: null,
                    onLimitReached: 'pause',
                  },
                ],
              },
            },
          });
          q.push({
            type: 'assistant_delta',
            itemId: `m_${Date.now()}`,
            delta: `Created draft workflow ${created.run.name}.`,
          });
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Echo: ${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {},
    closeSession: async () => {},
  };
  return { adapter };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-workflows-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const planArtifactPaths = await Promise.all(
    ['chat-hogql-friction.md', 'chat-hogql.md', 'extra-handoff-notes.md'].map(async (name) => {
      const p = path.join(tmpRoot, name);
      await fs.writeFile(p, `# ${name}\n`, 'utf8');
      return p;
    }),
  );
  const token = 'e2e-workflows-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeWorkflowCodex(planArtifactPaths);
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
    const context = await browser.newContext({ viewport: { width: 1280, height: 860 } });
    const page = await context.newPage();
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await page.goto(`${baseUrl}/?token=${token}`, { waitUntil: 'networkidle' });

    // --- Flow A: Template library -> Draft Composer -> Multi-node handoff ---
    const workflowsBadge = page.locator('aside [data-badge-kind="workflows"]');
    await workflowsBadge.waitFor({ state: 'visible', timeout: 10_000 });
    assert.equal(await workflowsBadge.locator('canvas').count(), 1);
    await workflowsBadge.click();

    await page.locator('[data-workflow-templates-view]').waitFor({ state: 'visible', timeout: 5_000 });
    await page.getByRole('button', { name: '新建模板' }).first().click();
    await page.locator('[data-workflow-node="n_plan"]').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-workflow-node="n_exec"]').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-inspector-template-info]').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-inspector-template-desc-trigger]').click();
    const descInput = page.locator('[data-inspector-template-desc-input]');
    await descInput.fill('E2E 自定义模板描述');
    await descInput.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter');
    await page
      .locator('[data-workflow-templates-view]')
      .getByText('E2E 自定义模板描述')
      .waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-use-template-btn]').click();

    const mainChat = page.locator('main [data-main-chat="true"]');
    const composer = mainChat.locator('[data-composer-input="true"]');
    const sendBtn = mainChat.getByRole('button', { name: '发送消息' });
    await page.locator('[data-draft-workflow-picker]').waitFor({ state: 'visible', timeout: 5_000 });
    const pickerText = await page.locator('[data-draft-workflow-picker]').textContent();
    assert.ok(pickerText?.includes('未命名工作流'), `Expected pre-selected template, got: ${pickerText}`);

    await composer.click();
    await page.keyboard.type('E2E Linear Goal');
    await sendBtn.click();

    // Rule 2A lands in manual Node 1 session with workflow compass visible
    await page
      .locator('[data-workflow-compass-card], [data-workflow-compass-capsule]')
      .first()
      .waitFor({ state: 'visible', timeout: 10_000 });
    await composer.click();
    await page.keyboard.type('APPROVE_HANDOFF');
    await sendBtn.click();

    // Open workflow run tab and verify both nodes reach done
    await page.locator('[data-workflow-run-tab]').first().click();
    await page.locator('[data-workflow-node="n_plan"][data-node-status="done"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-workflow-node="n_exec"][data-node-status="done"]').waitFor({ timeout: 10_000 });

    // Verify bounded single-row artifact strip inside WorkflowNodeCard
    await page.locator('[data-workflow-node="n_plan"] [data-node-artifacts-overflow]').waitFor({ timeout: 5_000 });
    const nodeArtifactLayout = await page.evaluate(() => {
      const nodeEl = document.querySelector('[data-workflow-node="n_plan"]');
      if (!nodeEl) throw new Error('n_plan node not found');
      const strip = nodeEl.querySelector('[data-node-artifacts]');
      if (!strip) throw new Error('data-node-artifacts not found');
      const btn = strip.querySelector('button');
      const badge = strip.querySelector('[data-node-artifacts-overflow]');
      if (!btn || !badge) throw new Error('artifact chip button or overflow badge missing');
      const nodeRect = nodeEl.getBoundingClientRect();
      const stripRect = strip.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      const badgeRect = badge.getBoundingClientRect();
      return {
        badgeText: badge.textContent?.trim(),
        nodeRect: { left: nodeRect.left, right: nodeRect.right, bottom: nodeRect.bottom, height: nodeRect.height },
        stripRect: { right: stripRect.right, bottom: stripRect.bottom },
        btnRect: { left: btnRect.left, top: btnRect.top },
        badgeRect: { right: badgeRect.right, top: badgeRect.top },
      };
    });
    const padScale = nodeArtifactLayout.nodeRect.height / 108;
    const minPad = 10 * padScale;
    assert.equal(nodeArtifactLayout.badgeText, '+2');
    assert.ok(
      nodeArtifactLayout.stripRect.bottom <= nodeArtifactLayout.nodeRect.bottom - minPad,
      `Artifact strip overflowed bottom: strip=${nodeArtifactLayout.stripRect.bottom}, nodeBottom=${nodeArtifactLayout.nodeRect.bottom}, minPad=${minPad}`,
    );
    assert.ok(
      nodeArtifactLayout.stripRect.right <= nodeArtifactLayout.nodeRect.right - minPad,
      `Artifact strip overflowed right: strip=${nodeArtifactLayout.stripRect.right}, nodeRight=${nodeArtifactLayout.nodeRect.right}, minPad=${minPad}`,
    );
    assert.ok(
      Math.abs(nodeArtifactLayout.btnRect.top - nodeArtifactLayout.badgeRect.top) < 2,
      `Artifact chip and +N badge wrapped: btnTop=${nodeArtifactLayout.btnRect.top}, badgeTop=${nodeArtifactLayout.badgeRect.top}`,
    );
    assert.ok(
      nodeArtifactLayout.btnRect.left >= nodeArtifactLayout.nodeRect.left + minPad,
      `Artifact chip overflowed left: btnLeft=${nodeArtifactLayout.btnRect.left}, nodeLeft=${nodeArtifactLayout.nodeRect.left}, minPad=${minPad}`,
    );
    assert.ok(
      nodeArtifactLayout.badgeRect.right <= nodeArtifactLayout.nodeRect.right - minPad,
      `Overflow badge overflowed right: badgeRight=${nodeArtifactLayout.badgeRect.right}, nodeRight=${nodeArtifactLayout.nodeRect.right}, minPad=${minPad}`,
    );

    // Verify swapped click behavior: inspector button opens sidebar; card click jumps to session
    await page.locator('[data-workflow-node="n_plan"] [data-node-inspector-btn]').click();
    await page.locator('[data-inspector-runtime-tab]').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-workflow-run-view]').waitFor({ state: 'visible', timeout: 5_000 });

    await page.locator('[data-workflow-node="n_plan"] [data-node-title]').click();
    const peekCard = page.locator('[data-node-peek-card="n_plan"]');
    await peekCard.waitFor({ state: 'visible', timeout: 5_000 });
    await peekCard.locator('[data-peek-expand]').click();
    await page
      .locator('[data-workflow-compass-card], [data-workflow-compass-capsule]')
      .first()
      .waitFor({ state: 'visible', timeout: 5_000 });

    // --- Flow B: Bottom-up conversational ad-hoc draft -> reload persistence -> start -> save template ---
    const wsBadge = page.locator('aside [data-badge-kind="workspace"]');
    await wsBadge.click();
    await composer.waitFor({ state: 'visible', timeout: 5_000 });
    await composer.click();
    await page.keyboard.type('MAKE_ADHOC_WORKFLOW');
    await sendBtn.click();

    const inlineCard = page.locator('[data-inline-workflow-card]').first();
    await inlineCard.waitFor({ state: 'visible', timeout: 10_000 });
    const cardText = await inlineCard.textContent();
    assert.ok(cardText?.includes('草稿'), `Expected draft card, got: ${cardText}`);
    await inlineCard.locator('[data-inline-workflow-start]').waitFor({ state: 'visible', timeout: 5_000 });

    // Reload verifies durable workflow_run_ref persistence
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-inline-workflow-card]').first().waitFor({ state: 'visible', timeout: 10_000 });

    // Start draft -> Node 2 auto-completes -> save as template
    await page.locator('[data-inline-workflow-start]').first().click();
    await page.locator('[data-workflow-node="n_exec"][data-node-status="done"]').waitFor({ timeout: 10_000 });
    await page.locator('[data-toolbar-save-template]').click();

    // Template library now contains both templates and auto-restores inspector drawer after reload
    await workflowsBadge.click();
    const templatesView = page.locator('[data-workflow-templates-view]');
    await templatesView.waitFor({ state: 'visible', timeout: 5_000 });
    await templatesView.getByText('Ad-hoc E2E Flow').waitFor({ state: 'visible', timeout: 5_000 });
    await page.locator('[data-inspector-template-info]').waitFor({ state: 'visible', timeout: 5_000 });

    // --- Flow C: AdoptWorkflowDialog overflow & Select truncation layout regression ---
    const longTemplateName = '大需求端到端交付（方案→多轮审查→Dev 录屏回归→生产上线）';
    await page.locator('[data-inspector-template-name-trigger]').click();
    const nameInput = page.locator('[data-inspector-template-name-input]');
    await nameInput.fill(longTemplateName);
    await nameInput.press('Enter');
    await templatesView.getByText(longTemplateName).first().waitFor({ state: 'visible', timeout: 5_000 });

    await wsBadge.click();
    await composer.waitFor({ state: 'visible', timeout: 5_000 });
    await composer.click();
    await page.keyboard.type('Plain session for adopt layout check');
    await sendBtn.click();
    await mainChat
      .getByText('Echo: Plain session for adopt layout check')
      .waitFor({ state: 'visible', timeout: 10_000 });
    const adoptBtn = page.locator('[data-header-adopt-workflow]');
    await adoptBtn.waitFor({ state: 'visible', timeout: 5_000 });
    await adoptBtn.click();

    const dialog = page.locator('[data-slot="dialog-content"]');
    await dialog.waitFor({ state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(200);

    const firstTrigger = dialog.locator('[data-slot="select-trigger"]').first();
    const selectedText = (await firstTrigger.textContent()) ?? '';
    if (!selectedText.includes(longTemplateName)) {
      await firstTrigger.click();
      await page.getByRole('option', { name: longTemplateName }).click();
      await page.locator('[data-slot="select-content"]').waitFor({ state: 'hidden', timeout: 5_000 });
      await page.waitForTimeout(150);
    }

    const layoutReport = await page.evaluate(() => {
      const dlg = document.querySelector('[data-slot="dialog-content"]');
      if (!dlg) throw new Error('Dialog content not found');
      const dlgRect = dlg.getBoundingClientRect();
      const childChecks = [...dlg.children]
        .filter((el) => getComputedStyle(el).position !== 'absolute')
        .map((el) => {
          const r = el.getBoundingClientRect();
          return {
            slot: el.getAttribute('data-slot') ?? el.tagName.toLowerCase(),
            left: r.left,
            right: r.right,
            width: r.width,
          };
        });
      const triggers = [...dlg.querySelectorAll('[data-slot="select-trigger"]')].map((el) => {
        const r = el.getBoundingClientRect();
        return { left: r.left, right: r.right, width: r.width };
      });
      const val = dlg.querySelector('[data-slot="select-value"]');
      if (!val) throw new Error('SelectValue not found');
      return {
        dlgWidth: dlgRect.width,
        dlgLeft: dlgRect.left,
        dlgRight: dlgRect.right,
        childChecks,
        triggers,
        valueTextOverflow: getComputedStyle(val).textOverflow,
        valueScrollWidth: val.scrollWidth,
        valueClientWidth: val.clientWidth,
      };
    });

    assert.ok(
      layoutReport.dlgWidth <= 441,
      `Expected dialog width <= 441, got ${layoutReport.dlgWidth}`,
    );
    for (const c of layoutReport.childChecks) {
      assert.ok(
        c.left >= layoutReport.dlgLeft - 0.5 && c.right <= layoutReport.dlgRight + 0.5,
        `Dialog child "${c.slot}" overflowed dialog bounds: child=[${c.left}, ${c.right}] dialog=[${layoutReport.dlgLeft}, ${layoutReport.dlgRight}]`,
      );
    }
    for (const [idx, t] of layoutReport.triggers.entries()) {
      assert.ok(
        t.left >= layoutReport.dlgLeft - 0.5 && t.right <= layoutReport.dlgRight + 0.5,
        `SelectTrigger[${idx}] overflowed dialog bounds: trigger=[${t.left}, ${t.right}] dialog=[${layoutReport.dlgLeft}, ${layoutReport.dlgRight}]`,
      );
    }
    assert.equal(layoutReport.valueTextOverflow, 'ellipsis', 'Expected SelectValue text-overflow ellipsis');
    assert.ok(
      layoutReport.valueScrollWidth > layoutReport.valueClientWidth,
      `Expected long SelectValue to truncate: scrollWidth=${layoutReport.valueScrollWidth}, clientWidth=${layoutReport.valueClientWidth}`,
    );

    await firstTrigger.click();
    const selectContent = page.locator('[data-slot="select-content"]');
    await selectContent.waitFor({ state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(150);
    const contentBounds = await page.evaluate(() => {
      const el = document.querySelector('[data-slot="select-content"]');
      if (!el) throw new Error('SelectContent not found');
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, innerWidth: window.innerWidth };
    });
    assert.ok(
      contentBounds.left >= 0 && contentBounds.right <= contentBounds.innerWidth,
      `SelectContent overflowed viewport: content=[${contentBounds.left}, ${contentBounds.right}] viewportWidth=${contentBounds.innerWidth}`,
    );
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('workflows E2E passed');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

await main();
