import type { StoredShareRow } from '../db/repos/shareRepo';

interface CachedShareEntry {
  readonly share: StoredShareRow | null;
  readonly expiresAt: number;
}

export class ShareTokenCache {
  private readonly entries = new Map<string, CachedShareEntry>();

  constructor(
    private readonly ttlMs = 60_000,
    private readonly maxEntries = 500,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get(tokenHash: string): StoredShareRow | null | undefined {
    const entry = this.entries.get(tokenHash);
    if (!entry) return undefined;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(tokenHash);
      return undefined;
    }
    // Promote for LRU order
    this.entries.delete(tokenHash);
    this.entries.set(tokenHash, entry);
    return entry.share;
  }

  set(tokenHash: string, share: StoredShareRow | null): void {
    this.entries.delete(tokenHash);
    while (this.entries.size >= this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
    this.entries.set(tokenHash, {
      share,
      expiresAt: this.now() + this.ttlMs,
    });
  }

  invalidate(tokenHash: string): void {
    this.entries.delete(tokenHash);
  }

  clear(): void {
    this.entries.clear();
  }
}
