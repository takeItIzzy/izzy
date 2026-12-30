import type { ShareActionStep, ShareActionStepKind } from '../../domain/share';
import { describeInteractiveElement } from '../runtime/selector';

const MAX_TRAIL_STEPS = 50;
const DOM_MUTATION_WINDOW_MS = 150;
const INPUT_DEBOUNCE_MS = 500;
const INTERACTIVE_SELECTOR = 'button,a,input,select,textarea,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="switch"],[role="checkbox"],summary';

export interface ActionTrailRecorder {
  getSteps(): ShareActionStep[];
  destroy(): void;
}

function isSensitiveField(el: Element): boolean {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) {
    return el.hasAttribute?.('data-sensitive') ?? false;
  }
  const type = el.getAttribute('type')?.toLowerCase() ?? '';
  const autocomplete = el.getAttribute('autocomplete')?.toLowerCase() ?? '';
  return (
    type === 'password' ||
    type === 'hidden' ||
    autocomplete.includes('password') ||
    autocomplete.includes('cc-') ||
    el.hasAttribute('data-sensitive')
  );
}

function isInsideOwnUi(ev: Event, ownHosts: readonly Element[]): boolean {
  const path = typeof ev.composedPath === 'function' ? ev.composedPath() : [];
  for (const host of ownHosts) {
    if (path.includes(host)) return true;
    if (ev.target instanceof Node && host.contains(ev.target)) return true;
  }
  return false;
}

function currentRoutePath(win: Window): string {
  try {
    return `${win.location.pathname}${win.location.search}${win.location.hash}` || '/';
  } catch {
    return '/';
  }
}

