import type { PageThemeColors, WebElementAnchor } from '@izzy/shared';
import type { DraftWebScreenshot } from '@/store/webAnnotationStoreTypes';
import type { WebAnnotatorTransport } from './annotatorTypes';
import { captureAnnotatedElementScreenshot } from './screenshotCapture';

export const CAPTURE_READY_TIMEOUT_MS = 150;

export function readAnnotatorThemeColors(): PageThemeColors {
  if (typeof window === 'undefined' || typeof getComputedStyle !== 'function') {
    return {
      accent: '#7287fd',
      accentForeground: '#ffffff',
      accentSoft: 'rgba(114, 135, 253, 0.14)',
    };
  }
  const styles = getComputedStyle(document.documentElement);
  return {
    accent: styles.getPropertyValue('--primary').trim() || '#7287fd',
    accentForeground: styles.getPropertyValue('--primary-foreground').trim() || '#ffffff',
    accentSoft: styles.getPropertyValue('--primary-soft').trim() || 'rgba(114, 135, 253, 0.14)',
  };
}

export function captureSurfaceElementScreenshot(opts: {
  readonly transport: WebAnnotatorTransport;
  readonly anchor: WebElementAnchor;
  readonly captureWaiters: Map<string, () => void>;
}): Promise<DraftWebScreenshot | undefined> {
  const accentColor = readAnnotatorThemeColors().accent;
  if (opts.transport.captureRegion) {
    const waitForReady = new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          resolve();
        }
      };
      opts.captureWaiters.set(opts.anchor.elementKey, finish);
      globalThis.setTimeout(() => {
        opts.captureWaiters.delete(opts.anchor.elementKey);
        finish();
      }, CAPTURE_READY_TIMEOUT_MS);
    });
    opts.transport.sendCommand({ type: 'prepare_capture', elementKey: opts.anchor.elementKey });
    return waitForReady
      .then(() =>
        captureAnnotatedElementScreenshot({
          transport: opts.transport,
          elementRect: opts.anchor.rect,
          viewportSize: opts.anchor.viewport,
          accentColor,
        }),
      )
      .finally(() => opts.transport.sendCommand({ type: 'finish_capture' }));
  }
  if (opts.transport.captureElementSnapshot) {
    return opts.transport.captureElementSnapshot({
      elementKey: opts.anchor.elementKey,
      rect: opts.anchor.rect,
      viewport: opts.anchor.viewport,
      accentColor,
    });
  }
  return Promise.resolve(undefined);
}
