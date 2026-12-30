import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AuthMeResponse, BootstrapResponse, PairedDevice } from '@izzy/shared';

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

vi.mock('@/components/ui/dialog', () => ({
  Dialog: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div data-mock-dialog="true">{children}</div> : null,
  DialogClose: ({ children }: { children: ReactNode }) => <>{children}</>,
  DialogContent: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogHeader: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
}));

vi.mock('@/components/patterns/aura/AuraSurfaceLayer', () => ({
  AuraSurfaceLayer: () => null,
}));

import { INITIAL_ENTITIES_STATE, reduceBootstrap } from '@/store/entitiesSlice';
import { useWorkbenchStore } from '@/store/useWorkbenchStore';
import { MobilePairingDialog } from '../MobilePairingDialog';
import { SidebarPairingButton } from '../SidebarPairingButton';

const initialState = useWorkbenchStore.getState();

function makeDevice(id: string, label: string): PairedDevice {
  return {
    id,
    label,
    userAgent: 'Mozilla/5.0 (iPhone)',
    createdAt: 100,
    lastSeenAt: 200,
    pushEnabled: false,
  };
}

function makeBootstrap(auth: AuthMeResponse, pairedDevices?: PairedDevice[]): BootstrapResponse {
  return {
    directories: [],
    workspaces: [],
    sessions: [],
    providers: [],
    models: [],
    activeWorktreeCount: 0,
    maxWorktrees: 15,
    tasks: [],
    workflowTemplates: [],
    workflowRuns: [],
    auth,
    ...(pairedDevices !== undefined ? { pairedDevices } : {}),
  };
}

afterEach(() => {
  useWorkbenchStore.setState(initialState, true);
});

describe('SidebarPairingButton & MobilePairingDialog', () => {
  it('renders SidebarPairingButton synchronously with green indicator from bootstrap pairedDevices', () => {
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBootstrap({ principalKind: 'daemon_bearer', pushSupported: true, device: null }, [
        makeDevice('dev_1', 'iPhone Safari'),
      ]),
    );
    useWorkbenchStore.setState({ ...hydrated, daemonStatus: 'ready' });

    const html = renderToStaticMarkup(<SidebarPairingButton />);
    expect(html).toContain('data-testid="sidebar-pairing-trigger"');
    expect(html).toContain('bg-success');
  });

  it('hides SidebarPairingButton for paired_device principal', () => {
    const device = makeDevice('dev_1', 'iPhone Safari');
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBootstrap({ principalKind: 'paired_device', pushSupported: true, device }),
    );
    useWorkbenchStore.setState({ ...hydrated, daemonStatus: 'ready' });

    expect(renderToStaticMarkup(<SidebarPairingButton />)).toBe('');
  });

  it('renders paired devices immediately and keeps origin pill placeholder instead of input editor while pairing loads', () => {
    const hydrated = reduceBootstrap(
      INITIAL_ENTITIES_STATE,
      makeBootstrap({ principalKind: 'daemon_bearer', pushSupported: true, device: null }, [
        makeDevice('dev_1', 'iPhone Safari'),
      ]),
    );
    useWorkbenchStore.setState({ ...hydrated, daemonStatus: 'ready' });

    const html = renderToStaticMarkup(<MobilePairingDialog open onOpenChange={vi.fn()} />);

    expect(html).toContain('已配对设备');
    expect(html).toContain('iPhone Safari');
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('aria-label="自定义地址"');
    expect(html).toContain('复制链接');
  });
});
