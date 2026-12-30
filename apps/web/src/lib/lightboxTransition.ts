import { flushSync } from 'react-dom';

export const LIGHTBOX_VIEW_TRANSITION_NAME = 'izzy-lightbox-media';
export const LIGHTBOX_MEDIA_SELECTOR = '[data-lightbox-media="true"]';

let activeSourceEl: HTMLElement | null = null;
let transitionSeq = 0;

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function isVisibleInViewport(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected || typeof window === 'undefined') return false;
  const rect = el.getBoundingClientRect();
  return (
    rect.width > 0 &&
    rect.height > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth
  );
}

function waitForDecoded(img: HTMLImageElement, timeoutMs = 80): Promise<void> {
  if (img.complete && img.naturalWidth > 0) {
    return Promise.resolve();
  }
  if (typeof img.decode !== 'function') {
    return Promise.resolve();
  }
  return Promise.race([
    img.decode().catch(() => {}),
    new Promise<void>((resolve) => {
      setTimeout(resolve, timeoutMs);
    }),
  ]);
}

function restoreTriggerFocus(sourceEl: HTMLElement | null): void {
  if (typeof document === 'undefined' || !sourceEl?.isConnected) return;
  if (document.activeElement && document.activeElement !== document.body) return;
  const focusTarget = sourceEl.closest<HTMLElement>('button, [tabindex]') ?? sourceEl;
  focusTarget.focus({ preventScroll: true });
}

/**
 * Coordinates same-document View Transitions when opening or closing the media lightbox.
 * Guarantees at most one element carries `view-transition-name` per snapshot.
 */
export function runLightboxViewTransition(
  nextItem: unknown,
  sourceEl: HTMLElement | null | undefined,
  commit: () => void,
): void {
  transitionSeq += 1;
  const seq = transitionSeq;

  if (
    typeof document === 'undefined' ||
    typeof document.startViewTransition !== 'function' ||
    prefersReducedMotion()
  ) {
    if (!nextItem) {
      const returnEl = activeSourceEl;
      activeSourceEl = null;
      commit();
      restoreTriggerFocus(returnEl);
      return;
    }
    activeSourceEl = sourceEl ?? null;
    commit();
    return;
  }

  if (nextItem) {
    if (activeSourceEl) {
      activeSourceEl.style.viewTransitionName = '';
    }
    const validSource = isVisibleInViewport(sourceEl ?? null) ? sourceEl! : null;
    activeSourceEl = validSource;
    if (validSource) {
      validSource.style.viewTransitionName = LIGHTBOX_VIEW_TRANSITION_NAME;
    }

    let lightboxTarget: HTMLImageElement | null = null;
    const transition = document.startViewTransition(async () => {
      if (validSource) {
        validSource.style.viewTransitionName = '';
      }
      flushSync(commit);
      lightboxTarget = document.querySelector<HTMLImageElement>(LIGHTBOX_MEDIA_SELECTOR);
      if (lightboxTarget) {
        lightboxTarget.style.viewTransitionName = LIGHTBOX_VIEW_TRANSITION_NAME;
        await waitForDecoded(lightboxTarget);
      }
    });

    void transition.finished.finally(() => {
      if (validSource && seq === transitionSeq) {
        validSource.style.viewTransitionName = '';
      }
      if (lightboxTarget && seq === transitionSeq) {
        lightboxTarget.style.viewTransitionName = '';
      }
    });
    return;
  }

  const currentLightboxImg = document.querySelector<HTMLElement>(LIGHTBOX_MEDIA_SELECTOR);
  const returnSource = isVisibleInViewport(activeSourceEl) ? activeSourceEl : null;
  if (currentLightboxImg) {
    currentLightboxImg.style.viewTransitionName = LIGHTBOX_VIEW_TRANSITION_NAME;
  }

  const transition = document.startViewTransition(() => {
    if (currentLightboxImg) {
      currentLightboxImg.style.viewTransitionName = '';
    }
    if (returnSource) {
      returnSource.style.viewTransitionName = LIGHTBOX_VIEW_TRANSITION_NAME;
    }
    flushSync(commit);
  });

  void transition.finished.finally(() => {
    if (currentLightboxImg) {
      currentLightboxImg.style.viewTransitionName = '';
    }
    if (returnSource) {
      returnSource.style.viewTransitionName = '';
    }
    if (seq === transitionSeq) {
      activeSourceEl = null;
      restoreTriggerFocus(returnSource);
    }
  });
}
