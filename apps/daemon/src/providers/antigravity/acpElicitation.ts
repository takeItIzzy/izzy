import {
  formatUserInputQuestionValues,
  type UserInputQuestion,
  type UserInputQuestionOption,
} from '@izzy/shared';
import type { ProviderUserInputResolution } from '../types';
import type { AcpPermissionOption, AcpPermissionOutcome } from './acpPermissionPolicy';

interface RawSchema {
  readonly type?: unknown;
  readonly title?: unknown;
  readonly description?: unknown;
  readonly oneOf?: unknown;
  readonly anyOf?: unknown;
  readonly enum?: unknown;
  readonly items?: unknown;
}

export interface MappedAcpElicitation {
  readonly sessionId?: string;
  readonly title?: string;
  readonly questions: UserInputQuestion[];
  readonly otherFieldByQuestionId: ReadonlyMap<string, string>;
  readonly otherSentinelByQuestionId: ReadonlyMap<string, string>;
  readonly arrayFieldIds: ReadonlySet<string>;
}

const KEY_SUFFIX_NUM_RE = /^(.*?)(\d+)$/;

function asNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function compareAcpQuestionKeys(a: string, b: string): number {
  const ma = KEY_SUFFIX_NUM_RE.exec(a);
  const mb = KEY_SUFFIX_NUM_RE.exec(b);
  if (ma && mb && ma[1] === mb[1]) {
    return Number(ma[2]) - Number(mb[2]);
  }
  return a.localeCompare(b);
}

function extractOptions(rawList: unknown): UserInputQuestionOption[] {
  if (!Array.isArray(rawList)) return [];
  const options: UserInputQuestionOption[] = [];
  const seen = new Set<string>();

  for (const item of rawList) {
    let id: string | undefined;
    let label: string | undefined;
    let description: string | undefined;
    if (isPlainRecord(item) && item.const !== undefined) {
      id = String(item.const);
      label = asNonEmptyString(item.title) ?? asNonEmptyString(item.label) ?? id;
      description = asNonEmptyString(item.description);
    } else if (typeof item === 'string' || typeof item === 'number') {
      id = String(item);
      label = id;
    }
    if (!id || !label || seen.has(id)) continue;
    seen.add(id);
    options.push({
      id,
      label,
      ...(description ? { description } : {}),
    });
  }
  return options;
}

function parseFieldChoices(schema: RawSchema): {
  readonly kind: UserInputQuestion['kind'];
  readonly options: UserInputQuestionOption[];
  readonly isArrayField: boolean;
} {
  if (schema.type === 'array' && isPlainRecord(schema.items)) {
    const items = schema.items as RawSchema;
    const rawChoices = items.oneOf ?? items.anyOf ?? items.enum;
    const options = extractOptions(rawChoices);
    return {
      kind: options.length > 0 ? 'multi_select' : 'text',
      options,
      isArrayField: true,
    };
  }
  if (Array.isArray(schema.anyOf)) {
    const options = extractOptions(schema.anyOf);
    return {
      kind: options.length > 0 ? 'multi_select' : 'text',
      options,
      isArrayField: schema.type !== 'string',
    };
  }
  if (Array.isArray(schema.oneOf)) {
    const options = extractOptions(schema.oneOf);
    return {
      kind: options.length > 0 ? 'single_select' : 'text',
      options,
      isArrayField: false,
    };
  }
  if (Array.isArray(schema.enum)) {
    const options = extractOptions(schema.enum);
    return {
      kind: options.length > 0 ? 'single_select' : 'text',
      options,
      isArrayField: false,
    };
  }
  return { kind: 'text', options: [], isArrayField: false };
}

export function mapAcpElicitationParams(rawParams: unknown): MappedAcpElicitation | null {
  if (!isPlainRecord(rawParams)) return null;
  if (rawParams.mode !== undefined && rawParams.mode !== 'form') return null;

  const requestedSchema = isPlainRecord(rawParams.requestedSchema) ? rawParams.requestedSchema : null;
  const rawProps = requestedSchema && isPlainRecord(requestedSchema.properties) ? requestedSchema.properties : null;
  if (!rawProps) return null;

  const sessionId = asNonEmptyString(rawParams.sessionId);
  const title = asNonEmptyString(rawParams.message);
  const hasRequiredList = Array.isArray(requestedSchema?.required);
  const requiredSet = new Set(
    hasRequiredList
      ? (requestedSchema!.required as unknown[]).filter((v): v is string => typeof v === 'string')
      : [],
  );

  const otherFieldByQuestionId = new Map<string, string>();
  const pairedOtherKeys = new Set<string>();
  for (const key of Object.keys(rawProps)) {
    if (!key.endsWith('_other')) continue;
    const baseKey = key.slice(0, -6);
    const otherSchema = rawProps[key];
    if (baseKey && Object.hasOwn(rawProps, baseKey) && isPlainRecord(otherSchema) && otherSchema.type === 'string') {
      otherFieldByQuestionId.set(baseKey, key);
      pairedOtherKeys.add(key);
    }
  }

  const questionKeys = Object.keys(rawProps)
    .filter((k) => !pairedOtherKeys.has(k))
    .sort(compareAcpQuestionKeys);

  const questions: UserInputQuestion[] = [];
  const otherSentinelByQuestionId = new Map<string, string>();
  const arrayFieldIds = new Set<string>();

  for (const key of questionKeys) {
    const schema = isPlainRecord(rawProps[key]) ? (rawProps[key] as RawSchema) : {};
    const parsed = parseFieldChoices(schema);
    if (parsed.isArrayField) {
      arrayFieldIds.add(key);
    }

    const otherKey = otherFieldByQuestionId.get(key);
    const otherSchema = otherKey && isPlainRecord(rawProps[otherKey]) ? (rawProps[otherKey] as RawSchema) : undefined;
    let options = parsed.options;
    if (otherKey) {
      const sentinel = options.find((opt) => opt.id === 'other');
      if (sentinel) {
        otherSentinelByQuestionId.set(key, sentinel.id);
        options = options.filter((opt) => opt.id !== 'other');
      }
    }

    const questionText = asNonEmptyString(schema.title) ?? asNonEmptyString(schema.description) ?? key;
    const header = asNonEmptyString(schema.title) && asNonEmptyString(schema.description)
      ? asNonEmptyString(schema.title)
      : undefined;
    const customPlaceholder = otherSchema
      ? (asNonEmptyString(otherSchema.description) ?? asNonEmptyString(otherSchema.title))
      : undefined;
    const allowCustomInput = parsed.kind === 'text' || Boolean(otherKey);
    const required = hasRequiredList ? requiredSet.has(key) : true;

    questions.push({
      id: key,
      ...(header ? { header } : {}),
      question: questionText,
      kind: options.length === 0 ? 'text' : parsed.kind,
      required,
      allowCustomInput,
      options,
      ...(customPlaceholder ? { customPlaceholder } : {}),
    });
  }

  if (questions.length === 0) return null;
  return {
    sessionId,
    title,
    questions,
    otherFieldByQuestionId,
    otherSentinelByQuestionId,
    arrayFieldIds,
  };
}

