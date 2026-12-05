import { ApiClientError } from '../client';
import type { UserRole } from '../types';
import { can, type Permission } from '../../auth/permissions';

export async function mockDelay(): Promise<void> {
  const ms = 150 + Math.floor(Math.random() * 200);
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function assertPermission(role: UserRole, permission: Permission, requestId: string): void {
  if (!can(role, permission)) {
    throw new ApiClientError(403, {
      code: 'FORBIDDEN_ROLE',
      message: `Your role (${role}) does not have permission to perform this action (${permission}).`,
      requestId,
      layer: 'auth',
    });
  }
}

export function throwValidationError(
  message: string,
  requestId: string,
  details?: Record<string, string>
): never {
  throw new ApiClientError(422, {
    code: 'VALIDATION_ERROR',
    message,
    details,
    requestId,
    layer: 'validation',
  });
}

export function throwNotFound(entity: string, id: string, requestId: string): never {
  throw new ApiClientError(404, {
    code: 'NOT_FOUND',
    message: `${entity} "${id}" was not found.`,
    requestId,
    layer: 'domain',
  });
}

export function paginateKeyset<T extends { id: string }>(
  items: T[],
  cursor?: string | null,
  limit = 15
): { items: T[]; nextCursor: string | null; hasMore: boolean; total: number } {
  const total = items.length;
  let startIndex = 0;
  if (cursor) {
    const foundIdx = items.findIndex((item) => item.id === cursor);
    startIndex = foundIdx >= 0 ? foundIdx + 1 : 0;
  }
  const slice = items.slice(startIndex, startIndex + limit);
  const hasMore = startIndex + limit < total;
  const nextCursor = hasMore && slice.length > 0 ? slice[slice.length - 1].id : null;
  return { items: slice, nextCursor, hasMore, total };
}
