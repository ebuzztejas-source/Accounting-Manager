import type { Request } from 'express';
import { AppError } from '../../errors.js';
import { asyncHandler } from '../../lib/asyncHandler.js';
import { requestStorage } from '../../requestContext.js';
import type { RequestMetadata } from './auth.types.js';
import {
  bootstrapOwner,
  changePassword,
  getCurrentUser,
  login,
  logout,
  refresh,
} from './auth.service.js';
import { validatePassword } from './password.js';

function requestBody(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new AppError('VALIDATION_ERROR', 'A JSON object body is required.', {
      layer: 'route/validation',
    });
  }
  return body as Record<string, unknown>;
}

function requiredString(
  body: Record<string, unknown>,
  field: string,
  allowEmpty = false,
): string {
  const value = body[field];
  if (
    typeof value !== 'string' ||
    (allowEmpty && value.length === 0) ||
    (!allowEmpty && !value.trim())
  ) {
    throw new AppError('VALIDATION_ERROR', `${field} is required.`, {
      layer: 'route/validation',
    });
  }
  return value;
}

function validEmail(value: string): string {
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('VALIDATION_ERROR', 'A valid email address is required.', {
      layer: 'route/validation',
    });
  }
  return email;
}

function metadata(req: Request): RequestMetadata {
  return {
    requestId: requestStorage.getStore()?.requestId ?? req.header('X-Request-Id') ?? '',
    ip: req.ip || null,
    userAgent: req.get('user-agent') ?? null,
  };
}

function currentUserId(req: Request): string {
  const userId = req.auth?.userId;
  if (!userId) {
    throw new AppError('UNAUTHENTICATED', 'Authentication is required.', { layer: 'auth' });
  }
  return userId;
}

export const bootstrap = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const email = validEmail(requiredString(body, 'email'));
  const password = requiredString(body, 'password', true);
  const fullName = requiredString(body, 'fullName');
  validatePassword(password);
  const user = await bootstrapOwner(
    { email, password, fullName: fullName.trim() },
    req.header('X-Bootstrap-Token'),
    metadata(req),
  );
  res.status(201).json({ data: user, meta: {} });
});

export const loginController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const email = validEmail(requiredString(body, 'email'));
  const password = requiredString(body, 'password', true);
  const result = await login({ email, password }, metadata(req));
  res.json({ data: result, meta: {} });
});

export const refreshController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const token = requiredString(body, 'refreshToken', true);
  const result = await refresh(token, metadata(req));
  res.json({ data: result, meta: {} });
});

export const logoutController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const token = requiredString(body, 'refreshToken', true);
  await logout(token, metadata(req));
  res.json({ data: { loggedOut: true }, meta: {} });
});

export const meController = asyncHandler(async (req, res) => {
  const result = await getCurrentUser(currentUserId(req));
  res.json({ data: result, meta: {} });
});

export const changePasswordController = asyncHandler(async (req, res) => {
  const body = requestBody(req);
  const currentPassword = requiredString(body, 'currentPassword', true);
  const newPassword = requiredString(body, 'newPassword', true);
  validatePassword(newPassword);
  await changePassword(currentUserId(req), currentPassword, newPassword, metadata(req));
  res.json({ data: { changed: true }, meta: {} });
});
