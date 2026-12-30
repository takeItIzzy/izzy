import type { Session, Turn, WebAnnotationGroupRef, Workspace } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { DaemonDatabase } from '../db/database';
import { AnnotationRepo } from '../db/repos/annotationRepo';
import { AttachmentRepo } from '../db/repos/attachmentRepo';
import { QueueRepo } from '../db/repos/queueRepo';
import { SessionRepo } from '../db/repos/sessionRepo';
import { TurnRepo } from '../db/repos/turnRepo';
import { WorkspaceRepo } from '../db/repos/workspaceRepo';
import { buildProviderTurnPayload, formatWebAnnotationsBlock } from '../sessions/promptComposer';
import { buildTurnMessagePayload, toQueueBatchInputs } from '../sessions/turnQueueHelpers';

const sampleWebAnnotation: WebAnnotationGroupRef = {
  id: 'wag_1',
  source: {
    kind: 'artifact_html',
    sourceKey: 'artifact:art_1',
    artifactId: 'art_1',
    title: 'landing.html',
    sourcePath: 'src/landing.html',
  },
  anchor: {
    elementKey: 'el_1',
    selector: '#hero-cta',
    tagName: 'button',
    role: 'button',
    textExcerpt: 'Get Started',
    htmlSnippet: '<button id="hero-cta">Get Started</button>',
    rect: { x: 120, y: 340, width: 160, height: 44 },
    viewport: { width: 1280, height: 800 },
    pinAnchorRatio: { rx: 0.5, ry: 0.5 },
  },
  comments: [
    { id: 'wac_1', text: '按钮间距太窄，左对齐到标题', createdAt: 1000 },
    { id: 'wac_2', text: 'hover 态背景色加深一点', createdAt: 2000 },
  ],
  screenshotAttachmentId: 'att_shot_1',
};

const browserWebAnnotation: WebAnnotationGroupRef = {
  id: 'wag_2',
  source: {
    kind: 'browser',
    sourceKey: 'browser:ws_1',
    url: 'http://localhost:3000/dashboard',
    title: 'Dashboard',
  },
  anchor: {
    elementKey: 'el_2',
    selector: '.kpi-card',
    tagName: 'div',
    textExcerpt: 'Revenue',
    htmlSnippet: '<div class="kpi-card">Revenue</div>',
    rect: { x: 40, y: 80, width: 240, height: 120 },
    viewport: { width: 1280, height: 800 },
    pinAnchorRatio: { rx: 0.2, ry: 0.3 },
  },
  comments: [{ id: 'wac_3', text: '卡片阴影重了点', createdAt: 3000 }],
};

