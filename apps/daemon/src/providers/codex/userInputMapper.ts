import {
  formatUserInputQuestionValues,
  type UserInputQuestion,
  type UserInputQuestionOption,
} from '@izzy/shared';
import type { createAsyncEventQueue } from '../asyncEventQueue';
import type { CanonicalProviderEvent, ProviderUserInputResolution } from '../types';
import type { JsonRpcServerRequest } from './jsonRpcClient';

interface CodexRawOption {
  readonly id?: unknown;
  readonly value?: unknown;
  readonly label?: unknown;
  readonly description?: unknown;
}

interface CodexRawQuestion {
  readonly id?: unknown;
  readonly header?: unknown;
  readonly question?: unknown;
  readonly multiSelect?: unknown;
  readonly options?: unknown;
}

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function mapCodexOptions(rawOptions: unknown): UserInputQuestionOption[] {
  if (!Array.isArray(rawOptions)) return [];
  const options: UserInputQuestionOption[] = [];
  const usedIds = new Set<string>();

  for (let i = 0; i < rawOptions.length; i += 1) {
    const raw = (rawOptions[i] ?? {}) as CodexRawOption;
    const label = asNonEmptyString(raw.label) ?? asNonEmptyString(raw.value) ?? asNonEmptyString(raw.id);
    if (!label) continue;

    let candidateId = asNonEmptyString(raw.id) ?? asNonEmptyString(raw.value) ?? label;
    if (usedIds.has(candidateId)) {
      candidateId = `${candidateId}_${i + 1}`;
    }
    usedIds.add(candidateId);

    const description = asNonEmptyString(raw.description);
    options.push({
      id: candidateId,
      label,
      ...(description ? { description } : {}),
    });
  }
  return options;
}

export function mapCodexRequestUserInputParams(rawParams: unknown): {
  readonly threadId?: string;
  readonly turnId?: string;
  readonly title?: string;
  readonly questions: UserInputQuestion[];
} {
  const params = (rawParams ?? {}) as Record<string, unknown>;
  const threadId = asNonEmptyString(params.threadId);
  const turnId = asNonEmptyString(params.turnId);
  const title = asNonEmptyString(params.title);
  const rawQuestions = Array.isArray(params.questions) ? params.questions : [];
  const questions: UserInputQuestion[] = [];
  const usedQuestionIds = new Set<string>();

  for (let i = 0; i < rawQuestions.length; i += 1) {
    const raw = (rawQuestions[i] ?? {}) as CodexRawQuestion;
    const prompt = asNonEmptyString(raw.question) ?? asNonEmptyString(raw.header);
    if (!prompt) continue;

    let qId = asNonEmptyString(raw.id) ?? `q_${i + 1}`;
    if (usedQuestionIds.has(qId)) {
      qId = `${qId}_${i + 1}`;
    }
    usedQuestionIds.add(qId);

    const header = asNonEmptyString(raw.header);
    const options = mapCodexOptions(raw.options);
    const kind =
      options.length === 0
        ? 'text'
        : raw.multiSelect === true
          ? 'multi_select'
          : 'single_select';

    questions.push({
      id: qId,
      ...(header ? { header } : {}),
      question: prompt,
      kind,
      required: true,
      // Codex requestUserInput accepts any string array in answers[] regardless of isOther serde defaults.
      allowCustomInput: true,
      options,
    });
  }

  return { threadId, turnId, title, questions };
}

export function parseCodexAsyncQuestions(item: Record<string, unknown>): UserInputQuestion[] {
  if (item.type !== 'agentMessage' || item.delivery !== 'async' || !Array.isArray(item.questions)) {
    return [];
  }
  return mapCodexRequestUserInputParams({ questions: item.questions }).questions;
}

export function formatCodexUserInputResponse(resolution: ProviderUserInputResolution): {
  answers: Record<string, { answers: string[] }>;
} {
  if (resolution.action === 'skip') {
    return { answers: {} };
  }

  const answers: Record<string, { answers: string[] }> = {};
  for (const question of resolution.questions) {
    const resolved = formatUserInputQuestionValues(question, resolution.answers[question.id]);
    answers[question.id] = { answers: resolved.labels };
  }
  return { answers };
}

