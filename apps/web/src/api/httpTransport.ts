import type { ApiErrorCode, ApiErrorResponse } from '@izzy/shared';

export const DEFAULT_READ_TIMEOUT_MS = 15_000;

export class DaemonApiError<TDetails = unknown> extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: TDetails,
  ) {
    super(message);
    this.name = 'DaemonApiError';
  }
}

export class HttpTimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'HttpTimeoutError';
  }
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof HttpTimeoutError) return false;
  if (err instanceof Error && err.name === 'AbortError') return true;
  if (typeof DOMException !== 'undefined' && err instanceof DOMException) {
    return err.name === 'AbortError';
  }
  return false;
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit & { readonly timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs, signal: callerSignal, ...fetchInit } = init;
  if (!timeoutMs || timeoutMs <= 0) {
    return fetch(url, { ...fetchInit, signal: callerSignal });
  }

  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort(callerSignal?.reason);
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason);
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort(new HttpTimeoutError(`Request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    return await fetch(url, { ...fetchInit, signal: controller.signal });
  } catch (err) {
    if (timedOut) {
      throw new HttpTimeoutError(`Request timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
  }
}

export async function parseApiErrorResponse(res: Response): Promise<DaemonApiError> {
  try {
    const json = (await res.json()) as ApiErrorResponse;
    if (json?.error?.code) {
      return new DaemonApiError(
        res.status,
        json.error.code,
        json.error.message,
        json.error.details,
      );
    }
  } catch {
    // Fallback for non-JSON errors
  }
  return new DaemonApiError(res.status, 'VALIDATION_ERROR', `HTTP ${res.status} ${res.statusText}`);
}
