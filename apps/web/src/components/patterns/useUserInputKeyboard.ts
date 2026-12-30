import { useEffect, type RefObject } from 'react';

export interface UserInputKeyContext {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly isComposing: boolean;
  readonly keyCode: number;
  readonly defaultPrevented: boolean;
  readonly questionCount: number;
  readonly stepIndex: number;
  readonly optionCount: number;
  readonly hasCustomInput: boolean;
  readonly focusedOptionIndex: number;
  readonly isSingleSelect: boolean;
  readonly isCurrentAnswered: boolean;
  readonly isFormValid: boolean;
  readonly firstUnansweredStepIndex: number;
  readonly isCustomFocused: boolean;
  readonly customValueLength: number;
  readonly isActionButtonFocused: boolean;
  readonly isBlockedFocusTarget: boolean;
}

export type UserInputKeyCommand =
  | { readonly type: 'none' }
  | { readonly type: 'blur_custom_to_card' }
  | {
      readonly type: 'focus_option';
      readonly nextFocus: number;
      readonly autoSelectSingle: boolean;
    }
  | { readonly type: 'focus_custom'; readonly nextFocus: number }
  | { readonly type: 'go_step'; readonly nextStep: number }
  | { readonly type: 'toggle_option'; readonly optionIndex: number }
  | { readonly type: 'submit' };

function resolveEnterCommand(ctx: UserInputKeyContext): UserInputKeyCommand {
  if (ctx.isFormValid) {
    return { type: 'submit' };
  }
  if (
    ctx.questionCount > 1 &&
    ctx.isCurrentAnswered &&
    ctx.firstUnansweredStepIndex !== -1 &&
    ctx.firstUnansweredStepIndex !== ctx.stepIndex
  ) {
    return { type: 'go_step', nextStep: ctx.firstUnansweredStepIndex };
  }
  return { type: 'none' };
}

export function computeUserInputKeyAction(ctx: UserInputKeyContext): UserInputKeyCommand {
  if (
    ctx.isComposing ||
    ctx.keyCode === 229 ||
    ctx.defaultPrevented ||
    ctx.isBlockedFocusTarget ||
    ctx.altKey ||
    ctx.ctrlKey ||
    ctx.metaKey
  ) {
    return { type: 'none' };
  }

  if (ctx.isCustomFocused) {
    if (ctx.key === 'Escape') {
      return { type: 'blur_custom_to_card' };
    }
    if (ctx.customValueLength > 0) {
      if (ctx.key === 'Enter' && !ctx.shiftKey) {
        return resolveEnterCommand(ctx);
      }
      return { type: 'none' };
    }
  }

  if (ctx.shiftKey) {
    return { type: 'none' };
  }

  const totalRows = ctx.optionCount + (ctx.hasCustomInput ? 1 : 0);

  if (ctx.key === 'ArrowDown' || ctx.key === 'ArrowUp') {
    if (totalRows <= 0) return { type: 'none' };
    let nextFocus: number;
    if (ctx.focusedOptionIndex < 0 || ctx.focusedOptionIndex >= totalRows) {
      nextFocus = ctx.key === 'ArrowDown' ? 0 : totalRows - 1;
    } else {
      const delta = ctx.key === 'ArrowDown' ? 1 : -1;
      nextFocus = (ctx.focusedOptionIndex + delta + totalRows) % totalRows;
    }

    if (ctx.hasCustomInput && nextFocus === ctx.optionCount) {
      return { type: 'focus_custom', nextFocus };
    }
    return {
      type: 'focus_option',
      nextFocus,
      autoSelectSingle: ctx.isSingleSelect,
    };
  }

  if (ctx.key === 'ArrowLeft') {
    if (ctx.questionCount > 1 && ctx.stepIndex > 0) {
      return { type: 'go_step', nextStep: ctx.stepIndex - 1 };
    }
    return { type: 'none' };
  }

  if (ctx.key === 'ArrowRight') {
    if (ctx.questionCount > 1 && ctx.stepIndex < ctx.questionCount - 1) {
      return { type: 'go_step', nextStep: ctx.stepIndex + 1 };
    }
    return { type: 'none' };
  }

  if (ctx.key === ' ') {
    if (ctx.isCustomFocused || ctx.isActionButtonFocused) {
      return { type: 'none' };
    }
    if (ctx.focusedOptionIndex >= 0 && ctx.focusedOptionIndex < ctx.optionCount) {
      return { type: 'toggle_option', optionIndex: ctx.focusedOptionIndex };
    }
    return { type: 'none' };
  }

  if (ctx.key === 'Enter') {
    if (ctx.isActionButtonFocused) {
      return { type: 'none' };
    }
    return resolveEnterCommand(ctx);
  }

  return { type: 'none' };
}

