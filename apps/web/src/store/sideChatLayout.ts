export const SIDECHAT_WIDTH_STORAGE_KEY = 'wb-sidechat-width';
export const DEFAULT_SIDECHAT_WIDTH = 360;
export const MIN_SIDECHAT_WIDTH = 260;
export const MAX_SIDECHAT_WIDTH = 480;
export const MIN_MAIN_CHAT_WIDTH = 420;

export function clampSideChatWidth(width: number): number {
  return Math.max(MIN_SIDECHAT_WIDTH, Math.min(MAX_SIDECHAT_WIDTH, Math.round(width)));
}

export function getSavedSideChatWidth(): number {
  if (typeof window === 'undefined') return DEFAULT_SIDECHAT_WIDTH;
  try {
    const raw = window.localStorage.getItem(SIDECHAT_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDECHAT_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampSideChatWidth(parsed) : DEFAULT_SIDECHAT_WIDTH;
  } catch {
    return DEFAULT_SIDECHAT_WIDTH;
  }
}

export function saveSideChatWidth(width: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SIDECHAT_WIDTH_STORAGE_KEY, String(clampSideChatWidth(width)));
  } catch {
    /* ignore storage errors */
  }
}

export function canCoexistOuterAndSideChat(opts: {
  readonly viewportWidth: number;
  readonly sidebarOpen: boolean;
  readonly rightDrawerWidth: number;
  readonly sideChatWidth: number;
}): boolean {
  const outerChromeWidth = 20 + (opts.sidebarOpen ? 258 : 0) + 10 + opts.rightDrawerWidth;
  return opts.viewportWidth - outerChromeWidth - opts.sideChatWidth >= MIN_MAIN_CHAT_WIDTH;
}
