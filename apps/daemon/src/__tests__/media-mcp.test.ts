import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ArtifactContentResponse,
  ModelDescriptor,
  UploadAttachmentsResponse,
} from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer, type DaemonContainer } from '../app';
import { MAX_ATTACHMENT_BYTES } from '../attachments/attachmentService';
import { loadDaemonConfig } from '../config';
import { createAsyncEventQueue } from '../providers/asyncEventQueue';
import type { CanonicalProviderEvent, ProviderAdapter } from '../providers/types';
import { runGit } from '../worktree/gitCli';

async function initTempGitRepo(baseDir: string, name = 'media-repo'): Promise<string> {
  const repoDir = path.join(baseDir, name);
  await fs.mkdir(repoDir, { recursive: true });
  await runGit(['init', '-b', 'main'], repoDir);
  await runGit(['config', 'user.email', 'test@izzy.local'], repoDir);
  await runGit(['config', 'user.name', 'Izzy Test'], repoDir);
  await fs.writeFile(path.join(repoDir, 'README.md'), '# Repo\n', 'utf8');
  await runGit(['add', '.'], repoDir);
  await runGit(['commit', '-m', 'init'], repoDir);
  return repoDir;
}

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

describe('Attachments upload, APFS artifact snapshots, HTTP Range streaming, and MCP bridge', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    for (const fn of cleanups.splice(0)) {
      await fn();
    }
  });

  it('uploads image & binary files to disk without DB Base64 and enforces 500 MiB cap', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-att-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const token = 'tok-att';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    );
    cleanups.push(() => container.close());

    const { workspace } = container.workspaceService.createDraftWorkspace({ directoryId: null });

    const form = new FormData();
    form.append('files', new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' }));
    form.append('files', new File(['hello report\nline2'], 'notes.txt', { type: 'text/plain' }));

    const uploadRes = await container.app.request(`/api/workspaces/${workspace.id}/attachments`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: form,
    });
    expect(uploadRes.status).toBe(201);
    const body = (await uploadRes.json()) as UploadAttachmentsResponse;
    expect(body.attachments).toHaveLength(2);
    expect(body.attachments[0]?.kind).toBe('image');
    expect(body.attachments[1]?.kind).toBe('file');
    expect(body.attachments[0]?.localPath.startsWith(container.config.attachmentsDir)).toBe(true);

    // SQLite row stores local_path reference, never Base64 blob
    const rawRow = container.db.sqlite
      .prepare('SELECT local_path FROM attachments WHERE id = ?')
      .get(body.attachments[0]!.id) as { local_path: string };
    expect(rawRow.local_path).toBe(body.attachments[0]!.localPath);

    const rawFetch = await container.app.request(body.attachments[1]!.assetUrl, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(rawFetch.status).toBe(200);
    expect(await rawFetch.text()).toBe('hello report\nline2');

    // Enforce > 500 MiB limit cleanly
    const oversizedFake = {
      name: 'huge.bin',
      size: MAX_ATTACHMENT_BYTES + 1,
      type: 'application/octet-stream',
      arrayBuffer: async () => new ArrayBuffer(0),
    } as unknown as File;
    await expect(
      container.attachmentService.saveUploadedFiles(workspace.id, [oversizedFake]),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
  });

  it('snapshots artifacts with CoW, enforces path containment, serves Range 206 + ETag 304, and survives worktree deletion', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-art-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));
    const repoDir = await initTempGitRepo(tmp);
    const token = 'tok-art';
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token }),
    );
    cleanups.push(() => container.close());

    const dir = await container.directoryService.addDirectory(repoDir);
    const { workspace, session } = container.workspaceService.createDraftWorkspace({
      directoryId: dir.id,
    });
    const ensured = await container.worktreeService.ensureActiveWorktree(workspace);
    const wtPath = ensured.workspace.worktreePath!;

    // Reject path traversal outside workspace root and paths inside izzyHome
    const outsideFile = path.join(tmp, 'izzy', 'secret.md');
    await fs.writeFile(outsideFile, '# Secret', 'utf8');
    await expect(
      container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: '../outside.md',
      }),
    ).rejects.toBeTruthy();
    await expect(
      container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: outsideFile,
      }),
    ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });

    // Create markdown, video, and temp image fixtures; no empty artifact directory created beforehand
    const mdFile = path.join(wtPath, 'design.md');
    const videoFile = path.join(wtPath, 'demo.mp4');
    const tempShotDir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-shot-'));
    cleanups.push(() => fs.rm(tempShotDir, { recursive: true, force: true }));
    const tempShotFile = path.join(tempShotDir, 'banner.gif');

    await fs.writeFile(mdFile, '# Izzy Architecture\n\nAll good.', 'utf8');
    const fakeVideoBytes = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    await fs.writeFile(videoFile, fakeVideoBytes);
    await fs.writeFile(tempShotFile, 'GIF89a', 'utf8');

    const { workspace: idleWs } = container.workspaceService.createDraftWorkspace({ directoryId: null });
    await expect(
      fs.stat(path.join(container.config.artifactsDir, idleWs.id)),
    ).rejects.toThrow();

    const mdArt = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: 'design.md',
    });
    const vidArt = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: 'demo.mp4',
    });
    const gifArt = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: `file://${tempShotFile}`,
      title: 'Animated Banner',
    });
    expect(gifArt.kind).toBe('image');
    expect(gifArt.mimeType).toBe('image/gif');
    expect(gifArt.title).toBe('Animated Banner');

    // Cross-turn re-referencing the same unchanged file reuses ID and skips rewrite
    const gifRepeat = await container.artifactService.registerFromFile({
      workspaceId: workspace.id,
      sessionId: session.id,
      filePath: tempShotFile,
    });
    expect(gifRepeat.id).toBe(gifArt.id);
    expect(gifRepeat.updatedAt).toBe(gifArt.updatedAt);

    // No legacy files/ directory is created under artifacts/<wsId>/
    await expect(
      fs.stat(path.join(container.config.artifactsDir, workspace.id, 'files')),
    ).rejects.toThrow();

    await expect(
      container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: '../outside.html',
      }),
    ).rejects.toBeTruthy();

    // Archive workspace -> deletes the detached worktree directory cleanly
    await container.worktreeService.archiveWorkspace(workspace.id, true);
    await expect(fs.stat(wtPath)).rejects.toThrow();

    // Archived workspace artifacts MUST remain readable from snapshot store!
    const listRes = await container.app.request(`/api/workspaces/${workspace.id}/artifacts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(listRes.status).toBe(200);
    expect(((await listRes.json()) as { artifacts: unknown[] }).artifacts).toHaveLength(3);

    const contentRes = await container.app.request(mdArt.contentUrl!, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(contentRes.status).toBe(200);
    expect(contentRes.headers.get('cache-control')).toContain('immutable');
    const etag = contentRes.headers.get('etag');
    expect(etag).toBeTruthy();
    const contentJson = (await contentRes.json()) as ArtifactContentResponse;
    expect(contentJson.content).toContain('# Izzy Architecture');
    expect(contentJson.versionId).toBe(mdArt.latestVersionId);

    const notModifiedRes = await container.app.request(mdArt.contentUrl!, {
      headers: { authorization: `Bearer ${token}`, 'if-none-match': etag! },
    });
    expect(notModifiedRes.status).toBe(304);
    expect(notModifiedRes.headers.get('cache-control')).toContain('immutable');

    const legacyContentRes = await container.app.request(`/api/artifacts/${mdArt.id}/content`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(legacyContentRes.status).toBe(200);
    expect(legacyContentRes.headers.get('cache-control')).toBe('no-cache');

    // HTTP Range 206 partial content + 416 out-of-range
    const rangeRes = await container.app.request(vidArt.rawUrl, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=4-15' },
    });
    expect(rangeRes.status).toBe(206);
    expect(rangeRes.headers.get('accept-ranges')).toBe('bytes');
    expect(rangeRes.headers.get('content-range')).toBe(`bytes 4-15/${fakeVideoBytes.length}`);
    expect(Buffer.from(await rangeRes.arrayBuffer()).toString('utf8')).toBe('456789ABCDEF');

    const invalidRange = await container.app.request(vidArt.rawUrl, {
      headers: { authorization: `Bearer ${token}`, range: 'bytes=999-1000' },
    });
    expect(invalidRange.status).toBe(416);
  });

  it('exposes 4 loopback MCP tools, authenticates bearer tokens, and guards cycles & 6-hop depth', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-'));
    cleanups.push(() => fs.rm(tmp, { recursive: true, force: true }));

    let mcpEndpoint = '';
    const connBySession = new Map<string, string>();
    const model: ModelDescriptor = {
      id: 'gpt-6.3-astra',
      provider: 'codex',
      label: 'GPT',
      familyLabel: 'ChatGPT / Codex',
      thinkingOptions: [{ id: 'high', label: 'High' }],
      defaultThinking: 'high',
      supportsVision: false,
    };

    const customAdapter: ProviderAdapter = {
      id: 'codex',
      capabilities: {
        nativeFork: true,
        nativeSystemPromptAppend: true,
        mcpInjection: true,
        nativeImageInput: false,
      },
      checkHealth: async () => ({ provider: 'codex', available: true, authenticated: true }),
      listModels: async () => [model],
      openSession: async (input) => {
        if (input.mcpBearerToken) {
          connBySession.set(input.productSessionId, input.mcpBearerToken);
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
      sendTurn(handle, input) {
        const q = createAsyncEventQueue<CanonicalProviderEvent>();
        const productSessionId = handle.providerSessionId.replace(/^thr_/, '');
        void (async () => {
          const hopMatch = /^HOP_NEXT:([^:]+):(.*)$/.exec(input.text);
          if (hopMatch) {
            const [, nextTarget, rest] = hopMatch;
            const tok = connBySession.get(productSessionId)!;
            const rpcRes = await callMcpRpc(mcpEndpoint, tok, 'tools/call', {
              name: 'send_to_session',
              arguments: { targetSessionId: nextTarget, message: rest, mode: 'wait' },
            });
            const textOut = rpcRes.json?.result?.content?.[0]?.text ?? '';
            const structured = rpcRes.json?.result?.structuredContent as { status?: string } | undefined;
            q.push({ type: 'assistant_delta', itemId: 'it_mcp', delta: textOut });
            if (rpcRes.json?.result?.isError || structured?.status === 'failed') {
              q.push({ type: 'turn_failed', code: 'MCP_GUARD', message: textOut });
              q.finish();
              return;
            }
          } else {
            q.push({ type: 'assistant_delta', itemId: 'it_mcp', delta: `Handled:${input.text}` });
          }
          q.push({ type: 'turn_completed' });
          q.finish();
        })();
        return q;
      },
      interruptTurn: async () => {},
      closeSession: async () => {},
    };

    const container: DaemonContainer = createDaemonContainer(
      loadDaemonConfig({ izzyHome: path.join(tmp, 'izzy'), token: 'tok-mcp' }),
      { adapters: { codex: customAdapter } },
    );
    cleanups.push(() => container.close());
    mcpEndpoint = await container.mcpBridge.start();

    // Create 9 scratch sessions S0..S8
    const sessions = Array.from({ length: 9 }, () =>
      container.workspaceService.createDraftWorkspace({ directoryId: null }),
    );
    const s0 = sessions[0]!;
    const s1 = sessions[1]!;

    // Seed artifact source files inside S0 scratch dir
    await fs.mkdir(path.join(s0.workspace.sourcePath, 'docs'), { recursive: true });
    await fs.writeFile(path.join(s0.workspace.sourcePath, 'spec.md'), '# Spec', 'utf8');
    await fs.writeFile(path.join(s0.workspace.sourcePath, 'docs', 'custom-notes.md'), '# Notes', 'utf8');

    const conn0 = container.mcpBridge.issueSessionConnection(s0.session.id, s0.workspace.id)!;

    // Unauthorized token rejected
    const unauth = await callMcpRpc(conn0.endpointUrl, 'wrong-token', 'tools/list', {});
    expect(unauth.status).toBe(401);

    // initialize & tools/list expose the 4 session coordination tools (no register_artifact)
    const initRpc = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'initialize', {});
    expect(initRpc.json.result.serverInfo.name).toBe('izzy-mcp-bridge');
    const listTools = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/list', {});
    const toolNames = (listTools.json.result.tools as Array<{ name: string }>).map((t) => t.name);
    expect(toolNames).toEqual([
      'list_sessions',
      'list_session_turns',
      'read_session',
      'send_to_session',
      'list_tasks',
      'get_task',
      'create_task',
      'update_task',
      'browser_inspect',
      'browser_screenshot',
      'browser_act',
      'browser_eval',
      'workflow_inspect',
      'workflow_manage',
      'share_preview',
      'list_annotations',
    ]);

    const regRemoved = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'register_artifact',
      arguments: { path: 'spec.md', title: 'Architecture Spec' },
    });
    expect(regRemoved.json.result.isError).toBe(true);
    expect(regRemoved.json.result.content[0].text).toContain('Unknown MCP tool');

    const listSesRpc = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'list_sessions',
      arguments: {},
    });
    const listedSessions = listSesRpc.json.result.structuredContent.sessions as Array<Record<string, unknown>>;
    expect(listedSessions.length).toBe(9);
    expect(listedSessions[0]?.providerSessionId).toBeUndefined();

    // send_to_session wait & async
    const waitCall = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: s1.session.id, message: 'ping', mode: 'wait' },
    });
    expect(waitCall.json.result.structuredContent.replySummary).toBe('Handled:ping');

    const readRpc = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'read_session',
      arguments: { sessionId: s1.session.id, tailTurns: 3 },
    });
    expect(readRpc.json.result.structuredContent.turns[0]?.assistantText).toBe('Handled:ping');
    expect(readRpc.json.result.structuredContent.turns[0]?.truncated).toBe(false);

    const asyncCall = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: s1.session.id, message: 'async-ping', mode: 'async' },
    });
    expect(asyncCall.json.result.structuredContent.accepted).toBe(true);
    await container.orchestrator.waitForIdle(s1.session.id);

    // Cycle check: S0 -> S1 -> S0 must fail with Cycle detected
    const cycleCall = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: {
        targetSessionId: s1.session.id,
        message: `HOP_NEXT:${s0.session.id}:leaf`,
        mode: 'wait',
      },
    });
    expect(cycleCall.json.result.structuredContent.status).toBe('failed');
    expect(cycleCall.json.result.structuredContent.replySummary).toContain('Cycle detected');

    // Hop limit check: 6 hops (S0->S1->S2->S3->S4->S5->S6) succeeds; 7th hop (->S7) fails
    const okChain = `HOP_NEXT:${sessions[2]!.session.id}:HOP_NEXT:${sessions[3]!.session.id}:HOP_NEXT:${sessions[4]!.session.id}:HOP_NEXT:${sessions[5]!.session.id}:HOP_NEXT:${sessions[6]!.session.id}:leaf`;
    const sixHopRes = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: s1.session.id, message: okChain, mode: 'wait' },
    });
    expect(sixHopRes.json.result.structuredContent.status).toBe('completed');

    const sevenHopChain = `HOP_NEXT:${sessions[2]!.session.id}:HOP_NEXT:${sessions[3]!.session.id}:HOP_NEXT:${sessions[4]!.session.id}:HOP_NEXT:${sessions[5]!.session.id}:HOP_NEXT:${sessions[6]!.session.id}:HOP_NEXT:${sessions[7]!.session.id}:leaf`;
    const sevenHopRes = await callMcpRpc(conn0.endpointUrl, conn0.bearerToken, 'tools/call', {
      name: 'send_to_session',
      arguments: { targetSessionId: s1.session.id, message: sevenHopChain, mode: 'wait' },
    });
    expect(sevenHopRes.json.result.structuredContent.status).toBe('failed');
    expect(sevenHopRes.json.result.structuredContent.replySummary).toContain('hop limit exceeded');
  });
});
