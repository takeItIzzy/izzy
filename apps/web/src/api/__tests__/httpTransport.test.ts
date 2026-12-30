import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithTimeout, HttpTimeoutError, isAbortError } from '../httpTransport';

describe('httpTransport fetchWithTimeout', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('rejects with HttpTimeoutError when request exceeds timeoutMs and distinguishes it from caller AbortError', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new DOMException('Aborted', 'AbortError'));
          });
        }),
    );

    const promise = fetchWithTimeout('http://127.0.0.1/api/test', { timeoutMs: 250 });
    vi.advanceTimersByTime(250);

    await expect(promise).rejects.toBeInstanceOf(HttpTimeoutError);
    expect(isAbortError(new HttpTimeoutError())).toBe(false);
    expect(isAbortError(new DOMException('aborted', 'AbortError'))).toBe(true);
  });

  it('forwards caller abort immediately without converting it to HttpTimeoutError', async () => {
    vi.stubGlobal(
      'fetch',
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('Caller aborted', 'AbortError'));
          });
        }),
    );

    const controller = new AbortController();
    const promise = fetchWithTimeout('http://127.0.0.1/api/test', {
      timeoutMs: 5_000,
      signal: controller.signal,
    });
    controller.abort();

    try {
      await promise;
      expect.unreachable('should have aborted');
    } catch (err) {
      expect(isAbortError(err)).toBe(true);
      expect(err).not.toBeInstanceOf(HttpTimeoutError);
    }
  });
});
