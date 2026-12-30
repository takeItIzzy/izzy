import type { ModelDescriptor, ThinkingOption } from '@izzy/shared';

export interface AcpAvailableModel {
  readonly modelId: string;
  readonly name?: string;
}

export interface AcpConfigOptionValue {
  readonly value: string;
  readonly name?: string;
  readonly description?: string;
}

export interface AcpConfigOption {
  readonly id: string;
  readonly name?: string;
  readonly category?: string;
  readonly currentValue?: string;
  readonly options?: readonly AcpConfigOptionValue[];
}

export interface AcpSessionMetadataResult {
  readonly sessionId: string;
  readonly models?: {
    readonly availableModels?: readonly AcpAvailableModel[];
    readonly currentModelId?: string;
  };
  readonly configOptions?: readonly AcpConfigOption[];
}

const DEFAULT_THOUGHT_LABELS: Record<string, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  default: 'Auto',
};

function labelThinking(id: string, discoveredLabel?: string): string {
  if (discoveredLabel && discoveredLabel.trim()) return discoveredLabel;
  return DEFAULT_THOUGHT_LABELS[id] ?? id;
}

export function mapAcpCatalogToModels(
  res: AcpSessionMetadataResult,
  supportsVision = true,
): ModelDescriptor[] {
  const configOptions = res.configOptions ?? [];
  const modelOption = configOptions.find((o) => o.id === 'model' || o.category === 'model');
  const thoughtOption = configOptions.find(
    (o) => o.id === 'thought_level' || o.category === 'thought_level',
  );

  const availableIds = new Set(
    (res.models?.availableModels ?? []).map((m) => m.modelId),
  );
  const discoveredThoughts: ThinkingOption[] = (thoughtOption?.options ?? []).map((opt) => ({
    id: opt.value,
    label: labelThinking(opt.value, opt.name),
  }));
  const defaultThought = thoughtOption?.currentValue ?? discoveredThoughts[0]?.id ?? 'high';

  const baseModels = modelOption?.options ?? [];
  if (baseModels.length > 0) {
    return baseModels.map((base) => {
      const thinkingOptions = discoveredThoughts.filter((t) =>
        availableIds.has(`${base.value}-${t.id}`),
      );
      const chosenDefault =
        thinkingOptions.length === 0
          ? 'default'
          : thinkingOptions.some((t) => t.id === defaultThought)
            ? defaultThought
            : thinkingOptions[0]!.id;

      return {
        id: base.value,
        provider: 'antigravity',
        label: base.name?.trim() || base.value,
        familyLabel: 'Antigravity',
        thinkingOptions,
        defaultThinking: chosenDefault,
        supportsVision,
      };
    });
  }

  return (res.models?.availableModels ?? []).map((m) => ({
    id: m.modelId,
    provider: 'antigravity',
    label: m.name?.trim() || m.modelId,
    familyLabel: 'Antigravity',
    thinkingOptions: [{ id: defaultThought, label: labelThinking(defaultThought) }],
    defaultThinking: defaultThought,
    supportsVision,
  }));
}
