import { renderToStaticMarkup } from 'react-dom/server';
import type { ArtifactMeta } from '@izzy/shared';
import { describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { DesktopNavigationProvider } from '@/features/navigation/DesktopNavigationProvider';
import { MobileNavigationProvider } from '@/features/mobile/navigation/MobileNavigationProvider';
import { useWorkspaceMediaAdapter } from '../useWorkspaceMediaAdapter';
import { InlineArtifactCard } from '../InlineArtifactCard';

const MD_ARTIFACT: ArtifactMeta = {
  id: 'art_md_cmp',
  workspaceId: 'ws_cmp',
  sessionId: 'ses_cmp',
  kind: 'markdown',
  title: 'summary.md',
  mimeType: 'text/markdown',
  sizeBytes: 1024,
  rawUrl: '/api/artifacts/art_md_cmp/raw',
  createdAt: 1,
  updatedAt: 2,
};

const IMG_ARTIFACT: ArtifactMeta = {
  ...MD_ARTIFACT,
  id: 'art_img_cmp',
  kind: 'image',
  title: 'preview.png',
  mimeType: 'image/png',
  rawUrl: '/api/artifacts/art_img_cmp/raw',
};

function AdapterProbe({
  onResult,
}: {
  readonly onResult: (variant: 'drawer' | 'preview' | undefined) => void;
}) {
  const adapter = useWorkspaceMediaAdapter({ workspaceId: 'ws_cmp' });
  onResult(adapter.openActionVariant);
  return null;
}

describe('desktop vs mobile preview button and icon comparison', () => {
  it('renders PanelRight / icon-xs / 在右侧预览 under DesktopNavigationProvider and ChevronRight / icon-sm / 打开预览 under MobileNavigationProvider', () => {
    let desktopVariant: 'drawer' | 'preview' | undefined;
    let mobileVariant: 'drawer' | 'preview' | undefined;

    const desktopHtml = renderToStaticMarkup(
      <TooltipProvider>
        <DesktopNavigationProvider>
          <AdapterProbe onResult={(v) => (desktopVariant = v)} />
          <InlineArtifactCard artifact={MD_ARTIFACT} />
          <InlineArtifactCard artifact={IMG_ARTIFACT} />
        </DesktopNavigationProvider>
      </TooltipProvider>,
    );

    const mobileHtml = renderToStaticMarkup(
      <TooltipProvider>
        <MobileNavigationProvider
          getTopWorkspaceId={() => 'ws_cmp'}
          onOpenArtifactPreview={vi.fn()}
          onOpenLocalFilePreview={vi.fn()}
          onOpenWorkspace={vi.fn()}
          onOpenWorkflowRun={vi.fn()}
          onOpenWorkflowTemplate={vi.fn()}
          onOpenButler={vi.fn()}
          onOpenBrowser={vi.fn()}
          onOpenTask={vi.fn()}
        >
          <AdapterProbe onResult={(v) => (mobileVariant = v)} />
          <InlineArtifactCard artifact={MD_ARTIFACT} />
          <InlineArtifactCard artifact={IMG_ARTIFACT} />
        </MobileNavigationProvider>
      </TooltipProvider>,
    );

    expect(desktopVariant).toBe('drawer');
    expect(desktopHtml).toContain('lucide-panel-right');
    expect(desktopHtml).toContain('aria-label="在右侧预览"');
    expect(desktopHtml).toContain('data-size="icon-xs"');
    expect(desktopHtml).not.toContain('aria-label="打开预览"');

    expect(mobileVariant).toBe('preview');
    expect(mobileHtml).toContain('lucide-chevron-right');
    expect(mobileHtml).toContain('aria-label="打开预览"');
    expect(mobileHtml).toContain('data-size="icon-sm"');
    expect(mobileHtml).toContain('touch-manipulation');
    expect(mobileHtml).not.toContain('lucide-panel-right');
  });
});
