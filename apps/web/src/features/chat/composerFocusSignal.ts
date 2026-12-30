export type MainComposerFocusMode = 'draft-only' | 'any';

const listeners = new Set<(mode: MainComposerFocusMode) => void>();

export function subscribeMainComposerFocus(
  listener: (mode: MainComposerFocusMode) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function requestMainComposerFocus(mode: MainComposerFocusMode = 'draft-only'): void {
  for (const listener of listeners) {
    listener(mode);
  }
}
