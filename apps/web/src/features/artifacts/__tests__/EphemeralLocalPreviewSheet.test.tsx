import type { LocalFilePreviewDescriptor } from '@izzy/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { formatResolvedAssetUrl, type ResolveAssetUrlOptions } from '@/lib/mediaDelivery';
import { EphemeralLocalPreviewSheet } from '../EphemeralLocalPreviewSheet';

vi.mock('@/api/daemonClient', () => ({
  daemonClient: {
    resolveAssetUrl: (u: string, opts?: ResolveAssetUrlOptions) =>
      formatResolvedAssetUrl('http://127.0.0.1:41931', 't', u, opts),
    requestJson: vi.fn(() =>
      Promise.resolve({ content: '# Hi', mimeType: 'text/markdown', sizeBytes: 4, updatedAt: 1 }),
    ),
    getArtifactMediaMeta: vi.fn(),
  },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('EphemeralLocalPreviewSheet', () => {
  it('renders ephemeral HTML preview header without Prev/Next canvas buttons or origin-session jump bar', () => {
    const preview: LocalFilePreviewDescriptor = {
      kind: 'html',
      title: 'ADE.html',
      filePath: '/Users/dev/demo-project/deliveries/ADE.html',
      mimeType: 'text/html; charset=utf-8',
      sizeBytes: 1024,
      rawUrl: '/api/local-preview/lp_1/raw',
      contentUrl: '/api/local-preview/lp_1/content',
      previewUrl: '/preview/local/sig/lp_1/ADE.html',
    };

    const html = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={preview} onBack={vi.fn()} />
      </TooltipProvider>,
    );

    expect(html).toContain('ADE.html');
    expect(html).toContain('aria-label="返回画布"');
    expect(html).not.toContain('aria-label="上一个"');
    expect(html).not.toContain('aria-label="下一个"');
    expect(html).not.toContain('aria-label="定位到来源会话"');
  });

  it('renders ephemeral markdown, image, and video previews without outer cards and with viewport-adaptive media sizing', () => {
    const mdPreview: LocalFilePreviewDescriptor = {
      kind: 'markdown',
      title: 'notes.md',
      filePath: '/Users/dev/notes.md',
      mimeType: 'text/markdown; charset=utf-8',
      sizeBytes: 128,
      rawUrl: '/api/local-preview/lp_md/raw',
      contentUrl: '/api/local-preview/lp_md/content',
    };
    const mdHtml = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={mdPreview} onBack={vi.fn()} />
      </TooltipProvider>,
    );
    expect(mdHtml).not.toContain('rounded-2xl border border-border bg-card');
    expect(mdHtml).not.toContain('shadow-card');
    expect(mdHtml).toContain('overflow-y-auto overscroll-contain px-5 py-4');

    const imgPreview: LocalFilePreviewDescriptor = {
      kind: 'image',
      title: 'shot.png',
      filePath: '/Users/dev/shot.png',
      mimeType: 'image/png',
      sizeBytes: 2048,
      rawUrl: '/api/local-preview/lp_img/raw',
    };
    const imgHtml = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={imgPreview} onBack={vi.fn()} />
      </TooltipProvider>,
    );
    expect(imgHtml).toContain('flex min-h-0 flex-1 items-center justify-center overflow-clip p-4');
    expect(imgHtml).toContain('max-h-full');
    expect(imgHtml).toContain('max-w-full');
    expect(imgHtml).not.toContain('max-h-[540px]');
    expect(imgHtml).not.toContain('rounded-xl border border-border');
    expect(imgHtml).not.toContain('shadow-card');
    expect(imgHtml).toContain(
      'src="http://127.0.0.1:41931/api/local-preview/lp_img/raw?w=1600&amp;fmt=webp&amp;token=t"',
    );
    expect(imgHtml).toContain('原图 · 2.0 KB');

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2, izzyDesktop: {} });
    const localImgHtml = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={imgPreview} onBack={vi.fn()} />
      </TooltipProvider>,
    );
    expect(localImgHtml).toContain(
      'src="http://127.0.0.1:41931/api/local-preview/lp_img/raw?token=t"',
    );
    expect(localImgHtml).not.toContain('fmt=webp');
    expect(localImgHtml).not.toContain('data-original-image-button="true"');

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    const videoPreview: LocalFilePreviewDescriptor = {
      kind: 'video',
      title: 'clip.mp4',
      filePath: '/Users/dev/clip.mp4',
      mimeType: 'video/mp4',
      sizeBytes: 4096,
      rawUrl: '/api/local-preview/lp_vid/raw',
    };
    const videoHtml = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={videoPreview} onBack={vi.fn()} />
      </TooltipProvider>,
    );
    expect(videoHtml).toContain('flex min-h-0 flex-1 items-center justify-center overflow-clip');
    expect(videoHtml).toContain('data-video-stage="true"');
    expect(videoHtml).toContain('max-h-full');
    expect(videoHtml).toContain('max-w-full');
    expect(videoHtml).not.toContain('max-h-[520px]');
    expect(videoHtml).toContain('rounded-xl border border-border shadow-card');
    expect(videoHtml).toContain('data-player-quality="preview"');
    expect(videoHtml).toContain('preload="none"');
    expect(videoHtml).not.toContain('autoPlay');
    expect(videoHtml).toContain(
      'src="http://127.0.0.1:41931/api/local-preview/lp_vid/poster?w=480&amp;fmt=webp&amp;token=t"',
    );

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2, izzyDesktop: {} });
    const localVideoHtml = renderToStaticMarkup(
      <TooltipProvider>
        <EphemeralLocalPreviewSheet workspaceId="ws_1" preview={videoPreview} onBack={vi.fn()} />
      </TooltipProvider>,
    );
    expect(localVideoHtml).toContain('data-player-quality="original"');
    expect(localVideoHtml).toContain('autoPlay=""');
    expect(localVideoHtml).toContain('preload="auto"');
  });
});
