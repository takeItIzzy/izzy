import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ArtifactCanvasLayout, ArtifactMeta } from '@izzy/shared';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ArtifactCanvasCard } from '../ArtifactCanvasCard';
import { ArtifactInfiniteCanvas } from '../ArtifactInfiniteCanvas';

const SAMPLE_ARTIFACT: ArtifactMeta = {
  id: 'art_1',
  workspaceId: 'ws_1',
  sessionId: 'ses_1',
  turnId: 'turn_1',
  kind: 'markdown',
  title: 'notes.md',
  sourcePath: 'notes.md',
  mimeType: 'text/markdown',
  sizeBytes: 120,
  latestVersionId: 'ver_1',
  rawUrl: '/api/artifacts/art_1/raw',
  createdAt: 100,
  updatedAt: 200,
};

const SAMPLE_LAYOUT: ArtifactCanvasLayout = {
  x: 0,
  y: 0,
  width: 264,
  height: 312,
  zIndex: 1,
};

function noop() {}

function renderCard(readOnly: boolean): string {
  return renderToStaticMarkup(
    <ArtifactCanvasCard
      artifact={SAMPLE_ARTIFACT}
      layout={SAMPLE_LAYOUT}
      zoomRef={{ current: 1 }}
      isVisible={false}
      readOnly={readOnly}
      animateLayout={false}
      isInteracting={false}
      onOpen={noop}
      onDragStart={noop}
      onDragMove={noop}
      onDragEnd={noop}
      onDragCancel={noop}
      onResizeStart={noop}
      onResizeMove={noop}
      onResizeEnd={noop}
      onResizeCancel={noop}
    />,
  );
}

describe('ArtifactCanvasCard corner resize handle', () => {
  it('renders an inverse-scaled 6px round-capped corner handle when editable', () => {
    const html = renderCard(false);

    expect(html).toContain('data-artifact-resize-anchor="corner"');
    expect(html).toContain('scale:calc(1 / var(--canvas-zoom, 1))');
    expect(html).toContain('data-artifact-resize-handle="corner"');
    expect(html).toContain('aria-label="调整卡片大小"');
    expect(html).toContain('data-artifact-resize-arc="corner"');
    expect(html).toContain('border-[6px] border-primary');
    expect(html).toContain('clip-path:polygon(');
    expect(html).toContain('data-artifact-resize-cap="start"');
    expect(html).toContain('data-artifact-resize-cap="end"');
    expect(html.match(/size-\[6px\] rounded-full bg-primary/g)).toHaveLength(2);
  });

  it('omits the resize handle when readOnly is true', () => {
    const html = renderCard(true);

    expect(html).not.toContain('data-artifact-resize-anchor="corner"');
    expect(html).not.toContain('data-artifact-resize-handle="corner"');
    expect(html).not.toContain('aria-label="调整卡片大小"');
  });

  it('sets --canvas-zoom on the ArtifactInfiniteCanvas stage container', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactInfiniteCanvas
          workspaceId="ws_1"
          artifacts={[SAMPLE_ARTIFACT]}
          resolvedLayouts={{ [SAMPLE_ARTIFACT.id]: SAMPLE_LAYOUT }}
          readOnly={false}
          onOpenArtifact={noop}
          onCommitLayoutUpdates={noop}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('--canvas-zoom:1');
    expect(html).not.toContain('will-change-transform');
  });

  it('attaches tooltip and context menu triggers when displayPath and onRevealInFinder are supplied without breaking card rendering', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <ArtifactCanvasCard
          artifact={SAMPLE_ARTIFACT}
          layout={SAMPLE_LAYOUT}
          zoomRef={{ current: 1 }}
          isVisible={false}
          readOnly={false}
          animateLayout={false}
          isInteracting={false}
          displayPath="/izzy/worktrees/ws_1/notes.md"
          onRevealInFinder={noop}
          onOpen={noop}
          onDragStart={noop}
          onDragMove={noop}
          onDragEnd={noop}
          onDragCancel={noop}
          onResizeStart={noop}
          onResizeMove={noop}
          onResizeEnd={noop}
          onResizeCancel={noop}
        />
      </TooltipProvider>,
    );
    expect(html).toContain('data-slot="context-menu-trigger"');
    expect(html).toContain('data-slot="tooltip-trigger"');
    expect(html).toContain('notes.md');
  });
});
