import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactMeta } from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ArtifactStackedPreviewSheet } from '../ArtifactStackedPreviewSheet';

function makeArtifact(id: string, title: string): ArtifactMeta {
  return {
    id,
    workspaceId: 'ws_1',
    sessionId: 'ses_1',
    turnId: 'turn_1',
    kind: 'markdown',
    title,
    sourcePath: `${title}`,
    mimeType: 'text/markdown',
    sizeBytes: 120,
    latestVersionId: `ver_${id}`,
    rawUrl: `/api/artifacts/${id}/raw`,
    createdAt: 100,
    updatedAt: 200,
  };
}

function renderSheet(props: {
  artifact: ArtifactMeta;
  orderedArtifacts: readonly ArtifactMeta[];
  backLabel: string;
  subtitle?: string;
  isActive?: boolean;
}): string {
  return renderToStaticMarkup(
    <TooltipProvider>
      <ArtifactStackedPreviewSheet
        {...props}
        onSelectArtifact={() => {}}
        onBack={() => {}}
        onJumpSession={() => {}}
      />
    </TooltipProvider>,
  );
}

function isButtonDisabled(html: string, ariaLabel: string): boolean {
  const match = html.match(new RegExp(`<button[^>]*aria-label="${ariaLabel}"[^>]*>`));
  expect(match, `expected button with aria-label="${ariaLabel}"`).not.toBeNull();
  return match![0].includes('disabled=""');
}

describe('ArtifactStackedPreviewSheet', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const first = makeArtifact('a1', 'first.md');
  const middle = makeArtifact('a2', 'middle.md');
  const last = makeArtifact('a3', 'last.md');
  const all = [first, middle, last];

  it('renders unified 48px header with custom backLabel, title, and optional subtitle', () => {
    const withSubtitle = renderSheet({
      artifact: middle,
      orderedArtifacts: all,
      backLabel: '返回任务详情',
      subtitle: 'Workspace Alpha',
    });

    expect(withSubtitle).toContain('h-12');
    expect(withSubtitle).toContain('aria-label="返回任务详情"');
    expect(withSubtitle).toContain('middle.md');
    expect(withSubtitle).toContain('desktop-no-drag');
    expect(withSubtitle).toContain('data-slot="tooltip-trigger"');
    expect(withSubtitle).toContain('Workspace Alpha');

    const withoutSubtitle = renderSheet({
      artifact: middle,
      orderedArtifacts: all,
      backLabel: '返回画布',
    });

    expect(withoutSubtitle).toContain('aria-label="返回画布"');
    expect(withoutSubtitle).not.toContain('Workspace Alpha');
  });

  it('sets prev/next disabled states accurately across first, middle, last, and single-item lists', () => {
    const firstHtml = renderSheet({
      artifact: first,
      orderedArtifacts: all,
      backLabel: '返回画布',
    });
    expect(isButtonDisabled(firstHtml, '上一个')).toBe(true);
    expect(isButtonDisabled(firstHtml, '下一个')).toBe(false);

    const middleHtml = renderSheet({
      artifact: middle,
      orderedArtifacts: all,
      backLabel: '返回画布',
    });
    expect(isButtonDisabled(middleHtml, '上一个')).toBe(false);
    expect(isButtonDisabled(middleHtml, '下一个')).toBe(false);

    const lastHtml = renderSheet({
      artifact: last,
      orderedArtifacts: all,
      backLabel: '返回画布',
    });
    expect(isButtonDisabled(lastHtml, '上一个')).toBe(false);
    expect(isButtonDisabled(lastHtml, '下一个')).toBe(true);

    const singleHtml = renderSheet({
      artifact: first,
      orderedArtifacts: [first],
      backLabel: '返回工作流详情',
    });
    expect(isButtonDisabled(singleHtml, '上一个')).toBe(true);
    expect(isButtonDisabled(singleHtml, '下一个')).toBe(true);
  });

  it('toggles video autoPlay based on isActive visibility on local Electron and stays idle remotely', () => {
    const videoArtifact: ArtifactMeta = {
      ...makeArtifact('v1', 'demo.mp4'),
      kind: 'video',
      mimeType: 'video/mp4',
    };

    vi.stubGlobal('window', { izzyDesktop: {} });
    const activeHtml = renderSheet({
      artifact: videoArtifact,
      orderedArtifacts: [videoArtifact],
      backLabel: '返回画布',
      isActive: true,
    });
    expect(activeHtml).toContain('autoPlay=""');
    expect(activeHtml).toContain('preload="auto"');

    const inactiveHtml = renderSheet({
      artifact: videoArtifact,
      orderedArtifacts: [videoArtifact],
      backLabel: '返回画布',
      isActive: false,
    });
    expect(inactiveHtml).not.toContain('autoPlay');
    expect(inactiveHtml).toContain('preload="metadata"');

    vi.stubGlobal('window', { innerWidth: 1440, devicePixelRatio: 2 });
    const remoteActiveHtml = renderSheet({
      artifact: videoArtifact,
      orderedArtifacts: [videoArtifact],
      backLabel: '返回画布',
      isActive: true,
    });
    expect(remoteActiveHtml).not.toContain('autoPlay');
    expect(remoteActiveHtml).toContain('preload="none"');
    expect(remoteActiveHtml).toContain('data-player-quality="preview"');
  });

  it('renders markdown, image, and video previews without outer cards and with viewport-adaptive media sizing', () => {
    const mdHtml = renderSheet({
      artifact: first,
      orderedArtifacts: all,
      backLabel: '返回画布',
    });
    expect(mdHtml).not.toContain('rounded-2xl border border-border bg-card');
    expect(mdHtml).not.toContain('shadow-card');
    expect(mdHtml).toContain('overflow-y-auto overscroll-contain px-5 py-4');

    const imageArtifact: ArtifactMeta = {
      ...makeArtifact('i1', 'poster.png'),
      kind: 'image',
      mimeType: 'image/png',
    };
    const imageHtml = renderSheet({
      artifact: imageArtifact,
      orderedArtifacts: [imageArtifact],
      backLabel: '返回画布',
    });
    expect(imageHtml).toContain(
      'flex min-h-0 flex-1 items-center justify-center overflow-clip p-4',
    );
    expect(imageHtml).toContain('max-h-full');
    expect(imageHtml).toContain('max-w-full');
    expect(imageHtml).not.toContain('max-h-[540px]');
    expect(imageHtml).not.toContain('rounded-xl border border-border');
    expect(imageHtml).not.toContain('shadow-card');

    const videoArtifact: ArtifactMeta = {
      ...makeArtifact('v1', 'demo.mp4'),
      kind: 'video',
      mimeType: 'video/mp4',
    };
    const videoHtml = renderSheet({
      artifact: videoArtifact,
      orderedArtifacts: [videoArtifact],
      backLabel: '返回画布',
    });
    expect(videoHtml).toContain('flex min-h-0 flex-1 items-center justify-center overflow-clip');
    expect(videoHtml).toContain('data-video-stage="true"');
    expect(videoHtml).toContain('max-h-full');
    expect(videoHtml).toContain('max-w-full');
    expect(videoHtml).not.toContain('max-h-[520px]');
    expect(videoHtml).toContain('rounded-xl border border-border shadow-card');
  });
});
