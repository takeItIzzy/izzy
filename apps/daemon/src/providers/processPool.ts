import type { OpenProviderSessionInput, ProviderAdapter, ProviderSessionHandle } from './types';

interface PoolEntry {
  readonly productSessionId: string;
  readonly adapter: ProviderAdapter;
  readonly bindingKey: string;
  handle: ProviderSessionHandle;
  running: boolean;
  lastUsedAt: number;
}

function computeSessionBindingKey(input: OpenProviderSessionInput): string {
  const allowedTools = input.mcpAllowedTools ? [...input.mcpAllowedTools].sort() : null;
  return JSON.stringify({
    mcpEndpointUrl: input.mcpEndpointUrl ?? null,
    mcpBearerToken: input.mcpBearerToken ?? null,
    mcpAllowedTools: allowedTools,
    systemPromptAppend: input.systemPromptAppend ?? null,
    resumedExtraSystemPrompt: input.resumedExtraSystemPrompt ?? null,
  });
}

export class ProviderProcessPool {
  private readonly entries = new Map<string, PoolEntry>();
  private readonly sweepTimer: NodeJS.Timeout;

  constructor(
    private readonly maxWarmSessions = 6,
    private readonly idleTtlMs = 15 * 60_000,
  ) {
    this.sweepTimer = setInterval(() => {
      void this.sweepIdle();
    }, 60_000);
    this.sweepTimer.unref();
  }

  get warmCount(): number {
    return this.entries.size;
  }

  acquire(
    input: OpenProviderSessionInput,
    adapter: ProviderAdapter,
    signal?: AbortSignal,
  ): Promise<ProviderSessionHandle> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Aborted'));
    }

    const bindingKey = computeSessionBindingKey(input);
    const existing = this.entries.get(input.productSessionId);
    if (existing) {
      if (
        existing.adapter.id === adapter.id &&
        existing.handle.cwd === input.cwd &&
        existing.handle.accessMode === input.accessMode &&
        existing.bindingKey === bindingKey
      ) {
        existing.running = true;
        existing.lastUsedAt = Date.now();
        existing.handle = {
          ...existing.handle,
          modelId: input.modelId,
          thinkingLevel: input.thinkingLevel,
        };
        return Promise.resolve(existing.handle);
      }
      return this.evict(input.productSessionId).then(() =>
        this.acquireFresh(input, adapter, bindingKey, signal),
      );
    }

    if (this.entries.size >= this.maxWarmSessions) {
      return this.evictOldestIdle().then(() =>
        this.acquireFresh(input, adapter, bindingKey, signal),
      );
    }

    return this.acquireFresh(input, adapter, bindingKey, signal);
  }

  private acquireFresh(
    input: OpenProviderSessionInput,
    adapter: ProviderAdapter,
    bindingKey: string,
    signal?: AbortSignal,
  ): Promise<ProviderSessionHandle> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Aborted'));
    }
    const openPromise = adapter.openSession(input);
    if (!signal) {
      return openPromise.then((handle) => {
        this.storeEntry(input.productSessionId, adapter, bindingKey, handle);
        return handle;
      });
    }

    return new Promise<ProviderSessionHandle>((resolve, reject) => {
      let abortedEarly = false;
      const onAbort = () => {
        abortedEarly = true;
        void openPromise
          .then((lateHandle) => adapter.closeSession(lateHandle).catch(() => {}))
          .catch(() => {});
        reject(new Error('Aborted'));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      openPromise.then(
        (handle) => {
          signal.removeEventListener('abort', onAbort);
          if (abortedEarly) return;
          if (signal.aborted) {
            void adapter.closeSession(handle).catch(() => {});
            reject(new Error('Aborted'));
            return;
          }
          this.storeEntry(input.productSessionId, adapter, bindingKey, handle);
          resolve(handle);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          if (!abortedEarly) reject(err);
        },
      );
    });
  }

  private storeEntry(
    productSessionId: string,
    adapter: ProviderAdapter,
    bindingKey: string,
    handle: ProviderSessionHandle,
  ): void {
    this.entries.set(productSessionId, {
      productSessionId,
      adapter,
      bindingKey,
      handle,
      running: true,
      lastUsedAt: Date.now(),
    });
  }

  release(productSessionId: string): void {
    const entry = this.entries.get(productSessionId);
    if (!entry) return;
    entry.running = false;
    entry.lastUsedAt = Date.now();
  }

  async evict(productSessionId: string): Promise<void> {
    const entry = this.entries.get(productSessionId);
    if (!entry) return;
    this.entries.delete(productSessionId);
    try {
      await entry.adapter.closeSession(entry.handle);
    } catch {
      // Best-effort cleanup of stale CLI handle
    }
  }

  async sweepIdle(now = Date.now()): Promise<number> {
    let evicted = 0;
    for (const [id, entry] of this.entries) {
      if (!entry.running && now - entry.lastUsedAt >= this.idleTtlMs) {
        await this.evict(id);
        evicted++;
      }
    }
    return evicted;
  }

  async closeAll(): Promise<void> {
    clearInterval(this.sweepTimer);
    const ids = [...this.entries.keys()];
    await Promise.all(ids.map((id) => this.evict(id)));
  }

  private async evictOldestIdle(): Promise<void> {
    let oldest: PoolEntry | undefined;
    for (const entry of this.entries.values()) {
      if (entry.running) continue;
      if (!oldest || entry.lastUsedAt < oldest.lastUsedAt) {
        oldest = entry;
      }
    }
    if (oldest) {
      await this.evict(oldest.productSessionId);
    }
  }
}
