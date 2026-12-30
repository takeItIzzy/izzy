export interface AnchorMatchHint {
  readonly expectedTagName?: string;
  readonly expectedTextExcerpt?: string;
}

const STABLE_ATTR_RE = /(?:#[a-zA-Z_-]|\[(?:data-testid|data-test-id|aria-label)=)/;

/**
 * Returns true when a selector relies on structural position (`:nth-of-type`)
 * or lacks an explicit identity attribute (`#id`, `data-testid`, `aria-label`) on the target segment.
 */
export function isFragileStructuralSelector(selector: string): boolean {
  const trimmed = selector.trim();
  if (!trimmed) return true;
  if (trimmed.includes(':nth-of-type(')) return true;
  const segments = trimmed.split('>');
  const targetSegment = segments[segments.length - 1]?.trim() ?? '';
  return !STABLE_ATTR_RE.test(targetSegment);
}

function normalizeText(raw: string): string {
  return raw.replace(/\s+/g, ' ').replace(/…$/, '').trim().toLowerCase();
}

function toSkeleton(raw: string): string {
  return raw.replace(/[\d\s]+/g, '');
}

function diceCoefficient(a: string, b: string): number {
  if (a.length < 2 || b.length < 2) return 0;
  const bigrams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const bg = a.slice(i, i + 2);
    bigrams.set(bg, (bigrams.get(bg) ?? 0) + 1);
  }
  let overlap = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const bg = b.slice(i, i + 2);
    const count = bigrams.get(bg) ?? 0;
    if (count > 0) {
      bigrams.set(bg, count - 1);
      overlap += 1;
    }
  }
  return (2 * overlap) / (a.length + b.length - 2);
}

/**
 * Validates that a DOM element matched via CSS selector still plausibly corresponds
 * to the originally annotated anchor, avoiding misbinding after DOM edits.
 */
export function matchesAnchorHint(
  el: Element,
  selector: string,
  hint?: AnchorMatchHint,
): boolean {
  if (!hint) return true;

  if (hint.expectedTagName && el.tagName.toLowerCase() !== hint.expectedTagName.toLowerCase()) {
    return false;
  }

  if (!hint.expectedTextExcerpt || !isFragileStructuralSelector(selector)) {
    return true;
  }

  const expected = normalizeText(hint.expectedTextExcerpt);
  if (expected.length < 2) return true;

  const candidate = normalizeText(el.textContent ?? '');
  if (!candidate) return false;

  if (
    candidate === expected ||
    candidate.includes(expected.slice(0, 32)) ||
    expected.includes(candidate.slice(0, 32))
  ) {
    return true;
  }

  const expSkel = toSkeleton(expected);
  if (expSkel.length < 2) return true;

  const candSkel = toSkeleton(candidate);
  if (
    candSkel.length >= 2 &&
    (candSkel === expSkel ||
      candSkel.includes(expSkel.slice(0, 24)) ||
      expSkel.includes(candSkel.slice(0, 24)))
  ) {
    return true;
  }

  return diceCoefficient(candSkel, expSkel) >= 0.35;
}
