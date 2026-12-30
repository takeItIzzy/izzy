import { describe, expect, it, vi } from 'vitest';
import { createActionTrailRecorder } from '../shareRuntime/actionTrailRecorder';

function makeFakeDom() {
  const docListeners = new Map<string, Array<(ev: unknown) => void>>();
  const winListeners = new Map<string, Array<(ev: unknown) => void>>();
  let observerCallback: (() => void) | null = null;
  let disconnectCalled = false;

  const OriginalMutationObserver = globalThis.MutationObserver;
  const OriginalHtmlInput = globalThis.HTMLInputElement;
  const OriginalHtmlSelect = globalThis.HTMLSelectElement;
  const OriginalHtmlTextArea = globalThis.HTMLTextAreaElement;
  const OriginalElement = globalThis.Element;
  const OriginalNode = globalThis.Node;

  class FakeNode {
    contains() {
      return false;
    }
  }
  class FakeElement extends FakeNode {
    constructor(
      readonly tagName: string,
      readonly attrs: Record<string, string> = {},
      readonly textContent = '',
    ) {
      super();
    }
    getAttribute(name: string) {
      return this.attrs[name] ?? null;
    }
    hasAttribute(name: string) {
      return name in this.attrs;
    }
    matches(sel: string) {
      const upper = this.tagName.toLowerCase();
      return sel.split(',').some((part) => part.trim() === upper || part.trim() === `[role="${this.attrs.role}"]`);
    }
    closest(sel: string) {
      return this.matches(sel) ? this : null;
    }
    querySelector() {
      return null;
    }
  }
  class FakeInput extends FakeElement {
    type: string;
    checked = false;
    constructor(attrs: Record<string, string> = {}) {
      super('INPUT', attrs, '');
      this.type = attrs.type ?? 'text';
    }
  }
  class FakeSelect extends FakeElement {
    selectedOptions = [{ textContent: '企业版' }];
    constructor(attrs: Record<string, string> = {}) {
      super('SELECT', attrs, '');
    }
  }
  class FakeTextArea extends FakeElement {}
  class FakeMutationObserver {
    constructor(cb: () => void) {
      observerCallback = cb;
    }
    observe() {}
    disconnect() {
      disconnectCalled = true;
    }
  }

  Object.assign(globalThis, {
    Node: FakeNode,
    Element: FakeElement,
    HTMLInputElement: FakeInput,
    HTMLSelectElement: FakeSelect,
    HTMLTextAreaElement: FakeTextArea,
    MutationObserver: FakeMutationObserver,
  });

  const doc = {
    documentElement: new FakeElement('HTML'),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type: string, cb: (ev: unknown) => void) => {
      const list = docListeners.get(type) ?? [];
      list.push(cb);
      docListeners.set(type, list);
    },
    removeEventListener: (type: string, cb: (ev: unknown) => void) => {
      docListeners.set(type, (docListeners.get(type) ?? []).filter((f) => f !== cb));
    },
  } as unknown as Document;

  const win = {
    location: { pathname: '/orders', search: '', hash: '' },
    history: {
      pushState: (_s: unknown, _t: string, url?: string) => {
        if (url) win.location.pathname = url;
      },
      replaceState: () => {},
    },
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    addEventListener: (type: string, cb: (ev: unknown) => void) => {
      const list = winListeners.get(type) ?? [];
      list.push(cb);
      winListeners.set(type, list);
    },
    removeEventListener: (type: string, cb: (ev: unknown) => void) => {
      winListeners.set(type, (winListeners.get(type) ?? []).filter((f) => f !== cb));
    },
  } as unknown as Window;

  return {
    doc,
    win,
    FakeElement,
    FakeInput,
    FakeSelect,
    emitDoc: (type: string, ev: unknown) => (docListeners.get(type) ?? []).forEach((fn) => fn(ev)),
    triggerMutation: () => observerCallback?.(),
    wasDisconnected: () => disconnectCalled,
    restore: () => {
      Object.assign(globalThis, {
        MutationObserver: OriginalMutationObserver,
        HTMLInputElement: OriginalHtmlInput,
        HTMLSelectElement: OriginalHtmlSelect,
        HTMLTextAreaElement: OriginalHtmlTextArea,
        Element: OriginalElement,
        Node: OriginalNode,
      });
    },
  };
}

describe('actionTrailRecorder', () => {
  it('filters no-op clicks, coalesces repeats, redacts password inputs, records routes, and caps at 50 steps', () => {
    vi.useFakeTimers();
    const dom = makeFakeDom();
    try {
      const recorder = createActionTrailRecorder({
        doc: dom.doc,
        win: dom.win,
        getOwnHosts: () => [],
      });

      // No-op div click without DOM mutation should be dropped
      dom.emitDoc('click', { target: new dom.FakeElement('DIV', {}, '空白') });
      vi.advanceTimersByTime(200);
      expect(recorder.getSteps()).toHaveLength(0);

      // Div click WITH DOM mutation should be kept
      const tab = new dom.FakeElement('DIV', { 'aria-label': '高级设置' }, '高级设置');
      dom.emitDoc('click', { target: tab });
      dom.triggerMutation();
      vi.advanceTimersByTime(200);
      expect(recorder.getSteps()).toHaveLength(1);

      // Repeated button clicks coalesce
      const plusBtn = new dom.FakeElement('BUTTON', {}, '+');
      dom.emitDoc('click', { target: plusBtn });
      vi.advanceTimersByTime(200);
      dom.emitDoc('click', { target: plusBtn });
      vi.advanceTimersByTime(200);
      const afterPlus = recorder.getSteps();
      expect(afterPlus).toHaveLength(2);
      expect(afterPlus[1]?.repeatCount).toBe(2);

      // Password input must never leak values
      const pwd = new dom.FakeInput({ type: 'password', 'aria-label': '登录密码' });
      dom.emitDoc('change', { target: pwd });
      dom.emitDoc('input', { target: pwd });
      vi.advanceTimersByTime(600);
      const pwdSteps = recorder.getSteps().filter((s) => s.label.includes('登录密码'));
      expect(pwdSteps).toHaveLength(2);
      expect(JSON.stringify(pwdSteps)).not.toContain('secret');

      // Select records chosen label
      dom.emitDoc('change', { target: new dom.FakeSelect({ 'aria-label': '套餐' }) });
      expect(recorder.getSteps().at(-1)?.label).toBe('选择「企业版」');

      // Route change captured
      dom.win.history.pushState({}, '', '/checkout');
      expect(recorder.getSteps().at(-1)?.kind).toBe('route');

      // Cap at 50 steps
      for (let i = 0; i < 60; i += 1) {
        dom.win.history.pushState({}, '', `/step-${i}`);
      }
      expect(recorder.getSteps()).toHaveLength(50);

      recorder.destroy();
      expect(dom.wasDisconnected()).toBe(true);
    } finally {
      dom.restore();
      vi.useRealTimers();
    }
  });
});
