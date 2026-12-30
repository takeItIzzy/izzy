import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MobileBottomSheet } from '../MobileBottomSheet';

describe('MobileBottomSheet', () => {
  it('keeps open settled dialog free of transform/filter/backdrop-blur above the scroll container', () => {
    const html = renderToStaticMarkup(
      <MobileBottomSheet open title="测试弹层" onClose={vi.fn()}>
        <div data-sheet-body="true">content</div>
      </MobileBottomSheet>,
    );

    const dialogOpenTag = html.match(/<section[^>]*role="dialog"[^>]*>/)?.[0] ?? '';
    expect(dialogOpenTag).not.toBe('');
    expect(dialogOpenTag).toContain('data-sheet-state="open"');
    expect(dialogOpenTag).not.toContain('transform:');
    expect(dialogOpenTag).not.toContain('filter');
    expect(dialogOpenTag).not.toContain('backdrop-blur');

    const presentationOpenTag = html.match(/<div[^>]*role="presentation"[^>]*>/)?.[0] ?? '';
    expect(presentationOpenTag).not.toContain('backdrop-blur');
    expect(html).toContain('data-sheet-scrim="true"');
    expect(html).toContain('data-sheet-backdrop-surface="true"');
    expect(html).toContain('data-sheet-body="true"');

    const surfaceIdx = html.indexOf('data-sheet-backdrop-surface="true"');
    const scrollIdx = html.indexOf('overflow-y-auto overscroll-y-contain');
    expect(surfaceIdx).toBeGreaterThan(-1);
    expect(scrollIdx).toBeGreaterThan(surfaceIdx);
    const surfaceTag = html.match(/<div[^>]*data-sheet-backdrop-surface="true"[^>]*>/)?.[0] ?? '';
    expect(surfaceTag).toContain('backdrop-blur-2xl');
    expect(surfaceTag).toContain('pointer-events-none');
  });
});
