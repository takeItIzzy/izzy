import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { executeShareMcpTool } from '../mcp/mcpShareTools';
import { buildIzzyHostPrompt } from '../sessions/hostPromptBuilder';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-share-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('share_preview MCP & L0 host prompt', () => {
  it('injects concise L0 line only when shareEnabled is true', () => {
    const off = buildIzzyHostPrompt({
      productSessionId: 'ses_1',
      role: 'primary',
      cwd: '/tmp',
      mcpEnabled: true,
      shareEnabled: false,
    });
    const on = buildIzzyHostPrompt({
      productSessionId: 'ses_1',
      role: 'primary',
      cwd: '/tmp',
      mcpEnabled: true,
      shareEnabled: true,
    });
    expect(off).not.toContain('share_preview');
    expect(on).toContain('share_preview');
  });

  it('serves kind-specific guide, blocks invalid HTML for self-healing, creates valid share, and enforces side-session read-only gate', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok', autoServeTailscale: false }),
    );
    try {
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });

      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });

      // L1 guide
      const guide = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'primary' },
        { action: 'guide', kind: 'local_server' },
      )) as { kind: string; constraints: string[] };
      expect(guide.kind).toBe('local_server');
      expect(guide.constraints.length).toBeGreaterThanOrEqual(2);

      // Bad HTML artifact returns created:false + structured preflight
      const badHtml = path.join(workspace.sourcePath, 'bad.html');
      await fs.writeFile(badHtml, '<!doctype html><html><body><script>fetch("http://localhost:9000/a")</script></body></html>');
      const badArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: badHtml,
        title: 'Bad Demo',
        kind: 'html',
      });
      const blocked = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'primary' },
        { action: 'create', kind: 'artifact_html', artifactId: badArt.id },
      )) as { created: boolean; preflight: { errors: Array<{ code: string }> } };
      expect(blocked.created).toBe(false);
      expect(blocked.preflight.errors.some((e) => e.code === 'SHARE_HTML_HARDCODED_LOCALHOST')).toBe(true);

      // Good HTML artifact creates share
      const goodHtml = path.join(workspace.sourcePath, 'good.html');
      await fs.writeFile(goodHtml, '<!doctype html><html><body><h1>Clean</h1><button>Ok</button><p>Ready</p></body></html>');
      const goodArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: goodHtml,
        title: 'Good Demo',
        kind: 'html',
      });

      // Side session cannot create
      await expect(
        executeShareMcpTool(
          { shareService: container.shareService },
          { workspaceId: workspace.id, sessionKind: 'side' },
          { action: 'create', kind: 'artifact_html', artifactId: goodArt.id },
        ),
      ).rejects.toThrow(/Side advisor session/);

      const created = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'primary' },
        { action: 'create', kind: 'artifact_html', artifactId: goodArt.id },
      )) as {
        created: boolean;
        share: { id: string; shareUrl: string; hasPasscode: boolean; passcode?: unknown; token?: unknown };
      };
      expect(created.created).toBe(true);
      expect(created.share.shareUrl).toContain('.example.com/');
      expect(created.share.passcode).toBeUndefined();
      expect(created.share.token).toBeUndefined();

      container.shareService.updateShare(created.share.id, { passcode: 'abc123' });

      const listed = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'side' },
        { action: 'list' },
      )) as { shares: Array<{ id: string; hasPasscode: boolean; passcode?: unknown; token?: unknown }> };
      expect(listed.shares).toHaveLength(1);
      expect(listed.shares[0]?.hasPasscode).toBe(true);
      expect(listed.shares[0]?.passcode).toBeUndefined();
      expect(listed.shares[0]?.token).toBeUndefined();

      // Cross-workspace comments read is denied
      const { workspace: otherWs } = container.workspaceService.createDraftWorkspace({});
      await expect(
        executeShareMcpTool(
          { shareService: container.shareService },
          { workspaceId: otherWs.id, sessionKind: 'primary' },
          { action: 'comments', shareId: created.share.id },
        ),
      ).rejects.toThrow(/Share not found in current workspace/);

      const revoked = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'primary' },
        { action: 'revoke', shareId: created.share.id },
      )) as { revoked: boolean; share: { status: string } };
      expect(revoked.revoked).toBe(true);
      expect(revoked.share.status).toBe('revoked');
    } finally {
      await container.close();
    }
  });
});
