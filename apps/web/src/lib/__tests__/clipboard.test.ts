import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from '../clipboard';

afterEach(() => {
  vi.unstubAllGlobals();
});

function createFakeDocument(opts: {
  readonly execCopyResult: boolean;
  readonly inDialog?: boolean;
}) {
  class FakeHTMLElement {
    value = '';
    style: { cssText: string } = { cssText: '' };
    attributes = new Map<string, string>();
    selected = false;
    removed = false;
    focused = false;
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    }
    select() {
      this.selected = true;
    }
    remove() {
      this.removed = true;
    }
    focus() {
      this.focused = true;
    }
  }

  const appendedTo: string[] = [];
  const dialogEl = {
    append: (el: FakeHTMLElement) => {
      appendedTo.push('dialog');
      return el;
    },
  };
  const bodyEl = {
    append: (el: FakeHTMLElement) => {
      appendedTo.push('body');
      return el;
    },
  };
  const activeElement = new FakeHTMLElement();
  Object.assign(activeElement, {
    closest: (selector: string) =>
      opts.inDialog && selector === '[role="dialog"]' ? dialogEl : null,
  });

  const createdFields: FakeHTMLElement[] = [];
  const execCommand = vi.fn(() => opts.execCopyResult);

  vi.stubGlobal('HTMLElement', FakeHTMLElement);
  vi.stubGlobal('document', {
    activeElement,
    body: bodyEl,
    createElement: (tag: string) => {
      expect(tag).toBe('textarea');
      const el = new FakeHTMLElement();
      createdFields.push(el);
      return el;
    },
    execCommand,
  });

  return { appendedTo, activeElement, createdFields, execCommand };
}

describe('copyTextToClipboard', () => {
  it('uses desktop bridge writeClipboardText first without calling navigator.clipboard', async () => {
    const bridgeWrite = vi.fn(async () => true);
    const navWrite = vi.fn(async () => {});
    vi.stubGlobal('window', { izzyDesktop: { writeClipboardText: bridgeWrite } });
    vi.stubGlobal('navigator', { clipboard: { writeText: navWrite } });

    const ok = await copyTextToClipboard('hello-desktop');

    expect(ok).toBe(true);
    expect(bridgeWrite).toHaveBeenCalledWith('hello-desktop');
    expect(navWrite).not.toHaveBeenCalled();
  });

  it('falls back to navigator.clipboard.writeText when desktop bridge is absent or fails', async () => {
    const navWrite = vi.fn(async () => {});
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { clipboard: { writeText: navWrite } });

    expect(await copyTextToClipboard('no-bridge')).toBe(true);
    expect(navWrite).toHaveBeenCalledWith('no-bridge');

    const failingBridge = vi.fn(async () => false);
    vi.stubGlobal('window', { izzyDesktop: { writeClipboardText: failingBridge } });

    expect(await copyTextToClipboard('bridge-false')).toBe(true);
    expect(failingBridge).toHaveBeenCalledWith('bridge-false');
    expect(navWrite).toHaveBeenCalledWith('bridge-false');

    const rejectingBridge = vi.fn(async () => {
      throw new Error('ipc failed');
    });
    vi.stubGlobal('window', { izzyDesktop: { writeClipboardText: rejectingBridge } });

    expect(await copyTextToClipboard('bridge-throw')).toBe(true);
    expect(rejectingBridge).toHaveBeenCalledWith('bridge-throw');
    expect(navWrite).toHaveBeenCalledWith('bridge-throw');
  });

  it('falls back to execCommand inside the active dialog when navigator.clipboard rejects', async () => {
    const navWrite = vi.fn(async () => {
      throw new Error('permission denied');
    });
    vi.stubGlobal('window', {});
    vi.stubGlobal('navigator', { clipboard: { writeText: navWrite } });
    const fakeDoc = createFakeDocument({ execCopyResult: true, inDialog: true });

    const ok = await copyTextToClipboard('inside-dialog');

    expect(ok).toBe(true);
    expect(fakeDoc.appendedTo).toEqual(['dialog']);
    expect(fakeDoc.execCommand).toHaveBeenCalledWith('copy');
    expect(fakeDoc.createdFields[0]?.selected).toBe(true);
    expect(fakeDoc.createdFields[0]?.removed).toBe(true);
    expect(fakeDoc.activeElement.focused).toBe(true);
  });

  it('returns false when all clipboard mechanisms fail', async () => {
    const bridgeWrite = vi.fn(async () => false);
    const navWrite = vi.fn(async () => {
      throw new Error('denied');
    });
    vi.stubGlobal('window', { izzyDesktop: { writeClipboardText: bridgeWrite } });
    vi.stubGlobal('navigator', { clipboard: { writeText: navWrite } });
    createFakeDocument({ execCopyResult: false });

    const ok = await copyTextToClipboard('fail-all');

    expect(ok).toBe(false);
  });
});
