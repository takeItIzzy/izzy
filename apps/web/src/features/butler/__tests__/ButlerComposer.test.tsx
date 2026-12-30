import { renderToStaticMarkup } from 'react-dom/server';
import type { ModelDescriptor } from '@izzy/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

import { ComposerActionButton } from '@/components/patterns/ComposerActionButton';
import {
  MobileComposerDock,
  type ComposerController,
} from '@/features/mobile/chat/MobileComposerDock';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { ButlerComposer } from '../ButlerComposer';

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

function makeMockController(
  modelSelection: ComposerController['modelSelection'],
): ComposerController {
  return {
    workspace: undefined,
    session: undefined,
    text: '',
    setText: noop,
    attachments: [],
    restoredAttachments: [],
    addFiles: noop,
    removeAttachment: noop,
    removeRestoredAttachment: noop,
    submitting: false,
    modelSelection,
    pendingUserInput: undefined,
    sessionQueue: undefined,
    pendingAnnotations: [],
    hasComposerContent: false,
    handleSend: async () => {},
    handleEnqueue: async () => 'queued',
    stopGeneration: async () => {},
    unarchiveWorkspace: async () => {},
    sideSessionIdsByParent: {},
  } as unknown as ComposerController;
}

describe('ButlerComposer and MobileComposerDock alignment', () => {
  const initialModels = useWorkbenchStore.getState().models;

  afterEach(() => {
    useWorkbenchStore.setState({ models: initialModels });
  });

  it('renders desktop ButlerComposer with rounded-lg shell and desktop placeholder', () => {
    useWorkbenchStore.setState({ models: [...TEST_MODELS] });
    const html = renderToStaticMarkup(
      <ButlerComposer
        isRunning={false}
        modelConfig={{
          provider: 'antigravity',
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high',
        }}
        onChangeModel={noop}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(html).toContain('rounded-lg');
    expect(html).not.toContain('rounded-2xl');
    expect(html).toContain('Gemini 2.5 Pro');
    expect(html).toContain('High');
    expect(html).not.toContain('enterKeyHint=');
  });

  it('renders mobile ButlerComposer with rounded-2xl shell, enterKeyHint="enter", and thinking alignment', () => {
    useWorkbenchStore.setState({ models: [...TEST_MODELS] });
    const withThinking = renderToStaticMarkup(
      <ButlerComposer
        variant="mobile"
        isRunning={false}
        modelConfig={{
          provider: 'antigravity',
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high',
        }}
        onOpenModelSheet={noop}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(withThinking).toContain('rounded-2xl');
    expect(withThinking).toContain('enterKeyHint="enter"');
    expect(withThinking).toContain('Gemini 2.5 Pro');
    expect(withThinking).toContain('High');

    const withoutThinking = renderToStaticMarkup(
      <ButlerComposer
        variant="mobile"
        isRunning={false}
        modelConfig={{
          provider: 'antigravity',
          modelId: 'gemini-2.5-orch',
          thinkingLevel: 'default',
        }}
        onOpenModelSheet={noop}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(withoutThinking).toContain('Gemini Orchestrator');
    expect(withoutThinking).not.toContain('lucide-brain');
    expect(withoutThinking).not.toContain('>default<');
  });

  it('renders MobileComposerDock with rounded-2xl shell, no bg-card halo inside action wrap, and hides thinking for Orchestrator', () => {
    useWorkbenchStore.setState({ models: [...TEST_MODELS] });
    const html = renderToStaticMarkup(
      <MobileComposerDock
        controller={makeMockController({
          provider: 'antigravity',
          modelId: 'gemini-2.5-orch',
          thinkingLevel: 'default',
        })}
        onOpenModelSheet={noop}
      />,
    );
    expect(html).toContain('rounded-2xl');
    expect(html).toContain('data-mobile-composer-input=""');
    expect(html).toContain('data-mobile-action-wrap=""');
    expect(html).toContain('Gemini Orchestrator');
    expect(html).not.toContain('lucide-brain');
    expect(html).not.toContain('>default<');

    const actionWrapMatch = html.match(/data-mobile-action-wrap=""[\s\S]*$/);
    expect(actionWrapMatch).not.toBeNull();
    expect(actionWrapMatch![0]).not.toContain('bg-card');
    expect(actionWrapMatch![0]).toContain('aria-label="发送消息"');
  });

  it('keeps ButlerComposer input interactive while running and ComposerActionButton enabled with content', () => {
    useWorkbenchStore.setState({ models: [...TEST_MODELS] });
    const composerHtml = renderToStaticMarkup(
      <ButlerComposer
        isRunning={true}
        modelConfig={{
          provider: 'antigravity',
          modelId: 'gemini-2.5-pro',
          thinkingLevel: 'high',
        }}
        onChangeModel={noop}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(composerHtml).toContain('aria-label="给管家发消息"');
    expect(composerHtml).toContain('aria-label="停止生成"');
    const textareaTag = composerHtml.match(/<textarea[^>]*>/);
    expect(textareaTag).not.toBeNull();
    expect(textareaTag![0]).not.toMatch(/\sdisabled(?:=""|\s|>)/);

    const sendWhileRunningHtml = renderToStaticMarkup(
      <ComposerActionButton
        hasContent={true}
        isRunning={true}
        hasPendingUserInput={false}
        canInterrupt={true}
        onSend={noop}
        onStop={noop}
      />,
    );
    expect(sendWhileRunningHtml).toContain('aria-label="发送消息"');
    expect(sendWhileRunningHtml).not.toContain('disabled=""');
  });
});
