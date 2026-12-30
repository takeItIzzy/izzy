import { useMemo, useRef, useState } from 'react';
import {
  createEmptyUserInputAnswer,
  isUserInputQuestionAnswered,
  validateUserInputAnswers,
  type PendingUserInputRequest,
  type UserInputAnswer,
} from '@izzy/shared';
import { Check, ListChecks } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useUserInputKeyboard } from './useUserInputKeyboard';

export interface UserInputDockCardProps {
  readonly request: PendingUserInputRequest;
  readonly answers: Record<string, UserInputAnswer>;
  readonly submitting?: boolean;
  readonly compact?: boolean;
  readonly keyboardEnabled?: boolean;
  readonly onChangeAnswer: (questionId: string, answer: UserInputAnswer) => void;
  readonly onSubmit: () => void;
  readonly onSkip: () => void;
}

export function UserInputDockCard({
  request,
  answers,
  submitting = false,
  compact = false,
  keyboardEnabled = true,
  onChangeAnswer,
  onSubmit,
  onSkip,
}: UserInputDockCardProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [focusedOptionIndex, setFocusedOptionIndex] = useState(-1);
  const [prevRequestId, setPrevRequestId] = useState(request.requestId);

  if (request.requestId !== prevRequestId) {
    setPrevRequestId(request.requestId);
    setStepIndex(0);
    setFocusedOptionIndex(-1);
  }

  const cardRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const customTextareaRef = useRef<HTMLTextAreaElement>(null);

  const questions = request.questions;
  const safeStepIndex = Math.min(Math.max(stepIndex, 0), questions.length - 1);
  const currentQuestion = questions[safeStepIndex]!;
  const currentAnswer = answers[currentQuestion.id] ?? createEmptyUserInputAnswer();
  const multiQuestion = questions.length > 1;
  const hasCustomInput = currentQuestion.allowCustomInput || currentQuestion.kind === 'text';

  const validation = useMemo(
    () => validateUserInputAnswers(questions, answers),
    [questions, answers],
  );
  const isCurrentAnswered = isUserInputQuestionAnswered(currentQuestion, currentAnswer);

  const firstUnansweredStepIndex = useMemo(
    () =>
      questions.findIndex((q) => {
        if (!q.required) return false;
        return !isUserInputQuestionAnswered(q, answers[q.id]);
      }),
    [questions, answers],
  );

  const goToStep = (nextStep: number) => {
    const clamped = Math.min(Math.max(nextStep, 0), questions.length - 1);
    const nextQ = questions[clamped]!;
    const nextAns = answers[nextQ.id];
    const selectedIdx = nextQ.options.findIndex((o) => nextAns?.selectedOptionIds.includes(o.id));
    setStepIndex(clamped);
    setFocusedOptionIndex(selectedIdx >= 0 ? selectedIdx : -1);
    if (cardRef.current && !cardRef.current.contains(document.activeElement)) {
      cardRef.current.focus();
    } else if (document.activeElement === customTextareaRef.current) {
      cardRef.current?.focus();
    }
  };

  const selectSingleOption = (optionIndex: number) => {
    const opt = currentQuestion.options[optionIndex];
    if (!opt) return;
    onChangeAnswer(currentQuestion.id, {
      selectedOptionIds: [opt.id],
      customText: '',
    });
  };

  const toggleOption = (optionIndex: number) => {
    const opt = currentQuestion.options[optionIndex];
    if (!opt) return;
    setFocusedOptionIndex(optionIndex);
    if (currentQuestion.kind === 'single_select') {
      selectSingleOption(optionIndex);
      return;
    }
    const exists = currentAnswer.selectedOptionIds.includes(opt.id);
    const nextIds = exists
      ? currentAnswer.selectedOptionIds.filter((id) => id !== opt.id)
      : [...currentAnswer.selectedOptionIds, opt.id];
    onChangeAnswer(currentQuestion.id, {
      selectedOptionIds: nextIds,
      customText: currentAnswer.customText,
    });
  };

  const handleCustomTextChange = (value: string) => {
    if (currentQuestion.kind === 'single_select' && value.trim().length > 0) {
      onChangeAnswer(currentQuestion.id, { selectedOptionIds: [], customText: value });
      return;
    }
    onChangeAnswer(currentQuestion.id, {
      selectedOptionIds: currentAnswer.selectedOptionIds,
      customText: value,
    });
  };

  useUserInputKeyboard({
    enabled: keyboardEnabled && !submitting,
    cardRef,
    optionRefs,
    customTextareaRef,
    questionCount: questions.length,
    stepIndex: safeStepIndex,
    optionCount: currentQuestion.options.length,
    hasCustomInput,
    focusedOptionIndex,
    isSingleSelect: currentQuestion.kind === 'single_select',
    isCurrentAnswered,
    isFormValid: validation.valid,
    firstUnansweredStepIndex,
    onFocusRowChange: setFocusedOptionIndex,
    onSelectSingleOption: selectSingleOption,
    onToggleOption: toggleOption,
    onGoToStep: goToStep,
    onSubmit: () => {
      if (validation.valid && !submitting) {
        onSubmit();
      }
    },
  });

  return (
    <div
      ref={cardRef}
      tabIndex={-1}
      role="region"
      aria-label="需要你的确认"
      data-user-input-card=""
      className={cn(
        'mb-2 rounded-lg border border-border-strong bg-card shadow-card outline-none',
        compact ? 'p-2.5' : 'px-3.5 py-3',
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <ListChecks className="mt-0.5 size-4 shrink-0 text-primary" />
          <p
            className={cn(
              'leading-snug font-medium text-foreground',
              compact ? 'text-[12.5px]' : 'text-[13px]',
            )}
          >
            {currentQuestion.question}
          </p>
        </div>

        {multiQuestion ? (
          <div className="flex shrink-0 items-center gap-0.5" role="tablist" aria-label="提问进度">
            {questions.map((q, idx) => {
              const answered = isUserInputQuestionAnswered(q, answers[q.id]);
              const isCurrent = idx === safeStepIndex;
              return (
                <Button
                  key={q.id}
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  role="tab"
                  aria-selected={isCurrent}
                  aria-label={`第 ${idx + 1} 题`}
                  data-user-input-action="dot"
                  onClick={() => goToStep(idx)}
                  className="size-4 rounded-full p-0 hover:bg-transparent"
                >
                  <span
                    className={cn(
                      'rounded-full transition-all',
                      isCurrent
                        ? 'h-1.5 w-3.5 bg-primary'
                        : answered
                          ? 'size-1.5 bg-primary/50'
                          : 'size-1.5 bg-muted-foreground/35',
                    )}
                  />
                </Button>
              );
            })}
          </div>
        ) : null}
      </div>

      <div className={cn('mt-2.5 flex flex-col', compact ? 'gap-1.5' : 'gap-2')}>
        {currentQuestion.options.map((opt, idx) => {
          const isSelected = currentAnswer.selectedOptionIds.includes(opt.id);
          const isFocused = focusedOptionIndex === idx;
          const isSingle = currentQuestion.kind === 'single_select';
          return (
            <Button
              key={opt.id}
              ref={(el) => {
                optionRefs.current[idx] = el;
              }}
              type="button"
              variant="ghost"
              aria-pressed={isSelected}
              onClick={() => toggleOption(idx)}
              onFocus={() => setFocusedOptionIndex(idx)}
              className={cn(
                'h-auto w-full justify-start gap-2.5 rounded-lg border px-3 py-2 text-left font-normal whitespace-normal transition-colors active:translate-y-0',
                isSelected
                  ? 'border-primary bg-primary-soft/50 text-foreground hover:bg-primary-soft/65'
                  : 'border-border bg-background/50 text-foreground hover:bg-accent',
                isFocused && (isSelected ? 'border-primary bg-primary-soft/65' : 'border-ring'),
              )}
            >
              <span
                className={cn(
                  'mt-0.5 flex size-4 shrink-0 items-center justify-center border transition-colors',
                  isSingle ? 'rounded-full' : 'rounded-[5px]',
                  isSelected
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border-strong bg-card',
                )}
              >
                {isSelected ? (
                  isSingle ? (
                    <span className="size-1.5 rounded-full bg-primary-foreground" />
                  ) : (
                    <Check className="size-2.5 stroke-[3]" />
                  )
                ) : null}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span
                  className={cn(
                    'leading-snug font-medium',
                    compact ? 'text-[12px]' : 'text-[12.5px]',
                  )}
                >
                  {opt.label}
                </span>
                {opt.description ? (
                  <span className="text-[11.5px] leading-snug text-muted-foreground">
                    {opt.description}
                  </span>
                ) : null}
              </span>
            </Button>
          );
        })}

        {hasCustomInput ? (
          <Textarea
            ref={customTextareaRef}
            value={currentAnswer.customText}
            aria-label={currentQuestion.customPlaceholder ?? '自定义回答'}
            placeholder={currentQuestion.customPlaceholder ?? '输入自定义回答...'}
            disabled={submitting}
            rows={1}
            onFocus={() => setFocusedOptionIndex(currentQuestion.options.length)}
            onChange={(e) => handleCustomTextChange(e.target.value)}
            className={cn(
              'min-h-[38px] max-h-[120px] resize-none rounded-lg border px-3 py-2 text-[12.5px] leading-snug shadow-none transition-colors',
              currentAnswer.customText.trim().length > 0
                ? 'border-primary bg-primary-soft/35'
                : 'border-border bg-background/50',
              focusedOptionIndex === currentQuestion.options.length && 'border-ring',
            )}
          />
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 pt-0.5">
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-user-input-action="skip"
          disabled={submitting}
          onClick={onSkip}
          className="text-muted-foreground hover:text-foreground"
        >
          跳过
        </Button>

        <div className="flex items-center gap-1.5">
          {multiQuestion && safeStepIndex > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-user-input-action="prev"
              disabled={submitting}
              onClick={() => goToStep(safeStepIndex - 1)}
            >
              上一题
            </Button>
          ) : null}
          {multiQuestion && safeStepIndex < questions.length - 1 ? (
            <Button
              type="button"
              variant="outline"
              size="xs"
              data-user-input-action="next"
              disabled={submitting}
              onClick={() => goToStep(safeStepIndex + 1)}
            >
              下一题
            </Button>
          ) : null}
          <Button
            type="button"
            variant="default"
            size="xs"
            data-user-input-action="submit"
            disabled={submitting || !validation.valid}
            onClick={onSubmit}
          >
            提交
          </Button>
        </div>
      </div>
    </div>
  );
}
