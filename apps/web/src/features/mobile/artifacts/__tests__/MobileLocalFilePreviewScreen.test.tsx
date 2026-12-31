import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta, LocalFilePreviewDescriptor } from '@izzy/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const captured = vi.hoisted(() => ({
  markdownMediaAdapter: undefined as
    | {
        openActionVariant?: 'drawer' | 'preview';
        onOpenArtifact?: (artifactId: string) => void;
        onOpenLocalTarget?: (rawTarget: string) => void;
      }
    | undefined,
  externalUrls: [] as string[],
  buttons: [] as Array<{ text: string; onClick?: () => void }>,
}));

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mock = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mock };
});

vi.mock('@/api/desktopBridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api/desktopBridge')>();
  return { ...actual, openExternalUrl: (url: string) => captured.externalUrls.push(url) };
});

vi.mock('@/components/patterns/MarkdownProse', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/patterns/MarkdownProse')>();
  return {
    ...actual,
    MarkdownProse: (props: ComponentProps<typeof actual.MarkdownProse>) => {
      captured.markdownMediaAdapter = props.mediaAdapter;
      return <actual.MarkdownProse {...props} />;
    },
  };
});

vi.mock('@/components/ui/button', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/ui/button')>();
  return {
    ...actual,
    Button: (props: ComponentProps<typeof actual.Button>) => {
      const text =
        typeof props.children === 'string'
          ? props.children
          : Array.isArray(props.children)
            ? props.children
                .map((c) => (typeof c === 'object' && c && 'props' in c ? c.props.children : c))
                .join('')
            : '';
      captured.buttons.push({
        text,
        onClick: props.onClick ? () => (props.onClick as () => void)() : undefined,
      });
      return <actual.Button {...props} />;
    },
  };
});

import { daemonClient } from '@/api/daemonClient';
import { TooltipProvider } from '@/components/ui/tooltip';
import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import {
  loadLocalFilePreviewContent,
  MobileLocalFilePreviewScreen,
} from '../MobileLocalFilePreviewScreen';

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

const IMG_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'image',
  title: 'hero.png',
  filePath: '/repo/out/hero.png',
  mimeType: 'image/png',
  sizeBytes: 2_097_152,
  rawUrl: '/api/local-preview/lp_img/raw',
};

const VIDEO_PREVIEW: LocalFilePreviewDescriptor = {
  kind: 'video',
  title: 'demo.mp4',
  filePath: '/repo/out/demo.mp4',
  mimeType: 'video/mp4',
  sizeBytes: 12_582_912,
  rawUrl: '/api/local-preview/lp_vid/raw',
};

const LINKED_ART: ArtifactMeta = {
  id: 'art_linked',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  kind: 'markdown',
  title: 'spec.md',
  sourcePath: 'spec.md',
  mimeType: 'text/markdown',
  sizeBytes: 256,
  rawUrl: '/api/artifacts/art_linked/raw',
  createdAt: 1,
  updatedAt: 2,
};

