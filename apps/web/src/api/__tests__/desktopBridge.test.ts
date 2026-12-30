import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canOpenLocalPath,
  canRevealInFinder,
  openExternalUrl,
  openLocalPath,
  revealInFinder,
} from '../desktopBridge';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('openExternalUrl', () => {
  it('uses window.izzyDesktop.openExternalUrl when desktop bridge is present', () => {
    const bridgeOpen = vi.fn(() => Promise.resolve(true));
    const windowOpen = vi.fn();
    vi.stubGlobal('window', {
      izzyDesktop: { openExternalUrl: bridgeOpen },
      open: windowOpen,
    });

    openExternalUrl('  https://example.com/docs  ');

    expect(bridgeOpen).toHaveBeenCalledWith('https://example.com/docs');
    expect(windowOpen).not.toHaveBeenCalled();
  });

  it('falls back to window.open when desktop bridge is absent', () => {
    const windowOpen = vi.fn();
    vi.stubGlobal('window', {
      open: windowOpen,
    });

    openExternalUrl('http://localhost:5173/test');

    expect(windowOpen).toHaveBeenCalledWith(
      'http://localhost:5173/test',
      '_blank',
      'noopener,noreferrer',
    );
  });

  it('rejects non-http(s) URLs without invoking desktop bridge or window.open', () => {
    const bridgeOpen = vi.fn(() => Promise.resolve(true));
    const windowOpen = vi.fn();
    vi.stubGlobal('window', {
      izzyDesktop: { openExternalUrl: bridgeOpen },
      open: windowOpen,
    });

    openExternalUrl('javascript:alert(1)');
    openExternalUrl('file:///etc/passwd');
    openExternalUrl('data:text/html,<h1>hi</h1>');
    openExternalUrl('   ');

    expect(bridgeOpen).not.toHaveBeenCalled();
    expect(windowOpen).not.toHaveBeenCalled();
  });
});

describe('revealInFinder', () => {
  it('reports capability and invokes desktop bridge when available', async () => {
    const bridgeReveal = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('window', {
      izzyDesktop: { revealInFinder: bridgeReveal },
    });

    expect(canRevealInFinder()).toBe(true);
    await expect(revealInFinder('  /tmp/report.html  ')).resolves.toBe(true);
    expect(bridgeReveal).toHaveBeenCalledWith('/tmp/report.html');
  });

  it('returns false when bridge is unavailable or path is invalid', async () => {
    vi.stubGlobal('window', {});
    expect(canRevealInFinder()).toBe(false);
    await expect(revealInFinder('/tmp/report.html')).resolves.toBe(false);

    const bridgeReveal = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('window', {
      izzyDesktop: { revealInFinder: bridgeReveal },
    });
    await expect(revealInFinder('   ')).resolves.toBe(false);
    await expect(revealInFinder('/tmp/bad\0path')).resolves.toBe(false);
    expect(bridgeReveal).not.toHaveBeenCalled();
  });
});

describe('openLocalPath', () => {
  it('reports capability and invokes desktop bridge when available', async () => {
    const bridgeOpen = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('window', {
      izzyDesktop: { openLocalPath: bridgeOpen },
    });

    expect(canOpenLocalPath()).toBe(true);
    await expect(openLocalPath('  /tmp/report.json  ')).resolves.toBe(true);
    expect(bridgeOpen).toHaveBeenCalledWith('/tmp/report.json');
  });

  it('returns false when bridge is unavailable or path is invalid', async () => {
    vi.stubGlobal('window', {});
    expect(canOpenLocalPath()).toBe(false);
    await expect(openLocalPath('/tmp/report.json')).resolves.toBe(false);

    const bridgeOpen = vi.fn(() => Promise.resolve(true));
    vi.stubGlobal('window', {
      izzyDesktop: { openLocalPath: bridgeOpen },
    });
    await expect(openLocalPath('   ')).resolves.toBe(false);
    await expect(openLocalPath('/tmp/bad\0path')).resolves.toBe(false);
    expect(bridgeOpen).not.toHaveBeenCalled();
  });
});
