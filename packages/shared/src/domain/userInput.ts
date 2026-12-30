import { z } from 'zod';
import { ProviderIdSchema } from './provider';

export const UserInputQuestionKindSchema = z.enum(['single_select', 'multi_select', 'text']);
export type UserInputQuestionKind = z.infer<typeof UserInputQuestionKindSchema>;

export const UserInputQuestionOptionSchema = z.object({
  id: z.string().trim().min(1),
  label: z.string().trim().min(1),
  description: z.string().optional(),
});
export type UserInputQuestionOption = z.infer<typeof UserInputQuestionOptionSchema>;

export const UserInputQuestionSchema = z.object({
  id: z.string().trim().min(1),
  header: z.string().optional(),
  question: z.string().trim().min(1),
  kind: UserInputQuestionKindSchema,
  required: z.boolean().default(true),
  allowCustomInput: z.boolean().default(true),
  options: z.array(UserInputQuestionOptionSchema).default([]),
  customPlaceholder: z.string().optional(),
});
export type UserInputQuestion = z.infer<typeof UserInputQuestionSchema>;

export const UserInputAnswerSchema = z.object({
  selectedOptionIds: z.array(z.string().trim().min(1)).default([]),
  customText: z.string().default(''),
});
export type UserInputAnswer = z.infer<typeof UserInputAnswerSchema>;

export const UserInputOriginSchema = z.enum([
  'codex_request_user_input',
  'codex_async_questions',
  'antigravity_elicitation',
  'antigravity_interaction_permission',
]);
export type UserInputOrigin = z.infer<typeof UserInputOriginSchema>;

export const UserInputResolutionStatusSchema = z.enum([
  'answered',
  'skipped',
  'interrupted',
]);
export type UserInputResolutionStatus = z.infer<typeof UserInputResolutionStatusSchema>;

export const UserInputActionSchema = z.enum(['submit', 'skip']);
export type UserInputAction = z.infer<typeof UserInputActionSchema>;

export const PendingUserInputRequestSchema = z.object({
  requestId: z.string().trim().min(1),
  sessionId: z.string().trim().min(1),
  turnId: z.string().trim().min(1),
  provider: ProviderIdSchema,
  origin: UserInputOriginSchema,
  title: z.string().optional(),
  questions: z.array(UserInputQuestionSchema).min(1),
  createdAt: z.number().int().nonnegative(),
});
export type PendingUserInputRequest = z.infer<typeof PendingUserInputRequestSchema>;

export const UserInputTurnItemSchema = z.object({
  id: z.string().trim().min(1),
  seq: z.number().int().nonnegative(),
  type: z.literal('user_input'),
  requestId: z.string().trim().min(1),
  origin: UserInputOriginSchema,
  title: z.string().optional(),
  questions: z.array(UserInputQuestionSchema).min(1),
  answers: z.record(z.string(), UserInputAnswerSchema),
  status: UserInputResolutionStatusSchema,
  resolvedAt: z.number().int().nonnegative(),
});
export type UserInputTurnItem = z.infer<typeof UserInputTurnItemSchema>;

export interface ResolvedUserInputQuestionValues {
  optionIds: string[];
  labels: string[];
  customText: string;
  isAnswered: boolean;
}

export type UserInputValidationResult =
  | {
      valid: true;
      normalizedAnswers: Record<string, UserInputAnswer>;
    }
  | {
      valid: false;
      invalidQuestionIds: string[];
      reason: string;
    };

export function createEmptyUserInputAnswer(): UserInputAnswer {
  return { selectedOptionIds: [], customText: '' };
}

export function formatUserInputQuestionValues(
  question: UserInputQuestion,
  answer?: UserInputAnswer,
): ResolvedUserInputQuestionValues {
  const optionMap = new Map(question.options.map((option) => [option.id, option]));
  const rawCustom = question.allowCustomInput ? (answer?.customText ?? '').trim() : '';

  const dedupedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of answer?.selectedOptionIds ?? []) {
    if (!optionMap.has(id) || seen.has(id)) continue;
    seen.add(id);
    dedupedIds.push(id);
  }

  let optionIds = dedupedIds;
  if (question.kind === 'text') {
    optionIds = [];
  } else if (question.kind === 'single_select') {
    optionIds = rawCustom.length > 0 ? [] : dedupedIds.slice(0, 1);
  }

  const labels = optionIds.map((id) => optionMap.get(id)!.label);
  if (rawCustom.length > 0) {
    labels.push(rawCustom);
  }

  return {
    optionIds,
    labels,
    customText: rawCustom,
    isAnswered: optionIds.length > 0 || rawCustom.length > 0,
  };
}

