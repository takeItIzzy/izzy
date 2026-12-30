import { describe, expect, it } from 'vitest';
import {
  computePrependScrollAdjustment,
  shouldPreservePrependPosition,
} from '../usePrependScrollAnchor';

describe('shouldPreservePrependPosition', () => {
  it('returns false when pinned near bottom and true when scrolled above threshold', () => {
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 600, clientHeight: 600 }),
    ).toBe(false);
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 552, clientHeight: 600 }),
    ).toBe(false);
    expect(
      shouldPreservePrependPosition({ scrollHeight: 1200, scrollTop: 551, clientHeight: 600 }),
    ).toBe(true);
  });
});

describe('computePrependScrollAdjustment', () => {
  it('uses anchor-element viewport delta when available', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 120,
        nextAnchorTop: 940,
        currentScrollTop: 80,
        prevScrollHeight: 2000,
        nextScrollHeight: 2820,
        prevScrollTop: 80,
      }),
    ).toBe(900);
  });

  it('returns null when native scroll anchoring already kept the anchor element in place', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 120,
        nextAnchorTop: 120.2,
        currentScrollTop: 900,
        prevScrollHeight: 2000,
        nextScrollHeight: 2820,
        prevScrollTop: 80,
      }),
    ).toBeNull();
  });

  it('absorbs negative shift when the top sentinel unmounts and clamps at 0', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 40,
        nextAnchorTop: 16,
        currentScrollTop: 30,
        prevScrollHeight: 2000,
        nextScrollHeight: 1976,
        prevScrollTop: 30,
      }),
    ).toBe(6);
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: 60,
        nextAnchorTop: 10,
        currentScrollTop: 20,
        prevScrollHeight: 2000,
        nextScrollHeight: 1950,
        prevScrollTop: 20,
      }),
    ).toBe(0);
  });

  it('falls back to scrollHeight delta when anchor measurements are missing', () => {
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: null,
        nextAnchorTop: null,
        currentScrollTop: 100,
        prevScrollHeight: 2000,
        nextScrollHeight: 2650,
        prevScrollTop: 100,
      }),
    ).toBe(750);
    expect(
      computePrependScrollAdjustment({
        prevAnchorTop: null,
        nextAnchorTop: null,
        currentScrollTop: 100,
        prevScrollHeight: 2000,
        nextScrollHeight: 1980,
        prevScrollTop: 100,
      }),
    ).toBeNull();
  });
});
