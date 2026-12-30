import type { ModelDescriptor, ProviderId, ThinkingLevel, ThinkingOption } from '@izzy/shared';

export const THINKING_LABELS: Record<string, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  extra_high: 'Extra High',
  xhigh: 'Extra High',
  max: 'Max',
  ultra: 'Ultra',
};

export function getThinkingLabel(level: ThinkingLevel): string {
  return THINKING_LABELS[level] ?? level;
}

export const PROVIDER_META: Record<
  ProviderId,
  { name: string; cliLabel: string; protocol: string; badgeClass: string; dotClass: string }
> = {
  codex: {
    name: 'ChatGPT',
    cliLabel: 'codex app-server',
    protocol: 'JSON-RPC stdio',
    badgeClass: 'bg-success-soft text-success border-success/25',
    dotClass: 'bg-provider-codex',
  },
  antigravity: {
    name: 'Antigravity',
    cliLabel: 'agy acp',
    protocol: 'ACP stdio',
    badgeClass: 'bg-primary-soft text-primary-text border-primary/25',
    dotClass: 'bg-provider-antigravity',
  },
};

export function findModelDescriptor(
  models: readonly ModelDescriptor[],
  modelId: string,
  provider?: ProviderId,
): ModelDescriptor | undefined {
  return (
    models.find((m) => m.id === modelId && (provider === undefined || m.provider === provider)) ??
    models.find((m) => provider === undefined || m.provider === provider) ??
    models[0]
  );
}

export interface ResolvedModelDisplay {
  readonly model: ModelDescriptor | undefined;
  readonly provider: ProviderId;
  readonly label: string;
  readonly thinkingOptions: readonly ThinkingOption[];
  readonly showThinkingSelector: boolean;
  readonly thinkingLabel: string;
}

export function resolveModelDisplay(
  models: readonly ModelDescriptor[],
  selection: {
    readonly provider: ProviderId;
    readonly modelId: string;
    readonly thinkingLevel: ThinkingLevel;
  },
): ResolvedModelDisplay {
  const model = findModelDescriptor(models, selection.modelId, selection.provider);
  const provider = model?.provider ?? selection.provider;
  const label = model?.label ?? selection.modelId;
  const thinkingOptions = model ? model.thinkingOptions : [];
  const showThinkingSelector = thinkingOptions.length > 0;
  const thinkingLabel =
    thinkingOptions.find((opt) => opt.id === selection.thinkingLevel)?.label ??
    getThinkingLabel(selection.thinkingLevel);

  return {
    model,
    provider,
    label,
    thinkingOptions,
    showThinkingSelector,
    thinkingLabel,
  };
}
