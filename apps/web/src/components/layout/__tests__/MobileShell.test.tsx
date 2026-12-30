import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MobileShell } from '../MobileShell';

function renderMobileShell(overrides: Partial<Parameters<typeof MobileShell>[0]> = {}) {
  return renderToStaticMarkup(
    <MobileShell
      desktopFrame={false}
      primary={<div data-primary="true">primary-content</div>}
      stackLayers={[
        { key: 'ws:1', content: <div>workspace-content</div> },
        { key: 'butler', content: <div>butler-content</div> },
      ]}
      onSwipeBack={vi.fn()}
      {...overrides}
    />,
  );
}

describe('MobileShell', () => {
  it('never renders custom JS edge-swipe strip on real mobile even when onSwipeBack is provided', () => {
    const html = renderMobileShell({ desktopFrame: false });

    expect(html).not.toContain('data-mobile-edge-swipe="true"');
  });

  it('renders custom JS edge-swipe strip only on the top active stack layer in desktopFrame preview mode', () => {
    const html = renderMobileShell({ desktopFrame: true });

    const matches = html.match(/data-mobile-edge-swipe="true"/g) ?? [];
    expect(matches).toHaveLength(1);

    const wsLayerMatch = html.match(
      /<div[^>]*data-stack-layer="ws:1"[^>]*>([\s\S]*?)<div[^>]*data-stack-layer="butler"/,
    );
    expect(wsLayerMatch).not.toBeNull();
    expect(wsLayerMatch![1]).not.toContain('data-mobile-edge-swipe="true"');

    const butlerLayerMatch = html.match(/<div[^>]*data-stack-layer="butler"[^>]*>([\s\S]*)$/);
    expect(butlerLayerMatch).not.toBeNull();
    expect(butlerLayerMatch![1]).toContain('data-mobile-edge-swipe="true"');
  });

  it('omits transform transition classes when animateStackTransition is false', () => {
    const html = renderMobileShell({ animateStackTransition: false });

    expect(html).not.toContain('motion-safe:transition-transform');
    expect(html).not.toContain('filter');
    expect(html).not.toContain('brightness(');
  });

  it('uses transform-only transitions and sibling dim scrims without filter on layers', () => {
    const html = renderMobileShell();

    const matches = html.match(/motion-safe:transition-transform/g) ?? [];
    expect(matches.length).toBe(3);
    expect(html).not.toContain('motion-safe:transition-[transform,filter]');
    expect(html).not.toContain('brightness(');
    expect(html).not.toContain('filter:');

    const wsOpenTag = html.match(/<div[^>]*data-stack-layer="ws:1"[^>]*>/)?.[0] ?? '';
    expect(wsOpenTag).toContain('transform:translateX(-10%)');
    expect(wsOpenTag).not.toContain('filter:');

    const wsLayerMatch = html.match(
      /<div[^>]*data-stack-layer="ws:1"[^>]*>([\s\S]*?)<div[^>]*data-stack-layer="butler"/,
    );
    expect(wsLayerMatch?.[1]).toMatch(/data-stack-scrim="true"[^>]*style="opacity:1"/);

    const butlerOpenTag = html.match(/<div[^>]*data-stack-layer="butler"[^>]*>/)?.[0] ?? '';
    expect(butlerOpenTag).not.toContain('transform:');
    expect(butlerOpenTag).not.toContain('filter:');
  });

  it('keeps uncovered primary layer free of inline transform and filter styles', () => {
    const html = renderMobileShell({ stackLayers: [] });
    const primaryOpenTag = html.match(/<div[^>]*class="absolute inset-0[^"]*"[^>]*>/)?.[0] ?? '';
    expect(primaryOpenTag).not.toBe('');
    expect(primaryOpenTag).not.toContain('transform:');
    expect(primaryOpenTag).not.toContain('filter:');
    expect(html).toMatch(/data-stack-scrim="true"[^>]*style="opacity:0"/);
  });
});
