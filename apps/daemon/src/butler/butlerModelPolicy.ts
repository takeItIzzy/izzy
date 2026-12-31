import type { ButlerModelConfig, ProviderId, ThinkingLevel } from '@izzy/shared';
import type { SessionRepo } from '../db/repos/sessionRepo';
import type { WorkspaceRepo } from '../db/repos/workspaceRepo';
import type { ProviderAdapter } from '../providers/types';
import type { ModelCatalogService } from '../services/modelCatalogService';

export const FALLBACK_DEFAULT_MODEL: ButlerModelConfig = {
  provider: 'codex',
  modelId: 'gpt-5.4',
  thinkingLevel: 'high',
};

const FALLBACK_PLACEHOLDER_IDS: Readonly<Record<ProviderId, ReadonlySet<string>>> = {
  codex: new Set(['gpt-5.4', 'gpt-6.3-astra']),
  antigravity: new Set(['gemini-2.5-pro']),
};

export function isFallbackPlaceholderModel(config: ButlerModelConfig): boolean {
  return FALLBACK_PLACEHOLDER_IDS[config.provider].has(config.modelId);
}

export function pickInitialButlerModel(
  modelCatalogService: ModelCatalogService,
  adapters: ReadonlyMap<ProviderId, ProviderAdapter>,
): ButlerModelConfig {
  const { models } = modelCatalogService.getCachedCatalog();
  const match =
    models.find((m) => m.provider === 'antigravity' && adapters.has('antigravity')) ??
    models.find((m) => m.provider === 'codex' && adapters.has('codex'));
  if (match) {
    return { provider: match.provider, modelId: match.id, thinkingLevel: match.defaultThinking };
  }
  return adapters.has('codex')
    ? FALLBACK_DEFAULT_MODEL
    : { provider: 'antigravity', modelId: 'gemini-2.5-pro', thinkingLevel: 'high' };
}

export function reconcileButlerModelWithCatalog(
  saved: ButlerModelConfig,
  modelCatalogService: ModelCatalogService,
  adapters: ReadonlyMap<ProviderId, ProviderAdapter>,
): ButlerModelConfig | null {
  if (!adapters.has(saved.provider)) {
    return pickInitialButlerModel(modelCatalogService, adapters);
  }
  const { models } = modelCatalogService.getCachedCatalog();
  if (models.length === 0) return null;
  if (models.some((m) => m.provider === saved.provider && m.id === saved.modelId)) {
    return null;
  }
  if (isFallbackPlaceholderModel(saved) || !models.some((m) => m.provider === saved.provider)) {
    const next = pickInitialButlerModel(modelCatalogService, adapters);
    if (
      next.provider !== saved.provider ||
      next.modelId !== saved.modelId ||
      next.thinkingLevel !== saved.thinkingLevel
    ) {
      return next;
    }
  }
  return null;
}

export interface ButlerModelPolicyDeps {
  readonly workspaceRepo: WorkspaceRepo;
  readonly sessionRepo: SessionRepo;
  readonly modelCatalogService: ModelCatalogService;
  readonly getDispatchModel?: () => ButlerModelConfig | null;
}

export interface ResolvedActionModel {
  readonly provider: ProviderId;
  readonly modelId: string;
  readonly thinkingLevel: ThinkingLevel;
}

function providerFallbackModel(provider: ProviderId): ResolvedActionModel {
  return provider === 'antigravity'
    ? { provider: 'antigravity', modelId: 'gemini-2.5-pro', thinkingLevel: 'high' }
    : { provider: 'codex', modelId: 'gpt-5.4', thinkingLevel: 'high' };
}

export function resolveActionModel(
  deps: ButlerModelPolicyDeps,
  opts: {
    readonly workspaceId?: string;
    readonly provider?: ProviderId;
    readonly modelId?: string;
    readonly thinkingLevel?: ThinkingLevel;
  },
): ResolvedActionModel {
  const models = deps.modelCatalogService.getCachedCatalog().models;
  const ws = opts.workspaceId ? deps.workspaceRepo.findById(opts.workspaceId) : null;
  const primary = ws ? deps.sessionRepo.findById(ws.primarySessionId) : null;
  const configured = deps.getDispatchModel?.() ?? null;

  if (opts.modelId) {
    const exact = opts.provider
      ? models.find((m) => m.provider === opts.provider && m.id === opts.modelId)
      : models.find((m) => m.id === opts.modelId);
    if (opts.provider) {
      const providerModels = models.filter((m) => m.provider === opts.provider);
      if (providerModels.length > 0 && !exact) {
        const validIds = providerModels.map((m) => m.id).join(', ');
        throw new Error(
          `Model "${opts.modelId}" does not belong to provider "${opts.provider}". Valid models: ${validIds}`,
        );
      }
      const sameConfigured = configured?.provider === opts.provider ? configured : null;
      const samePrimary = primary?.provider === opts.provider ? primary : null;
      return {
        provider: opts.provider,
        modelId: opts.modelId,
        thinkingLevel:
          opts.thinkingLevel ??
          exact?.defaultThinking ??
          sameConfigured?.thinkingLevel ??
          samePrimary?.thinkingLevel ??
          'high',
      };
    }
    const inferredProvider =
      exact?.provider ?? configured?.provider ?? primary?.provider ?? models[0]?.provider ?? 'codex';
    const sameConfigured = configured?.provider === inferredProvider ? configured : null;
    const samePrimary = primary?.provider === inferredProvider ? primary : null;
    return {
      provider: inferredProvider,
      modelId: opts.modelId,
      thinkingLevel:
        opts.thinkingLevel ??
        exact?.defaultThinking ??
        sameConfigured?.thinkingLevel ??
        samePrimary?.thinkingLevel ??
        'high',
    };
  }

  if (opts.provider) {
    if (configured && configured.provider === opts.provider) {
      return {
        provider: configured.provider,
        modelId: configured.modelId,
        thinkingLevel: opts.thinkingLevel ?? configured.thinkingLevel,
      };
    }
    if (primary && primary.provider === opts.provider) {
      return {
        provider: primary.provider,
        modelId: primary.modelId,
        thinkingLevel: opts.thinkingLevel ?? primary.thinkingLevel,
      };
    }
    const match = models.find((m) => m.provider === opts.provider);
    if (match) {
      return {
        provider: match.provider,
        modelId: match.id,
        thinkingLevel: opts.thinkingLevel ?? match.defaultThinking,
      };
    }
    const fallback = providerFallbackModel(opts.provider);
    return { ...fallback, thinkingLevel: opts.thinkingLevel ?? fallback.thinkingLevel };
  }

  if (configured !== null) {
    return {
      provider: configured.provider,
      modelId: configured.modelId,
      thinkingLevel: opts.thinkingLevel ?? configured.thinkingLevel,
    };
  }

  if (primary) {
    return {
      provider: primary.provider,
      modelId: primary.modelId,
      thinkingLevel: opts.thinkingLevel ?? primary.thinkingLevel,
    };
  }
  const first = models[0];
  if (first) {
    return {
      provider: first.provider,
      modelId: first.id,
      thinkingLevel: opts.thinkingLevel ?? first.defaultThinking,
    };
  }
  const fallback = providerFallbackModel('codex');
  return { ...fallback, thinkingLevel: opts.thinkingLevel ?? fallback.thinkingLevel };
}
