import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SwipeRevealGroup, SwipeRevealRow } from '../SwipeRevealRow';

describe('SwipeRevealRow', () => {
  it('renders native CSS scroll-snap swipe markup with initially hidden action panel', () => {
    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <SwipeRevealRow
          id="ws_1"
          actionsLabel="工作区操作"
          renderActions={({ revealed }) => (
            <span data-action="archive" tabIndex={revealed ? 0 : -1}>
              归档
            </span>
          )}
        >
          <span>工作区标题</span>
        </SwipeRevealRow>
      </SwipeRevealGroup>,
    );

    const outerTag = html.match(/<div[^>]*data-swipe-reveal-row="ws_1"[^>]*>/)?.[0] ?? '';
    expect(outerTag).toContain('data-swipe-revealed="false"');
    expect(outerTag).toContain('grid-cols-[100%_max-content]');
    expect(outerTag).toContain('overflow-x-auto');
    expect(outerTag).toContain('overflow-y-hidden');
    expect(outerTag).toContain('[scroll-snap-type:x_mandatory]');
    expect(outerTag).toContain('overscroll-x-none');
    expect(outerTag).toContain('overscroll-y-auto');
    expect(outerTag).toContain('supports-[overscroll-behavior:chain]:[overscroll-behavior:chain]');
    expect(outerTag).toContain('[scrollbar-width:none]');
    expect(html).not.toContain('data-swipe-overscroll-backdrop');

    expect(html).toContain('[scroll-snap-align:start]');

    const panelTag =
      html.match(/<div[^>]*role="group"[^>]*aria-label="工作区操作"[^>]*>/)?.[0] ?? '';
    expect(panelTag).toContain('[scroll-snap-align:end]');
    expect(panelTag).toContain('aria-hidden="true"');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('归档');
  });

  it('renders right-edge overscroll backdrop only when overscrollBackdropClassName is provided', () => {
    const html = renderToStaticMarkup(
      <SwipeRevealGroup>
        <SwipeRevealRow
          id="ws_2"
          actionsLabel="工作区操作"
          overscrollBackdropClassName="bg-destructive-soft"
          renderActions={({ revealed }) => (
            <span data-action="archive" tabIndex={revealed ? 0 : -1}>
              归档
            </span>
          )}
        >
          <span>工作区标题</span>
        </SwipeRevealRow>
      </SwipeRevealGroup>,
    );

    const backdropTag = html.match(/<div[^>]*data-swipe-overscroll-backdrop=""[^>]*>/)?.[0] ?? '';
    expect(backdropTag).toContain('aria-hidden="true"');
    expect(backdropTag).toContain('bg-destructive-soft');
    expect(backdropTag).toContain('origin-right');
  });
});
