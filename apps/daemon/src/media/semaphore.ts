export class AsyncSemaphore {
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(private readonly maxConcurrency: number) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
      throw new Error(`AsyncSemaphore maxConcurrency must be >= 1, got ${maxConcurrency}`);
    }
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active < this.maxConcurrency) {
      this.active += 1;
    } else {
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
      });
    }
    try {
      return await fn();
    } finally {
      const next = this.waiters.shift();
      if (next) {
        next();
      } else {
        this.active -= 1;
      }
    }
  }
}
