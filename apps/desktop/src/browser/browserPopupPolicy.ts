import type { BrowserWindowConstructorOptions } from 'electron';

export const DEFAULT_POPUP_WIDTH = 560;
export const DEFAULT_POPUP_HEIGHT = 720;
export const MIN_POPUP_WIDTH = 360;
export const MIN_POPUP_HEIGHT = 420;

export interface BrowserWindowOpenDetails {
  readonly url: string;
  readonly frameName: string;
  readonly features: string;
  readonly disposition: string;
  readonly hasPostBody?: boolean;
}

export type BrowserWindowOpenDecision =
  | { readonly kind: 'allow_popup' }
  | { readonly kind: 'navigate_in_place'; readonly url: string }
  | { readonly kind: 'deny' };

export interface WindowBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

const STANDARD_FRAME_TARGETS = new Set(['_blank', '_self', '_parent', '_top']);
const LINK_REL_FEATURES = new Set(['noopener', 'noreferrer']);
const FALSY_FEATURE_VALUES = new Set(['0', 'no', 'false']);

export function isHttpUrl(rawUrl: string): boolean {
  return /^https?:\/\//i.test(rawUrl.trim());
}

export function isBlankPopupUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  return trimmed === '' || trimmed.toLowerCase() === 'about:blank';
}

export function isAllowedGuestUrl(rawUrl: string): boolean {
  return isBlankPopupUrl(rawUrl) || isHttpUrl(rawUrl);
}

export function parseWindowFeatures(rawFeatures: string): Map<string, string | null> {
  const map = new Map<string, string | null>();
  for (const token of rawFeatures.split(/[\s,]+/)) {
    if (!token) continue;
    const eqIdx = token.indexOf('=');
    if (eqIdx === -1) {
      map.set(token.toLowerCase(), null);
      continue;
    }
    const key = token.slice(0, eqIdx).trim().toLowerCase();
    const value = token.slice(eqIdx + 1).trim().toLowerCase();
    if (!key) continue;
    map.set(key, value);
  }
  return map;
}

function hasPopupWindowFeatures(rawFeatures: string): boolean {
  const features = parseWindowFeatures(rawFeatures);
  for (const [key, value] of features) {
    if (LINK_REL_FEATURES.has(key)) continue;
    if (key === 'popup' && value !== null && FALSY_FEATURE_VALUES.has(value)) continue;
    return true;
  }
  return false;
}

function hasCustomFrameName(frameName: string): boolean {
  const normalized = frameName.trim().toLowerCase();
  return normalized.length > 0 && !STANDARD_FRAME_TARGETS.has(normalized);
}

function parsePositiveFeatureDimension(
  features: Map<string, string | null>,
  keys: readonly string[],
): number | undefined {
  for (const key of keys) {
    const raw = features.get(key);
    if (raw === undefined || raw === null || raw === '') continue;
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) {
      return Math.round(num);
    }
  }
  return undefined;
}

export function classifyBrowserWindowOpen(
  details: BrowserWindowOpenDetails,
): BrowserWindowOpenDecision {
  const trimmedUrl = details.url.trim();
  if (!isHttpUrl(trimmedUrl) && !isBlankPopupUrl(trimmedUrl)) {
    return { kind: 'deny' };
  }

  if (
    details.disposition === 'new-window' ||
    isBlankPopupUrl(trimmedUrl) ||
    hasPopupWindowFeatures(details.features) ||
    hasCustomFrameName(details.frameName) ||
    Boolean(details.hasPostBody)
  ) {
    return { kind: 'allow_popup' };
  }

  return { kind: 'navigate_in_place', url: trimmedUrl };
}

export function buildPopupWindowOptions(opts: {
  readonly features: string;
  readonly anchorBounds?: WindowBounds | null;
  readonly platform?: NodeJS.Platform;
}): BrowserWindowConstructorOptions {
  const features = parseWindowFeatures(opts.features);
  const parsedWidth = parsePositiveFeatureDimension(features, ['width', 'innerwidth', 'outerwidth']);
  const parsedHeight = parsePositiveFeatureDimension(features, [
    'height',
    'innerheight',
    'outerheight',
  ]);
  const hasWidth =
    features.has('width') || features.has('innerwidth') || features.has('outerwidth');
  const hasHeight =
    features.has('height') || features.has('innerheight') || features.has('outerheight');
  const hasPosition =
    features.has('left') ||
    features.has('top') ||
    features.has('screenx') ||
    features.has('screeny');
  const platform = opts.platform ?? process.platform;

  const options: BrowserWindowConstructorOptions = {
    minWidth: MIN_POPUP_WIDTH,
    minHeight: MIN_POPUP_HEIGHT,
    autoHideMenuBar: true,
    frame: true,
    ...(platform === 'darwin' ? { titleBarStyle: 'default' } : {}),
    ...(!hasWidth ? { width: DEFAULT_POPUP_WIDTH } : {}),
    ...(!hasHeight ? { height: DEFAULT_POPUP_HEIGHT } : {}),
    // Keep session, partition, and preload unset so the popup shares the opener workspace's cookies and window.opener.
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
    },
  };

  if (opts.anchorBounds && !hasPosition) {
    const targetWidth = Math.max(MIN_POPUP_WIDTH, parsedWidth ?? DEFAULT_POPUP_WIDTH);
    const targetHeight = Math.max(MIN_POPUP_HEIGHT, parsedHeight ?? DEFAULT_POPUP_HEIGHT);
    options.x = Math.round(opts.anchorBounds.x + (opts.anchorBounds.width - targetWidth) / 2);
    options.y = Math.round(opts.anchorBounds.y + (opts.anchorBounds.height - targetHeight) / 2);
  }

  return options;
}

export function sanitizeBrowserUserAgent(rawUa: string): string {
  return rawUa
    .replace(/(\(KHTML,\s*like\s*Gecko\)\s+).*?(?=Chrome\/)/i, '$1')
    .replace(/\s*Electron\/\S+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
