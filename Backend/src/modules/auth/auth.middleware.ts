import { SignJWT } from 'jose';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { AppError } from '../../errors.js';
import { env } from '../../config/env.js';
import { hasPermission, type Permission } from '../../lib/permissions.js';
import { pool, type Queryable } from '../../db.js';
import { findActiveCompanyMembership } from '../../models/companyUser.model.js';
import { requestStorage } from '../../requestContext.js';
import type { AuthIdentity, CompanyRole } from './auth.types.js';
import { signingKey, verifyAccessToken } from './token.js';

const allowedRoles: ReadonlySet<string> = new Set([
  'owner',
  'accountant',
  'data_entry',
  'hr_payroll',
  'viewer',
]);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isCompanyRole(role: string): role is CompanyRole {
  return allowedRoles.has(role);
}

async function authenticateRequest(req: Request): Promise<void> {
  const authorization = req.header('Authorization');
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  const token = match?.[1];
  if (!token) {
    throw new AppError('UNAUTHENTICATED', 'A bearer access token is required.', {
      layer: 'auth',
    });
  }
  const userId = await verifyAccessToken(token);
  if (!uuidPattern.test(userId)) {
    throw new AppError('UNAUTHENTICATED', 'The access token is invalid or expired.', {
      layer: 'auth',
    });
  }
  const identity: AuthIdentity = { userId };
  req.auth = identity;
  const state = requestStorage.getStore();
  if (state) state.userId = userId;
}

interface MembershipEntry {
  role: CompanyRole;
  expiresAt: number;
}

const MEMBERSHIP_CACHE_TTL_MS = 30_000;
const membershipCaches = new Map<Queryable, Map<string, MembershipEntry>>();

function membershipCacheFor(executor: Queryable): Map<string, MembershipEntry> {
  let cache = membershipCaches.get(executor);
  if (!cache) {
    cache = new Map();
    membershipCaches.set(executor, cache);
  }
  return cache;
}

export function invalidateMembershipCache(userId?: string, companyId?: string): void {
  const now = Date.now();
  for (const cache of membershipCaches.values()) {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= now) {
        cache.delete(key);
        continue;
      }
      if (!userId && !companyId) continue;
      const [entryUserId, entryCompanyId] = key.split(':');
      if ((!userId || entryUserId === userId) && (!companyId || entryCompanyId === companyId)) {
        cache.delete(key);
      }
    }
  }
}

async function requireCompanyRequest(
  req: Request,
  executor?: Queryable,
  companyIdOverride?: string,
): Promise<void> {
  if (!req.auth) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  const companyId = (companyIdOverride ?? req.header('X-Company-Id'))?.trim();
  if (!companyId || !uuidPattern.test(companyId)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company id is required.', {
      layer: 'route/validation',
    });
  }
  const exec = executor ?? pool;
  const cacheKey = `${req.auth.userId}:${companyId}`;
  const cached = membershipCacheFor(exec).get(cacheKey);
  let membership: { companyId: string; role: string } | null;
  if (cached && cached.expiresAt > Date.now()) {
    membership = { companyId, role: cached.role };
  } else {
    membership = await findActiveCompanyMembership(req.auth.userId, companyId, exec);
    if (membership && isCompanyRole(membership.role)) {
      membershipCacheFor(exec).set(cacheKey, {
        role: membership.role,
        expiresAt: Date.now() + MEMBERSHIP_CACHE_TTL_MS,
      });
    }
  }
  if (!membership) {
    throw new AppError('NOT_FOUND', 'The requested company was not found.', { layer: 'auth' });
  }
  if (!isCompanyRole(membership.role)) {
    throw new AppError('FORBIDDEN', 'The company membership role is not permitted.', {
      layer: 'auth',
    });
  }
  req.auth = { ...req.auth, companyId, role: membership.role };
  const state = requestStorage.getStore();
  if (state) state.companyId = companyId;
}

function middleware(action: (req: Request) => Promise<void>): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      await action(req);
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** 429 + Retry-After for rate-limited requests. */
function rateLimitHandler(_req: Request, res: Response, next: NextFunction): void {
  const resetTime = (_req as unknown as { rateLimit?: { resetTime?: Date } }).rateLimit
    ?.resetTime;
  if (resetTime instanceof Date) {
    res.setHeader('Retry-After', String(Math.max(1, Math.ceil((resetTime.getTime() - Date.now()) / 1000))));
  }
  next(new AppError('RATE_LIMITED', 'Too many requests. Try again later.', { layer: 'auth' }));
}

/** Per-user sliding-window limiter; key falls back to IP before auth resolves. */
export function userRateLimit(limit: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? ''),
    handler: rateLimitHandler,
  });
}

const globalUserLimiter = userRateLimit(env.rateLimitPerMin);
const exportLimiter = userRateLimit(env.exportsRateLimitPerMin);

export { exportLimiter };

export const authenticate: RequestHandler = (req, res, next) => {
  authenticateRequest(req)
    .then(() => new Promise<void>((resolve, reject) => {
      globalUserLimiter(req, res, (error?: unknown) => {
        if (error) reject(error);
        else resolve();
      });
    }))
    .then(() => next())
    .catch(next);
};

export function requireCompany(executor?: Queryable): RequestHandler {
  return middleware((req) => requireCompanyRequest(req, executor));
}

export function requireCompanyParam(param: string, executor?: Queryable): RequestHandler {
  return middleware((req) => {
    const value = req.params[param];
    return requireCompanyRequest(req, executor, typeof value === 'string' ? value : undefined);
  });
}

export function authMiddleware(executor?: Queryable): RequestHandler {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      await authenticateRequest(req);
      await requireCompanyRequest(req, executor);
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(...roles: CompanyRole[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth?.role) {
      next(new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' }));
      return;
    }
    if (!roles.includes(req.auth.role)) {
      next(new AppError('FORBIDDEN', 'Your role cannot perform this action.', { layer: 'auth' }));
      return;
    }
    next();
  };
}

export function requirePermission(permission: Permission): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = req.auth?.role;
    if (!role) {
      next(new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' }));
      return;
    }
    if (!hasPermission(role, permission)) {
      next(new AppError('FORBIDDEN', 'Your role cannot perform this action.', { layer: 'auth' }));
      return;
    }
    next();
  };
}

export async function signTestToken(
  userId: string,
  role: CompanyRole,
  expiration = '5m',
): Promise<string> {
  return new SignJWT({ testRole: role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer('accounting-manager')
    .setAudience('accounting-manager-api')
    .setIssuedAt()
    .setExpirationTime(expiration)
    .sign(signingKey());
}
