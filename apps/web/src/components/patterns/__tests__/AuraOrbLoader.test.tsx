import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AuraOrbLoader, clampOrbFrameDeltaSeconds, measureOrbLayoutSize } from '../AuraOrbLoader';

describe('AuraOrbLoader', () => {
  it('renders a decorative canvas with sm size by default', () => {
    const html = renderToStaticMarkup(<AuraOrbLoader />);
    expect(html).toContain('<canvas');
    expect(html).toContain('size-5');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('role="status"');
  });

  it('renders a pure CSS dot without canvas for xs size', () => {
    const html = renderToStaticMarkup(<AuraOrbLoader size="xs" label="运行中" />);
    expect(html).toContain('data-aura-orb="dot"');
    expect(html).toContain('size-2.5');
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="运行中"');
    expect(html).not.toContain('<canvas');
  });

  it('exposes status semantics when label is provided', () => {
    const html = renderToStaticMarkup(<AuraOrbLoader label="正在执行" />);
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="正在执行"');
    expect(html).not.toContain('aria-hidden="true"');
  });

  it('supports md size and custom data attributes', () => {
    const browserHtml = renderToStaticMarkup(
      <AuraOrbLoader size="md" data-browser-running-orb="" />,
    );
    expect(browserHtml).toContain('size-6');
    expect(browserHtml).toContain('data-browser-running-orb=""');

    const agentHtml = renderToStaticMarkup(<AuraOrbLoader data-agent-running-orb="" />);
    expect(agentHtml).toContain('data-agent-running-orb=""');
    expect(agentHtml).not.toContain('data-browser-running-orb');
  });

  it('clamps frame delta seconds to prevent negative startup steps', () => {
    expect(clampOrbFrameDeltaSeconds(771, 2115)).toBe(0);
    expect(clampOrbFrameDeltaSeconds(1016, 1000)).toBeCloseTo(0.016);
    expect(clampOrbFrameDeltaSeconds(2000, 1000)).toBe(0.05);
  });

  it('prefers untransformed layout dimensions over scaled bounding rect', () => {
    expect(
      measureOrbLayoutSize({
        clientWidth: 124,
        clientHeight: 124,
        offsetWidth: 124,
        offsetHeight: 124,
        getBoundingClientRect: () => ({ width: 91.76, height: 91.76 }) as DOMRect,
      }),
    ).toEqual({ width: 124, height: 124 });

    expect(
      measureOrbLayoutSize({
        clientWidth: 0,
        clientHeight: 0,
        offsetWidth: 58,
        offsetHeight: 58,
        getBoundingClientRect: () => ({ width: 54.52, height: 54.52 }) as DOMRect,
      }),
    ).toEqual({ width: 58, height: 58 });

    expect(
      measureOrbLayoutSize({
        clientWidth: 0,
        clientHeight: 0,
        offsetWidth: 0,
        offsetHeight: 0,
        getBoundingClientRect: () => ({ width: 24, height: 24 }) as DOMRect,
      }),
    ).toEqual({ width: 24, height: 24 });
  });
});
