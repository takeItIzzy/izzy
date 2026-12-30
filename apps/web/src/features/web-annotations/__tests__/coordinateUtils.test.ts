import { describe, expect, it } from 'vitest';
import {
  computePaddedCropRect,
  formatWebAnnotationSourceDisplay,
  formatWebAnnotationSourceLabel,
  formatWebAnnotationTargetSummary,
  normalizeAnnotatorUrl,
  translatePageRectToHost,
} from '../coordinateUtils';

describe('web annotation coordinate utils', () => {
  it('translates page rects to host window coordinates', () => {
    expect(
      translatePageRectToHost({ left: 400, top: 80 }, { x: 20, y: 30, width: 100, height: 40 }),
    ).toEqual({ x: 420, y: 110, width: 100, height: 40 });
  });

  it('clamps padded crop rects within viewport boundaries', () => {
    expect(
      computePaddedCropRect(
        { x: 20, y: 10, width: 100, height: 50 },
        { width: 400, height: 300 },
        96,
      ),
    ).toEqual({ x: 0, y: 0, width: 216, height: 156 });
  });

  it('normalizes URLs without fragments and formats source labels concisely', () => {
    expect(normalizeAnnotatorUrl('http://localhost:3000/app?tab=1#section')).toBe(
      'http://localhost:3000/app?tab=1',
    );
    expect(
      formatWebAnnotationSourceLabel({
        kind: 'browser',
        url: 'http://localhost:3000/pricing',
        title: 'Pricing',
      }),
    ).toBe('内置浏览器 · localhost:3000/pricing');
    expect(
      formatWebAnnotationSourceLabel({
        kind: 'artifact_html',
        title: 'demo.html',
      }),
    ).toBe('HTML 产物 · demo.html');
  });

  it('formats concise source displays without leaking signed preview tokens', () => {
    expect(
      formatWebAnnotationSourceDisplay({
        kind: 'browser',
        url: 'http://127.0.0.1:41932/preview/artifacts/xor9lo3x/art_1/av_1/demo.html',
        title: 'Web Annotation Review Demo',
      }),
    ).toEqual({ primary: 'Web Annotation Review Demo', secondary: '127.0.0.1:41932' });

    expect(
      formatWebAnnotationSourceDisplay({
        kind: 'browser',
        url: 'http://127.0.0.1:41932/preview/artifacts/xor9lo3x/art_1/av_1/demo.html',
        title: '',
      }),
    ).toEqual({ primary: 'demo.html', secondary: '127.0.0.1:41932' });

    expect(
      formatWebAnnotationSourceDisplay({
        kind: 'artifact_html',
        title: 'demo.html',
      }),
    ).toEqual({ primary: 'demo.html' });
  });

  it('prefers readable excerpt text over CSS selectors for target summaries', () => {
    expect(
      formatWebAnnotationTargetSummary({
        tagName: 'h2',
        selector: '#table-section > h2',
        textExcerpt: '  功能验收清单  ',
      }),
    ).toEqual({ label: '功能验收清单', isCode: false });

    expect(
      formatWebAnnotationTargetSummary({
        tagName: 'button',
        selector: '#hero-cta',
        textExcerpt: '',
      }),
    ).toEqual({ label: '#hero-cta', isCode: true });
  });
});
