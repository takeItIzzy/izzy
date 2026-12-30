export interface LocationWatcherHandle {
  destroy(): void;
}

export function createLocationWatcher(
  win: Window,
  doc: Document,
  onLocationChange: (url: string, title: string) => void,
): LocationWatcherHandle {
  let lastUrl = win.location?.href ?? '';
  let destroyed = false;

  const notifyIfChanged = (): void => {
    if (destroyed) return;
    const nextUrl = win.location?.href ?? '';
    if (!nextUrl || nextUrl === lastUrl) return;
    lastUrl = nextUrl;
    onLocationChange(nextUrl, doc.title ?? '');
  };

  const historyObj = win.history;
  const origPushState =
    historyObj && typeof historyObj.pushState === 'function' ? historyObj.pushState : null;
  const origReplaceState =
    historyObj && typeof historyObj.replaceState === 'function' ? historyObj.replaceState : null;

  const wrappedPushState: History['pushState'] | null = origPushState
    ? function pushStateWrapper(this: History, data: unknown, unused: string, url?: string | URL | null) {
        const res = origPushState.call(this, data, unused, url);
        notifyIfChanged();
        return res;
      }
    : null;

  const wrappedReplaceState: History['replaceState'] | null = origReplaceState
    ? function replaceStateWrapper(this: History, data: unknown, unused: string, url?: string | URL | null) {
        const res = origReplaceState.call(this, data, unused, url);
        notifyIfChanged();
        return res;
      }
    : null;

  if (historyObj && wrappedPushState) {
    try {
      historyObj.pushState = wrappedPushState;
    } catch {
      // Ignore read-only history overrides in restricted environments
    }
  }
  if (historyObj && wrappedReplaceState) {
    try {
      historyObj.replaceState = wrappedReplaceState;
    } catch {
      // Ignore read-only history overrides in restricted environments
    }
  }

  win.addEventListener('popstate', notifyIfChanged);
  win.addEventListener('hashchange', notifyIfChanged);

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      win.removeEventListener('popstate', notifyIfChanged);
      win.removeEventListener('hashchange', notifyIfChanged);
      if (historyObj && origPushState && historyObj.pushState === wrappedPushState) {
        try {
          historyObj.pushState = origPushState;
        } catch {
          // Ignore restore failure
        }
      }
      if (historyObj && origReplaceState && historyObj.replaceState === wrappedReplaceState) {
        try {
          historyObj.replaceState = origReplaceState;
        } catch {
          // Ignore restore failure
        }
      }
    },
  };
}
