export interface AsyncEventQueue<T> extends AsyncIterable<T> {
  push(item: T): void;
  finish(): void;
  fail(error: Error): void;
}

export function createAsyncEventQueue<T>(): AsyncEventQueue<T> {
  const buffer: T[] = [];
  const waiters: Array<{
    resolve: (res: IteratorResult<T>) => void;
    reject: (err: Error) => void;
  }> = [];
  let finished = false;
  let failure: Error | null = null;

  return {
    push(item: T) {
      if (finished || failure) return;
      const waiter = waiters.shift();
      if (waiter) {
        waiter.resolve({ value: item, done: false });
      } else {
        buffer.push(item);
      }
    },

    finish() {
      if (finished || failure) return;
      finished = true;
      while (waiters.length > 0) {
        waiters.shift()!.resolve({ value: undefined as never, done: true });
      }
    },

    fail(error: Error) {
      if (finished || failure) return;
      failure = error;
      while (waiters.length > 0) {
        waiters.shift()!.reject(error);
      }
    },

    [Symbol.asyncIterator](): AsyncIterator<T> {
      return {
        next(): Promise<IteratorResult<T>> {
          if (buffer.length > 0) {
            return Promise.resolve({ value: buffer.shift()!, done: false });
          }
          if (failure) {
            return Promise.reject(failure);
          }
          if (finished) {
            return Promise.resolve({ value: undefined as never, done: true });
          }
          return new Promise<IteratorResult<T>>((resolve, reject) => {
            waiters.push({ resolve, reject });
          });
        },
        return(): Promise<IteratorResult<T>> {
          finished = true;
          waiters.length = 0;
          return Promise.resolve({ value: undefined as never, done: true });
        },
      };
    },
  };
}
