import type { ModelDescriptor, ThinkingOption } from '@izzy/shared';

export interface CodexRawModel {
  readonly id?: string;
  readonly model?: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly hidden?: boolean;
  readonly supportedReasoningEfforts?: readonly ArrayLike<{
    readonly reasoningEffort: string;
    readonly description?: string;
  }>[number][];
  readonly defaultReasoningEffort?: string | null;
  readonly inputModalities?: readonly string[];
}

const EFFORT_LABELS: Record<string, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  extra_high: 'Extra High',
  xhigh: 'Extra High',
  max: 'Max',
  ultra: 'Ultra',
};

function toThinkingOption(effort: string): ThinkingOption {
  return {
    id: effort,
    label: EFFORT_LABELS[effort] ?? effort,
  };
}

export function mapCodexModels(rawModels: readonly CodexRawModel[]): ModelDescriptor[] {
  const visible = rawModels.filter((m) => !m.hidden);
  const source = visible.length > 0 ? visible : rawModels;

  return source
    .map((m): ModelDescriptor | null => {
      const id = (m.model ?? m.id ?? '').trim();
      if (!id) return null;

      const efforts = (m.supportedReasoningEfforts ?? [])
        .map((e) => e.reasoningEffort.trim())
        .filter(Boolean);
      const uniqueEfforts = [...new Set(efforts)];
      const fallbackDefault = m.defaultReasoningEffort?.trim() || uniqueEfforts[0] || 'default';
      const thinkingOptions = uniqueEfforts.map(toThinkingOption);

      return {
        id,
        provider: 'codex',
        label: (m.displayName ?? id).trim(),
        familyLabel: 'ChatGPT / Codex',
        thinkingOptions,
        defaultThinking:
          thinkingOptions.length === 0
            ? fallbackDefault
            : uniqueEfforts.includes(fallbackDefault)
              ? fallbackDefault
              : thinkingOptions[0]!.id,
        supportsVision: m.inputModalities ? m.inputModalities.includes('image') : true,
        note: m.description?.trim() || undefined,
      };
    })
    .filter((m): m is ModelDescriptor => m !== null);
}
