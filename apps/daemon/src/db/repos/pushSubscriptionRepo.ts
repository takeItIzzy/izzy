import type { DaemonDatabase } from '../database';

export interface PushSubscriptionRow {
  id: string;
  device_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  enabled: number;
  created_at: number;
  updated_at: number;
}

export interface StoredPushSubscription {
  readonly id: string;
  readonly deviceId: string;
  readonly endpoint: string;
  readonly p256dh: string;
  readonly auth: string;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
}

function mapStored(row: PushSubscriptionRow): StoredPushSubscription {
  return {
    id: row.id,
    deviceId: row.device_id,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PushSubscriptionRepo {
  constructor(private readonly db: DaemonDatabase) {}

  upsert(input: {
    readonly id: string;
    readonly deviceId: string;
    readonly endpoint: string;
    readonly p256dh: string;
    readonly auth: string;
    readonly now: number;
  }): StoredPushSubscription {
    this.db.sqlite
      .prepare(
        `INSERT INTO push_subscriptions (id, device_id, endpoint, p256dh, auth, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           device_id = excluded.device_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           enabled = 1,
           updated_at = excluded.updated_at`,
      )
      .run(input.id, input.deviceId, input.endpoint, input.p256dh, input.auth, input.now, input.now);

    const row = this.db.sqlite
      .prepare(
        `SELECT id, device_id, endpoint, p256dh, auth, enabled, created_at, updated_at
         FROM push_subscriptions
         WHERE endpoint = ?
         LIMIT 1`,
      )
      .get(input.endpoint) as unknown as PushSubscriptionRow;
    return mapStored(row);
  }

  deleteByEndpoint(endpoint: string, deviceId?: string): boolean {
    const res = deviceId
      ? this.db.sqlite
          .prepare('DELETE FROM push_subscriptions WHERE endpoint = ? AND device_id = ?')
          .run(endpoint, deviceId)
      : this.db.sqlite.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(endpoint);
    return res.changes > 0;
  }

  deleteByDeviceId(deviceId: string): number {
    const res = this.db.sqlite
      .prepare('DELETE FROM push_subscriptions WHERE device_id = ?')
      .run(deviceId);
    return Number(res.changes);
  }

  listAllEnabled(): StoredPushSubscription[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT p.id, p.device_id, p.endpoint, p.p256dh, p.auth, p.enabled, p.created_at, p.updated_at
         FROM push_subscriptions p
         INNER JOIN paired_devices d ON d.id = p.device_id
         WHERE p.enabled = 1 AND d.revoked_at IS NULL
         ORDER BY p.updated_at DESC`,
      )
      .all() as unknown as PushSubscriptionRow[];
    return rows.map(mapStored);
  }

  listDeviceIdsWithPush(): Set<string> {
    const rows = this.db.sqlite
      .prepare(
        `SELECT DISTINCT p.device_id
         FROM push_subscriptions p
         INNER JOIN paired_devices d ON d.id = p.device_id
         WHERE p.enabled = 1 AND d.revoked_at IS NULL`,
      )
      .all() as unknown as Array<{ device_id: string }>;
    return new Set(rows.map((r) => r.device_id));
  }
}