export function isUserInputQuestionAnswered(
  question: UserInputQuestion,
  answer?: UserInputAnswer,
): boolean {
  return formatUserInputQuestionValues(question, answer).isAnswered;
}

export function validateUserInputAnswers(
  questions: readonly UserInputQuestion[],
  rawAnswers: Record<string, UserInputAnswer>,
): UserInputValidationResult {
  const normalizedAnswers: Record<string, UserInputAnswer> = {};
  const invalidQuestionIds: string[] = [];
  let firstReason = '';

  for (const question of questions) {
    const raw = rawAnswers[question.id];
    const optionIdsSet = new Set(question.options.map((option) => option.id));
    const requestedIds = raw?.selectedOptionIds ?? [];
    const customText = (raw?.customText ?? '').trim();

    let reason = '';
    if (!question.allowCustomInput && customText.length > 0) {
      reason = `Question "${question.id}" does not allow custom input`;
    } else if (question.kind === 'text' && requestedIds.length > 0) {
      reason = `Text question "${question.id}" cannot have selected option IDs`;
    } else if (requestedIds.some((id) => !optionIdsSet.has(id))) {
      reason = `Question "${question.id}" contains unknown option ID`;
    } else {
      const uniqueIds = [...new Set(requestedIds)];
      if (question.kind === 'single_select' && uniqueIds.length > 1) {
        reason = `Single-select question "${question.id}" cannot have multiple options`;
      } else if (
        question.kind === 'single_select' &&
        uniqueIds.length > 0 &&
        customText.length > 0
      ) {
        reason = `Single-select question "${question.id}" cannot combine a preset option and custom text`;
      } else if (question.required && uniqueIds.length === 0 && customText.length === 0) {
        reason = `Required question "${question.id}" has no answer`;
      } else {
        normalizedAnswers[question.id] = {
          selectedOptionIds: uniqueIds,
          customText,
        };
      }
    }

    if (reason) {
      invalidQuestionIds.push(question.id);
      if (!firstReason) {
        firstReason = reason;
      }
    }
  }

  if (invalidQuestionIds.length > 0) {
    return {
      valid: false,
      invalidQuestionIds,
      reason: firstReason,
    };
  }

  return {
    valid: true,
    normalizedAnswers,
  };
}

export function formatUserInputCapsuleSummary(
  item: Pick<UserInputTurnItem, 'questions' | 'answers' | 'status'>,
): string {
  if (item.status === 'skipped') {
    return '已跳过提问';
  }
  if (item.status === 'interrupted') {
    return '提问已中断';
  }

  const summaries: string[] = [];
  for (const question of item.questions) {
    const resolved = formatUserInputQuestionValues(question, item.answers[question.id]);
    if (resolved.labels.length > 0) {
      summaries.push(resolved.labels.join(', '));
    }
  }

  if (summaries.length === 0) {
    return '已回答';
  }

  if (item.questions.length === 1) {
    return `已回答 · ${summaries[0]}`;
  }

  return `已回答 ${summaries.length} 题 · ${summaries.join(' / ')}`;
}

export function formatUserInputAnswersAsPrompt(
  questions: readonly UserInputQuestion[],
  answers: Record<string, UserInputAnswer>,
  action: UserInputAction,
): string {
  if (action === 'skip') {
    return '用户跳过了提问，请按你的最佳判断继续处理。';
  }

  const lines = questions.map((question) => {
    const resolved = formatUserInputQuestionValues(question, answers[question.id]);
    const answerText = resolved.labels.length > 0 ? resolved.labels.join('、') : '（未填写）';
    return `- ${question.question}: ${answerText}`;
  });

  return `针对你刚才的提问，我的回答如下：\n${lines.join('\n')}`;
}
