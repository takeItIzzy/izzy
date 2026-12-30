import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { StackedDrawerStage, shouldCloseStackedOnEscape } from '../StackedDrawerStage';

describe('StackedDrawerStage', () => {
  it('marks the sheet layer inert when closed and leaves base interactive', () => {
    const html = renderToStaticMarkup(
      <StackedDrawerStage
        base={<div>Base</div>}
        stacked={<div>Sheet</div>}
        stackedOpen={false}
        onCloseStacked={() => {}}
      />,
    );

    expect(html).toMatch(/data-stacked-layer="base"(?![^>]*\binert(?:="")?\b)/);
    expect(html).toMatch(/inert=""[^>]*data-stacked-layer="sheet"/);
    expect(html).not.toContain('will-change-transform');
    expect(html).toContain('translate-x-[calc(100%+16px)]');
  });

  it('marks the base layer inert when stacked sheet is open', () => {
    const html = renderToStaticMarkup(
      <StackedDrawerStage
        base={<div>Base</div>}
        stacked={<div>Sheet</div>}
        stackedOpen
        onCloseStacked={() => {}}
      />,
    );

    expect(html).toMatch(/inert=""[^>]*data-stacked-layer="base"/);
    expect(html).toMatch(/data-stacked-layer="sheet"(?![^>]*\binert(?:="")?\b)/);
    expect(html).not.toContain('will-change-transform');
    expect(html).not.toContain('translate-x-0');
    expect(html).not.toContain('translate-x-[calc(100%+16px)]');
  });

  it('closes on Escape only when no top-layer overlay is open and event was not prevented', () => {
    const emptyDoc = { querySelector: () => null };
    const openDialogDoc = {
      querySelector: (selector: string) =>
        selector.includes('[role="dialog"][data-state="open"]') ? ({} as Element) : null,
    };

    expect(shouldCloseStackedOnEscape({ key: 'Escape', defaultPrevented: false }, emptyDoc)).toBe(
      true,
    );
    expect(shouldCloseStackedOnEscape({ key: 'Enter', defaultPrevented: false }, emptyDoc)).toBe(
      false,
    );
    expect(shouldCloseStackedOnEscape({ key: 'Escape', defaultPrevented: true }, emptyDoc)).toBe(
      false,
    );
    expect(
      shouldCloseStackedOnEscape({ key: 'Escape', defaultPrevented: false }, openDialogDoc),
    ).toBe(false);
    expect(
      shouldCloseStackedOnEscape({ key: 'Escape', defaultPrevented: false }, emptyDoc, false),
    ).toBe(false);
  });
});
