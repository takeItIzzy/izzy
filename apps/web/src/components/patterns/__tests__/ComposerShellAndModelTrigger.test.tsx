import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor, ProviderHealth } from '@izzy/shared';
import { describe, expect, it } from 'vitest';
import { resolveModelDisplay } from '@/lib/providers';
import { ComposerShell } from '../ComposerShell';
import { ModelSelectorPopover, ModelSheetTrigger } from '../ModelSelectorPopover';

const noop = () => {};

const TEST_MODELS: readonly ModelDescriptor[] = [
  {
    id: 'gemini-2.5-pro',
    provider: 'antigravity',
    label: 'Gemini 2.5 Pro',
    familyLabel: 'Antigravity',
    thinkingOptions: [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High' },
    ],
    defaultThinking: 'high',
    supportsVision: true,
  },
  {
    id: 'gemini-2.5-orch',
    provider: 'antigravity',
    label: 'Gemini Orchestrator',
    familyLabel: 'Antigravity',
    thinkingOptions: [],
    defaultThinking: 'default',
    supportsVision: true,
  },
];

const TEST_PROVIDERS: readonly ProviderHealth[] = [
  {
    provider: 'antigravity',
    available: true,
    authenticated: true,
    cliVersion: '1.0.0',
  },
];

describe('ComposerShell', () => {
  it('applies desktop rounded-lg and merges custom className', () => {
    const html = renderToStaticMarkup(
      <ComposerShell
        surface="desktop"
        className="composer-mention-anchor"
        leading={<span>lead</span>}
        trailing={<span>trail</span>}
      >
        <div>editor</div>
      </ComposerShell>,
    );
    expect(html).toContain('rounded-lg');
    expect(html).not.toContain('rounded-2xl');
    expect(html).toContain('composer-mention-anchor');
  });

  it('applies mobile rounded-2xl and overflow-hidden', () => {
    const html = renderToStaticMarkup(
      <ComposerShell surface="mobile" leading={<span>lead</span>} trailing={<span>trail</span>}>
        <div>editor</div>
      </ComposerShell>,
    );
    expect(html).toContain('rounded-2xl');
    expect(html).toContain('overflow-hidden');
  });
});

describe('resolveModelDisplay', () => {
  it('returns showThinkingSelector=true when thinkingOptions is non-empty', () => {
    const resolved = resolveModelDisplay(TEST_MODELS, {
      provider: 'antigravity',
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high',
    });
    expect(resolved.showThinkingSelector).toBe(true);
    expect(resolved.label).toBe('Gemini 2.5 Pro');
    expect(resolved.thinkingLabel).toBe('High');
  });

  it('returns showThinkingSelector=false when thinkingOptions is empty', () => {
    const resolved = resolveModelDisplay(TEST_MODELS, {
      provider: 'antigravity',
      modelId: 'gemini-2.5-orch',
      thinkingLevel: 'default',
    });
    expect(resolved.showThinkingSelector).toBe(false);
    expect(resolved.label).toBe('Gemini Orchestrator');
  });
});

describe('ModelSheetTrigger & ModelSelectorPopover alignment', () => {
  it('shows thinking level button when model defines thinkingOptions', () => {
    const selection = {
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-pro',
      thinkingLevel: 'high' as const,
    };
    const mobileHtml = renderToStaticMarkup(
      <ModelSheetTrigger selection={selection} models={TEST_MODELS} onOpen={noop} />,
    );
    const desktopHtml = renderToStaticMarkup(
      <ModelSelectorPopover
        selection={selection}
        models={TEST_MODELS}
        providers={TEST_PROVIDERS}
        providerLocked={false}
        onSelect={noop}
        onRefreshModels={noop}
      />,
    );
    expect(mobileHtml).toContain('Gemini 2.5 Pro');
    expect(mobileHtml).toContain('High');
    expect(desktopHtml).toContain('Gemini 2.5 Pro');
    expect(desktopHtml).toContain('High');
  });

  it('omits thinking level button for Orchestrator with empty thinkingOptions', () => {
    const selection = {
      provider: 'antigravity' as const,
      modelId: 'gemini-2.5-orch',
      thinkingLevel: 'default' as const,
    };
    const mobileHtml = renderToStaticMarkup(
      <ModelSheetTrigger selection={selection} models={TEST_MODELS} onOpen={noop} />,
    );
    const desktopHtml = renderToStaticMarkup(
      <ModelSelectorPopover
        selection={selection}
        models={TEST_MODELS}
        providers={TEST_PROVIDERS}
        providerLocked={false}
        onSelect={noop}
        onRefreshModels={noop}
      />,
    );
    expect(mobileHtml).toContain('Gemini Orchestrator');
    expect(mobileHtml).not.toContain('default');
    expect(mobileHtml).not.toContain('lucide-brain');
    expect(desktopHtml).toContain('Gemini Orchestrator');
    expect(desktopHtml).not.toContain('default');
    expect(desktopHtml).not.toContain('lucide-brain');
  });
});
