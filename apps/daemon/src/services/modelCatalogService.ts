import type { ModelDescriptor, ProviderHealth, ProviderId } from '@izzy/shared';
import type { ModelCacheRepo } from '../db/repos/modelCacheRepo';
import type { ProviderAdapter } from '../providers/types';

export class ModelCatalogService {
  constructor(
    private readonly modelCacheRepo: ModelCacheRepo,
    private readonly adapters: ReadonlyMap<ProviderId, ProviderAdapter>,
  ) {}

  getCachedCatalog(): { providers: ProviderHealth[]; models: ModelDescriptor[] } {
    return this.modelCacheRepo.loadAll();
  }

  async ensureWarmCatalog(): Promise<{ providers: ProviderHealth[]; models: ModelDescriptor[] }> {
    const cached = this.getCachedCatalog();
    if (cached.providers.length > 0 && cached.models.length > 0) {
      return cached;
    }
    return this.refreshAll();
  }

  async refreshAll(
    targetProvider?: ProviderId,
  ): Promise<{ providers: ProviderHealth[]; models: ModelDescriptor[] }> {
    const targets = targetProvider
      ? [...this.adapters.values()].filter((a) => a.id === targetProvider)
      : [...this.adapters.values()];

    await Promise.all(
      targets.map(async (adapter) => {
        const health = await adapter.checkHealth();
        let models: readonly ModelDescriptor[] = [];
        if (health.available) {
          try {
            models = await adapter.listModels({ forceRefresh: true });
          } catch (err) {
            this.modelCacheRepo.saveProviderCatalog(
              adapter.id,
              {
                ...health,
                available: false,
                errorMessage: err instanceof Error ? err.message : 'Failed to list models',
              },
              [],
            );
            return;
          }
        }
        this.modelCacheRepo.saveProviderCatalog(adapter.id, health, models);
      }),
    );

    return this.modelCacheRepo.loadAll();
  }
}