export function formatAcpElicitationResponse(
  meta: MappedAcpElicitation,
  resolution: ProviderUserInputResolution,
): { action: 'accept'; content: Record<string, unknown> } | { action: 'decline' } {
  if (resolution.action === 'skip') {
    return { action: 'decline' };
  }

  const content: Record<string, unknown> = {};
  for (const question of resolution.questions) {
    const values = formatUserInputQuestionValues(question, resolution.answers[question.id]);
    const otherKey = meta.otherFieldByQuestionId.get(question.id);
    const sentinel = meta.otherSentinelByQuestionId.get(question.id);

    if (question.kind === 'text') {
      if (values.customText.length > 0) {
        content[question.id] = values.customText;
      }
      continue;
    }

    if (question.kind === 'single_select') {
      if (values.optionIds.length > 0) {
        content[question.id] = values.optionIds[0];
      } else if (values.customText.length > 0) {
        if (otherKey) content[otherKey] = values.customText;
        if (sentinel) content[question.id] = sentinel;
      }
      continue;
    }

    const selected = [...values.optionIds];
    if (values.customText.length > 0) {
      if (otherKey) content[otherKey] = values.customText;
      if (sentinel && !selected.includes(sentinel)) {
        selected.push(sentinel);
      }
    }
    if (selected.length > 0) {
      content[question.id] = meta.arrayFieldIds.has(question.id)
        ? selected
        : selected.join(', ');
    }
  }

  return { action: 'accept', content };
}

export function isAcpInteractionPermission(rawParams: unknown): boolean {
  if (!isPlainRecord(rawParams) || !isPlainRecord(rawParams.toolCall)) return false;
  const toolCallId = rawParams.toolCall.toolCallId;
  return typeof toolCallId === 'string' && toolCallId.startsWith('interaction_');
}

export function mapAcpInteractionPermissionParams(rawParams: unknown): {
  readonly sessionId?: string;
  readonly questions: UserInputQuestion[];
} | null {
  if (!isPlainRecord(rawParams) || !isPlainRecord(rawParams.toolCall)) return null;
  const rawOptions = Array.isArray(rawParams.options) ? (rawParams.options as AcpPermissionOption[]) : [];
  const options: UserInputQuestionOption[] = [];
  const seen = new Set<string>();
  for (const opt of rawOptions) {
    if (!opt.optionId || seen.has(opt.optionId)) continue;
    seen.add(opt.optionId);
    options.push({ id: opt.optionId, label: asNonEmptyString(opt.name) ?? opt.optionId });
  }
  if (options.length === 0) return null;

  const prompt =
    asNonEmptyString(rawParams.toolCall.title) ??
    asNonEmptyString(rawParams.toolCall.name) ??
    '请选择操作';

  return {
    sessionId: asNonEmptyString(rawParams.sessionId),
    questions: [
      {
        id: 'decision',
        question: prompt,
        kind: 'single_select',
        required: true,
        allowCustomInput: false,
        options,
      },
    ],
  };
}

export function formatAcpInteractionPermissionOutcome(
  resolution: ProviderUserInputResolution,
): AcpPermissionOutcome {
  if (resolution.action === 'skip') {
    return { outcome: { outcome: 'cancelled' } };
  }
  const question = resolution.questions[0];
  if (!question) {
    return { outcome: { outcome: 'cancelled' } };
  }
  const values = formatUserInputQuestionValues(question, resolution.answers[question.id]);
  const chosenId = values.optionIds[0];
  if (!chosenId) {
    return { outcome: { outcome: 'cancelled' } };
  }
  return { outcome: { outcome: 'selected', optionId: chosenId } };
}

export function supportsAgyNativeSteer(version?: string): boolean {
  if (!version) return true;
  const match = /(\d+)\.(\d+)(?:\.\d+)?/.exec(version);
  if (!match) return true;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  return major > 1 || (major === 1 && minor >= 5);
}
