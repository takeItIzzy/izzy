import { useMemo, useState } from 'react';
import {
  createEmptyUserInputAnswer,
  isUserInputQuestionAnswered,
  validateUserInputAnswers,
  type PendingUserInputRequest,
  type UserInputAnswer,
  type WorkflowNodeDef,
  type WorkflowNodeRunState,
  type WorkflowRun,
} from '@izzy/shared';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CircleArrowRight,
  CornerDownRight,
  ListChecks,
  RotateCcw,
  Square,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { resolveNodeAttention } from '../workflowNodeAttention';

export interface WorkflowPeekActionBannerProps {
  readonly run: WorkflowRun;
  readonly node: WorkflowNodeDef;
  readonly nodeState: WorkflowNodeRunState | undefined;
  readonly sessionId: string;
  readonly pendingUserInput?: PendingUserInputRequest;
  readonly userInputAnswers?: Record<string, UserInputAnswer>;
  readonly submittingUserInput?: boolean;
  readonly onChangeUserInputAnswer?: (
    requestId: string,
    questionId: string,
    answer: UserInputAnswer,
  ) => void;
  readonly onResolveUserInput?: (
    sessionId: string,
    requestId: string,
    action: 'submit' | 'skip',
    answers?: Record<string, UserInputAnswer>,
  ) => void;
  readonly onAdvanceRun?: (runId: string, explicitEdgeId?: string) => void;
  readonly onResolveLimit?: (
    runId: string,
    action: 'branch' | 'add_round' | 'terminate',
    branchEdgeId?: string,
  ) => void;
  readonly onRetryNode?: (runId: string) => void;
  readonly onExpandSession?: (sessionId: string) => void;
}

const EMPTY_ANSWERS: Record<string, UserInputAnswer> = {};

function resolveEdgeTargetLabel(run: WorkflowRun, edgeId: string): string {
  const edge = run.graph.edges.find((item) => item.id === edgeId);
  if (!edge) return '流转';
  const targetTitle = edge.targetExitId
    ? (run.graph.exits?.find((ex) => ex.id === edge.targetExitId)?.label ?? '')
    : (run.graph.nodes.find((n) => n.id === edge.to)?.title ?? '');
  return edge.label || targetTitle || '流转';
}

