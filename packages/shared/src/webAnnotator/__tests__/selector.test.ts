import { describe, expect, it } from 'vitest';
import {
  buildStableCssSelector,
  collectTargetStack,
  extractElementAnchor,
  findHitIframeContainer,
  pickTargetElement,
} from '../runtime/selector';

function makeFakeEl(opts: {
  tagName: string;
  attrs?: Record<string, string>;
  text?: string;
  rect?: { left: number; top: number; width: number; height: number };
  parent?: Element | null;
  prev?: Element | null;
  children?: Element[];
}): Element {
  const attrs = opts.attrs ?? {};
  const rect = opts.rect ?? { left: 10, top: 20, width: 100, height: 40 };
  return {
    tagName: opts.tagName.toUpperCase(),
    id: attrs.id ?? '',
    textContent: opts.text ?? '',
    innerText: opts.text ?? '',
    parentElement: opts.parent ?? null,
    previousElementSibling: opts.prev ?? null,
    children: opts.children ?? [],
    getAttribute: (name: string) => attrs[name] ?? null,
    getBoundingClientRect: () =>
      ({
        left: rect.left,
        top: rect.top,
        right: rect.left + rect.width,
        bottom: rect.top + rect.height,
        width: rect.width,
        height: rect.height,
        x: rect.left,
        y: rect.top,
        toJSON: () => ({}),
      }) as DOMRect,
  } as unknown as Element;
}

function makeStyle(overrides: Partial<CSSStyleDeclaration> = {}): CSSStyleDeclaration {
  return {
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    overflowX: 'visible',
    overflowY: 'visible',
    ...overrides,
  } as CSSStyleDeclaration;
}

function makeFakeWin(styles: Map<Element, CSSStyleDeclaration>): Window {
  return {
    getComputedStyle: (el: Element) => styles.get(el) ?? makeStyle(),
  } as unknown as Window;
}

function linkParent(parent: Element, children: Element[]): void {
  (parent as unknown as { children: Element[] }).children = children;
  for (const child of children) {
    (child as unknown as { parentElement: Element | null }).parentElement = parent;
  }
}