describe('MobileLocalFilePreviewScreen', () => {
  const initialState = useWorkbenchStore.getState();

  beforeEach(() => {
    captured.markdownMediaAdapter = undefined;
    captured.externalUrls.length = 0;
    captured.buttons.length = 0;
    useWorkbenchStore.setState({
      artifactsById: { art_linked: LINKED_ART },
      artifactIdsByWorkspace: { ws_1: ['art_linked'] },
      mediaCapabilities: { imageWebp: true, videoPoster: true, videoPreview: true },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useWorkbenchStore.setState(initialState, true);
  });

  it('renders ready markdown without annotation attrs and routes nested artifact links through MobileNavigationProvider', () => {
    const onOpenArtifactPreview = vi.fn();
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_1'}
          onOpenArtifactPreview={onOpenArtifactPreview}
          onOpenLocalFilePreview={vi.fn()}
          onOpenWorkspace={vi.fn()}
          onOpenWorkflowRun={vi.fn()}
          onOpenWorkflowTemplate={vi.fn()}
          onOpenButler={vi.fn()}
          onOpenBrowser={vi.fn()}
          onOpenTask={vi.fn()}
        >
          <MobileLocalFilePreviewScreen
            workspaceId="ws_1"
            preview={MD_PREVIEW}
            status="ready"
            content={'# 概览\n\n本地只读文档预览。'}
            onBack={vi.fn()}
          />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );

    expect(html).toContain('aria-label="返回"');
    expect(html).toContain('design-notes.md');
    expect(html).toContain('2.0 KB');
    expect(html).toContain('data-local-preview-state="ready"');
    expect(html).toContain('本地只读文档预览。');
    expect(html).not.toContain('data-annotatable');
    expect(html).not.toContain('在 Safari 中打开');
    expect(captured.markdownMediaAdapter?.openActionVariant).toBe('preview');
    captured.markdownMediaAdapter?.onOpenArtifact?.('art_linked');
    expect(onOpenArtifactPreview).toHaveBeenCalledWith('ws_1', 'art_linked');
  });

  it('defaults markdown preview with contentUrl to loading state and handles HTML Safari action', () => {
    const loadingHtml = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={MD_PREVIEW} onBack={vi.fn()} />,
    );
    expect(loadingHtml).toContain('data-local-preview-state="loading"');
    expect(loadingHtml).toContain('role="status"');
    expect(loadingHtml).toContain('aria-label="正在加载预览"');

    vi.stubGlobal('window', { location: { origin: 'http://localhost:5173' } });
    const html = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={HTML_PREVIEW} onBack={vi.fn()} />,
    );
    expect(html).toContain('report.html');
    expect(html).toContain('4.0 KB');
    expect(html).toContain('在 Safari 中打开');
    expect(html).toContain('<iframe');
    expect(html).toContain('src="/preview/local/tok/lp_html/report.html"');
    captured.buttons.find((b) => b.text.includes('在 Safari 中打开'))?.onClick?.();
    expect(captured.externalUrls).toEqual([
      'http://localhost:5173/preview/local/tok/lp_html/report.html',
    ]);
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
    expect(html).toContain('预览已失效，请重新打开');
    expect(html).not.toContain('在 Safari 中打开');
    expect(html).not.toContain('<iframe');
  });

  it('applies remote WebP and video delivery parameters and raw URLs on Electron', () => {
    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2 });
    const remoteImgHtml = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={IMG_PREVIEW} onBack={vi.fn()} />,
    );
    expect(remoteImgHtml).toContain('src="/api/local-preview/lp_img/raw?w=1080&amp;fmt=webp"');
    expect(remoteImgHtml).toContain('data-original-image-button="true"');

    const remoteVideoHtml = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={VIDEO_PREVIEW} onBack={vi.fn()} />,
    );
    expect(remoteVideoHtml).toContain('data-media-video-player="true"');
    expect(remoteVideoHtml).toContain('data-player-quality="preview"');
    expect(remoteVideoHtml).toContain('preload="none"');
    expect(remoteVideoHtml).toContain('src="/api/local-preview/lp_vid/poster?w=480&amp;fmt=webp"');

    vi.stubGlobal('window', { innerWidth: 390, devicePixelRatio: 2, izzyDesktop: {} });
    const localImgHtml = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={IMG_PREVIEW} onBack={vi.fn()} />,
    );
    expect(localImgHtml).toContain('src="/api/local-preview/lp_img/raw"');
    expect(localImgHtml).not.toContain('fmt=webp');
    expect(localImgHtml).not.toContain('data-original-image-button="true"');

    const localVideoHtml = renderToStaticMarkup(
      <MobileLocalFilePreviewScreen workspaceId="ws_1" preview={VIDEO_PREVIEW} onBack={vi.fn()} />,
    );
    expect(localVideoHtml).toContain('data-player-quality="original"');
  });

  it('handles loadLocalFilePreviewContent success, expired-grant error, and cancellation race', async () => {
    const reqSpy = vi
      .spyOn(daemonClient, 'requestJson')
      .mockResolvedValueOnce({
        content: '# Loaded',
        mimeType: 'text/markdown',
        sizeBytes: 8,
        updatedAt: 1,
      })
      .mockRejectedValueOnce(new Error('403 grant expired'))
      .mockResolvedValueOnce({
        content: '# Stale',
        mimeType: 'text/markdown',
        sizeBytes: 7,
        updatedAt: 2,
      });

    expect(
      await loadLocalFilePreviewContent('/api/local-preview/lp_1/content', () => false),
    ).toEqual({
      url: '/api/local-preview/lp_1/content',
      status: 'ready',
      content: '# Loaded',
    });
    expect(
      await loadLocalFilePreviewContent('/api/local-preview/lp_2/content', () => false),
    ).toEqual({
      url: '/api/local-preview/lp_2/content',
      status: 'error',
      message: '预览已失效，请重新打开',
    });
    expect(
      await loadLocalFilePreviewContent('/api/local-preview/lp_3/content', () => true),
    ).toBeNull();
    expect(reqSpy).toHaveBeenCalledTimes(3);
  });
});
