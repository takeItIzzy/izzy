import { describe, expect, it } from 'vitest';
import {
  isKeySubmitting,
  markKeySubmitting,
  unmarkKeySubmitting,
  type KeyedSubmittingMap,
} from '../useKeyedSubmitting';

describe('useKeyedSubmitting helpers', () => {
  it('isolates submitting state between independent composer keys', () => {
    const empty: KeyedSubmittingMap = {};
    const withSession = markKeySubmitting(empty, 'ses_1');

    expect(isKeySubmitting(withSession, 'ses_1')).toBe(true);
    expect(isKeySubmitting(withSession, '__draft_tab__:ws_1')).toBe(false);
    expect(isKeySubmitting(empty, 'ses_1')).toBe(false);
  });

  it('tracks overlapping keys independently', () => {
    let state: KeyedSubmittingMap = {};
    state = markKeySubmitting(state, 'ses_1');
    state = markKeySubmitting(state, '__draft_tab__:ws_1');

    expect(isKeySubmitting(state, 'ses_1')).toBe(true);
    expect(isKeySubmitting(state, '__draft_tab__:ws_1')).toBe(true);

    state = unmarkKeySubmitting(state, 'ses_1');
    expect(isKeySubmitting(state, 'ses_1')).toBe(false);
    expect(isKeySubmitting(state, '__draft_tab__:ws_1')).toBe(true);

    state = unmarkKeySubmitting(state, '__draft_tab__:ws_1');
    expect(isKeySubmitting(state, '__draft_tab__:ws_1')).toBe(false);
    expect(state).toEqual({});
  });

  it('handles nested increments and decrements and removes keys at zero', () => {
    let state: KeyedSubmittingMap = {};
    state = markKeySubmitting(state, 'ses_1');
    state = markKeySubmitting(state, 'ses_1');
    expect(state).toEqual({ ses_1: 2 });

    state = unmarkKeySubmitting(state, 'ses_1');
    expect(isKeySubmitting(state, 'ses_1')).toBe(true);
    expect(state).toEqual({ ses_1: 1 });

    state = unmarkKeySubmitting(state, 'ses_1');
    expect(isKeySubmitting(state, 'ses_1')).toBe(false);
    expect('ses_1' in state).toBe(false);
  });

  it('returns the exact same reference when unmarking an absent key', () => {
    const initial: KeyedSubmittingMap = { ses_1: 1 };
    expect(unmarkKeySubmitting(initial, 'ses_missing')).toBe(initial);

    const empty: KeyedSubmittingMap = {};
    expect(unmarkKeySubmitting(empty, 'ses_missing')).toBe(empty);
  });
});
