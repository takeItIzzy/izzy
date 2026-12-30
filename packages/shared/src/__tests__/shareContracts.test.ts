import { describe, expect, it } from 'vitest';
import {
  CreateShareRequestSchema,
  generateRandomShareAuthorName,
  generateRandomSharePasscode,
  pickShareVisitorPalette,
  resolveShareVisitorPalette,
  ShareCommentSchema,
  ShareDomainConfigSchema,
  ShareMetaSchema,
  SHARE_VISITOR_PALETTES,
  WebAnnotationGroupRefSchema,
} from '../index';

describe('share contracts', () => {
  it('validates ShareDomainConfig hostnames and prefix', () => {
    expect(ShareDomainConfigSchema.parse({ baseDomain: 'Example.COM' })).toEqual({
      baseDomain: 'example.com',
      hostPrefix: 's-',
    });
    expect(ShareDomainConfigSchema.parse({ baseDomain: 'localhost' })).toEqual({
      baseDomain: 'localhost',
      hostPrefix: 's-',
    });
    expect(ShareDomainConfigSchema.parse({ baseDomain: 'dev.localhost' })).toEqual({
      baseDomain: 'dev.localhost',
      hostPrefix: 's-',
    });
    expect(() => ShareDomainConfigSchema.parse({ baseDomain: '127.0.0.1' })).toThrow();
    expect(() =>
      ShareDomainConfigSchema.parse({ baseDomain: 'https://example.com' }),
    ).toThrow();
    expect(() =>
      ShareDomainConfigSchema.parse({ baseDomain: 'example.com', hostPrefix: 'BAD_' }),
    ).toThrow();
  });

  it('validates artifact_html and local_server targets', () => {
    expect(
      CreateShareRequestSchema.parse({
        target: { kind: 'artifact_html', artifactId: 'art_1234' },
      }),
    ).toMatchObject({
      allowComments: true,
      target: { kind: 'artifact_html', artifactId: 'art_1234', versionMode: 'follow_latest' },
    });

    expect(
      CreateShareRequestSchema.parse({
        target: { kind: 'local_server', port: 5173 },
      }),
    ).toMatchObject({
      target: { kind: 'local_server', port: 5173, initialPath: '/', forwardHmrWs: false },
    });

    expect(() =>
      CreateShareRequestSchema.parse({ target: { kind: 'local_server', port: 80 } }),
    ).toThrow();
  });

  it('accepts ShareMeta, ShareComment, and backward-compatible WebAnnotationGroupRef', () => {
    const anchor = {
      elementKey: 'el_1',
      selector: '#submit',
      tagName: 'button',
      textExcerpt: '提交',
      htmlSnippet: '<button id="submit">提交</button>',
      rect: { x: 10, y: 20, width: 100, height: 40 },
      viewport: { width: 1280, height: 720 },
      pinAnchorRatio: { rx: 0.5, ry: 0.5 },
    };

    const meta = ShareMetaSchema.parse({
      id: 'shr_abc123',
      workspaceId: 'ws_1',
      title: 'Demo',
      token: 'k9x2m7p4q1',
      shareUrl: 'https://s-k9x2m7p4q1.example.com/',
      target: { kind: 'artifact_html', artifactId: 'art_1', versionMode: 'follow_latest' },
      status: 'active',
      allowComments: true,
      hasPasscode: true,
      passcode: 'abc234',
      expiresAt: null,
      openCommentCount: 1,
      unreadCommentCount: 1,
      totalCommentCount: 1,
      lastCommentAt: 1000,
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(meta.status).toBe('active');
    expect(meta.passcode).toBe('abc234');

    const comment = ShareCommentSchema.parse({
      id: 'shc_1',
      shareId: 'shr_abc123',
      workspaceId: 'ws_1',
      authorName: '张三',
      authorColor: '#7287fd',
      text: '按钮颜色再亮一点',
      status: 'open',
      unread: true,
      routePath: '/checkout',
      pageTitle: 'Checkout',
      anchor,
      actionTrail: [{ kind: 'click', label: '点击「提交」', ts: 900 }],
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(comment.actionTrail).toHaveLength(1);

    const legacyGroup = WebAnnotationGroupRefSchema.parse({
      id: 'wag_1',
      source: {
        kind: 'artifact_html',
        sourceKey: 'artifact:art_1',
        artifactId: 'art_1',
        title: 'Demo',
      },
      anchor,
      comments: [{ id: 'wac_1', text: '旧草稿', createdAt: 1000 }],
    });
    expect(legacyGroup.reviewContext).toBeUndefined();

    const reviewGroup = WebAnnotationGroupRefSchema.parse({
      ...legacyGroup,
      comments: [{ id: 'wac_2', text: '新意见', createdAt: 1000, authorName: '李四', shareCommentId: 'shc_1' }],
      reviewContext: {
        shareId: 'shr_abc123',
        routePath: '/checkout',
        actionTrail: [{ kind: 'click', label: '点击「编辑」', repeatCount: 1, ts: 900 }],
      },
    });
    expect(reviewGroup.reviewContext?.shareId).toBe('shr_abc123');
  });

  it('provides deterministic soft visitor palettes, random author names, and unambiguous passcodes', () => {
    const p1 = pickShareVisitorPalette('visitor-alpha');
    const p2 = pickShareVisitorPalette('visitor-alpha');
    expect(p1).toEqual(p2);
    expect(SHARE_VISITOR_PALETTES).toContainEqual(p1);
    expect(resolveShareVisitorPalette('#D65DB1').id).toBe('pink');
    expect(resolveShareVisitorPalette('#123456').accent).toBe('#123456');

    const name = generateRandomShareAuthorName();
    expect(name.length).toBeGreaterThanOrEqual(4);

    const code = generateRandomSharePasscode(6);
    expect(code).toMatch(/^[abcdefghjkmnpqrstuvwxyz23456789]{6}$/);
  });
});
