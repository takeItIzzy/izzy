import type { PairedDevice } from '@izzy/shared';
import type { DaemonDatabase } from '../database';

export interface PairedDeviceRow {
  id: string;
  label: string;
  token_hash: string;
  user_agent: string;
  created_at: number;
  last_seen_at: number;
  revoked_at: number | null;
}

export interface StoredPairedDevice {
  readonly id: string;
  readonly label: string;
  readonly tokenHash: string;
  readonly userAgent: string;
  readonly createdAt: number;
  readonly lastSeenAt: number;
  readonly revokedAt: number | null;
}

function mapStored(row: PairedDeviceRow): StoredPairedDevice {
  return {
    id: row.id,
    label: row.label,
    tokenHash: row.token_hash,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
    revokedAt: row.revoked_at,
  };
}

export function toPublicPairedDevice(
  stored: StoredPairedDevice,
  pushEnabled: boolean,
): PairedDevice {
  return {
    id: stored.id,
    label: stored.label,
    userAgent: stored.userAgent,
    createdAt: stored.createdAt,
    lastSeenAt: stored.lastSeenAt,
    pushEnabled,
  };
}

export class PairedDeviceRepo {
  constructor(private readonly db: DaemonDatabase) {}

  insert(device: {
    readonly id: string;
    readonly label: string;
    readonly tokenHash: string;
    readonly userAgent: string;
    readonly createdAt: number;
    readonly lastSeenAt: number;
  }): StoredPairedDevice {
    this.db.sqlite
      .prepare(
        `INSERT INTO paired_devices (id, label, token_hash, user_agent, created_at, last_seen_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        device.id,
        device.label,
        device.tokenHash,
        device.userAgent,
        device.createdAt,
        device.lastSeenAt,
      );
    return {
      ...device,
      revokedAt: null,
    };
  }

  findActiveByTokenHash(tokenHash: string): StoredPairedDevice | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, label, token_hash, user_agent, created_at, last_seen_at, revoked_at
         FROM paired_devices
         WHERE token_hash = ? AND revoked_at IS NULL
         LIMIT 1`,
      )
      .get(tokenHash) as unknown as PairedDeviceRow | undefined;
    return row ? mapStored(row) : null;
  }

  findActiveById(id: string): StoredPairedDevice | null {
    const row = this.db.sqlite
      .prepare(
        `SELECT id, label, token_hash, user_agent, created_at, last_seen_at, revoked_at
         FROM paired_devices
         WHERE id = ? AND revoked_at IS NULL
         LIMIT 1`,
      )
      .get(id) as unknown as PairedDeviceRow | undefined;
    return row ? mapStored(row) : null;
  }

  listActive(pushDeviceIds?: ReadonlySet<string>): PairedDevice[] {
    const rows = this.db.sqlite
      .prepare(
        `SELECT id, label, token_hash, user_agent, created_at, last_seen_at, revoked_at
         FROM paired_devices
         WHERE revoked_at IS NULL
         ORDER BY last_seen_at DESC`,
      )
      .all() as unknown as PairedDeviceRow[];
    return rows.map((row) =>
      toPublicPairedDevice(mapStored(row), Boolean(pushDeviceIds?.has(row.id))),
    );
  }

  touchLastSeen(id: string, ts: number): void {
    this.db.sqlite
      .prepare('UPDATE paired_devices SET last_seen_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(ts, id);
  }

  revoke(id: string, ts: number): boolean {
    const res = this.db.sqlite
      .prepare('UPDATE paired_devices SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
      .run(ts, id);
    return res.changes > 0;
  }
}
