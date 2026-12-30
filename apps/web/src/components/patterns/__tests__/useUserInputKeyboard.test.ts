import { describe, expect, it } from 'vitest';
import { computeUserInputKeyAction, type UserInputKeyContext } from '../useUserInputKeyboard';

function ctx(overrides: Partial<UserInputKeyContext> = {}): UserInputKeyContext {
  return {
    key: 'ArrowDown',
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    isComposing: false,
    keyCode: 40,
    defaultPrevented: false,
    questionCount: 2,
    stepIndex: 0,
    optionCount: 2,
    hasCustomInput: true,
    focusedOptionIndex: -1,
    isSingleSelect: true,
    isCurrentAnswered: false,
    isFormValid: false,
    firstUnansweredStepIndex: 0,
    isCustomFocused: false,
    customValueLength: 0,
    isActionButtonFocused: false,
    isBlockedFocusTarget: false,
    ...overrides,
  };
}

describe('computeUserInputKeyAction', () => {
  it('ignores IME composing, modifiers, and blocked targets', () => {
    expect(computeUserInputKeyAction(ctx({ isComposing: true }))).toEqual({ type: 'none' });
    expect(computeUserInputKeyAction(ctx({ keyCode: 229 }))).toEqual({ type: 'none' });
    expect(computeUserInputKeyAction(ctx({ metaKey: true }))).toEqual({ type: 'none' });
    expect(computeUserInputKeyAction(ctx({ isBlockedFocusTarget: true }))).toEqual({
      type: 'none',
    });
  });

  it('navigates preset rows and custom textarea with ArrowDown/ArrowUp', () => {
    expect(computeUserInputKeyAction(ctx({ key: 'ArrowDown', focusedOptionIndex: -1 }))).toEqual({
      type: 'focus_option',
      nextFocus: 0,
      autoSelectSingle: true,
    });
    expect(computeUserInputKeyAction(ctx({ key: 'ArrowDown', focusedOptionIndex: 1 }))).toEqual({
      type: 'focus_custom',
      nextFocus: 2,
    });
    expect(computeUserInputKeyAction(ctx({ key: 'ArrowUp', focusedOptionIndex: 0 }))).toEqual({
      type: 'focus_custom',
      nextFocus: 2,
    });
    expect(
      computeUserInputKeyAction(
        ctx({ key: 'ArrowUp', focusedOptionIndex: 2, isCustomFocused: true, customValueLength: 0 }),
      ),
    ).toEqual({
      type: 'focus_option',
      nextFocus: 1,
      autoSelectSingle: true,
    });
  });

  it('respects non-empty custom textarea text editing while handling Escape and Enter', () => {
    expect(
      computeUserInputKeyAction(
        ctx({ key: 'ArrowDown', isCustomFocused: true, customValueLength: 5 }),
      ),
    ).toEqual({ type: 'none' });
    expect(
      computeUserInputKeyAction(
        ctx({ key: 'Escape', isCustomFocused: true, customValueLength: 5 }),
      ),
    ).toEqual({ type: 'blur_custom_to_card' });
    expect(
      computeUserInputKeyAction(
        ctx({ key: 'Enter', isCustomFocused: true, customValueLength: 5, isFormValid: true }),
      ),
    ).toEqual({ type: 'submit' });
    expect(
      computeUserInputKeyAction(
        ctx({
          key: 'Enter',
          shiftKey: true,
          isCustomFocused: true,
          customValueLength: 5,
          isFormValid: true,
        }),
      ),
    ).toEqual({ type: 'none' });
  });

  it('switches questions, toggles multi-select with Space, and advances/submits with Enter', () => {
    expect(computeUserInputKeyAction(ctx({ key: 'ArrowRight', stepIndex: 0 }))).toEqual({
      type: 'go_step',
      nextStep: 1,
    });
    expect(computeUserInputKeyAction(ctx({ key: 'ArrowLeft', stepIndex: 0 }))).toEqual({
      type: 'none',
    });
    expect(
      computeUserInputKeyAction(ctx({ key: ' ', isSingleSelect: false, focusedOptionIndex: 1 })),
    ).toEqual({
      type: 'toggle_option',
      optionIndex: 1,
    });
    expect(
      computeUserInputKeyAction(
        ctx({
          key: 'Enter',
          isCurrentAnswered: true,
          isFormValid: false,
          firstUnansweredStepIndex: 1,
        }),
      ),
    ).toEqual({
      type: 'go_step',
      nextStep: 1,
    });
    expect(
      computeUserInputKeyAction(
        ctx({ key: 'Enter', isActionButtonFocused: true, isFormValid: true }),
      ),
    ).toEqual({ type: 'none' });
  });
});
