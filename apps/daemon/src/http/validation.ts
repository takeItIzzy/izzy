import type { Context } from 'hono';
import type { z } from 'zod';
import { AppError } from './errors';

function assertJsonContentType(c: Context): void {
  const ct = c.req.header('content-type');
  if (!ct) return;
  const mediaType = ct.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mediaType && mediaType !== 'application/json' && !mediaType.endsWith('+json')) {
    throw new AppError(415, 'VALIDATION_ERROR', 'Content-Type must be application/json');
  }
}

export async function parseJsonBody<T>(
  c: Context,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  assertJsonContentType(c);
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', parsed.error.flatten());
  }
  return parsed.data;
}

export async function parseOptionalJsonBody<T>(
  c: Context,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): Promise<T> {
  const rawText = (await c.req.text()).trim();
  let raw: unknown = {};
  if (rawText) {
    assertJsonContentType(c);
    try {
      raw = JSON.parse(rawText);
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Request body must be valid JSON');
    }
  }
  const parsed = schema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid request payload', parsed.error.flatten());
  }
  return parsed.data;
}

export function parseQueryParams<T>(
  c: Context,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>,
): T {
  const parsed = schema.safeParse(c.req.query());
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'Invalid query parameters', parsed.error.flatten());
  }
  return parsed.data;
}
