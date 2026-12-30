import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DraftWebAnnotationGroup } from '@/store/webAnnotationStoreTypes';
import { WebAnnotationBubbleList } from '../WebAnnotationBubbleList';
import { WebAnnotationComposerTray } from '../WebAnnotationComposerTray';
import { WebAnnotationHeaderControls } from '../WebAnnotationHeaderControls';

const sampleGroups: DraftWebAnnotationGroup[] = [
  {
    id: 'wag_1',
    workspaceKey: 'ws_1',
    source: {
      kind: 'artifact_html',
      sourceKey: 'artifact:art_1',
      artifactId: 'art_1',
      title: 'landing.html',
    },
    anchor: {
      elementKey: 'el_1',
      selector: '#hero-cta',
      tagName: 'button',
      textExcerpt: 'Start',
      htmlSnippet: 'button#hero-cta',
      rect: { x: 10, y: 20, width: 100, height: 40 },
      viewport: { width: 1280, height: 800 },
      pinAnchorRatio: { rx: 0.5, ry: 0.5 },
    },
    comments: [
      { id: 'c1', text: '左对齐到标题', createdAt: 1000 },
      { id: 'c2', text: '圆角再大一点', createdAt: 2000 },
    ],
    createdAt: 1000,
    updatedAt: 2000,
  },
];

describe('web annotation UI components', () => {
  it('renders header controls with approved labels and hides clear button when count is 0', () => {
    const emptyHtml = renderToStaticMarkup(
      <WebAnnotationHeaderControls
        annotateMode={false}
        annotationCount={0}
        onToggleMode={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(emptyHtml).toContain('标注');
    expect(emptyHtml).not.toContain('清除标注');

    const activeHtml = renderToStaticMarkup(
      <WebAnnotationHeaderControls
        annotateMode
        annotationCount={2}
        onToggleMode={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(activeHtml).toContain('role="group"');
    expect(activeHtml).toContain('>2<');
    expect(activeHtml).toContain('退出标注');
    expect(activeHtml).toContain('清除标注');
    expect(activeHtml).toContain('lucide-trash-2');
    expect(activeHtml).not.toContain('lucide-x');
  });

  it('renders composer tray grouped by source with total comment count', () => {
    const html = renderToStaticMarkup(
      <WebAnnotationComposerTray
        groups={sampleGroups}
        onDeleteComment={vi.fn()}
        onClearAll={vi.fn()}
      />,
    );
    expect(html).toContain('网页标注 · 2 条');
    expect(html).toContain('清空');
    expect(html).toContain('landing.html');
    expect(html).not.toContain('HTML 产物 · landing.html');
    expect(html).toContain('Start');
    expect(html).toContain('左对齐到标题');
    expect(html).toContain('圆角再大一点');
    expect(html).toContain('删除');
    expect(html).not.toContain('#1');
  });

  it('renders persisted bubble list cards cleanly', () => {
    const html = renderToStaticMarkup(
      <WebAnnotationBubbleList
        groups={[
          {
            id: 'wag_1',
            source: sampleGroups[0]!.source,
            anchor: sampleGroups[0]!.anchor,
            comments: [...sampleGroups[0]!.comments],
          },
        ]}
        attachments={[]}
        onPreviewAttachment={vi.fn()}
      />,
    );
    expect(html).toContain('landing.html');
    expect(html).toContain('Start');
    expect(html).toContain('title="&lt;button&gt; #hero-cta"');
    expect(html).toContain('左对齐到标题');
    expect(html).not.toContain('#1');
  });
});
