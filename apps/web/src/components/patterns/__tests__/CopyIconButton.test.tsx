import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CopyIconButton } from '../CopyIconButton';

describe('CopyIconButton', () => {
  it('renders an enabled icon button with accessible sizing and an external status live region', () => {
    const html = renderToStaticMarkup(
      <CopyIconButton text="hello world" ariaLabel="复制内容" title="复制" />,
    );

    const buttonMatch = html.match(/<button[^>]*>.*?<\/button>/);
    expect(buttonMatch).not.toBeNull();
    const buttonHtml = buttonMatch![0];

    expect(buttonHtml).toContain('type="button"');
    expect(buttonHtml).toContain('aria-label="复制内容"');
    expect(buttonHtml).toContain('min-h-6');
    expect(buttonHtml).toContain('min-w-6');
    expect(buttonHtml).not.toMatch(/\sdisabled(?:=|\s|>)/);
    expect(buttonHtml).not.toContain('role="status"');

    expect(html).toContain('<span class="relative inline-flex items-center">');
    expect(html).toContain('<span role="status" class="sr-only"></span>');
  });
});
