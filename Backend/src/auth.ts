import { createRemoteJWKSet, jwtVerify, SignJWT } from 'jose';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { env } from './config/env.js';
import { AppError } from './errors.js';
import type { Queryable } from './db.js';
import { findActiveCompanyMembership } from './models/companyUser.model.js';
import { requestStorage } from './requestContext.js';

export type CompanyRole = 'owner' | 'accountant' | 'data_entry' | 'hr_payroll' | 'viewer';

export interface AuthIdentity {
  userId: string;
  companyId: string;
  role: CompanyRole;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const allowedRoles: ReadonlySet<string> = new Set([
  'owner',
  'accountant',
  'data_entry',
  'hr_payroll',
  'viewer',
]);

let remoteKeys: ReturnType<typeof createRemoteJWKSet> | undefined;

function isCompanyRole(role: string): role is CompanyRole {
  return allowedRoles.has(role);
}

async function verifyToken(token: string): Promise<string> {
  try {
    const payload =
      env.nodeEnv === 'test' && env.jwtTestSecret
        ? (
            await jwtVerify(token, new TextEncoder().encode(env.jwtTestSecret), {
              algorithms: ['HS256'],
            })
          ).payload
        : await verifyWithSupabase(token);

    if (typeof payload.sub !== 'string' || !uuidPattern.test(payload.sub)) {
      throw new Error('Invalid subject claim');
    }
    return payload.sub;
  } catch {
    throw new AppError('UNAUTHENTICATED', 'The access token is invalid or expired.', {
      layer: 'auth',
    });
  }
}

async function verifyWithSupabase(token: string): Promise<{ sub?: string }> {
  if (!env.supabaseJwksUrl) {
    throw new Error('SUPABASE_JWKS_URL is not configured');
  }
  remoteKeys ??= createRemoteJWKSet(new URL(env.supabaseJwksUrl));
  const { payload } = await jwtVerify(token, remoteKeys, {
    algorithms: ['ES256', 'RS256'],
  });
  return payload;
}

export function authMiddleware(executor?: Queryable): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authorization = req.header('Authorization');
      const match = authorization?.match(/^Bearer\s+(.+)$/i);
      const token = match?.[1];
      if (!token) {
        throw new AppError('UNAUTHENTICATED', 'A bearer access token is required.', {
          layer: 'auth',
        });
      }

      const companyId = req.header('X-Company-Id')?.trim();
      if (!companyId || !uuidPattern.test(companyId)) {
        throw new AppError('VALIDATION_ERROR', 'A valid X-Company-Id header is required.', {
          layer: 'route/validation',
        });
      }

      const userId = await verifyToken(token);
      const membership = await findActiveCompanyMembership(userId, companyId, executor);
      if (!membership) {
        throw new AppError('NOT_FOUND', 'The requested company was not found.', {
          layer: 'auth',
        });
      }
      const role = membership.role;
      if (!isCompanyRole(role)) {
        throw new AppError('FORBIDDEN', 'The company membership role is not permitted.', {
          layer: 'auth',
        });
      }

      const identity: AuthIdentity = { userId, companyId, role };
      req.auth = identity;
      const state = requestStorage.getStore();
      if (state) {
        state.userId = userId;
        state.companyId = companyId;
      }
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...roles: CompanyRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const identity = req.auth;
    if (!identity) {
      next(new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' }));
      return;
    }
    if (!roles.includes(identity.role)) {
      next(new AppError('FORBIDDEN', 'Your role cannot perform this action.', { layer: 'auth' }));
      return;
    }
    next();
  };
}

export async function signTestToken(userId: string, role: CompanyRole): Promise<string> {
  if (env.nodeEnv !== 'test' || !env.jwtTestSecret) {
    throw new Error('Test tokens are available only in test mode with JWT_TEST_SECRET set.');
  }
  return new SignJWT({ testRole: role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(new TextEncoder().encode(env.jwtTestSecret));
}