describe('web annotator selector & hit testing', () => {
  it('prefers unique #id and data-testid selectors', () => {
    const btn = makeFakeEl({ tagName: 'button', attrs: { id: 'hero-cta' }, text: 'Start' });
    const docById = {
      querySelectorAll: (sel: string) => (sel === '#hero-cta' ? [btn] : []),
    } as unknown as Document;
    expect(buildStableCssSelector(btn, docById)).toBe('#hero-cta');

    const card = makeFakeEl({
      tagName: 'div',
      attrs: { 'data-testid': 'pricing-card' },
      text: 'Pro',
    });
    const docByTestId = {
      querySelectorAll: (sel: string) =>
        sel === 'div[data-testid="pricing-card"]' ? [card] : [],
    } as unknown as Document;
    expect(buildStableCssSelector(card, docByTestId)).toBe('div[data-testid="pricing-card"]');
  });

  it('skips overlay host descendants and stops at outer iframe container', () => {
    const host = makeFakeEl({ tagName: 'div' });
    const pin = makeFakeEl({ tagName: 'div', parent: host });
    const iframe = makeFakeEl({ tagName: 'iframe', rect: { left: 0, top: 0, width: 300, height: 200 } });
    const body = makeFakeEl({ tagName: 'body', rect: { left: 0, top: 0, width: 1280, height: 800 } });

    expect(pickTargetElement([pin, iframe, body], host)).toBe(iframe);
    expect(pickTargetElement([host, body], host)).toBe(body);
  });

  it('clamps pinAnchorRatio to [0, 1] and truncates long text/html excerpts', () => {
    const el = makeFakeEl({
      tagName: 'button',
      attrs: { id: 'submit', role: 'button' },
      text: 'A'.repeat(400),
      rect: { left: 100, top: 200, width: 200, height: 50 },
    });
    const doc = { querySelectorAll: () => [el] } as unknown as Document;
    const anchor = extractElementAnchor({
      element: el,
      elementKey: 'el_1',
      clickClientX: 500,
      clickClientY: 100,
      rootDoc: doc,
      viewportWidth: 1280,
      viewportHeight: 800,
    });
    expect(anchor.pinAnchorRatio).toEqual({ rx: 1, ry: 0 });
    expect(anchor.textExcerpt.length).toBeLessThanOrEqual(240);
    expect(anchor.htmlSnippet.length).toBeLessThanOrEqual(500);
    expect(anchor.role).toBe('button');
  });

  it('finds a visible nested iframe container while letting covering overlays win', () => {
    const section = makeFakeEl({
      tagName: 'section',
      rect: { left: 0, top: 0, width: 600, height: 400 },
    });
    const iframe = makeFakeEl({
      tagName: 'iframe',
      parent: section,
      rect: { left: 20, top: 40, width: 300, height: 150 },
    });
    const stickyHeader = makeFakeEl({
      tagName: 'header',
      rect: { left: 0, top: 0, width: 600, height: 80 },
    });
    const body = makeFakeEl({
      tagName: 'body',
      rect: { left: 0, top: 0, width: 600, height: 800 },
    });
    const doc = {
      getElementsByTagName: (tag: string) => (tag === 'iframe' ? [iframe] : []),
    } as unknown as Document;

    expect(findHitIframeContainer(doc, 100, 100, [section, body], null)).toBe(iframe);
    expect(findHitIframeContainer(doc, 100, 60, [stickyHeader, section, body], null)).toBeNull();
    expect(findHitIframeContainer(doc, 500, 100, [section, body], null)).toBeNull();
  });

  it('keeps default collectTargetStack minimal: skips hidden/overlayHost, normalizes SVG primitives, preserves paint order', () => {
    const host = makeFakeEl({ tagName: 'div' });
    const pin = makeFakeEl({ tagName: 'div', parent: host });
    const invisible = makeFakeEl({ tagName: 'div', rect: { left: 0, top: 0, width: 300, height: 300 } });
    const hidden = makeFakeEl({ tagName: 'div', rect: { left: 0, top: 0, width: 300, height: 300 } });
    const iconSvg = makeFakeEl({ tagName: 'svg', rect: { left: 10, top: 10, width: 24, height: 24 } });
    const iconPath = makeFakeEl({ tagName: 'path', rect: { left: 12, top: 12, width: 20, height: 20 } });
    const link = makeFakeEl({ tagName: 'a', rect: { left: 0, top: 0, width: 56, height: 44 } });
    const nav = makeFakeEl({ tagName: 'nav', rect: { left: 0, top: 0, width: 248, height: 56 } });
    linkParent(iconSvg, [iconPath]);
    linkParent(link, [iconSvg]);
    linkParent(nav, [link]);

    const win = makeFakeWin(
      new Map([
        [invisible, makeStyle({ opacity: '0' })],
        [hidden, makeStyle({ visibility: 'hidden' })],
      ]),
    );
    const doc = {
      elementsFromPoint: () => [pin, invisible, hidden, iconPath, iconSvg, link, nav],
      getElementsByTagName: () => [],
    } as unknown as Document;

    expect(pickTargetElement([pin, invisible, hidden, iconPath, iconSvg, link, nav], host, { win })).toBe(
      iconSvg,
    );
    expect(collectTargetStack(doc, 20, 20, host, { win })).toEqual([iconSvg, link, nav]);
  });

  it('orders layers smallest-area-first in deep mode beneath a full-screen transparent overlay', () => {
    const body = makeFakeEl({ tagName: 'body', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const section = makeFakeEl({ tagName: 'section', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const coverBtn = makeFakeEl({ tagName: 'button', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const coverSpan = makeFakeEl({ tagName: 'span', rect: { left: 16, top: 8, width: 609, height: 1169 } });
    const nav = makeFakeEl({ tagName: 'nav', rect: { left: 163, top: 1109, width: 248, height: 56 } });
    const tabLink = makeFakeEl({ tagName: 'a', rect: { left: 231, top: 1115, width: 56, height: 44 } });
    const iconSvg = makeFakeEl({ tagName: 'svg', rect: { left: 247, top: 1125, width: 24, height: 24 } });
    const iconPath = makeFakeEl({ tagName: 'path', rect: { left: 249, top: 1127, width: 20, height: 20 } });

    linkParent(iconSvg, [iconPath]);
    linkParent(tabLink, [iconSvg]);
    linkParent(nav, [tabLink]);
    linkParent(coverBtn, [coverSpan]);
    linkParent(section, [coverBtn, nav]);
    linkParent(body, [section]);

    const win = makeFakeWin(new Map());
    const doc = {
      body,
      elementsFromPoint: () => [coverSpan, coverBtn, iconPath, iconSvg, tabLink, nav, section, body],
      getElementsByTagName: () => [],
    } as unknown as Document;

    expect(collectTargetStack(doc, 259, 1137, null, { win })).toEqual([
      coverSpan,
      coverBtn,
      iconSvg,
      tabLink,
      nav,
      section,
    ]);

    expect(collectTargetStack(doc, 259, 1137, null, { deep: true, win })).toEqual([
      iconSvg,
      tabLink,
      nav,
      coverSpan,
      coverBtn,
      section,
    ]);
  });

  it('discovers pointer-events: none cover heading in deep mode while excluding aria-hidden and clipped cards', () => {
    const body = makeFakeEl({ tagName: 'body', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const cover = makeFakeEl({ tagName: 'div', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const coverBtn = makeFakeEl({ tagName: 'button', rect: { left: 0, top: 0, width: 641, height: 1185 } });
    const scrim = makeFakeEl({
      tagName: 'div',
      attrs: { 'aria-hidden': 'true' },
      rect: { left: 0, top: 0, width: 641, height: 1185 },
    });
    const textWrap = makeFakeEl({ tagName: 'div', rect: { left: 0, top: 780, width: 641, height: 300 } });
    const heading = makeFakeEl({
      tagName: 'h2',
      text: 'Cover Hook',
      rect: { left: 146, top: 832, width: 350, height: 96 },
    });
    const clippedClip = makeFakeEl({ tagName: 'div', rect: { left: 0, top: 0, width: 100, height: 100 } });
    const clippedHeading = makeFakeEl({
      tagName: 'h2',
      text: 'Offscreen',
      rect: { left: 146, top: 832, width: 200, height: 40 },
    });

    linkParent(textWrap, [heading]);
    linkParent(clippedClip, [clippedHeading]);
    linkParent(cover, [scrim, coverBtn, textWrap, clippedClip]);
    linkParent(body, [cover]);

    const win = makeFakeWin(
      new Map([[clippedClip, makeStyle({ overflowX: 'hidden', overflowY: 'hidden' })]]),
    );
    const doc = {
      body,
      elementsFromPoint: () => [coverBtn, cover, body],
      getElementsByTagName: () => [],
    } as unknown as Document;

    const deepStack = collectTargetStack(doc, 260, 860, null, { deep: true, win });
    expect(deepStack[0]).toBe(heading);
    expect(deepStack).not.toContain(scrim);
    expect(deepStack).not.toContain(clippedHeading);
  });
});
