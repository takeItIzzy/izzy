import { renderToStaticMarkup } from 'react-dom/server';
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

import { App } from '@/App';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { DesktopPairingGate } from '../DesktopPairingGate';

const noopAsync = async () => false;

describe('DesktopPairingGate', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useWorkbenchStore.setState({
      daemonStatus: 'connecting',
      daemonError: null,
    });
  });

  it('defaults to pairing code mode on browser host and suppresses initial generic 401 message', () => {
    const html = renderToStaticMarkup(
      <DesktopPairingGate
        daemonStatus="unauthorized"
        daemonError="需要有效的 Daemon 访问令牌"
        isBrowserHost={true}
        onPaired={() => {}}
        onSubmitToken={noopAsync}
        onRetry={() => {}}
      />,
    );

    expect(html).toContain('配对 Izzy 桌面端');
    expect(html).toContain('data-aura-surface="running"');
    expect(html).toContain('inputMode="numeric"');
    expect(html).toContain('autoComplete="one-time-code"');
    expect(html).toContain('aria-label="输入 6 位配对码"');
    expect(html).not.toContain('maxlength=');
    expect(html).toContain('使用访问令牌连接');
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain('需要有效的 Daemon 访问令牌');
    const slotDots = html.match(/rounded-full bg-border-strong\/65/g) ?? [];
    expect(slotDots).toHaveLength(6);
  });

  it('displays session-revoked error with error aura surface on unauthorized browser host', () => {
    const html = renderToStaticMarkup(
      <DesktopPairingGate
        daemonStatus="unauthorized"
        daemonError="设备会话已失效，请重新配对"
        isBrowserHost={true}
        onPaired={() => {}}
        onSubmitToken={noopAsync}
        onRetry={() => {}}
      />,
    );

    expect(html).toContain('data-aura-surface="error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('设备会话已失效，请重新配对');
  });

  it('defaults to token mode without pair switcher on Electron host and includes visibility toggle', () => {
    const html = renderToStaticMarkup(
      <DesktopPairingGate
        daemonStatus="unauthorized"
        daemonError="需要有效的 Daemon 访问令牌"
        isBrowserHost={false}
        onPaired={() => {}}
        onSubmitToken={noopAsync}
        onRetry={() => {}}
      />,
    );

    expect(html).toContain('需要 Daemon 访问令牌');
    expect(html).toContain('placeholder="粘贴 IZZY_DAEMON_TOKEN..."');
    expect(html).toContain('type="password"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-label="显示访问令牌"');
    expect(html).not.toContain('使用 6 位配对码连接');
    expect(html).not.toContain('使用访问令牌连接');
    expect(html).not.toContain('role="alert"');
  });

  it('renders error aura and retry button when daemon is unreachable', () => {
    const html = renderToStaticMarkup(
      <DesktopPairingGate
        daemonStatus="error"
        daemonError="Connection refused"
        isBrowserHost={true}
        onPaired={() => {}}
        onSubmitToken={noopAsync}
        onRetry={() => {}}
      />,
    );

    expect(html).toContain('未连接到 Izzy Daemon');
    expect(html).toContain('data-aura-surface="error"');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Connection refused');
    expect(html).toContain('重试连接');
    expect(html).not.toContain('使用访问令牌连接');
  });

  it('renders only centered pairing gate without sidebar or header when App is unauthorized', () => {
    useWorkbenchStore.setState({
      daemonStatus: 'unauthorized',
      daemonError: '需要有效的 Daemon 访问令牌',
    });

    const browserHtml = renderToStaticMarkup(<App />);
    expect(browserHtml).toContain('ds-workbench-shell');
    expect(browserHtml).toContain('配对 Izzy 桌面端');
    expect(browserHtml).not.toContain('data-sidebar-shell');
    expect(browserHtml).not.toContain('<header');

    vi.stubGlobal('window', {
      location: { pathname: '/', search: '' },
      izzyDesktop: {},
    });

    const electronHtml = renderToStaticMarkup(<App />);
    expect(electronHtml).toContain('ds-workbench-shell');
    expect(electronHtml).toContain('需要 Daemon 访问令牌');
    expect(electronHtml).toContain('desktop-drag');
    expect(electronHtml).not.toContain('data-sidebar-shell');
    expect(electronHtml).not.toContain('<header');
    expect(electronHtml).not.toContain('使用 6 位配对码连接');
  });
});
