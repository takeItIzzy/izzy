import type { ApiErrorCode, ApiErrorResponse } from '@izzy/shared';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class AppError<TDetails = unknown> extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: TDetails,
  ) {
    super(message);
    this.name = 'AppError';
  }

  toResponseBody(): ApiErrorResponse<TDetails> {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.details !== undefined ? { details: this.details } : {}),
      },
    };
  }
}
