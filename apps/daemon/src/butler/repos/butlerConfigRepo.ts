import {
  ButlerModelConfigSchema,
  type ButlerModelConfig,
  type ProviderId,
  type ThinkingLevel,
} from '@izzy/shared';
import type { DaemonDatabase } from '../../db/database';

interface ButlerConfigRow {
  id: 'default';
  provider: ProviderId;
  model_id: string;
  thinking_level: ThinkingLevel;
  dispatch_model_json: string | null;
  rolling_summary: string;
  summarized_through_seq: number;
  latest_notifiable_seq: number;
  last_read_entry_seq: number;
  updated_at: number;
}

export interface StoredButlerConfig {
  readonly model: ButlerModelConfig;
  readonly dispatchModel: ButlerModelConfig | null;
  readonly rollingSummary: string;
  readonly summarizedThroughSeq: number;
  readonly latestNotifiableSeq: number;
  readonly lastReadEntrySeq: number;
  readonly updatedAt: number;
}

function parseDispatchModel(raw: string | null): ButlerModelConfig | null {
  if (!raw) return null;
  try {
    const parsed = ButlerModelConfigSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function mapConfig(row: ButlerConfigRow): StoredButlerConfig {
  return {
    model: {
      provider: row.provider,
      modelId: row.model_id,
      thinkingLevel: row.thinking_level,
    },
    dispatchModel: parseDispatchModel(row.dispatch_model_json),
    rollingSummary: row.rolling_summary,
    summarizedThroughSeq: row.summarized_through_seq,
    latestNotifiableSeq: row.latest_notifiable_seq,
    lastReadEntrySeq: row.last_read_entry_seq,
    updatedAt: row.updated_at,
  };
}

export class ButlerConfigRepo {
  constructor(private readonly db: DaemonDatabase) {}

  find(): StoredButlerConfig | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, provider, model_id, thinking_level, dispatch_model_json, rolling_summary,
                summarized_through_seq, latest_notifiable_seq, last_read_entry_seq, updated_at
         FROM butler_config
         WHERE id = 'default'`,
      )
      .get() as unknown as ButlerConfigRow | undefined;
    return row ? mapConfig(row) : null;
  }

  getOrInit(defaultConfig: ButlerModelConfig, now = Date.now()): StoredButlerConfig {
    const existing = this.find();
    if (existing) return existing;
    this.db.sqlite
      .prepare(
        `INSERT OR IGNORE INTO butler_config (
           id, provider, model_id, thinking_level, rolling_summary, summarized_through_seq,
           latest_notifiable_seq, last_read_entry_seq, updated_at
         ) VALUES ('default', ?, ?, ?, '', 0, 0, 0, ?)`,
      )
      .run(defaultConfig.provider, defaultConfig.modelId, defaultConfig.thinkingLevel, now);
    return this.find()!;
  }

  updateModel(config: ButlerModelConfig, now = Date.now()): StoredButlerConfig {
    this.getOrInit(config, now);
    this.db.sqlite
      .prepare(
        `UPDATE butler_config
         SET provider = ?, model_id = ?, thinking_level = ?, updated_at = ?
         WHERE id = 'default'`,
      )
      .run(config.provider, config.modelId, config.thinkingLevel, now);
    return this.find()!;
  }

  updateDispatchModel(
    dispatchModel: ButlerModelConfig | null,
    fallbackModel: ButlerModelConfig,
    now = Date.now(),
  ): StoredButlerConfig {
    this.getOrInit(fallbackModel, now);
    const json = dispatchModel ? JSON.stringify(dispatchModel) : null;
    this.db.sqlite
      .prepare(
        `UPDATE butler_config
         SET dispatch_model_json = ?, updated_at = ?
         WHERE id = 'default'`,
      )
      .run(json, now);
    return this.find()!;
  }

  updateRollingSummary(
    rollingSummary: string,
    summarizedThroughSeq: number,
    now = Date.now(),
  ): void {
    this.db.sqlite
      .prepare(
        `UPDATE butler_config
         SET rolling_summary = ?, summarized_through_seq = ?, updated_at = ?
         WHERE id = 'default'`,
      )
      .run(rollingSummary, summarizedThroughSeq, now);
  }

  advanceNotifiableSeq(entrySeq: number): number {
    this.db.sqlite
      .prepare(
        `UPDATE butler_config
         SET latest_notifiable_seq = MAX(latest_notifiable_seq, ?)
         WHERE id = 'default' AND latest_notifiable_seq < ?`,
      )
      .run(entrySeq, entrySeq);
    return this.find()?.latestNotifiableSeq ?? entrySeq;
  }

  markRead(upToEntrySeq: number): number | null {
    const res = this.db.sqlite
      .prepare(
        `UPDATE butler_config
         SET last_read_entry_seq = MIN(latest_notifiable_seq, MAX(last_read_entry_seq, ?))
         WHERE id = 'default'
           AND last_read_entry_seq < MIN(latest_notifiable_seq, ?)`,
      )
      .run(upToEntrySeq, upToEntrySeq);
    if (res.changes === 0) return null;
    return this.find()?.lastReadEntrySeq ?? null;
  }
}
