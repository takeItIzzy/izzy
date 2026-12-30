export type ElectronWebviewElement = HTMLWebViewElement;

declare global {
  interface HTMLWebViewElement {
    src: string;
    partition: string;
    loadURL(url: string): Promise<void>;
    getURL(): string;
    canGoBack(): boolean;
    canGoForward(): boolean;
    goBack(): void;
    goForward(): void;
    reload(): void;
    stop(): void;
    isLoading(): boolean;
    isDevToolsOpened(): boolean;
    getWebContentsId(): number;
  }
}

const VALID_MULTI_LABEL_HOST_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/i;
const VALID_SINGLE_LABEL_HOST_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isValidIpv4Host(host: string): boolean {
  const match = IPV4_HOST_RE.exec(host);
  if (!match) return false;
  return match.slice(1).every((part) => Number(part) <= 255);
}

function isValidBrowserHostname(host: string, hasExplicitPort: boolean): boolean {
  if (!host) return false;
  const lower = host.toLowerCase();
  if (lower === 'localhost') return true;
  if (lower.startsWith('[') && lower.endsWith(']')) return true;
  if (isValidIpv4Host(lower)) return true;
  if (VALID_MULTI_LABEL_HOST_RE.test(lower)) return true;
  return hasExplicitPort && VALID_SINGLE_LABEL_HOST_RE.test(lower);
}

export function isAllowedWebviewUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.toLowerCase() === 'about:blank') return true;
  return /^https?:\/\//i.test(trimmed);
}

export function normalizeBrowserUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  if (trimmed.toLowerCase() === 'about:blank') return 'about:blank';
  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:(?:\/\/|(?![0-9]+(?:[/?#]|$)))/.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) return null;
  } else if (trimmed.startsWith('/')) {
    return null;
  }

  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!isValidBrowserHostname(parsed.hostname, parsed.port !== '')) return null;
    return candidate;
  } catch {
    return null;
  }
}

export function isNavigableBrowserUrl(raw: string): boolean {
  const normalized = normalizeBrowserUrl(raw);
  return normalized !== null && normalized !== 'about:blank';
}
