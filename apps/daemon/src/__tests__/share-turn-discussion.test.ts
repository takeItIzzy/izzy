import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { hashShareToken } from '../db/repos/shareRepo';
import { formatWebAnnotationsBlock } from '../sessions/promptComposer';
import { resolveShareCommentsForTurn } from '../shares/shareTurnResolver';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-turn-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('shareTurnResolver & promptComposer', () => {
  it('CoW-attaches comment snapshots, formats L3 external review prompt, and marks comments discussed', async () => {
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
      const htmlPath = path.join(workspace.sourcePath, 'index.html');
      await fs.writeFile(htmlPath, '<!doctype html><html><body><button id="ok">OK</button></body></html>');
      const artifact = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: htmlPath,
        title: 'OK Demo',
        kind: 'html',
      });

      const { share } = await container.shareService.createShare(workspace.id, {
        target: { kind: 'artifact_html', artifactId: artifact.id, versionMode: 'follow_latest' },
        allowComments: true,
      });
      const storedShare = container.shareRepo.findByTokenHash(hashShareToken(share.token))!;
      const comment = await container.shareService.createPublicComment({
        share: storedShare,
        clientKey: '1.1.1.1',
        authorKeyRaw: 'ak-123456',
        authorName: '张三',
        text: '弹窗关闭按钮不太明显',
        routePath: '/settings',
        pageTitle: 'Settings',
        anchor: {
          elementKey: 'el_ok',
          selector: '#ok',
          tagName: 'button',
          textExcerpt: 'OK',
          htmlSnippet: '<button id="ok">OK</button>',
          rect: { x: 10, y: 10, width: 80, height: 32 },
          viewport: { width: 1280, height: 720 },
          pinAnchorRatio: { rx: 0.5, ry: 0.5 },
        },
        actionTrail: [
          { kind: 'click', label: '点击「设置」', repeatCount: 1, ts: 100 },
          { kind: 'click', label: '点击「高级」', repeatCount: 2, ts: 200 },
        ],
        snapshot: { buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), width: 200, height: 120 },
      });

      const resolved = await resolveShareCommentsForTurn(
        {
          shareRepo: container.shareRepo,
          shareCommentRepo: container.shareCommentRepo,
          artifactRepo: container.artifactRepo,
          attachmentRepo: container.attachmentRepo,
          shareService: container.shareService,
          eventBus: container.eventBus,
          attachmentsDir: container.config.attachmentsDir,
        },
        workspace.id,
        [comment.id],
      );

      expect(resolved.attachments).toHaveLength(1);
      expect(resolved.webAnnotations).toHaveLength(1);
      expect(resolved.webAnnotations[0]?.screenshotAttachmentId).toBe(resolved.attachments[0]!.id);

      const attNameMap = new Map(resolved.attachments.map((a) => [a.id, a.name]));
      const promptBlock = formatWebAnnotationsBlock(resolved.webAnnotations, attNameMap);
      expect(promptBlock).toContain('[External Review Comments on Shared Preview]');
      expect(promptBlock).toContain('Discuss trade-offs with the user');
      expect(promptBlock).toContain(`[Reviewer: 张三 (${comment.id})] 弹窗关闭按钮不太明显`);
      expect(promptBlock).toContain('Route: /settings');
      expect(promptBlock).toContain('点击「高级」 x2');

      const dummyTurn = {
        id: 'trn_test',
        sessionId: session.id,
        seq: 1,
        userText: '讨论下',
        userAttachments: resolved.attachments,
        provider: session.provider,
        modelId: session.modelId,
        thinkingLevel: session.thinkingLevel,
        status: 'completed' as const,
        items: [],
        createdAt: Date.now(),
      };
      container.turnRepo.insertTurn(dummyTurn);
      resolved.markDiscussed(dummyTurn.id);

      const after = container.shareCommentRepo.findById(comment.id)!;
      expect(after.status).toBe('discussed');
      expect(after.unread).toBe(false);
      expect(after.discussedTurnId).toBe(dummyTurn.id);
    } finally {
      await container.close();
    }
  });
});