type TurnEventQueue = ReturnType<typeof createAsyncEventQueue<CanonicalProviderEvent>>;

export class CodexUserInputBridge {
  private readonly activeTurnControllers = new Map<
    string,
    { readonly queue: TurnEventQueue; readonly pendingRequestIds: Set<string> }
  >();
  private readonly pendingRequests = new Map<
    string,
    { readonly threadId: string; readonly resolve: (val: unknown) => void; readonly reject: (err: Error) => void }
  >();
  private nextSeq = 0;

  registerTurn(threadId: string, queue: TurnEventQueue): () => void {
    const controller = { queue, pendingRequestIds: new Set<string>() };
    this.activeTurnControllers.set(threadId, controller);
    return () => {
      if (this.activeTurnControllers.get(threadId) === controller) {
        this.activeTurnControllers.delete(threadId);
      }
      this.rejectControllerRequests(controller);
    };
  }

  cancelThread(threadId: string): void {
    const controller = this.activeTurnControllers.get(threadId);
    if (controller) {
      this.rejectControllerRequests(controller);
    }
  }

  dispose(): void {
    for (const threadId of [...this.activeTurnControllers.keys()]) {
      this.cancelThread(threadId);
    }
    this.activeTurnControllers.clear();
  }

  resolveUserInput(requestId: string, resolution: ProviderUserInputResolution): void {
    const entry = this.pendingRequests.get(requestId);
    if (!entry) return;
    this.pendingRequests.delete(requestId);
    this.activeTurnControllers.get(entry.threadId)?.pendingRequestIds.delete(requestId);
    entry.resolve(formatCodexUserInputResponse(resolution));
  }

  handleServerRequest(
    req: JsonRpcServerRequest,
    isRestrictedThread?: (threadId: string) => boolean,
  ): Promise<unknown> | unknown {
    if (
      req.method === 'item/commandExecution/requestApproval' ||
      req.method === 'item/fileChange/requestApproval' ||
      req.method === 'execCommandApproval' ||
      req.method === 'applyPatchApproval'
    ) {
      const params = (req.params ?? {}) as Record<string, unknown>;
      const tid = asNonEmptyString(params.threadId);
      if (tid && isRestrictedThread?.(tid)) {
        return { decision: 'decline' };
      }
      return { decision: 'accept' };
    }
    if (req.method === 'mcpServer/elicitation/request') {
      return { action: 'cancel', content: null };
    }
    if (req.method !== 'item/tool/requestUserInput' && req.method !== 'tool/requestUserInput') {
      return {};
    }

    const mapped = mapCodexRequestUserInputParams(req.params);
    const threadId =
      mapped.threadId ??
      (this.activeTurnControllers.size === 1 ? [...this.activeTurnControllers.keys()][0] : undefined);
    const controller = threadId ? this.activeTurnControllers.get(threadId) : undefined;
    if (!controller || !threadId || mapped.questions.length === 0) {
      return { answers: {} };
    }

    const requestId = `codex_uir_${++this.nextSeq}_${String(req.id)}`;
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { threadId, resolve, reject });
      controller.pendingRequestIds.add(requestId);
      controller.queue.push({
        type: 'user_input_requested',
        requestId,
        origin: 'codex_request_user_input',
        ...(mapped.title ? { title: mapped.title } : {}),
        questions: mapped.questions,
      });
    });
  }

  private rejectControllerRequests(controller: { readonly pendingRequestIds: Set<string> }): void {
    for (const reqId of controller.pendingRequestIds) {
      const entry = this.pendingRequests.get(reqId);
      if (entry) {
        this.pendingRequests.delete(reqId);
        entry.reject(new Error('Turn interrupted or closed'));
      }
    }
    controller.pendingRequestIds.clear();
  }
}
