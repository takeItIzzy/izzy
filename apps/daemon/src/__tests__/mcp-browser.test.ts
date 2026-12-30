import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { DesktopBrowserRpcRequest } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import type { DesktopBrowserClient } from '../browser/desktopBrowserClient';
import { loadDaemonConfig } from '../config';
import { getAllowedToolsForSessionKind } from '../mcp/mcpToolCatalog';
import { createReadOnlyPermissionHandler } from '../providers/antigravity/acpPermissionPolicy';

async function callMcpRpc(
  endpointUrl: string,
  token: string,
  method: string,
  params: unknown,
  id = 1,
): Promise<{ status: number; json: any }> {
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

describe('Built-in browser 4-tool MCP bridge and read-only isolation', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('exposes 4 tools to primary, 2 read-only annotated tools to side, and streams native image blocks', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-browser-'));
    const recorded: DesktopBrowserRpcRequest[] = [];
    const fakePngB64 = Buffer.from([137, 80, 78, 71]).toString('base64');

    const fakeBrowserClient: DesktopBrowserClient = {
      isAvailable: true,
      async call<T>(req: DesktopBrowserRpcRequest): Promise<T> {
        recorded.push(req);
        if (req.op === 'check_mounted') {
          return { mounted: true, webContentsId: 7, url: 'http://localhost:5173' } as T;
        }
        if (req.op === 'inspect') {
          return {
            state: {
              workspaceId: req.workspaceId,
              mounted: true,
              url: 'http://localhost:5173',
              title: 'App',
              isLoading: false,
              canGoBack: false,
              canGoForward: false,
              viewport: { width: 800, height: 600 },
            },
            console: { entries: [], totalBuffered: 0 },
          } as T;
        }
        if (req.op === 'screenshot') {
          return {
            mimeType: 'image/png',
            dataBase64: fakePngB64,
            width: 800,
            height: 600,
            url: 'http://localhost:5173',
            title: 'App',
          } as T;
        }
        if (req.op === 'act') {
          return {
            ok: true,
            completedSteps: req.steps.length,
            state: {
              workspaceId: req.workspaceId,
              mounted: true,
              url: 'http://localhost:5173/done',
              title: 'Done',
              isLoading: false,
              canGoBack: true,
              canGoForward: false,
              viewport: { width: 800, height: 600 },
            },
          } as T;
        }
        if (req.op === 'evaluate') {
          return { ok: true, value: 42, truncated: false } as T;
        }
        return { cleared: true } as T;
      },
    };

    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: tmp, token: 'tok-mcp-br' }),
      { desktopBrowserClient: fakeBrowserClient },
    );
    const endpoint = await container.mcpBridge.start();
    cleanups.push(async () => {
      await container.close();
      await fs.rm(tmp, { recursive: true, force: true });
    });

    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: null,
    });
    const primaryConn = container.mcpBridge.issueSessionConnection(
      session.id,
      workspace.id,
      'primary',
    )!;
    const sideConn = container.mcpBridge.issueSessionConnection(
      'ses_side_1',
      workspace.id,
      'side',
      session.id,
    )!;

    // Primary sees all 4 browser tools; side sees only 2 read-only tools with readOnlyHint: true
    const primaryList = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/list', {});
    const primaryTools = primaryList.json.result.tools as Array<{
      name: string;
      annotations?: { readOnlyHint?: boolean; openWorldHint?: boolean };
    }>;
    expect(primaryTools.map((t) => t.name)).toEqual(
      expect.arrayContaining(['browser_inspect', 'browser_screenshot', 'browser_act', 'browser_eval']),
    );
    expect(primaryTools.find((t) => t.name === 'list_sessions')?.annotations?.readOnlyHint).toBe(true);
    expect(primaryTools.find((t) => t.name === 'list_tasks')?.annotations?.readOnlyHint).toBe(true);
    expect(primaryTools.find((t) => t.name === 'browser_inspect')?.annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: false,
    });
    expect(primaryTools.find((t) => t.name === 'browser_screenshot')?.annotations).toEqual({
      readOnlyHint: true,
      openWorldHint: false,
    });

    const sideList = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/list', {});
    const sideNames = (sideList.json.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(sideNames).toContain('browser_inspect');
    expect(sideNames).toContain('browser_screenshot');
    expect(sideNames).not.toContain('browser_act');
    expect(sideNames).not.toContain('browser_eval');

    // Antigravity read-only permission handler follows getAllowedToolsForSessionKind('side')
    const permHandler = createReadOnlyPermissionHandler(
      () => new Set(getAllowedToolsForSessionKind('side')),
    );
    const options = [
      { optionId: 'allow', kind: 'allow_once' },
      { optionId: 'reject', kind: 'reject_once' },
    ];
    expect(
      permHandler({
        sessionId: 'acp_side',
        toolCall: { name: 'mcp__izzy__browser_screenshot' },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'allow' } });
    expect(
      permHandler({
        sessionId: 'acp_side',
        toolCall: { name: 'mcp__izzy__browser_act' },
        options,
      }),
    ).toEqual({ outcome: { outcome: 'selected', optionId: 'reject' } });

    // Side browser_inspect forces consoleClear/networkClear false; browser_act/eval rejected
    await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_inspect',
      arguments: { include: ['state', 'console'], consoleClear: true, networkClear: true },
    });
    const inspectReq = recorded.find((r) => r.op === 'inspect');
    expect(inspectReq).toMatchObject({
      workspaceId: workspace.id,
      consoleClear: false,
      networkClear: false,
    });

    const sideAct = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_act',
      arguments: { steps: [{ action: 'reload' }] },
    });
    expect(sideAct.json.result.isError).toBe(true);

    const sideEval = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_eval',
      arguments: { expression: '1+1' },
    });
    expect(sideEval.json.result.isError).toBe(true);

    // browser_screenshot returns a native MCP image content block + text metadata block
    const shotRes = await callMcpRpc(endpoint, sideConn.bearerToken, 'tools/call', {
      name: 'browser_screenshot',
      arguments: {},
    });
    expect(shotRes.json.result.content[0]).toEqual({
      type: 'image',
      data: fakePngB64,
      mimeType: 'image/png',
    });
    expect(shotRes.json.result.content[1].type).toBe('text');
    expect(shotRes.json.result.structuredContent).toMatchObject({
      mimeType: 'image/png',
      width: 800,
      height: 600,
    });

    // Primary browser_act executes batched steps cleanly
    const actRes = await callMcpRpc(endpoint, primaryConn.bearerToken, 'tools/call', {
      name: 'browser_act',
      arguments: {
        steps: [
          { action: 'goto', url: 'http://localhost:5173/login' },
          { action: 'fill', selector: '#u', value: 'admin' },
          { action: 'click', selector: 'button[type=submit]' },
        ],
      },
    });
    expect(actRes.json.result.isError).toBeFalsy();
    expect(actRes.json.result.structuredContent).toMatchObject({
      ok: true,
      completedSteps: 3,
    });

    // Archiving workspace triggers best-effort clear_partition cleanup
    await container.worktreeService.archiveWorkspace(workspace.id, true);
    expect(recorded.some((r) => r.op === 'clear_partition' && r.workspaceId === workspace.id)).toBe(
      true,
    );
  });
});
