import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthMeResponse, BootstrapResponse } from '@izzy/shared';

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

import { INITIAL_ENTITIES_STATE, reduceBootstrap } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobilePushSettingsRow } from '../MobilePushSettingsRow';
import { MobileSettingsSheet } from '../MobileSettingsSheet';

const initialState = useWorkbenchStore.getState();

function makeBootstrap(auth: AuthMeResponse): BootstrapResponse {
  return {
    directories: [],
    workspaces: [],
    sessions: [],
    providers: [],
    models: [],
    activeWorktreeCount: 5,
    maxWorktrees: 15,
    tasks: [],
    workflowTemplates: [],
    workflowRuns: [],
    auth,
  };
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('MobileSettingsSheet', () => {
  it('renders all four settings rows synchronously when hydrated from bootstrap auth', () => {
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBootstrap({
        principalKind: 'paired_device',
        pushSupported: true,
        device: {
          id: 'dev_1',
          label: 'iPhone Safari',
          userAgent: 'Mozilla/5.0 (iPhone)',
          createdAt: 100,
          lastSeenAt: 200,
          pushEnabled: true,
        },
      }),
    );
    useWorkbenchStore.setState({ ...hydrated, theme: 'dark' });

    const html = renderToStaticMarkup(<MobileSettingsSheet open onClose={vi.fn()} />);

    expect(html).toContain('Worktree');
    expect(html).toContain('深色模式');
    expect(html).toContain('推送通知');
    expect(html).toContain('iPhone Safari');
    expect(html).toContain('解绑');
  });

  it('renders MobilePushSettingsRow button label synchronously from subscribed prop', () => {
    const enabledHtml = renderToStaticMarkup(
      <MobilePushSettingsRow
        pushSupported
        standalone
        browserCapable
        subscribed
        onSubscribedChange={vi.fn()}
      />,
    );
    expect(enabledHtml).toContain('关闭');

    const disabledHtml = renderToStaticMarkup(
      <MobilePushSettingsRow
        pushSupported
        standalone
        browserCapable
        subscribed={false}
        onSubscribedChange={vi.fn()}
      />,
    );
    expect(disabledHtml).toContain('开启');
  });

  it('omits push and device rows for daemon_bearer without a paired device', () => {
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBootstrap({
        principalKind: 'daemon_bearer',
        pushSupported: true,
        device: null,
      }),
    );
    useWorkbenchStore.setState({ ...hydrated, theme: 'dark' });

    const html = renderToStaticMarkup(<MobileSettingsSheet open onClose={vi.fn()} />);

    expect(html).toContain('Worktree');
    expect(html).toContain('深色模式');
    expect(html).not.toContain('推送通知');
    expect(html).not.toContain('解绑');
  });
});
