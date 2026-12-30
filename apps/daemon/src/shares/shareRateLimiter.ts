interface FixedWindowBucket {
  count: number;
  windowStart: number;
  lockedUntil: number;
}

export class ShareRateLimiter {
  private readonly buckets = new Map<string, FixedWindowBucket>();

  constructor(
    private readonly maxBuckets = 2000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  checkLimit(
    key: string,
    limit: number,
    windowMs: number,
    lockoutMs = 0,
  ): { readonly allowed: boolean; readonly retryAfterSec: number } {
    const ts = this.now();
    this.pruneIfNeeded(ts, windowMs);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { count: 0, windowStart: ts, lockedUntil: 0 };
      this.buckets.set(key, bucket);
    }
    if (bucket.lockedUntil > ts) {
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - ts) / 1000)),
      };
    }
    if (ts - bucket.windowStart >= windowMs) {
      bucket.count = 0;
      bucket.windowStart = ts;
      bucket.lockedUntil = 0;
    }
    if (bucket.count >= limit) {
      if (lockoutMs > 0) {
        bucket.lockedUntil = ts + lockoutMs;
      }
      const remaining = lockoutMs > 0 ? lockoutMs : Math.max(0, windowMs - (ts - bucket.windowStart));
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil(remaining / 1000)),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  recordFailure(
    key: string,
    maxFailures: number,
    windowMs: number,
    lockoutMs: number,
  ): void {
    const ts = this.now();
    this.pruneIfNeeded(ts, windowMs);
    let bucket = this.buckets.get(key);
    if (!bucket || (bucket.lockedUntil <= ts && ts - bucket.windowStart >= windowMs)) {
      bucket = { count: 0, windowStart: ts, lockedUntil: 0 };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count >= maxFailures) {
      bucket.lockedUntil = ts + lockoutMs;
    }
  }

  isLocked(key: string): { readonly locked: boolean; readonly retryAfterSec: number } {
    const ts = this.now();
    const bucket = this.buckets.get(key);
    if (!bucket || bucket.lockedUntil <= ts) {
      return { locked: false, retryAfterSec: 0 };
    }
    return {
      locked: true,
      retryAfterSec: Math.max(1, Math.ceil((bucket.lockedUntil - ts) / 1000)),
    };
  }

  reset(key: string): void {
    this.buckets.delete(key);
  }

  private pruneIfNeeded(ts: number, windowMs: number): void {
    if (this.buckets.size < this.maxBuckets) return;
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.lockedUntil <= ts && ts - bucket.windowStart >= windowMs) {
        this.buckets.delete(key);
      }
    }
    while (this.buckets.size >= this.maxBuckets) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) break;
      this.buckets.delete(oldest);
    }
  }
}
