import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { LocalFileContextMenu, LocalFileTrigger, LocalPathTooltip } from '../LocalFileTrigger';

describe('LocalFileTrigger primitives', () => {
  it('short-circuits without extra trigger attributes when disabled or metadata is absent', () => {
    const html = renderToStaticMarkup(
      <LocalPathTooltip disabled={false}>
        <LocalFileContextMenu>
          <a href="docs/spec.md">spec</a>
        </LocalFileContextMenu>
      </LocalPathTooltip>,
    );
    expect(html).toBe('<a href="docs/spec.md">spec</a>');

    const suppressed = renderToStaticMarkup(
      <LocalFileTrigger displayPath="/ws/docs/spec.md" onRevealInFinder={() => {}} disabled>
        <a href="docs/spec.md">spec</a>
      </LocalFileTrigger>,
    );
    expect(suppressed).toBe('<a href="docs/spec.md">spec</a>');
  });

  it('attaches tooltip trigger attributes when only displayPath is provided', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <LocalPathTooltip displayPath="/ws/docs/spec.md" statusHint="原文件已归档，仅保留产物快照">
          <a href="docs/spec.md">Spec Doc</a>
        </LocalPathTooltip>
      </TooltipProvider>,
    );

    expect(html).toContain('href="docs/spec.md"');
    expect(html).toContain('data-slot="tooltip-trigger"');
    expect(html.replace(/<[^>]+>/g, '')).toBe('Spec Doc');
  });

  it('attaches stacked tooltip and context-menu triggers cleanly onto a single element without inserting text nodes', () => {
    const html = renderToStaticMarkup(
      <TooltipProvider>
        <LocalFileTrigger
          displayPath="/ws/docs/spec.md"
          statusHint="原文件已归档，仅保留产物快照"
          onRevealInFinder={() => {}}
        >
          <a href="docs/spec.md">Spec Doc</a>
        </LocalFileTrigger>
      </TooltipProvider>,
    );

    expect(html).toContain('href="docs/spec.md"');
    expect(html).toContain('data-slot="context-menu-trigger"');
    expect(html).toContain('data-state="closed"');
    // Plain text inside anchor remains untouched for annotation offset stability
    const textContent = html.replace(/<[^>]+>/g, '');
    expect(textContent).toBe('Spec Doc');
  });
});
