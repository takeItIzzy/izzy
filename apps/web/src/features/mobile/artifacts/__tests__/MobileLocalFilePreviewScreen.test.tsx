import { renderToStaticMarkup } from 'react-dom/server';
import type { LocalFilePreviewDescriptor } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { MobileLocalFilePreviewScreen } from '../MobileLocalFilePreviewScreen';

const MD_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'markdown',
  title: 'design-notes.md',
  filePath: '/repo/docs/design-notes.md',
  mimeType: 'text/markdown; charset=utf-8',
  sizeBytes: 2048,
  rawUrl: '/api/local-preview/lp_md/raw',
  contentUrl: '/api/local-preview/lp_md/content',
};

const HTML_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'html',
  title: 'report.html',
  filePath: '/repo/out/report.html',
  mimeType: 'text/html; charset=utf-8',
  sizeBytes: 4096,
  rawUrl: '/api/local-preview/lp_html/raw',
  previewUrl: '/preview/local/tok/lp_html/report.html',
};

describe('MobileLocalFilePreviewScreen UI shell', () => {
  it('renders ready markdown preview without annotation attributes', () => {
    const html = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen
        workspaceId="ws_1"
        preview={MD_PREVIEW}
        status="ready"
        content={'# 概览\n\n本地只读文档预览。'}
        onBack={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="返回"');
    expect(html).toContain('design-notes.md');
    expect(html).toContain('2.0 KB');
    expect(html).toContain('data-local-preview-state="ready"');
    expect(html).toContain('本地只读文档预览。');
    expect(html).not.toContain('data-annotatable');
    expect(html).not.toContain('在 Safari 中打开');
  });

  it('renders HTML sub-header action and iframe in ready state', () => {
    const html = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen
        workspaceId="ws_1"
        preview={HTML_PREVIEW}
        status="ready"
        onBack={vi.fn()}
        onOpenHtmlInSafari={vi.fn()}
      />,
    );

    expect(html).toContain('report.html');
    expect(html).toContain('4.0 KB');
    expect(html).toContain('在 Safari 中打开');
    expect(html).toContain('<iframe');
    expect(html).toContain('src="/preview/local/tok/lp_html/report.html"');
  });

  it('renders accessible loading skeleton state', () => {
    const html = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen
        workspaceId="ws_1"
        preview={MD_PREVIEW}
        status="loading"
        onBack={vi.fn()}
      />,
    );

    expect(html).toContain('data-local-preview-state="loading"');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="正在加载预览"');
    expect(html).not.toContain('data-local-preview-state="ready"');
  });

  it('renders error state with expired grant message and hides Safari sub-header', () => {
    const html = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen
        workspaceId="ws_1"
        preview={HTML_PREVIEW}
        status="error"
        onBack={vi.fn()}
      />,
    );

    expect(html).toContain('data-local-preview-state="error"');
    expect(html).toContain('report.html');
    expect(html).toContain('预览已失效，请重新打开');
    expect(html).toContain('返回');
    expect(html).not.toContain('在 Safari 中打开');
    expect(html).not.toContain('<iframe');
  });
});
