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
  const repoDir = path.join(baseDir, 'tasks-repo');
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'e2e@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy E2E'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Tasks E2E Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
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

function createFakeTasksCodex() {
  let turnStartedResolve = null;
  let releaseTurnResolve = null;
  let mcpTaskId = null;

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
    sendTurn(handle, input) {
      const q = createAsyncEventQueue();
      void (async () => {
        if (input.text.includes('CREATE_ARTIFACT')) {
          const reportPath = path.join(handle.cwd, 'task-spec.md');
          await fs.writeFile(reportPath, '# Stacked Preview Spec\n\nArtifact body from E2E.\n', 'utf8');
          q.push({
            type: 'artifact_candidate',
            filePath: 'task-spec.md',
            title: 'task-spec.md',
            kind: 'markdown',
          });
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: 'Artifact generated.' });
        } else if (input.text.includes('MCP_TASK_FLOW')) {
          turnStartedResolve?.();
          await new Promise((resolve) => {
            releaseTurnResolve = resolve;
          });
          q.push({
            type: 'assistant_delta',
            itemId: `m_${Date.now()}`,
            delta: `MCP task workflow done (${mcpTaskId ?? 'none'}).`,
          });
        } else {
          q.push({ type: 'assistant_delta', itemId: `m_${Date.now()}`, delta: `Echo: ${input.text}` });
        }
        q.push({ type: 'turn_completed' });
        q.finish();
      })();
      return q;
    },
    interruptTurn: async () => {
      releaseTurnResolve?.();
    },
    closeSession: async () => {},
  };

  return {
    adapter,
    resetMcpGate: () => {
      const started = new Promise((resolve) => {
        turnStartedResolve = resolve;
      });
      return {
        waitStarted: started,
        release: (taskId) => {
          mcpTaskId = taskId;
          releaseTurnResolve?.();
        },
      };
    },
  };
}

