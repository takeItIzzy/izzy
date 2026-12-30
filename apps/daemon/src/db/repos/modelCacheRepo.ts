import type { ModelDescriptor, ProviderHealth, ProviderId } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

interface ModelCacheRow {
  provider: ProviderId;
  models_json: string;
  health_json: string;
  updated_at: number;
}

export class ModelCacheRepo {
  constructor(private readonly db: DaemonDatabase) {}

  saveProviderCatalog(
    provider: ProviderId,
    health: ProviderHealth,
    models: readonly ModelDescriptor[],
    updatedAt = Date.now(),
  ): void {
    this.db.sqlite
      .prepare(
        `INSERT INTO provider_models_cache (provider, models_json, health_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(provider) DO UPDATE SET
           models_json = excluded.models_json,
           health_json = excluded.health_json,
           updated_at = excluded.updated_at`,
      )
      .run(provider, JSON.stringify(models), JSON.stringify(health), updatedAt);
  }

  loadAll(): { providers: ProviderHealth[]; models: ModelDescriptor[] } {
    const rows = this.db.sqlite
      .prepare('SELECT provider, models_json, health_json, updated_at FROM provider_models_cache')
      .all() as unknown as ModelCacheRow[];

    const providers: ProviderHealth[] = [];
    const models: ModelDescriptor[] = [];
    for (const row of rows) {
      providers.push(JSON.parse(row.health_json) as ProviderHealth);
      models.push(...(JSON.parse(row.models_json) as ModelDescriptor[]));
    }
    return { providers, models };
  }
}
