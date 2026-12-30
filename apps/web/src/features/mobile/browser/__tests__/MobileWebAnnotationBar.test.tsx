import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { PendingWebAnnotationPick } from '@/features/web-annotations/annotatorTypes';
import { MobileWebAnnotationBar } from '../MobileWebAnnotationBar';

function makePick(index: number): PendingWebAnnotationPick {
  return {
    pickId: 1,
    source: {
      kind: 'browser',
      sourceKey: 'browser:ws_1',
      url: 'http://localhost:5173/app',
      title: 'Demo',
    },
    anchor: {
      elementKey: 'el_1',
      selector: '#cta',
      tagName: 'button',
      textExcerpt: 'Submit',
      htmlSnippet: '\x3cbutton id="cta">Submit\x3c/button>',
      rect: { x: 20, y: 40, width: 100, height: 40 },
      viewport: { width: 390, height: 844 },
      pinAnchorRatio: { rx: 0.5, ry: 0.5 },
    },
    hostRect: { x: 20, y: 40, width: 100, height: 40 },
    pickStack: {
      index,
      total: 3,
      items: [
        { index: 0, tagName: 'span', label: 'span · Submit' },
        { index: 1, tagName: 'button', label: 'button#cta' },
        { index: 2, tagName: 'div', label: 'div.card' },
      ],
    },
    reusedExistingScreenshot: false,
  };
}

describe('MobileWebAnnotationBar', () => {
  it('renders layer chips and drill-down / step-up controls with proper boundary disabled states', () => {
    const htmlAtMiddle = renderToStaticMarkup(
      <MobileWebAnnotationBar
        pendingPick={makePick(1)}
        onStepLayer={vi.fn()}
        onSelectLayer={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(htmlAtMiddle).toContain('aria-label="下钻到内层元素"');
    expect(htmlAtMiddle).toContain('aria-label="上浮到外层元素"');
    expect(htmlAtMiddle).toContain('2/3');
    expect(htmlAtMiddle).toContain('button#cta');
    expect(htmlAtMiddle).toContain('span · Submit');
    expect(htmlAtMiddle).toContain('div.card');
    expect(htmlAtMiddle).not.toContain('autofocus');

    const htmlAtDeepest = renderToStaticMarkup(
      <MobileWebAnnotationBar
        pendingPick={makePick(0)}
        onStepLayer={vi.fn()}
        onSelectLayer={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(htmlAtDeepest).toMatch(/disabled=""[^>]*aria-label="下钻到内层元素"/);

    const htmlAtOutermost = renderToStaticMarkup(
      <MobileWebAnnotationBar
        pendingPick={makePick(2)}
        onStepLayer={vi.fn()}
        onSelectLayer={vi.fn()}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );
    expect(htmlAtOutermost).toMatch(/disabled=""[^>]*aria-label="上浮到外层元素"/);
  });
});
