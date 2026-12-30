import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ScrollToBottomButton } from '../ScrollToBottomButton';

describe('ScrollToBottomButton', () => {
  it('renders visible circular button when visible is true', () => {
    const html = renderToStaticMarkup(<ScrollToBottomButton visible onClick={() => {}} />);

    expect(html).toContain('visible');
    expect(html).toContain('opacity-100');
    expect(html).toContain('tabindex="0"');
    expect(html).toContain('rounded-full');
    expect(html).toContain('aria-label="滚动到底部"');
    expect(html).toContain('data-scroll-to-bottom="true"');
  });

  it('hides visually and removes from tab order when visible is false', () => {
    const html = renderToStaticMarkup(<ScrollToBottomButton visible={false} onClick={() => {}} />);

    expect(html).toContain('invisible');
    expect(html).toContain('opacity-0');
    expect(html).toContain('tabindex="-1"');
    expect(html).toContain('pointer-events-none');
  });
});
