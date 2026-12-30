import { getDesktopBridge } from '@/api/desktopBridge';

function legacyCopyInsideActiveContext(text: string): boolean {
  if (typeof document === 'undefined') return false;
  const previousFocus =
    typeof HTMLElement !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const container = previousFocus?.closest('[role="dialog"]') ?? document.body;
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  container.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  const bridge = getDesktopBridge();
  if (typeof bridge?.writeClipboardText === 'function') {
    try {
      if (await bridge.writeClipboardText(text)) return true;
    } catch {
      // Fall through to web clipboard APIs
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback
    }
  }
  return legacyCopyInsideActiveContext(text);
}