export function WorkflowPeekActionBanner({
  run,
  node,
  nodeState,
  sessionId,
  pendingUserInput,
  userInputAnswers,
  submittingUserInput = false,
  onChangeUserInputAnswer,
  onResolveUserInput,
  onAdvanceRun,
  onResolveLimit,
  onRetryNode,
  onExpandSession,
}: WorkflowPeekActionBannerProps) {
  const [localAnswersByReq, setLocalAnswersByReq] = useState<
    Record<string, Record<string, UserInputAnswer>>
  >({});

  const reqId = pendingUserInput?.requestId ?? null;
  const effectiveAnswers = pendingUserInput
    ? (userInputAnswers ?? localAnswersByReq[pendingUserInput.requestId] ?? EMPTY_ANSWERS)
    : EMPTY_ANSWERS;

  const singleValidation = useMemo(() => {
    if (!pendingUserInput || pendingUserInput.questions.length !== 1) return null;
    return validateUserInputAnswers(pendingUserInput.questions, effectiveAnswers);
  }, [effectiveAnswers, pendingUserInput]);

  if (pendingUserInput) {
    const isMulti = pendingUserInput.questions.length > 1;
    const firstQuestion = pendingUserInput.questions[0]!;
    const currentAnswer = effectiveAnswers[firstQuestion.id] ?? createEmptyUserInputAnswer();
    const hasCustomInput = firstQuestion.allowCustomInput || firstQuestion.kind === 'text';

    const updateAnswer = (nextAnswer: UserInputAnswer) => {
      if (onChangeUserInputAnswer) {
        onChangeUserInputAnswer(pendingUserInput.requestId, firstQuestion.id, nextAnswer);
        return;
      }
      setLocalAnswersByReq((prev) => ({
        ...prev,
        [pendingUserInput.requestId]: {
          ...prev[pendingUserInput.requestId],
          [firstQuestion.id]: nextAnswer,
        },
      }));
    };

    const handleToggleOption = (optionId: string) => {
      if (firstQuestion.kind === 'single_select') {
        updateAnswer({ selectedOptionIds: [optionId], customText: '' });
        return;
      }
      const exists = currentAnswer.selectedOptionIds.includes(optionId);
      updateAnswer({
        selectedOptionIds: exists
          ? currentAnswer.selectedOptionIds.filter((id) => id !== optionId)
          : [...currentAnswer.selectedOptionIds, optionId],
        customText: currentAnswer.customText,
      });
    };

    const handleCustomChange = (customText: string) => {
      if (firstQuestion.kind === 'single_select' && customText.trim().length > 0) {
        updateAnswer({ selectedOptionIds: [], customText });
        return;
      }
      updateAnswer({ selectedOptionIds: currentAnswer.selectedOptionIds, customText });
    };

    if (isMulti) {
      const answeredCount = pendingUserInput.questions.filter((q) =>
        isUserInputQuestionAnswered(q, effectiveAnswers[q.id]),
      ).length;
      return (
        <div
          data-peek-action-banner="user_input_multi"
          className="flex flex-col gap-2 rounded-[14px] border border-primary/25 bg-primary-soft/55 p-2.5"
        >
          <div className="flex items-start gap-2">
            <ListChecks className="mt-0.5 size-3.5 shrink-0 text-primary-text" />
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-semibold text-foreground">
                  待确认 · {pendingUserInput.questions.length} 题
                </span>
                {answeredCount > 0 ? (
                  <span className="font-mono text-[10px] text-muted-foreground tabular-nums">
                    {answeredCount}/{pendingUserInput.questions.length}
                  </span>
                ) : null}
              </div>
              <p className="line-clamp-2 text-[11px] leading-snug text-secondary-foreground">
                {firstQuestion.question}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-peek-user-input-skip
              disabled={submittingUserInput}
              onClick={() => onResolveUserInput?.(sessionId, pendingUserInput.requestId, 'skip')}
              className="h-6.5 rounded-full px-2 text-[11px] text-muted-foreground hover:bg-card/70 hover:text-foreground"
            >
              跳过
            </Button>
            <Button
              type="button"
              size="xs"
              data-peek-user-input-expand
              disabled={submittingUserInput}
              onClick={() => onExpandSession?.(sessionId)}
              className="h-6.5 gap-1 rounded-full px-2.5 text-[11px]"
            >
              <span>展开会话回答</span>
              <ArrowRight className="size-3" />
            </Button>
          </div>
        </div>
      );
    }

    return (
      <div
        data-peek-action-banner="user_input"
        data-request-id={reqId ?? undefined}
        className="flex flex-col gap-2 rounded-[14px] border border-primary/25 bg-primary-soft/50 p-2.5"
      >
        <div className="flex items-start gap-2">
          <ListChecks className="mt-0.5 size-3.5 shrink-0 text-primary-text" />
          <p className="line-clamp-2 text-[11.5px] leading-snug font-medium text-foreground">
            {firstQuestion.question}
          </p>
        </div>

        {firstQuestion.options.length > 0 ? (
          <div
            data-peek-scroll
            className="flex max-h-[116px] flex-col gap-1 overflow-y-auto [scrollbar-width:thin]"
          >
            {firstQuestion.options.map((opt) => {
              const selected = currentAnswer.selectedOptionIds.includes(opt.id);
              return (
                <Button
                  key={opt.id}
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-pressed={selected}
                  disabled={submittingUserInput}
                  onClick={() => handleToggleOption(opt.id)}
                  className={cn(
                    'h-auto min-h-7 w-full justify-start rounded-lg border px-2.5 py-1.5 text-left text-[11px] font-normal whitespace-normal',
                    selected
                      ? 'border-primary/60 bg-card text-foreground hover:bg-card'
                      : 'border-border/65 bg-card/65 text-secondary-foreground hover:bg-card hover:text-foreground',
                  )}
                >
                  <span className="truncate font-medium">{opt.label}</span>
                </Button>
              );
            })}
          </div>
        ) : null}

        {hasCustomInput ? (
          <Input
            type="text"
            value={currentAnswer.customText}
            disabled={submittingUserInput}
            aria-label={firstQuestion.customPlaceholder ?? '自定义回答'}
            placeholder={firstQuestion.customPlaceholder ?? '输入回答...'}
            onChange={(e) => handleCustomChange(e.target.value)}
            className="h-7 select-text rounded-lg border-border/75 bg-card/85 px-2.5 text-[11.5px] shadow-none focus-visible:ring-1"
          />
        ) : null}

        <div className="flex items-center justify-between gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-peek-user-input-skip
            disabled={submittingUserInput}
            onClick={() => onResolveUserInput?.(sessionId, pendingUserInput.requestId, 'skip')}
            className="h-6.5 rounded-full px-2 text-[11px] text-muted-foreground hover:bg-card/70 hover:text-foreground"
          >
            跳过
          </Button>
          <Button
            type="button"
            size="xs"
            data-peek-user-input-submit
            disabled={submittingUserInput || !singleValidation?.valid}
            onClick={() =>
              onResolveUserInput?.(
                sessionId,
                pendingUserInput.requestId,
                'submit',
                effectiveAnswers,
              )
            }
            className="h-6.5 rounded-full px-3 text-[11px]"
          >
            提交
          </Button>
        </div>
      </div>
    );
  }

  const attention = resolveNodeAttention(run, node, nodeState);
  const isManualWaiting =
    !attention && run.status === 'waiting_input' && run.currentNodeId === node.id;

  if (!attention && !isManualWaiting) return null;

  if (isManualWaiting || attention?.kind === 'waiting_input') {
    const prompt = attention?.message || '等待人工确认推进';
    return (
      <div
        data-peek-action-banner="waiting_input"
        className="flex flex-col gap-1.5 rounded-[14px] border border-warning/30 bg-warning-soft/65 p-2.5"
      >
        <div className="flex items-start gap-1.5 text-[11px] leading-snug text-warning-text">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span className="line-clamp-2">{prompt}</span>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          data-peek-advance
          onClick={() => onAdvanceRun?.(run.id)}
          className="h-7 w-full justify-between rounded-[10px] bg-card/70 px-2.5 text-[11.5px] font-medium text-warning-text hover:bg-card"
        >
          <span>确认并推进到下一步</span>
          <ArrowRight className="size-3.5" />
        </Button>
      </div>
    );
  }

  if (!attention) return null;

  if (attention.kind === 'stopped_without_handoff') {
    const outEdges = attention.outEdges ?? [];
    return (
      <div
        data-peek-action-banner="stopped_without_handoff"
        className="flex flex-col gap-1.5 rounded-[14px] border border-warning/30 bg-warning-soft/65 p-2.5"
      >
        <div className="flex items-start gap-1.5 text-[11px] leading-snug text-warning-text">
          <CircleArrowRight className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span className="line-clamp-2">{attention.message}</span>
        </div>
        {outEdges.length > 0 ? (
          <div className="flex flex-col gap-1">
            {outEdges.map((edge, idx) => (
              <Button
                key={edge.id}
                type="button"
                variant="ghost"
                size="xs"
                data-peek-advance-edge={edge.id}
                onClick={() => onAdvanceRun?.(run.id, edge.id)}
                className={cn(
                  'h-7 w-full justify-between rounded-[10px] px-2.5 text-[11.5px] font-medium',
                  idx === 0
                    ? 'bg-card/85 text-foreground hover:bg-card'
                    : 'bg-card/55 text-secondary-foreground hover:bg-card hover:text-foreground',
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <CornerDownRight className="size-3 shrink-0 text-primary-text" />
                  <span className="truncate">{resolveEdgeTargetLabel(run, edge.id)}</span>
                </span>
                <ArrowRight className="size-3.5 shrink-0" />
              </Button>
            ))}
          </div>
        ) : (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-peek-advance
            onClick={() => onAdvanceRun?.(run.id)}
            className="h-7 w-full justify-between rounded-[10px] bg-card/80 px-2.5 text-[11.5px] font-medium text-foreground hover:bg-card"
          >
            <span>继续推进</span>
            <ArrowRight className="size-3.5" />
          </Button>
        )}
      </div>
    );
  }

  if (attention.kind === 'paused_limit') {
    const branchOptions = attention.branchOptions ?? [];
    return (
      <div
        data-peek-action-banner="paused_limit"
        className="flex flex-col gap-1.5 rounded-[14px] border border-warning/30 bg-warning-soft/65 p-2.5"
      >
        <div className="flex items-start gap-1.5 text-[11px] leading-snug text-warning-text">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
          <span className="line-clamp-2">{attention.message}</span>
        </div>
        <div className="flex flex-col gap-1">
          {branchOptions.map((opt, idx) => (
            <Button
              key={opt.edge.id}
              type="button"
              variant="ghost"
              size="xs"
              data-peek-limit-branch={opt.edge.id}
              onClick={() => onResolveLimit?.(run.id, 'branch', opt.edge.id)}
              className={cn(
                'h-7 w-full justify-between rounded-[10px] px-2.5 text-[11.5px] font-medium',
                idx === 0
                  ? 'bg-card/85 text-foreground hover:bg-card'
                  : 'bg-card/55 text-secondary-foreground hover:bg-card hover:text-foreground',
              )}
            >
              <span className="truncate">{opt.targetTitle}</span>
              <ArrowRight className="size-3.5 shrink-0" />
            </Button>
          ))}
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-peek-limit-add-round
              onClick={() => onResolveLimit?.(run.id, 'add_round')}
              className="h-7 flex-1 justify-center gap-1 rounded-[10px] bg-card/75 px-2.5 text-[11px] font-medium text-foreground hover:bg-card"
            >
              <RotateCcw className="size-3" />
              <span>再加 1 轮</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              data-peek-limit-terminate
              onClick={() => onResolveLimit?.(run.id, 'terminate')}
              className="h-7 shrink-0 gap-1 rounded-[10px] bg-destructive-soft/80 px-2.5 text-[11px] font-medium text-destructive hover:bg-destructive-soft"
            >
              <Square className="size-2.5" />
              <span>终止</span>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      data-peek-action-banner="error"
      className="flex flex-col gap-1.5 rounded-[14px] border border-destructive/30 bg-destructive-soft/75 p-2.5"
    >
      <div className="flex items-start gap-1.5 font-mono text-[11px] leading-snug text-destructive">
        <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
        <span className="line-clamp-2 break-words">{attention.message}</span>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        data-peek-retry
        onClick={() => onRetryNode?.(run.id)}
        className="h-7 w-full justify-between rounded-[10px] bg-card/80 px-2.5 text-[11.5px] font-medium text-destructive hover:bg-card hover:text-destructive"
      >
        <span className="flex items-center gap-1.5">
          <RotateCcw className="size-3" />
          <span>重试当前节点</span>
        </span>
        <ArrowRight className="size-3.5" />
      </Button>
    </div>
  );
}
