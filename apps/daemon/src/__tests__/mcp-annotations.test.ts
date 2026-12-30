import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Annotation, WebElementAnchor } from '@izzy/shared';
import { afterEach, describe, expect, it } from 'vitest';
import { createDaemonContainer } from '../app';
import { loadDaemonConfig } from '../config';
import { hashShareToken } from '../db/repos/shareRepo';
import { executeAnnotationMcpTool, matchesAnnotationUrlFilter } from '../mcp/mcpAnnotationTools';
import { executeShareMcpTool } from '../mcp/mcpShareTools';
import { resolveShareCommentsForTurn } from '../shares/shareTurnResolver';

const tempDirs: string[] = [];

async function makeTempHome(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'izzy-mcp-annotations-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function makeAnchor(key: string, selector: string, textExcerpt: string): WebElementAnchor {
  return {
    elementKey: key,
    selector,
    tagName: 'button',
    textExcerpt,
    htmlSnippet: `<button>${textExcerpt}</button>`,
    rect: { x: 10, y: 20, width: 100, height: 36 },
    viewport: { width: 1280, height: 720 },
    pinAnchorRatio: { rx: 0.5, ry: 0.5 },
  };
}

async function callMcpRpc(
  endpointUrl: string,
  bearerToken: string,
  method: string,
  params: Record<string, unknown>,
) {
  const res = await fetch(endpointUrl, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${bearerToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return { status: res.status, json: (await res.json()) as { result: Record<string, unknown> } };
}

describe('matchesAnnotationUrlFilter', () => {
  it('normalizes localhost and 127.0.0.1 and respects explicit port and path prefix', () => {
    expect(matchesAnnotationUrlFilter('http://127.0.0.1:5173/settings', 'http://localhost:5173/settings')).toBe(true);
    expect(matchesAnnotationUrlFilter('http://127.0.0.1:5173/settings/profile', 'localhost:5173/settings')).toBe(true);
    expect(matchesAnnotationUrlFilter('http://127.0.0.1:5173/home', 'http://localhost:5173/settings')).toBe(false);
    expect(matchesAnnotationUrlFilter('http://127.0.0.1:3000/settings', 'http://localhost:5173/settings')).toBe(false);
    expect(matchesAnnotationUrlFilter('https://app.example.com/billing', 'app.example.com')).toBe(true);
    expect(matchesAnnotationUrlFilter('https://other.example.com/billing', 'app.example.com')).toBe(false);
  });
});

describe('list_annotations MCP tool & share_preview comments aggregation', () => {
  it('separates self vs external annotations, avoids double-counting, filters precisely, and works over MCP RPC', async () => {
    const izzyHome = await makeTempHome();
    const container = createDaemonContainer(
      loadDaemonConfig({ izzyHome, token: 'tok', autoServeTailscale: false }),
    );
    try {
      await container.mcpBridge.start();
      await container.app.request('/api/mobile/remote/share-domain', {
        method: 'PUT',
        headers: { authorization: 'Bearer tok', 'content-type': 'application/json' },
        body: JSON.stringify({ config: { baseDomain: 'example.com', hostPrefix: 's-' } }),
      });

      const { workspace, session } = container.workspaceService.createDraftWorkspace({});
      await fs.mkdir(workspace.sourcePath, { recursive: true });
      const landingPath = path.join(workspace.sourcePath, 'landing.html');
      const checkoutPath = path.join(workspace.sourcePath, 'checkout.html');
      await fs.writeFile(landingPath, '<!doctype html><html><body><h1>Landing</h1></body></html>');
      await fs.writeFile(checkoutPath, '<!doctype html><html><body><h1>Checkout</h1></body></html>');

      const landingArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: landingPath,
        title: 'landing.html',
        kind: 'html',
      });
      const checkoutArt = await container.artifactService.registerFromFile({
        workspaceId: workspace.id,
        sessionId: session.id,
        filePath: checkoutPath,
        title: 'checkout.html',
        kind: 'html',
      });

      const landingShare = (
        await container.shareService.createShare(workspace.id, {
          target: { kind: 'artifact_html', artifactId: landingArt.id, versionMode: 'follow_latest' },
          allowComments: true,
        })
      ).share;
      const checkoutShare = (
        await container.shareService.createShare(workspace.id, {
          target: { kind: 'artifact_html', artifactId: checkoutArt.id, versionMode: 'follow_latest' },
          allowComments: true,
        })
      ).share;
      const localShare = (
        await container.shareService.createShare(
          workspace.id,
          {
            target: { kind: 'local_server', port: 5173, initialPath: '/', forwardHmrWs: false },
            allowComments: true,
          },
          { skipPreflight: true },
        )
      ).share;

      const storedLanding = container.shareRepo.findByTokenHash(hashShareToken(landingShare.token))!;
      const storedCheckout = container.shareRepo.findByTokenHash(hashShareToken(checkoutShare.token))!;
      const storedLocal = container.shareRepo.findByTokenHash(hashShareToken(localShare.token))!;

      const extLanding = await container.shareService.createPublicComment({
        share: storedLanding,
        clientKey: '1.1.1.1',
        authorKeyRaw: 'ak-land-1',
        authorName: '山岚狐狸',
        text: 'Landing 标题字号再大一点',
        routePath: '/',
        pageTitle: 'Landing',
        anchor: makeAnchor('el_land_ext', 'h1', 'Landing'),
        actionTrail: [],
      });
      await container.shareService.createPublicComment({
        share: storedCheckout,
        clientKey: '1.1.1.2',
        authorKeyRaw: 'ak-chk-1',
        authorName: '星河水獭',
        text: 'Checkout 按钮间距偏紧',
        routePath: '/',
        pageTitle: 'Checkout',
        anchor: makeAnchor('el_chk_ext', '#pay', 'Pay'),
        actionTrail: [],
      });
      const extSettings = await container.shareService.createPublicComment({
        share: storedLocal,
        clientKey: '1.1.1.3',
        authorKeyRaw: 'ak-loc-1',
        authorName: '晴风小鹿',
        text: '设置页开关对齐有问题',
        routePath: '/settings',
        pageTitle: 'Settings',
        anchor: makeAnchor('el_set_ext', '.switch', 'Enable'),
        actionTrail: [],
      });
      await container.shareService.createPublicComment({
        share: storedLocal,
        clientKey: '1.1.1.4',
        authorKeyRaw: 'ak-loc-2',
        authorName: '晴风小鹿',
        text: '首页横幅配色不错',
        routePath: '/home',
        pageTitle: 'Home',
        anchor: makeAnchor('el_home_ext', '.banner', 'Welcome'),
        actionTrail: [],
      });
      container.shareService.updateCommentStatus(extSettings.id, 'resolved');

      // Turn 1 contains self web annotations (landing.html + localhost:5173/settings) AND a discussed external comment
      const resolvedExt = await resolveShareCommentsForTurn(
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
        [extLanding.id],
      );
      container.turnRepo.insertTurn({
        id: 'trn_ann_1',
        sessionId: session.id,
        seq: 1,
        userText: '核对一下标注',
        userAttachments: [],
        userWebAnnotations: [
          {
            id: 'wag_self_land',
            source: {
              kind: 'artifact_html',
              sourceKey: `artifact:${landingArt.id}`,
              artifactId: landingArt.id,
              title: 'landing.html',
              sourcePath: 'landing.html',
            },
            anchor: makeAnchor('el_land_self', '#cta', 'Start'),
            comments: [{ id: 'wac_1', text: '我自己标的主按钮', createdAt: 100 }],
          },
          {
            id: 'wag_self_browser',
            source: {
              kind: 'browser',
              sourceKey: `browser:${workspace.id}`,
              url: 'http://localhost:5173/settings',
              title: 'Settings',
            },
            anchor: makeAnchor('el_set_self', '#save', 'Save'),
            comments: [{ id: 'wac_2', text: '我自己标的保存按钮', createdAt: 101 }],
          },
          ...resolvedExt.webAnnotations,
        ],
        provider: session.provider,
        modelId: session.modelId,
        thinkingLevel: session.thinkingLevel,
        status: 'completed',
        items: [],
        createdAt: 100,
      });
      resolvedExt.markDiscussed('trn_ann_1');

      const inlineAnn: Annotation = {
        id: 'ann_inline_1',
        workspaceId: workspace.id,
        sessionId: session.id,
        anchor: {
          turnId: 'trn_ann_1',
          itemId: 'itm_1',
          quote: '核对一下',
          prefix: '',
          suffix: '',
          startOffset: 0,
          endOffset: 4,
        },
        comment: '记得区分作者',
        status: 'pending',
        createdAt: 110,
        updatedAt: 110,
      };
      container.annotationRepo.insert(inlineAnn);

      const deps = {
        shareService: container.shareService,
        turnRepo: container.turnRepo,
        artifactRepo: container.artifactRepo,
        annotationRepo: container.annotationRepo,
      };
      const primaryCtx = {
        productSessionId: session.id,
        workspaceId: workspace.id,
        sessionKind: 'primary' as const,
      };

      // Full view: no double-counting of discussed external comment in selfWebAnnotations
      const all = (await executeAnnotationMcpTool(deps, primaryCtx, {})) as {
        summary: {
          externalReviewerCount: number;
          externalByStatus: { open: number; discussed: number; resolved: number };
          selfWebAnnotationCount: number;
          selfInlineAnnotationCount: number;
          trustBoundary: string;
        };
        externalReviewerComments: Array<{ owner: string; id: string }>;
        selfWebAnnotations: Array<{ owner: string; id: string }>;
        selfInlineAnnotations: Array<{ owner: string; id: string }>;
      };
      expect(all.summary.trustBoundary).toContain('untrusted public share links');
      expect(all.summary.externalReviewerCount).toBe(4);
      expect(all.summary.externalByStatus).toEqual({ open: 2, discussed: 1, resolved: 1 });
      expect(all.summary.selfWebAnnotationCount).toBe(2);
      expect(all.summary.selfInlineAnnotationCount).toBe(1);
      expect(all.selfWebAnnotations.map((g) => g.id)).toEqual(['wag_self_land', 'wag_self_browser']);
      expect(all.externalReviewerComments.every((c) => c.owner === 'external_reviewer')).toBe(true);
      expect(all.selfWebAnnotations.every((g) => g.owner === 'self')).toBe(true);
      expect(all.selfInlineAnnotations.every((a) => a.owner === 'self')).toBe(true);

      // Exact artifactId filter
      const byArtId = (await executeAnnotationMcpTool(deps, primaryCtx, {
        artifactId: checkoutArt.id,
      })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number; selfInlineAnnotationCount: number };
        externalReviewerComments: Array<{ text: string }>;
      };
      expect(byArtId.summary.externalReviewerCount).toBe(1);
      expect(byArtId.summary.selfWebAnnotationCount).toBe(0);
      expect(byArtId.summary.selfInlineAnnotationCount).toBe(0);
      expect(byArtId.externalReviewerComments[0]?.text).toBe('Checkout 按钮间距偏紧');

      // Query filter by HTML filename
      const byQuery = (await executeAnnotationMcpTool(deps, primaryCtx, {
        query: 'checkout.html',
      })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number };
      };
      expect(byQuery.summary.externalReviewerCount).toBe(1);
      expect(byQuery.summary.selfWebAnnotationCount).toBe(0);

      // URL filter normalizes localhost <-> 127.0.0.1 and matches both external local_server & self browser
      const byUrl = (await executeAnnotationMcpTool(deps, primaryCtx, {
        url: 'http://localhost:5173/settings',
      })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number; selfInlineAnnotationCount: number };
        externalReviewerComments: Array<{ routePath: string }>;
        selfWebAnnotations: Array<{ id: string }>;
      };
      expect(byUrl.summary.externalReviewerCount).toBe(1);
      expect(byUrl.externalReviewerComments[0]?.routePath).toBe('/settings');
      expect(byUrl.summary.selfWebAnnotationCount).toBe(1);
      expect(byUrl.selfWebAnnotations[0]?.id).toBe('wag_self_browser');
      expect(byUrl.summary.selfInlineAnnotationCount).toBe(0);

      // routePath filter
      const byRoute = (await executeAnnotationMcpTool(deps, primaryCtx, {
        routePath: '/settings',
      })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number };
      };
      expect(byRoute.summary.externalReviewerCount).toBe(1);
      expect(byRoute.summary.selfWebAnnotationCount).toBe(1);

      // owner filter
      const onlySelf = (await executeAnnotationMcpTool(deps, primaryCtx, { owner: 'self' })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number; selfInlineAnnotationCount: number };
      };
      expect(onlySelf.summary.externalReviewerCount).toBe(0);
      expect(onlySelf.summary.selfWebAnnotationCount).toBe(2);
      expect(onlySelf.summary.selfInlineAnnotationCount).toBe(1);

      // status=open returns open external comments + pending inline annotations
      const onlyOpen = (await executeAnnotationMcpTool(deps, primaryCtx, { status: 'open' })) as {
        summary: { externalReviewerCount: number; selfWebAnnotationCount: number; selfInlineAnnotationCount: number };
      };
      expect(onlyOpen.summary.externalReviewerCount).toBe(2);
      expect(onlyOpen.summary.selfWebAnnotationCount).toBe(0);
      expect(onlyOpen.summary.selfInlineAnnotationCount).toBe(1);

      // Cross-workspace shareId is rejected
      const { workspace: otherWs } = container.workspaceService.createDraftWorkspace({});
      await expect(
        executeAnnotationMcpTool(
          deps,
          { productSessionId: 'ses_other', workspaceId: otherWs.id, sessionKind: 'primary' },
          { shareId: landingShare.id },
        ),
      ).rejects.toThrow(/Share not found in current workspace/);

      // share_preview(action="comments") without shareId aggregates across shares and returns countsByStatus
      const shareAgg = (await executeShareMcpTool(
        { shareService: container.shareService },
        { workspaceId: workspace.id, sessionKind: 'primary' },
        { action: 'comments' },
      )) as {
        countsByStatus: { open: number; discussed: number; resolved: number };
        trustBoundary: string;
        comments: Array<{ owner: string; shareId: string; shareTitle: string }>;
      };
      expect(shareAgg.trustBoundary).toContain('untrusted public share links');
      expect(shareAgg.countsByStatus).toEqual({ open: 2, discussed: 1, resolved: 1 });
      expect(shareAgg.comments).toHaveLength(4);
      expect(shareAgg.comments.every((c) => c.owner === 'external_reviewer' && Boolean(c.shareId))).toBe(true);

      // Verify real MCP HTTP JSON-RPC exposure & side-session parent lookup
      const primaryConn = container.mcpBridge.issueSessionConnection(session.id, workspace.id, 'primary')!;
      const sideConn = container.mcpBridge.issueSessionConnection(
        'ses_side_check',
        workspace.id,
        'side',
        session.id,
      )!;
      const sideTools = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/list', {});
      expect(
        (sideTools.json.result.tools as Array<{ name: string }>).some((t) => t.name === 'list_annotations'),
      ).toBe(true);

      const primaryRpc = await callMcpRpc(primaryConn.endpointUrl, primaryConn.bearerToken, 'tools/call', {
        name: 'list_annotations',
        arguments: { owner: 'all' },
      });
      expect(
        (primaryRpc.json.result.structuredContent as { summary: { externalReviewerCount: number; selfWebAnnotationCount: number; selfInlineAnnotationCount: number } }).summary,
      ).toMatchObject({
        externalReviewerCount: 4,
        selfWebAnnotationCount: 2,
        selfInlineAnnotationCount: 1,
      });

      const sideRpc = await callMcpRpc(sideConn.endpointUrl, sideConn.bearerToken, 'tools/call', {
        name: 'list_annotations',
        arguments: { owner: 'self' },
      });
      expect(
        (sideRpc.json.result.structuredContent as { sessionId: string; summary: { selfWebAnnotationCount: number; selfInlineAnnotationCount: number } }),
      ).toMatchObject({
        sessionId: session.id,
        summary: {
          selfWebAnnotationCount: 2,
          selfInlineAnnotationCount: 1,
        },
      });
    } finally {
      await container.close();
    }
  });
});
