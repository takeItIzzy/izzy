export class AsyncLock {
  private tail: Promise<void> = Promise.resolve();

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.tail;
    const { promise, resolve: release } = Promise.withResolvers<void>();
    this.tail = promise;
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
