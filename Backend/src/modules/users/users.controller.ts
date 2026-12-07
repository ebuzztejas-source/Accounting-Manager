import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import type { CompanyRole, RequestMetadata } from '../auth/auth.types.js';
import { requestStorage } from '../../requestContext.js';
import { inviteCompanyUser, isCompanyRole, listCompanyUsers, updateCompanyUser } from './users.service.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new AppError('VALIDATION_ERROR', `${key} is required.`, { layer: 'route/validation' });
  }
  return value;
}

function companyContext(req: Request): { companyId: string; userId: string } {
  const { companyId, userId } = req.auth ?? {};
  if (!companyId || !userId) {
    throw new AppError('UNAUTHENTICATED', 'Company access is required.', { layer: 'auth' });
  }
  return { companyId, userId };
}

function metadata(req: Request, actorUserId: string): RequestMetadata & { actorUserId: string } {
  return {
    actorUserId,
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

export const getUsersController = asyncHandler(async (req, res) => {
  const { companyId } = companyContext(req);
  const result = await listCompanyUsers(companyId, req.query.limit, req.query.cursor);
  res.json({ data: result.users, meta: { nextCursor: result.nextCursor } });
});

export const createUserController = asyncHandler(async (req, res) => {
  const { companyId, userId } = companyContext(req);
  const body = requestBody(req);
  const role = body.role;
  if (!isCompanyRole(role)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company role is required.', {
      layer: 'route/validation',
    });
  }
  const password = body.password;
  if (password !== undefined && typeof password !== 'string') {
    throw new AppError('VALIDATION_ERROR', 'password must be a string.', {
      layer: 'route/validation',
    });
  }
  const created = await inviteCompanyUser(
    companyId,
    {
      email: requiredString(body, 'email'),
      fullName: requiredString(body, 'fullName'),
      role,
      password,
    },
    metadata(req, userId),
  );
  res.status(201).json({ data: created, meta: {} });
});

export const patchUserController = asyncHandler(async (req, res) => {
  const { companyId, userId } = companyContext(req);
  const body = requestBody(req);
  const changes: { role?: CompanyRole; isActive?: boolean } = {};
  if (body.role !== undefined) changes.role = parseRole(body.role);
  if (body.isActive !== undefined) {
    if (typeof body.isActive !== 'boolean') {
      throw new AppError('VALIDATION_ERROR', 'isActive must be a boolean.', {
        layer: 'route/validation',
      });
    }
    changes.isActive = body.isActive;
  }
  const result = await updateCompanyUser(
    companyId,
    req.params.userId ?? '',
    changes,
    metadata(req, userId),
  );
  res.json({ data: result, meta: {} });
});

function parseRole(value: unknown): CompanyRole {
  if (!isCompanyRole(value)) {
    throw new AppError('VALIDATION_ERROR', 'A valid company role is required.', {
      layer: 'route/validation',
    });
  }
  return value;
}
