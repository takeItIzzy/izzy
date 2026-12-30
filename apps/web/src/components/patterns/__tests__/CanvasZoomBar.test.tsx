import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { CanvasZoomBar } from '../CanvasZoomBar';

describe('CanvasZoomBar', () => {
  it('renders bottom-right docked pill with tabular percentage and accessible zoom controls', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <CanvasZoomBar zoom={0.88} onZoomOut={() => {}} onZoomIn={() => {}} onFitView={() => {}} />
      </TooltipProvider>,
    );

    expect(html).toContain('data-canvas-zoom-bar');
    expect(html).toContain('right-3 bottom-3');
    expect(html).toContain('tabular-nums');
    expect(html).toContain('88%');
    expect(html).toContain('aria-label="缩小"');
    expect(html).toContain('aria-label="适应画布"');
    expect(html).toContain('aria-label="放大"');
    expect(html).not.toContain('w-px bg-border');
  });

  it('disables the fit button when canFit is false and renders divider with trailing slot', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <CanvasZoomBar
          zoom={1}
          canFit={false}
          onZoomOut={() => {}}
          onZoomIn={() => {}}
          onFitView={() => {}}
          trailing={<span data-testid="extra-action">tidy</span>}
        />
      </TooltipProvider>,
    );

    expect(html).toContain('disabled=""');
    expect(html).toContain('w-px bg-border');
    expect(html).toContain('data-testid="extra-action"');
  });
});
