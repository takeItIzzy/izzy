import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import type { QueueBatch, QueuedMessage } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { ComposerQueueTray } from '../ComposerQueueTray';
import { QueueMessageRow } from '../QueueMessageRow';

function makeQueuedMessage(): QueuedMessage {
  return {
    id: 'qm_1',
    text: '这里 UI 有 bug',
    annotations: [
      {
        annotationId: 'ann_1',
        turnId: 'trn_1',
        itemId: 'item_1',
        quote: 'quoted text',
        comment: 'check layout',
      },
    ],
    attachments: [
      {
        id: 'att_1',
        workspaceId: 'ws_1',
        kind: 'image',
        name: 'screenshot.png',
        mimeType: 'image/png',
        sizeBytes: 1024,
        localPath: '/tmp/screenshot.png',
        assetUrl: '/api/assets/att_1',
      },
    ],
    createdAt: 1_760_000_000_000,
  };
}

describe('QueueMessageRow', () => {
  it('places annotation and attachment badges right after the prompt inside a shared flex-1 wrapper and keeps action buttons outside', () => {
    const html = renderToStaticMarkup(<QueueMessageRow message={makeQueuedMessage()} />);

    expect(html).not.toContain('overflow-clip');

    const wrapperStart = html.indexOf(
      'data-queue-content="" class="flex min-w-0 flex-1 items-center gap-1.5"',
    );
    expect(wrapperStart).toBeGreaterThan(-1);

    const wrapperEnd = html.indexOf('</div>', wrapperStart);
    expect(wrapperEnd).toBeGreaterThan(wrapperStart);

    const wrapperHtml = html.slice(wrapperStart, wrapperEnd);
    const promptSpanIdx = wrapperHtml.indexOf('这里 UI 有 bug');
    const annotationIdx = wrapperHtml.indexOf('title="1 条批注"');
    const attachmentIdx = wrapperHtml.indexOf('title="1 个附件"');

    expect(wrapperHtml).toContain(
      '<span class="min-w-0 truncate text-[12.5px] leading-snug text-foreground">这里 UI 有 bug</span>',
    );
    expect(wrapperHtml).not.toMatch(/<span[^>]*flex-1[^>]*>这里 UI 有 bug<\/span>/);
    expect(promptSpanIdx).toBeGreaterThan(-1);
    expect(annotationIdx).toBeGreaterThan(promptSpanIdx);
    expect(attachmentIdx).toBeGreaterThan(annotationIdx);

    const afterWrapperHtml = html.slice(wrapperEnd);
    const actionsStart = afterWrapperHtml.indexOf('data-queue-actions=""');
    expect(actionsStart).toBeGreaterThan(-1);

    const actionsHtml = afterWrapperHtml.slice(actionsStart);
    const backdropMatches = actionsHtml.match(/aria-hidden="true"/g) ?? [];
    expect(backdropMatches.length).toBeGreaterThanOrEqual(2);

    const editIdx = actionsHtml.indexOf('aria-label="编辑排队消息"');
    const sendNowIdx = actionsHtml.indexOf('aria-label="立即发送"');
    const removeIdx = actionsHtml.indexOf('aria-label="删除排队消息"');
    expect(editIdx).toBeGreaterThan(-1);
    expect(sendNowIdx).toBeGreaterThan(editIdx);
    expect(removeIdx).toBeGreaterThan(sendNowIdx);
  });

  it('omits hover action buttons when rendered as a drag overlay', () => {
    const html = renderToStaticMarkup(<QueueMessageRow message={makeQueuedMessage()} isOverlay />);

    expect(html).not.toContain('overflow-clip');
    expect(html).toContain(
      'data-queue-content="" class="flex min-w-0 flex-1 items-center gap-1.5"',
    );
    expect(html).toContain('title="1 条批注"');
    expect(html).toContain('title="1 个附件"');
    expect(html).not.toContain('data-queue-actions=""');
    expect(html).not.toContain('aria-label="编辑排队消息"');
    expect(html).not.toContain('aria-label="立即发送"');
    expect(html).not.toContain('aria-label="删除排队消息"');
  });

  it('omits hover action buttons while dragging another queued item', () => {
    const html = renderToStaticMarkup(
      <QueueMessageRow message={makeQueuedMessage()} isDraggingAny />,
    );

    expect(html).not.toContain('overflow-clip');
    expect(html).toContain(
      'data-queue-content="" class="flex min-w-0 flex-1 items-center gap-1.5"',
    );
    expect(html).not.toContain('data-queue-actions=""');
    expect(html).not.toContain('aria-label="编辑排队消息"');
    expect(html).not.toContain('aria-label="立即发送"');
    expect(html).not.toContain('aria-label="删除排队消息"');
  });

  it('defaults corner markers to both first and last in batch and respects explicit flags', () => {
    const defaultHtml = renderToStaticMarkup(<QueueMessageRow message={makeQueuedMessage()} />);
    expect(defaultHtml).toContain('data-queue-first-in-batch=""');
    expect(defaultHtml).toContain('data-queue-last-in-batch=""');

    const firstHtml = renderToStaticMarkup(
      <QueueMessageRow message={makeQueuedMessage()} isFirstInBatch isLastInBatch={false} />,
    );
    expect(firstHtml).toContain('data-queue-first-in-batch=""');
    expect(firstHtml).not.toContain('data-queue-last-in-batch');

    const middleHtml = renderToStaticMarkup(
      <QueueMessageRow
        message={makeQueuedMessage()}
        isFirstInBatch={false}
        isLastInBatch={false}
      />,
    );
    expect(middleHtml).not.toContain('data-queue-first-in-batch');
    expect(middleHtml).not.toContain('data-queue-last-in-batch');

    const lastHtml = renderToStaticMarkup(
      <QueueMessageRow message={makeQueuedMessage()} isFirstInBatch={false} isLastInBatch />,
    );
    expect(lastHtml).not.toContain('data-queue-first-in-batch');
    expect(lastHtml).toContain('data-queue-last-in-batch=""');
  });

  it('sets first/last batch corner markers properly across single and grouped batches in ComposerQueueTray', () => {
    const makeMsg = (id: string, text: string): QueuedMessage => ({
      ...makeQueuedMessage(),
      id,
      text,
      annotations: undefined,
      attachments: [],
    });

    const batches: QueueBatch[] = [
      { id: 'batch_single', messages: [makeMsg('qm_single', '单独消息')] },
      {
        id: 'batch_group',
        messages: [
          makeMsg('qm_first', '分组第一条'),
          makeMsg('qm_middle', '分组第二条'),
          makeMsg('qm_last', '分组第三条'),
        ],
      },
    ];

    const html = renderToStaticMarkup(
      <ComposerQueueTray
        batches={batches}
        paused={false}
        onReplaceQueue={vi.fn()}
        onEditMessage={vi.fn()}
        onDirectSendMessage={vi.fn()}
        onRemoveMessage={vi.fn()}
        onResumeQueue={vi.fn()}
      />,
    );

    const getRowOpeningTag = (id: string) => {
      const marker = `data-queue-item-id="${id}"`;
      const start = html.indexOf(marker);
      expect(start).toBeGreaterThan(-1);
      const end = html.indexOf('>', start);
      expect(end).toBeGreaterThan(start);
      return html.slice(start, end + 1);
    };

    const singleTag = getRowOpeningTag('qm_single');
    expect(singleTag).toContain('data-queue-first-in-batch=""');
    expect(singleTag).toContain('data-queue-last-in-batch=""');

    const firstTag = getRowOpeningTag('qm_first');
    expect(firstTag).toContain('data-queue-first-in-batch=""');
    expect(firstTag).not.toContain('data-queue-last-in-batch');

    const middleTag = getRowOpeningTag('qm_middle');
    expect(middleTag).not.toContain('data-queue-first-in-batch');
    expect(middleTag).not.toContain('data-queue-last-in-batch');

    const lastTag = getRowOpeningTag('qm_last');
    expect(lastTag).not.toContain('data-queue-first-in-batch');
    expect(lastTag).toContain('data-queue-last-in-batch=""');
  });

  it('isolates the action backdrop blur inside the row and avoids tinted or saturated fills', () => {
    const css = readFileSync(new URL('../QueueMessageRow.module.css', import.meta.url), 'utf8');

    const backdropRootRule = css.match(/\.row:has\(\[data-queue-actions\]\)\s*\{([^}]*)\}/);
    expect(backdropRootRule).not.toBeNull();
    expect(backdropRootRule![1]).toContain('clip-path: inset(');
    expect(backdropRootRule![1]).toContain('var(--queue-action-radius-top-end)');
    expect(backdropRootRule![1]).toContain('var(--queue-action-radius-bottom-end)');

    const actionBackdropRules = [...css.matchAll(/\.actionBackdrop\s*\{([^}]*)\}/g)].map(
      (match) => match[1]!,
    );
    expect(actionBackdropRules.some((body) => body.includes('backdrop-filter: blur(8px);'))).toBe(
      true,
    );
    for (const body of actionBackdropRules) {
      expect(body).not.toContain('saturate(');
      expect(body).not.toMatch(/\bbackground(?:-color)?\s*:/);
    }
  });
});