export function createActionTrailRecorder(opts: {
  readonly doc: Document;
  readonly win: Window;
  readonly getOwnHosts: () => readonly Element[];
  readonly maxSteps?: number;
  readonly now?: () => number;
}): ActionTrailRecorder {
  const { doc, win, getOwnHosts } = opts;
  const maxSteps = opts.maxSteps ?? MAX_TRAIL_STEPS;
  const now = opts.now ?? (() => Date.now());
  const steps: ShareActionStep[] = [];
  let lastRoute = currentRoutePath(win);
  let lastMutationAt = 0;
  let pendingInputTimer: number | null = null;
  let destroyed = false;

  const pushStep = (
    kind: ShareActionStepKind,
    label: string,
    extra?: { targetTag?: string; targetSelector?: string; routePath?: string },
  ): void => {
    if (destroyed) return;
    const cleanLabel = label.trim().slice(0, 160);
    if (!cleanLabel) return;
    const ts = now();
    const prev = steps[steps.length - 1];
    if (
      prev &&
      prev.kind === kind &&
      prev.label === cleanLabel &&
      prev.targetSelector === extra?.targetSelector &&
      prev.routePath === extra?.routePath
    ) {
      prev.repeatCount = Math.min(999, prev.repeatCount + 1);
      prev.ts = ts;
      return;
    }
    steps.push({
      kind,
      label: cleanLabel,
      ...(extra?.targetTag ? { targetTag: extra.targetTag.slice(0, 32) } : {}),
      ...(extra?.targetSelector ? { targetSelector: extra.targetSelector.slice(0, 256) } : {}),
      ...(extra?.routePath ? { routePath: extra.routePath.slice(0, 512) } : {}),
      repeatCount: 1,
      ts,
    });
    while (steps.length > maxSteps) {
      steps.shift();
    }
  };

  const mutationObserver =
    typeof MutationObserver === 'function' && doc.documentElement
      ? new MutationObserver(() => {
          lastMutationAt = now();
        })
      : null;
  mutationObserver?.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'open', 'aria-selected', 'aria-expanded'],
  });

  const recordRouteIfChanged = (): void => {
    const nextRoute = currentRoutePath(win);
    if (nextRoute !== lastRoute) {
      lastRoute = nextRoute;
      pushStep('route', `跳转 ${nextRoute}`, { routePath: nextRoute });
    }
  };

  const onClick = (ev: MouseEvent): void => {
    if (destroyed || isInsideOwnUi(ev, getOwnHosts())) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const interactive = target.closest(INTERACTIVE_SELECTOR) ?? target;
    const isInteractive = interactive.matches(INTERACTIVE_SELECTOR);
    const clickAt = now();
    const desc = describeInteractiveElement(interactive, doc);
    const route = currentRoutePath(win);

    win.setTimeout(() => {
      if (destroyed) return;
      const domChanged = lastMutationAt >= clickAt;
      const routeChanged = currentRoutePath(win) !== route;
      if (!isInteractive && !domChanged && !routeChanged) {
        return;
      }
      pushStep('click', `点击「${desc.label}」`, {
        targetTag: desc.tagName,
        targetSelector: desc.selector,
        routePath: route,
      });
    }, DOM_MUTATION_WINDOW_MS);
  };

  const onChange = (ev: Event): void => {
    if (destroyed || isInsideOwnUi(ev, getOwnHosts())) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    const desc = describeInteractiveElement(target, doc);
    if (isSensitiveField(target)) {
      pushStep('change', `修改「${desc.label}」`, {
        targetTag: desc.tagName,
        targetSelector: desc.selector,
        routePath: currentRoutePath(win),
      });
      return;
    }
    let summary = `切换「${desc.label}」`;
    if (target instanceof HTMLSelectElement) {
      const selected = target.selectedOptions?.[0]?.textContent?.trim();
      if (selected) summary = `选择「${selected.slice(0, 40)}」`;
    } else if (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'radio')) {
      summary = `${target.checked ? '勾选' : '取消勾选'}「${desc.label}」`;
    }
    pushStep('change', summary, {
      targetTag: desc.tagName,
      targetSelector: desc.selector,
      routePath: currentRoutePath(win),
    });
  };

  const onInput = (ev: Event): void => {
    if (destroyed || isInsideOwnUi(ev, getOwnHosts())) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (!target) return;
    if (pendingInputTimer !== null) win.clearTimeout(pendingInputTimer);
    pendingInputTimer = win.setTimeout(() => {
      pendingInputTimer = null;
      if (destroyed) return;
      const desc = describeInteractiveElement(target, doc);
      const label = isSensitiveField(target)
        ? `在输入框「${desc.label}」中输入内容`
        : `在「${desc.label}」输入内容`;
      pushStep('input', label, {
        targetTag: desc.tagName,
        targetSelector: desc.selector,
        routePath: currentRoutePath(win),
      });
    }, INPUT_DEBOUNCE_MS) as unknown as number;
  };

  const onSubmit = (ev: Event): void => {
    if (destroyed || isInsideOwnUi(ev, getOwnHosts())) return;
    const target = ev.target instanceof Element ? ev.target : null;
    const desc = target ? describeInteractiveElement(target, doc) : null;
    pushStep('submit', desc ? `提交表单「${desc.label}」` : '提交表单', {
      ...(desc ? { targetTag: desc.tagName, targetSelector: desc.selector } : {}),
      routePath: currentRoutePath(win),
    });
  };

  const onKeyDown = (ev: KeyboardEvent): void => {
    if (destroyed || isInsideOwnUi(ev, getOwnHosts())) return;
    const isModK = (ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k';
    if (ev.key === 'Escape' || isModK || (ev.key === 'Enter' && ev.target instanceof HTMLInputElement)) {
      const label = isModK ? '按下快捷键 Cmd/Ctrl+K' : `按下按键 ${ev.key}`;
      pushStep('keydown', label, { routePath: currentRoutePath(win) });
    }
  };

  const origPushState = win.history?.pushState?.bind(win.history);
  const origReplaceState = win.history?.replaceState?.bind(win.history);
  if (origPushState) {
    win.history.pushState = (...args) => {
      origPushState(...args);
      recordRouteIfChanged();
    };
  }
  if (origReplaceState) {
    win.history.replaceState = (...args) => {
      origReplaceState(...args);
      recordRouteIfChanged();
    };
  }

  doc.addEventListener('click', onClick, true);
  doc.addEventListener('change', onChange, true);
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('submit', onSubmit, true);
  win.addEventListener('keydown', onKeyDown, true);
  win.addEventListener('popstate', recordRouteIfChanged);
  win.addEventListener('hashchange', recordRouteIfChanged);

  return {
    getSteps() {
      recordRouteIfChanged();
      return [...steps];
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (pendingInputTimer !== null) win.clearTimeout(pendingInputTimer);
      mutationObserver?.disconnect();
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('change', onChange, true);
      doc.removeEventListener('input', onInput, true);
      doc.removeEventListener('submit', onSubmit, true);
      win.removeEventListener('keydown', onKeyDown, true);
      win.removeEventListener('popstate', recordRouteIfChanged);
      win.removeEventListener('hashchange', recordRouteIfChanged);
      if (origPushState) win.history.pushState = origPushState;
      if (origReplaceState) win.history.replaceState = origReplaceState;
    },
  };
}
