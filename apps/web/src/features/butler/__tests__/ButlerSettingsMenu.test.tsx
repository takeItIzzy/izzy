import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor, ProviderHealth } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/butlerStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/butlerStore')>();
  const mockUseButlerStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useButlerStore.getState>) => T) => {
      const state = actual.useButlerStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useButlerStore,
  );
  return { ...actual, useButlerStore: mockUseButlerStore };
});

vi.mock('@/store/useWorkbenchStore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/store/useWorkbenchStore')>();
  const mockUseWorkbenchStore = Object.assign(
    <T,>(selector?: (state: ReturnType<typeof actual.useWorkbenchStore.getState>) => T) => {
      const state = actual.useWorkbenchStore.getState();
      return selector ? selector(state) : state;
    },
    actual.useWorkbenchStore,
  );
  return { ...actual, useWorkbenchStore: mockUseWorkbenchStore };
});

import { useButlerStore } from '@/store/butlerStore';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobileButlerScreen } from '@/features/mobile/butler/MobileButlerScreen';
import { ButlerDispatchModelPicker } from '../ButlerDispatchModelPicker';
import { ButlerHeader } from '../ButlerHeader';

const noop = () => {};

const TEST_MODELS: readonly ModelDescriptor[] = [
  {
    id: 'gpt-6.3-astra',
    provider: 'codex',
    label: 'GPT 6.3 Astra',
    familyLabel: 'Codex',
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
  { provider: 'codex', available: true, authenticated: true },
  { provider: 'antigravity', available: false, authenticated: false },
];

describe('Butler settings menu and dispatch model picker', () => {
  const initialButler = useButlerStore.getState();
  const initialWorkbench = useWorkbenchStore.getState();

  afterEach(() => {
    useButlerStore.setState(initialButler, true);
    useWorkbenchStore.setState(initialWorkbench, true);
  });

  it('renders ButlerHeader settings button and shows provider dot only when dispatchModel is set', () => {
    useButlerStore.setState({ dispatchModel: null });
    const autoHtml = renderToStaticMarkup(<ButlerHeader />);
    expect(autoHtml).toContain('aria-label="设置"');
    expect(autoHtml).toContain('>设置<');
    expect(autoHtml).not.toContain('data-dispatch-model-dot');

    useButlerStore.setState({
      dispatchModel: { provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' },
    });
    const pinnedHtml = renderToStaticMarkup(<ButlerHeader />);
    expect(pinnedHtml).toContain('data-dispatch-model-dot');
    expect(pinnedHtml).toContain('bg-provider-codex');
  });

  it('renders ButlerDispatchModelPicker sections and shows thinking controls only when applicable', () => {
    const autoHtml = renderToStaticMarkup(
      <ButlerDispatchModelPicker
        dispatchModel={null}
        models={TEST_MODELS}
        providers={TEST_PROVIDERS}
        onSelect={noop}
        onRefreshModels={noop}
      />,
    );
    expect(autoHtml).toContain('派发会话模型');
    expect(autoHtml).toContain('跟随工作区');
    expect(autoHtml).toContain('GPT 6.3 Astra');
    expect(autoHtml).toContain('Gemini Orchestrator');
    expect(autoHtml).toContain('未就绪');
    expect(autoHtml).not.toContain('思考强度');

    const withThinkingHtml = renderToStaticMarkup(
      <ButlerDispatchModelPicker
        dispatchModel={{ provider: 'codex', modelId: 'gpt-6.3-astra', thinkingLevel: 'high' }}
        models={TEST_MODELS}
        providers={TEST_PROVIDERS}
        onSelect={noop}
        onRefreshModels={noop}
      />,
    );
    expect(withThinkingHtml).toContain('思考强度');
    expect(withThinkingHtml).toContain('>Low<');
    expect(withThinkingHtml).toContain('>High<');

    const withoutThinkingHtml = renderToStaticMarkup(
      <ButlerDispatchModelPicker
        dispatchModel={{
          provider: 'antigravity',
          modelId: 'gemini-2.5-orch',
          thinkingLevel: 'default',
        }}
        models={TEST_MODELS}
        providers={TEST_PROVIDERS}
        onSelect={noop}
        onRefreshModels={noop}
      />,
    );
    expect(withoutThinkingHtml).not.toContain('思考强度');
  });

  it('renders MobileButlerScreen settings button with provider dot indicator', () => {
    useButlerStore.setState({
      dispatchModel: null,
      hydrated: true,
      entryOrder: [],
      entriesById: {},
      memories: [],
    });
    const html = renderToStaticMarkup(
      <MobileButlerScreen
        onBack={noop}
        onOpenWorkspace={noop}
        onOpenSession={noop}
        onOpenTasks={noop}
        onOpenWorkflows={noop}
        onOpenWorkflowRun={noop}
        onOpenArtifactPreview={noop}
      />,
    );
    expect(html).toContain('aria-label="设置"');
    expect(html).not.toContain('data-dispatch-model-dot');

    useButlerStore.setState({
      dispatchModel: {
        provider: 'antigravity',
        modelId: 'gemini-2.5-orch',
        thinkingLevel: 'default',
      },
    });
    const pinnedHtml = renderToStaticMarkup(
      <MobileButlerScreen
        onBack={noop}
        onOpenWorkspace={noop}
        onOpenSession={noop}
        onOpenTasks={noop}
        onOpenWorkflows={noop}
        onOpenWorkflowRun={noop}
        onOpenArtifactPreview={noop}
      />,
    );
    expect(pinnedHtml).toContain('data-dispatch-model-dot');
    expect(pinnedHtml).toContain('bg-provider-antigravity');
  });
});
