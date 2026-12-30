import crypto from 'node:crypto';
import type { MiddlewareHandler } from 'hono';
import type { AuthContext, AuthVerifier } from '../mobile/authTypes';
import { AppError } from './errors';
import { isAllowedSameOriginRequest, isMutatingHttpMethod } from './originGuard';

const PUBLIC_API_ROUTES = new Set(['POST /api/mobile/pair/exchange']);

export interface AuthVariables {
  authContext: AuthContext;
}

export function constantTimeTokenEqual(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function wrapTokenAsVerifier(expectedToken: string): AuthVerifier {
  return {
    verifyBearer: (token) => Boolean(token) && constantTimeTokenEqual(expectedToken, token),
    verifyDeviceCookie: () => null,
    verifyHttpRequest: ({ authorization, queryToken }) => {
      const authHeader = authorization ?? '';
      const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const presented = bearer || queryToken?.trim() || '';
      if (presented && constantTimeTokenEqual(expectedToken, presented)) {
        return { kind: 'daemon_bearer', deviceId: null };
      }
      return null;
    },
  };
}

export function createAuthMiddleware(
  verifierOrToken: AuthVerifier | string,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  const verifier =
    typeof verifierOrToken === 'string' ? wrapTokenAsVerifier(verifierOrToken) : verifierOrToken;

  return async (c, next) => {
    const routeKey = `${c.req.method.toUpperCase()} ${c.req.path}`;
    if (PUBLIC_API_ROUTES.has(routeKey)) {
      await next();
      return;
    }

    const ctx = verifier.verifyHttpRequest({
      authorization: c.req.header('authorization'),
      queryToken: c.req.query('token'),
      cookie: c.req.header('cookie'),
    });

    if (!ctx) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing or invalid daemon credential');
    }

    if (ctx.kind === 'paired_device' && isMutatingHttpMethod(c.req.method)) {
      const allowed = isAllowedSameOriginRequest({
        origin: c.req.header('origin'),
        host: c.req.header('host'),
        forwardedHost: c.req.header('x-forwarded-host'),
        secFetchSite: c.req.header('sec-fetch-site'),
      });
      if (!allowed) {
        throw new AppError(403, 'FORBIDDEN', 'Cross-origin or same-site mutation rejected');
      }
    }

    c.set('authContext', ctx);
    await next();
  };
}

export const requireDaemonBearer: MiddlewareHandler<{ Variables: AuthVariables }> = async (
  c,
  next,
) => {
  const ctx = c.get('authContext');
  if (!ctx || ctx.kind !== 'daemon_bearer') {
    throw new AppError(403, 'FORBIDDEN', 'Host daemon bearer credential required');
  }
  await next();
};