export interface UseUserInputKeyboardOptions {
  readonly enabled: boolean;
  readonly cardRef: RefObject<HTMLDivElement | null>;
  readonly optionRefs: RefObject<Array<HTMLButtonElement | null>>;
  readonly customTextareaRef: RefObject<HTMLTextAreaElement | null>;
  readonly questionCount: number;
  readonly stepIndex: number;
  readonly optionCount: number;
  readonly hasCustomInput: boolean;
  readonly focusedOptionIndex: number;
  readonly isSingleSelect: boolean;
  readonly isCurrentAnswered: boolean;
  readonly isFormValid: boolean;
  readonly firstUnansweredStepIndex: number;
  readonly onFocusRowChange: (nextIndex: number) => void;
  readonly onSelectSingleOption: (optionIndex: number) => void;
  readonly onToggleOption: (optionIndex: number) => void;
  readonly onGoToStep: (nextStep: number) => void;
  readonly onSubmit: () => void;
}

export function useUserInputKeyboard(opts: UseUserInputKeyboardOptions): void {
  useEffect(() => {
    if (!opts.enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const customEl = opts.customTextareaRef.current;
      const isCustomFocused = Boolean(target && customEl && target === customEl);
      const isOtherEditable = Boolean(
        target &&
        !isCustomFocused &&
        (target.isContentEditable ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT'),
      );
      const isModalOpen = Boolean(
        document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]'),
      );
      const isExternalInteractive = Boolean(
        target && !opts.cardRef.current?.contains(target) && target.closest('button, a, summary'),
      );
      const isActionButtonFocused = Boolean(target?.closest('[data-user-input-action]'));
      const isBlockedFocusTarget =
        isOtherEditable ||
        isModalOpen ||
        isExternalInteractive ||
        Boolean(target?.closest('a, summary'));

      const command = computeUserInputKeyAction({
        key: e.key,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        isComposing: e.isComposing,
        keyCode: e.keyCode,
        defaultPrevented: e.defaultPrevented,
        questionCount: opts.questionCount,
        stepIndex: opts.stepIndex,
        optionCount: opts.optionCount,
        hasCustomInput: opts.hasCustomInput,
        focusedOptionIndex: opts.focusedOptionIndex,
        isSingleSelect: opts.isSingleSelect,
        isCurrentAnswered: opts.isCurrentAnswered,
        isFormValid: opts.isFormValid,
        firstUnansweredStepIndex: opts.firstUnansweredStepIndex,
        isCustomFocused,
        customValueLength: customEl?.value.length ?? 0,
        isActionButtonFocused,
        isBlockedFocusTarget,
      });

      if (command.type === 'none') return;
      e.preventDefault();

      switch (command.type) {
        case 'blur_custom_to_card':
          customEl?.blur();
          opts.cardRef.current?.focus();
          return;
        case 'focus_option': {
          opts.onFocusRowChange(command.nextFocus);
          if (command.autoSelectSingle) {
            opts.onSelectSingleOption(command.nextFocus);
          }
          const btn = opts.optionRefs.current[command.nextFocus];
          btn?.focus();
          btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          return;
        }
        case 'focus_custom':
          opts.onFocusRowChange(command.nextFocus);
          customEl?.focus();
          customEl?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
          return;
        case 'go_step':
          opts.onGoToStep(command.nextStep);
          return;
        case 'toggle_option':
          opts.onToggleOption(command.optionIndex);
          return;
        case 'submit':
          opts.onSubmit();
          return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [opts]);
}