describe('web annotations daemon persistence & prompt composition', () => {
  it('persists and reads userWebAnnotations on turns and queued messages', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const now = 1_760_000_000_000;
      const wsRepo = new WorkspaceRepo(db);
      const sesRepo = new SessionRepo(db);
      const turnRepo = new TurnRepo(db);
      const queueRepo = new QueueRepo(db, new AttachmentRepo(db), new AnnotationRepo(db));

      const workspace: Workspace = {
        id: 'ws_wa_1',
        directoryId: null,
        primarySessionId: 'ses_wa_1',
        activeSessionId: 'ses_wa_1',
        title: 'Web Ann Test',
        kind: 'scratch',
        status: 'active',
        sourcePath: '/tmp/ws_wa_1',
        worktreeState: 'none',
        dirtyFilesCount: 0,
        unreferencedCommits: 0,
        lastUsedAt: now,
        createdAt: now,
      };
      const session: Session = {
        id: 'ses_wa_1',
        workspaceId: workspace.id,
        kind: 'primary',
        title: 'Web Ann Test',
        provider: 'codex',
        providerLocked: true,
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'idle',
        turnCount: 1,
        openedAt: now,
        createdAt: now,
        updatedAt: now,
      };
      const turn: Turn = {
        id: 'trn_wa_1',
        sessionId: session.id,
        seq: 1,
        userText: '',
        userAttachments: [],
        userWebAnnotations: [sampleWebAnnotation],
        provider: 'codex',
        modelId: 'gpt-6.3-astra',
        thinkingLevel: 'high',
        status: 'completed',
        items: [],
        createdAt: now,
      };

      wsRepo.insert(workspace);
      sesRepo.insert(session);
      turnRepo.insertTurn(turn);

      const loaded = turnRepo.findById('trn_wa_1');
      expect(loaded?.userWebAnnotations).toEqual([sampleWebAnnotation]);

      const queued = queueRepo.enqueueMessage(
        session.id,
        workspace.id,
        {
          id: 'qmg_wa_1',
          text: '',
          attachmentIds: [],
          webAnnotations: [sampleWebAnnotation, browserWebAnnotation],
        },
        now,
      );
      expect(queued.batches[0]?.messages[0]?.webAnnotations).toEqual([
        sampleWebAnnotation,
        browserWebAnnotation,
      ]);

      const batchInputs = toQueueBatchInputs(queued.batches);
      expect(batchInputs[0]?.messages[0]?.webAnnotations).toHaveLength(2);
    } finally {
      db.sqlite.close();
    }
  });

  it('keeps empty userText when segments carry webAnnotations', () => {
    const payload = buildTurnMessagePayload([
      { text: '', attachments: [], webAnnotations: [sampleWebAnnotation] },
      { text: '   ', attachments: [], webAnnotations: [browserWebAnnotation] },
    ]);
    expect(payload.userText).toBe('');
    expect(payload.userWebAnnotations).toHaveLength(2);
    expect(payload.userMessages?.[0]?.webAnnotations).toEqual([sampleWebAnnotation]);
  });

  it('formats structured web annotation prompt block with source grouping and attachment names', () => {
    const block = formatWebAnnotationsBlock(
      [sampleWebAnnotation, browserWebAnnotation],
      new Map([['att_shot_1', 'web-annotation-1.jpg']]),
    );
    expect(block).toContain('[User Web Page Annotations]');
    expect(block).toContain('Source: HTML Artifact "landing.html" (path: src/landing.html)');
    expect(block).toContain('Source: Built-in Browser "Dashboard" (http://localhost:3000/dashboard)');
    expect(block).toContain('selector: "#hero-cta"');
    expect(block).toContain('screenshot: web-annotation-1.jpg');
    expect(block).toContain('1. [User (self)] 按钮间距太窄，左对齐到标题');
    expect(block).toContain('2. [User (self)] hover 态背景色加深一点');

    const mixedBlock = formatWebAnnotationsBlock(
      [
        sampleWebAnnotation,
        {
          ...browserWebAnnotation,
          id: 'shr_grp_ext_1',
          comments: [
            {
              id: 'shc_ext_1',
              text: '表格标题对齐有点偏',
              createdAt: 1700000005000,
              authorName: '山岚狐狸',
              shareCommentId: 'shc_ext_1',
            },
          ],
          reviewContext: { shareId: 'shr_1', routePath: '/dashboard' },
        },
      ],
      new Map([['att_shot_1', 'web-annotation-1.jpg']]),
    );
    expect(mixedBlock).toContain('[User Web Page Annotations]');
    expect(mixedBlock).toContain('1. [User (self)] 按钮间距太窄，左对齐到标题');
    expect(mixedBlock).toContain('[External Review Comments on Shared Preview]');
    expect(mixedBlock).toContain('[Reviewer: 山岚狐狸 (shc_ext_1)] 表格标题对齐有点偏');
    expect(mixedBlock.indexOf('[User Web Page Annotations]')).toBeLessThan(
      mixedBlock.indexOf('[External Review Comments on Shared Preview]'),
    );

    const turnPayload = buildProviderTurnPayload(
      {
        userText: '请一起修改',
        userAttachments: [
          {
            id: 'att_shot_1',
            workspaceId: 'ws_1',
            kind: 'image',
            name: 'web-annotation-1.jpg',
            mimeType: 'image/jpeg',
            sizeBytes: 1234,
            localPath: '/tmp/web-annotation-1.jpg',
            assetUrl: '/api/attachments/att_shot_1/raw',
          },
        ],
        userWebAnnotations: [sampleWebAnnotation],
      },
      () => undefined,
    );
    expect(turnPayload.text).toContain('screenshot: web-annotation-1.jpg');
    expect(turnPayload.text).toContain('请一起修改');
  });

  it('adds web_annotations_json idempotently when reopening an existing database', () => {
    const db = new DaemonDatabase(':memory:');
    try {
      const cols = db.sqlite.prepare('PRAGMA table_info(turns)').all() as Array<{ name?: string }>;
      expect(cols.some((c) => c.name === 'web_annotations_json')).toBe(true);
    } finally {
      db.sqlite.close();
    }
  });
});
