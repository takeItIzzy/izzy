import { describe, expect, it } from 'vitest';
import {
  CreatePrimarySessionRequestSchema,
  EnqueueMessageRequestSchema,
  QueueMessageInputSchema,
  SendTurnRequestSchema,
  TurnItemSchema,
  TurnSchema,
  WebAnnotationGroupRefSchema,
  WebAnnotationSourceSchema,
} from '../index';

const sampleAnchor = {
  elementKey: 'el_1',
  selector: '#hero-cta',
  tagName: 'button',
  role: 'button',
  textExcerpt: 'Get Started',
  htmlSnippet: '<button id="hero-cta">Get Started</button>',
  rect: { x: 100, y: 200, width: 160, height: 44 },
  viewport: { width: 1280, height: 800 },
  pinAnchorRatio: { rx: 0.5, ry: 0.5 },
};

const sampleGroup = {
  id: 'wag_1',
  source: {
    kind: 'artifact_html' as const,
    sourceKey: 'artifact:art_1',
    artifactId: 'art_1',
    title: 'landing.html',
    sourcePath: 'src/landing.html',
  },
  anchor: sampleAnchor,
  comments: [
    { id: 'wac_1', text: '按钮间距太窄', createdAt: 1000 },
    { id: 'wac_2', text: 'hover 态加深一点', createdAt: 2000 },
  ],
  screenshotAttachmentId: 'att_1',
};

describe('web annotation contracts', () => {
  it('validates discriminated sources for browser, artifact_html, and ephemeral_html', () => {
    expect(
      WebAnnotationSourceSchema.parse({
        kind: 'browser',
        sourceKey: 'browser:ws_1',
        url: 'http://localhost:3000/home',
        title: 'Home',
      }).kind,
    ).toBe('browser');
    expect(WebAnnotationSourceSchema.parse(sampleGroup.source).kind).toBe('artifact_html');
    expect(
      WebAnnotationSourceSchema.parse({
        kind: 'ephemeral_html',
        sourceKey: 'ephemeral:/tmp/demo.html',
        title: 'demo.html',
        filePath: '/tmp/demo.html',
      }).kind,
    ).toBe('ephemeral_html');
  });

  it('rejects empty comments or out-of-range pinAnchorRatio', () => {
    expect(
      WebAnnotationGroupRefSchema.safeParse({ ...sampleGroup, comments: [] }).success,
    ).toBe(false);
    expect(
      WebAnnotationGroupRefSchema.safeParse({
        ...sampleGroup,
        anchor: { ...sampleAnchor, pinAnchorRatio: { rx: 1.5, ry: 0.5 } },
      }).success,
    ).toBe(false);
  });

  it('accepts optional webAnnotations across turn, queue, create-primary, and user_steer contracts', () => {
    const send = SendTurnRequestSchema.parse({ text: '', webAnnotations: [sampleGroup] });
    expect(send.webAnnotations).toHaveLength(1);

    const enqueue = EnqueueMessageRequestSchema.parse({ text: '', webAnnotations: [sampleGroup] });
    expect(enqueue.webAnnotations).toHaveLength(1);

    const qInput = QueueMessageInputSchema.parse({
      id: 'qmg_1',
      text: '',
      attachmentIds: [],
      webAnnotations: [sampleGroup],
      createdAt: 1000,
    });
    expect(qInput.webAnnotations).toHaveLength(1);

    const createPrimary = CreatePrimarySessionRequestSchema.parse({
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      text: '',
      webAnnotations: [sampleGroup],
    });
    expect(createPrimary.webAnnotations).toHaveLength(1);

    const steer = TurnItemSchema.parse({
      id: 'str_1',
      seq: 1,
      type: 'user_steer',
      text: '',
      attachments: [],
      webAnnotations: [sampleGroup],
    });
    expect(steer.type === 'user_steer' && steer.webAnnotations).toHaveLength(1);

    const turn = TurnSchema.parse({
      id: 'trn_1',
      sessionId: 'ses_1',
      seq: 1,
      userText: '',
      userAttachments: [],
      userWebAnnotations: [sampleGroup],
      provider: 'codex',
      modelId: 'gpt-6.3-astra',
      thinkingLevel: 'high',
      status: 'running',
      items: [],
      createdAt: 1000,
    });
    expect(turn.userWebAnnotations).toHaveLength(1);
  });
});