async function main() {
  const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-tasks-e2e-'));
  const webDistDir = path.resolve(process.cwd(), '../web/dist');
  const distStat = await fs.stat(path.join(webDistDir, 'index.html')).catch(() => null);
  assert.ok(distStat?.isFile(), `apps/web/dist/index.html missing at ${webDistDir}`);

  const repoDir = await initTempRepo(tmpRoot);
  const token = 'e2e-tasks-secret';
  const config = loadDaemonConfig({ izzyHome: path.join(tmpRoot, 'izzy-home'), token });
  await ensureLayoutDirs(config);

  const fake = createFakeTasksCodex();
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

    const sidebar = page.locator('aside').first();
    const wsBadge = sidebar.locator('[data-badge-kind="workspace"]');
    const tasksBadge = sidebar.locator('[data-badge-kind="tasks"]');
    await wsBadge.waitFor({ state: 'visible', timeout: 10_000 });
    await tasksBadge.waitFor({ state: 'visible', timeout: 10_000 });

    // 1. Sidebar 3D shader badges render canvases, show floating capsule on hover, dismiss on Escape
    assert.equal(await wsBadge.locator('canvas').count(), 1);
    assert.equal(await tasksBadge.locator('canvas').count(), 1);
    const beforeHoverRect = await tasksBadge.boundingBox();
    await tasksBadge.hover();
    await page.waitForTimeout(180);
    const afterHoverRect = await tasksBadge.boundingBox();
    assert.equal(beforeHoverRect?.y, afterHoverRect?.y, 'Hover label must not shift badge layout');
    await page.keyboard.press('Escape');
    assert.equal(
      await tasksBadge.getAttribute('data-label-dismissed'),
      'true',
      'Escape must dismiss badge hover label',
    );

    // 2. Materialize a git workspace with an artifact first
    const composer = page.locator('main [data-composer-input="true"]');
    await composer.waitFor({ state: 'visible', timeout: 10_000 });
    await composer.fill('CREATE_ARTIFACT spec');
    await page.getByRole('button', { name: '发送消息' }).click();
    await page.getByText('Artifact generated.').waitFor({ state: 'visible', timeout: 10_000 });
    await page.getByRole('button', { name: '发送消息' }).waitFor({ state: 'visible', timeout: 10_000 });
    const workspaces = container.workspaceRepo.listAll();
    assert.equal(workspaces.length, 1);
    const ws1 = workspaces[0];
    const ses1 = container.sessionRepo.listByWorkspace(ws1.id).find((s) => s.kind === 'primary');
    assert.ok(ses1);

    // 3. Open Tasks Board and verify 4 borderless columns + zero horizontal overflow (wide & narrow)
    await tasksBadge.click();
    const board = page.locator('[data-tasks-board]');
    await board.waitFor({ state: 'visible', timeout: 10_000 });
    for (const status of ['todo', 'in_progress', 'review', 'done']) {
      await board.locator(`[data-kanban-column="${status}"]`).waitFor({ state: 'visible' });
    }
    const wideOverflow = await board.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    assert.equal(wideOverflow, false, 'Kanban board must not overflow horizontally at 1280px');

    await page.setViewportSize({ width: 780, height: 860 });
    await page.waitForTimeout(150);
    const narrowOverflow = await board.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    assert.equal(narrowOverflow, false, 'Kanban board must not overflow horizontally at 780px');
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.waitForTimeout(150);

    // 4. Create task -> auto-select title -> edit title, RadioGroup status, toggleable priority (no '无'), dueDate, description
    await page.getByRole('button', { name: '新建任务', exact: true }).click();
    const drawer = page.locator('[data-task-detail-drawer]');
    await drawer.waitFor({ state: 'visible', timeout: 10_000 });
    const titleInput = drawer.getByRole('textbox', { name: '任务标题' });
    await titleInput.waitFor({ state: 'visible' });
    await titleInput.fill('Kanban E2E Task');
    await titleInput.press('Enter');

    const priorityGroup = drawer.getByRole('group', { name: '优先级' });
    assert.equal(await priorityGroup.getByRole('button', { name: '无', exact: true }).count(), 0);
    const highBtn = priorityGroup.getByRole('button', { name: '高', exact: true });
    await highBtn.click();
    await priorityGroup.locator('button[aria-pressed="true"]', { hasText: '高' }).waitFor({ state: 'visible' });
    await highBtn.click();
    await priorityGroup.locator('button[aria-pressed="false"]', { hasText: '高' }).waitFor({ state: 'visible' });
    await highBtn.click();
    await priorityGroup.locator('button[aria-pressed="true"]', { hasText: '高' }).waitFor({ state: 'visible' });

    await drawer.getByRole('button', { name: '截止日期' }).click();
    const datePopover = page.locator('[data-slot="popover-content"]');
    await datePopover.waitFor({ state: 'visible' });
    await datePopover.locator('button[data-day]').nth(15).click();
    await drawer.getByText('添加描述...').click();
    const descBox = drawer.getByRole('textbox', { name: '任务描述' });
    await descBox.fill('Detailed **Markdown** description');
    await descBox.press('Control+Enter');
    await drawer.getByText('Markdown').waitFor({ state: 'visible' });

    // Switch status via RadioGroup to review
    await drawer.getByRole('radio', { name: '待确认' }).click();
    await board
      .locator('[data-kanban-column="review"]')
      .getByText('Kanban E2E Task')
      .waitFor({ state: 'visible' });

    // Reload and assert persistence (including auto-restored task detail drawer)
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('aside').first().locator('[data-badge-kind="tasks"]').click();
    await page.locator('[data-task-detail-drawer]').waitFor({ state: 'visible' });
    await page.locator('[data-task-detail-drawer]').getByText('Markdown').waitFor({ state: 'visible' });

    // 5. Link ws1 via single Popover, expand/collapse workspace tree, jump & stacked 12px Artifact sheet
    const activeDrawer = page.locator('[data-task-detail-drawer]');
    await activeDrawer.getByRole('button', { name: '关联工作区' }).click();
    await page.getByRole('button', { name: '创建工作区' }).waitFor({ state: 'visible' });
    await page.locator('[data-slot="popover-content"]').getByText(ws1.title).first().click();

    const wsRow = activeDrawer.locator(`[data-task-ws-row="${ws1.id}"]`);
    await wsRow.waitFor({ state: 'visible', timeout: 5_000 });
    const sesRow = activeDrawer.locator(`[data-task-session-row="${ses1.id}"]`);
    await sesRow.waitFor({ state: 'visible', timeout: 5_000 });
    // Collapse then expand via whole-row click
    await wsRow.locator('[role="button"]').first().click();
    await sesRow.waitFor({ state: 'hidden' });
    await wsRow.locator('[role="button"]').first().click();
    await sesRow.waitFor({ state: 'visible' });

    // Open stacked Artifact sheet and assert ~12px exposed left strip
    const artRow = activeDrawer.locator('[data-task-artifact-row]').first();
    await artRow.waitFor({ state: 'visible', timeout: 5_000 });
    await artRow.click();
    const backBtn = page.getByRole('button', { name: '返回任务详情' });
    await backBtn.waitFor({ state: 'visible', timeout: 5_000 });
    const stackedSheet = page.locator('button[aria-label="返回任务详情"]').locator('xpath=ancestor::div[contains(@class,"z-20")][1]');
    await stackedSheet.getByText('Artifact body from E2E.').waitFor({ state: 'visible', timeout: 5_000 });
    await page.waitForTimeout(320);
    const stackedOffset = await page.evaluate(() => {
      const stacked = document.querySelector('button[aria-label="返回任务详情"]')?.closest('.z-20');
      const stage = stacked?.parentElement;
      if (!stage || !stacked) return null;
      return Math.round(stacked.getBoundingClientRect().left - stage.getBoundingClientRect().left);
    });
    assert.ok(
      stackedOffset !== null && stackedOffset >= 10 && stackedOffset <= 14,
      `Expected ~12px stacked left offset, got ${stackedOffset}`,
    );
    await backBtn.click();
    await backBtn.waitFor({ state: 'hidden', timeout: 5_000 });

    // Directory filter & search
    await page.getByRole('textbox', { name: '搜索任务' }).fill('NonExistentQuery');
    assert.equal(
      await page.locator('[data-tasks-board] [data-task-card-id]').count(),
      0,
      'Search filter should hide non-matching cards',
    );
    await page.getByRole('button', { name: '清除搜索' }).click();
    assert.equal(await page.locator('[data-tasks-board] [data-task-card-id]').count(), 1);

    await page.getByRole('combobox', { name: '按目录筛选' }).click();
    await page.getByRole('option', { name: '未分组' }).click();
    assert.equal(await page.locator('[data-tasks-board] [data-task-card-id]').count(), 0);
    await page.getByRole('combobox', { name: '按目录筛选' }).click();
    await page.getByRole('option', { name: '全部目录' }).click();
    assert.equal(await page.locator('[data-tasks-board] [data-task-card-id]').count(), 1);

    // 6. Move to done -> icon-only archive-completed -> Archived view -> Unarchive -> Delete via AlertDialog
    await activeDrawer.getByRole('radio', { name: '已完成' }).click();
    await page
      .locator('[data-tasks-board] [data-kanban-column="done"]')
      .getByText('Kanban E2E Task')
      .waitFor({ state: 'visible' });
    await page.getByRole('button', { name: '归档已完成任务' }).click();
    await page.getByRole('button', { name: /已归档/ }).click();
    const archivedRow = page.locator('[data-archived-task-id]').first();
    await archivedRow.waitFor({ state: 'visible' });
    await archivedRow.getByRole('button', { name: '取消归档' }).click();
    await page.getByText('暂无已归档任务').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: /已归档/ }).click();

    await page
      .locator('[data-tasks-board] [data-kanban-column="done"]')
      .getByText('Kanban E2E Task')
      .click();
    await page.locator('[data-task-detail-drawer]').getByRole('button', { name: '删除任务' }).click();
    const alertDialog = page.getByRole('alertdialog');
    await alertDialog.waitFor({ state: 'visible' });
    await alertDialog.getByRole('button', { name: '删除', exact: true }).click();
    await page.getByText('任务已删除').waitFor({ state: 'visible' });

    // 7. Workspace MainHeader HeaderTaskCapsule -> quick create, inline status change, unlink, view all
    await page.locator('aside').first().getByText(ws1.title).first().click();
    const capsule = page.locator('[data-header-task-capsule]');
    await capsule.waitFor({ state: 'visible' });
    await capsule.click();
    const popover = page.locator('[data-slot="popover-content"]');
    await popover.getByRole('textbox', { name: '新建并关联' }).fill('Capsule Task');
    await popover.getByRole('button', { name: '添加' }).click();
    await popover.locator('[data-capsule-linked-task]').getByText('Capsule Task').waitFor({ state: 'visible' });
    await popover.getByRole('combobox', { name: 'Capsule Task 状态' }).click();
    await page.getByRole('option', { name: '进行中' }).click();
    await popover.getByRole('button', { name: '解除关联 Capsule Task' }).click();
    await popover.locator('[data-capsule-linked-task]').waitFor({ state: 'hidden' });
    await popover.getByRole('button', { name: '查看全部' }).click();
    await page.locator('[data-tasks-board]').waitFor({ state: 'visible' });

    // 8. Live MCP create_task & update_task -> durable task_ref cards survive reload
    await page.locator('aside').first().getByText(ws1.title).first().click();
    const gate = fake.resetMcpGate();
    await composer.fill('MCP_TASK_FLOW');
    await page.getByRole('button', { name: '发送消息' }).click();
    await gate.waitStarted;

    const conn = container.mcpBridge.issueSessionConnection(ses1.id, ws1.id, 'primary');
    const createdRpc = await callMcpRpc(container.mcpBridge.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'create_task',
      arguments: { title: 'MCP Created Task', priority: 'high' },
    });
    assert.equal(createdRpc.json.result.isError, undefined);
    const createdTaskId = createdRpc.json.result.structuredContent.task.id;

    const updatedRpc = await callMcpRpc(container.mcpBridge.endpointUrl, conn.bearerToken, 'tools/call', {
      name: 'update_task',
      arguments: { taskId: createdTaskId, status: 'review' },
    });
    assert.equal(updatedRpc.json.result.isError, undefined);

    gate.release(createdTaskId);
    await page.getByText(`MCP task workflow done (${createdTaskId}).`).waitFor({ state: 'visible', timeout: 10_000 });

    const createdCard = page.locator(`[data-task-card-id="${createdTaskId}"][data-inline-action="created"]`);
    const updatedCard = page.locator(`[data-task-card-id="${createdTaskId}"][data-inline-action="updated"]`);
    await createdCard.waitFor({ state: 'visible', timeout: 5_000 });
    await updatedCard.waitFor({ state: 'visible', timeout: 5_000 });

    await page.reload({ waitUntil: 'networkidle' });
    await page
      .locator(`[data-task-card-id="${createdTaskId}"][data-inline-action="updated"]`)
      .waitFor({ state: 'visible', timeout: 10_000 });
    await page
      .locator(`[data-task-card-id="${createdTaskId}"][data-inline-action="updated"]`)
      .click();
    await page.locator('[data-task-detail-drawer]').getByText('MCP Created Task').waitFor({ state: 'visible' });

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('\n')}`);
    console.log('E2E tasks suite passed!');
  } finally {
    await browser.close();
    wss.close();
    await new Promise((resolve) => server.close(resolve));
    await container.close();
    await fs.rm(tmpRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
