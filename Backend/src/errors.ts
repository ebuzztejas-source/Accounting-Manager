import type { ErrorRequestHandler } from 'express';
import { logger } from './logger.js';
import { requestStorage } from './requestContext.js';

export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'PERIOD_LOCKED'
  | 'UNBALANCED'
  | 'DUPLICATE_BILL'
  | 'RECEIPT_REQUIRED'
  | 'RATE_LIMITED'
  | 'INTERNAL';

const statusByCode: Record<AppErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PERIOD_LOCKED: 422,
  UNBALANCED: 422,
  DUPLICATE_BILL: 409,
  RECEIPT_REQUIRED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly httpStatus: number;
  readonly details: unknown;
  readonly layer: string;

  constructor(
    code: AppErrorCode,
    message: string,
    options: { details?: unknown; layer?: string; httpStatus?: number } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.httpStatus = options.httpStatus ?? statusByCode[code];
    this.details = options.details ?? null;
    this.layer = options.layer ?? 'application';
  }
}

interface PgError extends Error {
  code?: string;
  detail?: string;
  constraint?: string;
  table?: string;
}

function normalizeError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const pgError = error as PgError;
    if (pgError.code === '23505') {
      return new AppError('CONFLICT', 'A record with these values already exists.', {
        details: { constraint: pgError.constraint },
        layer: 'repository/SQL',
      });
    }
    if (pgError.code === '23503') {
      return new AppError('CONFLICT', 'A referenced record does not exist.', {
        details: { hint: 'Check the referenced record and try again.' },
        layer: 'repository/SQL',
      });
    }
    if (pgError.code === '23514') {
      return new AppError('VALIDATION_ERROR', 'The request violates a data constraint.', {
        httpStatus: 422,
        details: { constraint: pgError.constraint },
        layer: 'database trigger/constraint',
      });
    }
    if (pgError.code === 'P0001') {
      return new AppError('PERIOD_LOCKED', 'The accounting period is locked.', {
        details: { constraint: pgError.constraint },
        layer: 'database trigger/constraint',
      });
    }
  }
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error.type === 'entity.parse.failed' || error.type === 'entity.too.large')
  ) {
    const tooLarge = error.type === 'entity.too.large';
    return new AppError(
      'VALIDATION_ERROR',
      tooLarge ? 'The request body exceeds the 1 MB limit.' : 'The request body contains invalid JSON.',
      { httpStatus: tooLarge ? 413 : 400, layer: 'route/validation' },
    );
  }
  return new AppError('INTERNAL', 'An unexpected error occurred.', { layer: 'infrastructure' });
}

export const errorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  void next;
  const appError = normalizeError(error);
  const requestId = requestStorage.getStore()?.requestId ?? null;
  if (appError.httpStatus >= 500) {
    logger.error({ err: error, requestId, layer: appError.layer }, 'request failed');
  }
  // In production never leak internals: strip DB constraint names and SQL detail
  // from the payload. The full error (with requestId) stays in the logs.
  let details = appError.details;
  if (
    process.env.NODE_ENV === 'production' &&
    details &&
    typeof details === 'object' &&
    !Array.isArray(details)
  ) {
    const clone = { ...(details as Record<string, unknown>) };
    delete clone.constraint;
    delete clone.sql;
    delete clone.detail;
    details = clone;
  }
  res.status(appError.httpStatus).json({
    error: {
      code: appError.code,
      message: appError.message,
      details,
      requestId,
      layer: appError.layer,
    },
  });
};
