import type { DaemonConnectionInfo, IzzyDesktopBridge } from '@izzy/shared';

const SESSION_TOKEN_KEY = 'izzy-daemon-token';

export function getDesktopBridge(): IzzyDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.izzyDesktop ?? null;
}

export async function resolveDaemonConnection(): Promise<DaemonConnectionInfo> {
  const bridge = getDesktopBridge();
  if (bridge) {
    return bridge.getDaemonConnection();
  }

  let token = '';
  if (typeof window !== 'undefined') {
    const url = new URL(window.location.href);
    const paramToken = url.searchParams.get('token')?.trim();
    if (paramToken) {
      window.sessionStorage.setItem(SESSION_TOKEN_KEY, paramToken);
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.toString());
      token = paramToken;
    } else {
      token = window.sessionStorage.getItem(SESSION_TOKEN_KEY) ?? '';
    }
  }

  if (!token) {
    token = (import.meta.env.VITE_DAEMON_TOKEN as string | undefined)?.trim() ?? '';
  }

  const baseUrl = (import.meta.env.VITE_DAEMON_URL as string | undefined)?.trim() ?? '';
  return { baseUrl, token };
}

export function setBrowserDaemonToken(token: string): void {
  if (typeof window !== 'undefined') {
    window.sessionStorage.setItem(SESSION_TOKEN_KEY, token.trim());
  }
}

export function openExternalUrl(url: string): void {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return;
  const bridge = getDesktopBridge();
  if (bridge) {
    void bridge.openExternalUrl(trimmed).catch(() => {});
    return;
  }
  if (typeof window !== 'undefined') {
    window.open(trimmed, '_blank', 'noopener,noreferrer');
  }
}

export function canRevealInFinder(): boolean {
  const bridge = getDesktopBridge();
  return typeof bridge?.revealInFinder === 'function';
}

export async function revealInFinder(filePath: string): Promise<boolean> {
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes('\0')) return false;
  const bridge = getDesktopBridge();
  if (typeof bridge?.revealInFinder !== 'function') return false;
  return bridge.revealInFinder(trimmed).catch(() => false);
}

export function canOpenLocalPath(): boolean {
  const bridge = getDesktopBridge();
  return typeof bridge?.openLocalPath === 'function';
}

export async function openLocalPath(filePath: string): Promise<boolean> {
  const trimmed = filePath.trim();
  if (!trimmed || trimmed.includes('\0')) return false;
  const bridge = getDesktopBridge();
  if (typeof bridge?.openLocalPath !== 'function') return false;
  return bridge.openLocalPath(trimmed).catch(() => false);
}
