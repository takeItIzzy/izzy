import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { NotificationEventMatcher } from '../mobile/notificationEventMatcher';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-share-notif-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe('NotificationEventMatcher share comments', () => {
  it('matches unread share_comment_upserted events with deep link and skips read ones', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok', autoServeTailscale: false }),
    );
    try {
      const { workspace } = container.workspaceService.createDraftWorkspace({});
      const matcher = new NotificationEventMatcher({
        workspaceRepo: container.workspaceRepo,
        sessionRepo: container.sessionRepo,
      });

      const baseShare = {
        id: 'shr_abc',
        workspaceId: workspace.id,
        title: 'Pricing Demo',
        token: 'abcdefgh12',
        shareUrl: 'https://s-abcdefgh12.example.com/',
        target: { kind: 'artifact_html' as const, artifactId: 'art_1', versionMode: 'follow_latest' as const },
        status: 'active' as const,
        allowComments: true,
        hasPasscode: false,
        expiresAt: null,
        openCommentCount: 1,
        unreadCommentCount: 1,
        totalCommentCount: 1,
        lastCommentAt: 100,
        createdAt: 100,
        updatedAt: 100,
      };
      const baseComment = {
        id: 'shc_xyz',
        shareId: 'shr_abc',
        workspaceId: workspace.id,
        authorName: '王五',
        text: '这里文案需要再短一点',
        status: 'open' as const,
        unread: true,
        routePath: '/',
        pageTitle: 'Pricing',
        anchor: {
          elementKey: 'el_1',
          selector: 'p',
          tagName: 'p',
          textExcerpt: 'text',
          htmlSnippet: '<p>text</p>',
          rect: { x: 0, y: 0, width: 100, height: 20 },
          viewport: { width: 1280, height: 720 },
          pinAnchorRatio: { rx: 0.5, ry: 0.5 },
        },
        actionTrail: [],
        createdAt: 100,
        updatedAt: 100,
      };

      const matched = matcher.match({
        eventSeq: 1,
        type: 'share_comment_upserted',
        share: baseShare,
        comment: baseComment,
      });
      expect(matched).toHaveLength(1);
      expect(matched[0]?.payload.url).toBe(`/?ws=${workspace.id}&share=shr_abc&comment=shc_xyz`);
      expect(matched[0]?.payload.body).toContain('王五');

      const ignored = matcher.match({
        eventSeq: 2,
        type: 'share_comment_upserted',
        share: baseShare,
        comment: { ...baseComment, unread: false },
      });
      expect(ignored).toHaveLength(0);
    } finally {
      await container.close();
    }
  });
});
