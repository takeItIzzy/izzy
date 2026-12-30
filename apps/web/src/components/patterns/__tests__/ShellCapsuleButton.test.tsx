import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ShellCapsuleButton } from '../ShellCapsuleButton';

describe('ShellCapsuleButton', () => {
  it('renders circular surface icon capsule with unified lift hover tokens by default', () => {
    const html = renderToStaticMarkup(
      <ShellCapsuleButton aria-label="任务">icon</ShellCapsuleButton>,
    );

    expect(html).toContain('type="button"');
    expect(html).toContain('data-variant="surface"');
    expect(html).toContain('data-size="icon-circle"');
    expect(html).toContain('rounded-full');
    expect(html).toContain('hover:border-border-strong');
    expect(html).toContain('hover:bg-popover');
    expect(html).toContain('aria-expanded:bg-popover');
    expect(html).toContain('dark:hover:bg-muted');
    expect(html).toContain('dark:aria-expanded:bg-muted');
    expect(html).toContain('aria-label="任务"');
  });

  it('renders pill capsule and merges custom className', () => {
    const html = renderToStaticMarkup(
      <ShellCapsuleButton shape="pill" className="font-mono text-[11px]">
        2/10
      </ShellCapsuleButton>,
    );

    expect(html).toContain('data-variant="surface"');
    expect(html).toContain('data-size="default"');
    expect(html).toContain('rounded-full');
    expect(html).toContain('px-2.5');
    expect(html).toContain('font-mono');
    expect(html).toContain('text-[11px]');
  });
});
