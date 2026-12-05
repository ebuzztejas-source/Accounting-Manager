import { AppError } from './errors.js';

export interface KeysetCursor {
  createdAt: string;
  id: string;
}

export function encodeCursor(cursor: KeysetCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeCursor(value: string): KeysetCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'createdAt' in parsed &&
      'id' in parsed &&
      typeof parsed.createdAt === 'string' &&
      typeof parsed.id === 'string'
    ) {
      return { createdAt: parsed.createdAt, id: parsed.id };
    }
  } catch {
    // Normalize malformed cursors to the API's validation error.
  }
  throw new AppError('VALIDATION_ERROR', 'The pagination cursor is invalid.', {
    layer: 'route/validation',
  });
}

export interface NameCursor {
  name: string;
  id: string;
}

export function encodeNameCursor(cursor: NameCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

export function decodeNameCursor(value: string): NameCursor {
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'name' in parsed &&
      'id' in parsed &&
      typeof parsed.name === 'string' &&
      typeof parsed.id === 'string'
    ) {
      return { name: parsed.name, id: parsed.id };
    }
  } catch {
    // Normalize malformed cursors to the API's validation error.
  }
  throw new AppError('VALIDATION_ERROR', 'The pagination cursor is invalid.', {
    layer: 'route/validation',
  });
}

export function parseLimit(value: unknown): number {
  if (value === undefined) return 50;
  const parsed = typeof value === 'string' ? Number(value) : Number.NaN;
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
    throw new AppError('VALIDATION_ERROR', 'Limit must be an integer from 1 to 100.', {
      layer: 'route/validation',
    });
  }
  return parsed;
}
